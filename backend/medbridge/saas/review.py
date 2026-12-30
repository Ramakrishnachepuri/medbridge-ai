"""Review environment: invite-only synthetic accounts that sign in with a password AND an
authenticator code (two factors; the code alone is not enough).

Mounted only when SAAS_ENV=review (app.py); migrations 0010 (non-superuser owner) and 0011 (invite
list, password hash). Settings require a real SAAS_JWT_SECRET, SAAS_TOTP_KEY and SAAS_FIELD_KEY.

Why: Render free web services cannot send SMTP (ports 25/465/587 blocked) and the review must cost $0,
so there is no email code. Each invited account gets a random password and an authenticator secret.
Secrets are never printed to logs. The account owner (the project owner) gets them once, privately,
from a one-time enrolment page protected by REVIEW_BOOTSTRAP_TOKEN (a Render env var only they set).
Only the password hash (scrypt, or argon2id once SAAS_FLAG_ARGON2_REHASH is on: SEC-03) and the AES-GCM sealed TOTP secret are stored.

CLI:  python -m medbridge.saas.review bootstrap     (idempotent; run at start, prints counts only)
"""

from __future__ import annotations

import hashlib
import hmac
import html
import os
import secrets
import sys
import threading

from argon2 import Type
from argon2.low_level import hash_secret_raw
from fastapi import APIRouter, Form, Request
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field

from . import client_ip, cookies, flags, secretbox, totp
from .db import tx
from .settings import SaasSettings, get_saas_settings

# Invited synthetic accounts (db/seed/0001_synthetic.sql). One per workspace the review covers.
REVIEW_ACCOUNTS = [
    ("asha.patient@example.test", "Patient (synthetic)"),
    ("meena.family@example.test", "Family member (synthetic)"),
    ("kiran.doctor@example.test", "Doctor (synthetic)"),
    ("clinic.admin@example.test", "Clinic admin (synthetic)"),
    ("platform.admin1@example.test", "Platform admin (synthetic)"),
]
MIN_TOKEN_LEN = 40
PW_VERSION = b"s1"  # b"s1" + salt + scrypt (n=2**14, r=8, p=1): written while SAAS_FLAG_ARGON2_REHASH is off
PW_ARGON2 = b"a2"  # b"a2" + 16-byte salt + 32-byte argon2id (m=19 MiB, t=2, p=1), also 50 bytes; always verified
# Security assessment SEC-03 (2026-12-30): scrypt n=2**14 r=8 p=1 is below the OWASP Password Storage
# minimum (n=2**17 for p=1). Argon2id at the OWASP minimum m=19 MiB, t=2, p=1 (RFC 9106; OWASP Password
# Storage Cheat Sheet; ASVS 4.0.3 2.4.1) costs about 19 MiB and 25 ms per hash on the assessment sandbox,
# where scrypt n=2**17 costs 128 MiB and 320 ms, which a 512 MB instance could not run in parallel.
# The stored form keeps the 50-byte layout the CHECK constraints on mb_auth.passwords.hash (0029) and
# mb_auth.review_accounts.password_hash (0011) require, so no migration is needed. The 2-byte tag names the
# algorithm and its parameters: raising them later means a new tag, and needs_rehash() upgrades on sign-in.
# Rollback safety (2026-12-30): production 4a35085 verifies only "s1". Argon2id is therefore WRITTEN only while
# SAAS_FLAG_ARGON2_REHASH is on (off by default, pinned off in render.production.yaml); with it off every new,
# changed or reset password is "s1" with the scrypt parameters unchanged, and no hash is rewritten at sign-in,
# so rolling the code back cannot lock anyone out. "a2" is VERIFIED in both modes: turning the flag off after it
# was on never locks out an account already rehashed. Enabling it and then rolling the code back to 4a35085 is
# the one remaining lock-out path (those accounts would need a password reset); turn the flag off first.
ARGON2_PARAMS = {"time_cost": 2, "memory_cost": 19456, "parallelism": 1, "hash_len": 32}
# At most 4 password hashes run at once (about 76 MiB): a burst of sign-ins cannot exhaust the memory of a
# small instance (the hash releases the GIL, so the 40 request threads could otherwise all hash together).
_HASH_SLOTS = threading.BoundedSemaphore(4)


def argon2_writes() -> bool:
    """SAAS_FLAG_ARGON2_REHASH: True only when the owner turned argon2id writing on (flags.load checked the value at
    start-up; read here so every write path, with or without a Flags object, follows the same switch)."""
    return flags._bool("SAAS_FLAG_ARGON2_REHASH")


def _scrypt_s1(pw: str, salt: bytes) -> bytes:
    with _HASH_SLOTS:
        return PW_VERSION + salt + hashlib.scrypt(pw.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)


def _argon2_a2(pw: str, salt: bytes) -> bytes:
    with _HASH_SLOTS:
        return PW_ARGON2 + salt + hash_secret_raw(pw.encode(), salt, type=Type.ID, **ARGON2_PARAMS)


def hash_password(pw: str) -> bytes:
    """A random 16-byte salt and a 50-byte stored form: argon2id ("a2", m=19 MiB, t=2, p=1) when
    SAAS_FLAG_ARGON2_REHASH is on, else the scrypt form ("s1", n=2**14, r=8, p=1) every build can verify."""
    salt = secrets.token_bytes(16)
    return _argon2_a2(pw, salt) if argon2_writes() else _scrypt_s1(pw, salt)


def password_ok(pw: str, stored: bytes | None) -> bool:
    """True when pw matches the stored hash (argon2id "a2" or scrypt "s1"; both verify whatever the flag says)."""
    b = bytes(stored) if stored else b""
    if len(b) == 50 and b[:2] == PW_ARGON2:
        return hmac.compare_digest(_argon2_a2(pw, b[2:18]), b)
    if len(b) == 50 and b[:2] == PW_VERSION:
        return hmac.compare_digest(_scrypt_s1(pw, b[2:18]), b)
    hash_password(pw)  # same work as the form being written for an unknown account (no timing probe)
    return False


def needs_rehash(stored: bytes | None) -> bool:
    """True only while SAAS_FLAG_ARGON2_REHASH is on, for a stored hash older than argon2id (a scrypt "s1" hash).
    With the flag off nothing is rewritten at sign-in (and an "a2" hash is never turned back into "s1")."""
    b = bytes(stored) if stored else b""
    return argon2_writes() and bool(b) and b[:2] != PW_ARGON2


def new_password() -> str:
    """24 characters from the URL-safe alphabet (144 bits)."""
    return secrets.token_urlsafe(18)


class ReviewError(Exception):
    pass


# ---------------------------------------------------------------- bootstrap (start step)
def bootstrap(s: SaasSettings) -> dict:
    """Safety checks + invite list. Never creates or prints a secret."""
    if s.env != "review":
        raise ReviewError("review bootstrap runs only with SAAS_ENV=review")
    with tx("mb_auth") as cur:  # mb_auth may read users (0002 grants + users_auth policy)
        cur.execute("SELECT count(*) AS n FROM mb.users WHERE NOT is_synthetic OR email::text NOT LIKE '%%@example.test'")
        if cur.fetchone()["n"]:
            raise ReviewError("refusing to start: the review database holds a non-synthetic user")
    added = 0
    with tx("mb_auth") as cur:  # invite list (0008: INSERT for mb_auth, synthetic-only trigger)
        for email, label in REVIEW_ACCOUNTS:
            cur.execute(
                "INSERT INTO mb_auth.review_accounts (user_id, label) SELECT id, %s FROM mb.users WHERE email = %s ON CONFLICT (user_id) DO NOTHING",
                (label, email),
            )
            added += cur.rowcount
        cur.execute("SELECT count(*) AS n, count(issued_at) AS issued FROM mb_auth.review_accounts")
        r = cur.fetchone()
    return {"invited": r["n"], "newly_added": added, "enrolled": r["issued"]}


# ---------------------------------------------------------------- HTTP
class ReviewLogin(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=12, max_length=128)
    code: str = Field(min_length=6, max_length=8)
    device_label: str = Field(default="Browser", max_length=80)


def _token_ok(given: str) -> bool:
    want = os.environ.get("REVIEW_BOOTSTRAP_TOKEN", "")
    return len(want) >= MIN_TOKEN_LEN and hmac.compare_digest(given.encode(), want.encode())


PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"
NO_STORE = {"Cache-Control": "no-store", "Content-Security-Policy": PAGE_CSP, "X-Robots-Tag": "noindex, nofollow", "Referrer-Policy": "no-referrer"}

# Design rule: minimal burgundy #800020 and white, one SVG icon, no photos or human images.
SHIELD = (
    '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#800020" stroke-width="2" aria-hidden="true">'
    '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg>'
)


def _page(title: str, body: str) -> str:
    return (
        "<!doctype html><html lang='en'><head><meta charset='utf-8'><meta name='viewport' content='width=device-width,initial-scale=1'>"
        "<meta name='robots' content='noindex,nofollow'><title>" + html.escape(title) + "</title><style>"
        "body{margin:0;font:16px/1.5 system-ui,sans-serif;color:#1d1d1f;background:#fff}"
        "main{max-width:640px;margin:0 auto;padding:24px 16px}h1{font-size:1.3rem;color:#800020;display:flex;gap:10px;align-items:center}"
        ".card{border:1px solid #e6d3d7;border-radius:12px;padding:16px;margin:12px 0}"
        "input{width:100%;box-sizing:border-box;padding:12px;border:1px solid #b9a3a8;border-radius:8px;font:inherit}"
        "button{margin-top:12px;background:#800020;color:#fff;border:0;border-radius:8px;padding:12px 18px;font:inherit;min-height:44px}"
        "code{word-break:break-all;background:#f8f1f2;padding:2px 6px;border-radius:4px}.note{color:#5c4a4e;font-size:.9rem}"
        "svg.qr{width:200px;height:200px;max-width:100%}</style></head><body><main>"
        f"<h1>{SHIELD}{html.escape(title)}</h1>{body}</main></body></html>"
    )


def _qr_svg(uri: str) -> str:
    try:
        import segno  # pure Python, BSD-3-Clause (requirements-saas.txt)
    except ImportError:
        return ""
    return segno.make(uri, error="m").svg_inline(scale=4, dark="#000000", light="#ffffff", svgclass="qr")


def router(provider, s: SaasSettings) -> APIRouter:
    r = APIRouter()

    @r.get("/review/enrol", response_class=HTMLResponse)
    def enrol_form():
        if not os.environ.get("REVIEW_BOOTSTRAP_TOKEN"):
            return HTMLResponse("Not found", 404)
        body = (
            "<p>This page is for the project owner only. It shows each review account's password and "
            "authenticator secret <b>once</b>. Use a private window and do not share your screen.</p>"
            "<form method='post' action='/api/v2/review/enrol' class='card'>"
            "<label for='t'>Review bootstrap token</label><input id='t' name='token' type='password' autocomplete='off' required>"
            "<label for='r' class='note'>Re-issue one account (optional, rotates its secret)</label>"
            "<input id='r' name='reissue' type='email' placeholder='kiran.doctor@example.test'>"
            "<button type='submit'>Show passwords and authenticator codes</button></form>"
        )
        return HTMLResponse(_page("MedBridge review: authenticator set-up", body), headers=NO_STORE)

    @r.post("/api/v2/review/enrol", response_class=HTMLResponse)
    def enrol(request: Request, token: str = Form(...), reissue: str = Form(default="")):
        if not os.environ.get("REVIEW_BOOTSTRAP_TOKEN"):
            return HTMLResponse("Not found", 404)
        ip = client_ip.of(request, s)
        with tx("mb_auth") as cur:
            provider._limit(cur, "otp_verify_ip", ip)  # shared DB rate limit (30 per 15 min per IP)
        if not _token_ok(token):
            with tx("mb_auth") as cur:
                provider._audit(cur, "review.enrol", None, "denied")
            return HTMLResponse(_page("Not allowed", "<p>That token is not right.</p>"), 403, headers=NO_STORE)
        cards = []
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT ra.user_id, ra.label, ra.issued_at, u.email FROM mb_auth.review_accounts ra JOIN mb.users u ON u.id = ra.user_id"
                " WHERE u.email = ANY(%s) ORDER BY ra.created_at FOR UPDATE OF ra",
                ([e for e, _ in REVIEW_ACCOUNTS],),  # only the five original accounts; Dr Farah has her own page (review_farah.py)
            )
            for a in cur.fetchall():
                email = str(a["email"])
                if a["issued_at"] and email != reissue.strip().lower():
                    cards.append(
                        f"<div class='card'><b>{html.escape(a['label'])}</b><br>{html.escape(email)}<br>"
                        "<span class='note'>Already set up. To replace it, enter this email under Re-issue.</span></div>"
                    )
                    continue
                secret = totp.new_secret()
                password = new_password()
                uid = str(a["user_id"])
                cur.execute(
                    "INSERT INTO mb_auth.totp_factors (user_id, secret_enc, secret_b32, confirmed_at, last_used_step) VALUES (%s, %s, NULL, now(), 0)"
                    " ON CONFLICT (user_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, secret_b32 = NULL, confirmed_at = now(), last_used_step = 0",
                    (uid, secretbox.seal(s, secret, uid)),
                )
                cur.execute("UPDATE mb.users SET mfa_enrolled = true WHERE id = %s", (uid,))
                cur.execute(
                    "UPDATE mb_auth.review_accounts SET issued_at = now(), issued_count = issued_count + 1, password_hash = %s WHERE user_id = %s",
                    (hash_password(password), uid),
                )
                provider._audit(cur, "review.enrol.issued", uid)  # audit says who, never the secret
                uri = totp.otpauth_uri(secret, email)
                cards.append(
                    f"<div class='card'><b>{html.escape(a['label'])}</b><br>{html.escape(email)}<br>"
                    f"<span class='note'>Password (store it in a password manager):</span> <code>{html.escape(password)}</code><br>{_qr_svg(uri)}"
                    f"<br><span class='note'>Or type this key in the authenticator app:</span> <code>{html.escape(secret)}</code></div>"
                )
        body = (
            "<p>Save each password and scan each code in your authenticator app now. Sign-in needs both. "
            "This page will not show these secrets again. "
            "When every account is set up, delete REVIEW_BOOTSTRAP_TOKEN in Render; this page then disappears.</p>" + "".join(cards)
        )
        return HTMLResponse(_page("Review accounts", body), headers=NO_STORE)

    @r.post("/api/v2/auth/review/login")
    def review_login(body: ReviewLogin, request: Request):
        """email + password + authenticator code -> aal2 session. Both factors are checked every time;
        the same refusal for every failure (no account probing, no hint which factor was wrong)."""
        ip = client_ip.of(request, s)
        email = body.email.strip().lower()
        deny = JSONResponse({"error": "login_invalid", "message": "That email, password or code is not right."}, 400)
        with tx("mb_auth") as cur:
            provider._limit(cur, "otp_verify_ip", ip)
            cur.execute(
                "SELECT u.id, f.secret_enc, f.last_used_step, ra.password_hash FROM mb.users u JOIN mb_auth.review_accounts ra ON ra.user_id = u.id"
                " JOIN mb_auth.totp_factors f ON f.user_id = u.id WHERE u.email = %s AND u.status = 'active' AND f.confirmed_at IS NOT NULL FOR UPDATE OF f",
                (email,),
            )
            row = cur.fetchone()
            if row:
                provider._limit(cur, "totp_user", str(row["id"]))  # 5 tries per 5 min per account
        pw_ok = password_ok(body.password, row["password_hash"] if row else None)  # runs for unknown accounts too
        if not row:
            return deny
        uid = str(row["id"])
        secret = secretbox.open_(s, row["secret_enc"], uid)
        step = totp.match(secret, body.code.strip(), row["last_used_step"])
        if step is None or not pw_ok:
            with tx("mb_auth") as cur:
                if step is None:
                    provider._totp_failed(cur, uid)  # SEC-01: counts toward the 24-hour wrong-code cap
                provider._audit(cur, "review.login", uid, "denied")
            return deny
        tokens = provider._new_session(uid, body.device_label, ip)  # aal1 session row + device + audit
        with tx("mb_auth") as cur:
            cur.execute("UPDATE mb_auth.totp_factors SET last_used_step = %s WHERE user_id = %s AND last_used_step < %s", (step, uid, step))
            if cur.rowcount != 1:
                return deny
            if needs_rehash(row["password_hash"]):  # SEC-03: only with SAAS_FLAG_ARGON2_REHASH on: legacy scrypt -> argon2id
                cur.execute(
                    "UPDATE mb_auth.review_accounts SET password_hash = %s WHERE user_id = %s AND password_hash = %s",
                    (hash_password(body.password), uid, row["password_hash"]),
                )  # replayed code raced another request
            sid = provider.authenticate(tokens["access_token"]).session_id
            cur.execute("UPDATE mb_auth.sessions SET aal = 'aal2', mfa_at = now() WHERE id = %s", (sid,))
            provider._audit(cur, "review.login", uid, details={"factors": ["password", "totp"]})
            out = provider._issue(cur, sid, uid, "aal2")
        # The aal1 refresh token _new_session created is never handed out (its raw value is dropped).
        return cookies.token_response(s, out)  # S7: refresh token only in the httpOnly cookie

    return r


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if argv[:1] != ["bootstrap"]:
        print("usage: python -m medbridge.saas.review bootstrap", file=sys.stderr)
        return 2
    try:
        out = bootstrap(get_saas_settings())
    except ReviewError as e:
        print(f"review bootstrap: {e}", file=sys.stderr)
        return 3
    print(f"review bootstrap: invited={out['invited']} newly_added={out['newly_added']} enrolled={out['enrolled']}")  # counts only
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
