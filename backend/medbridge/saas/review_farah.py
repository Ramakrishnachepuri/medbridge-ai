"""Review environment: a single-purpose, single-use, short-lived enrolment for ONE pre-declared
synthetic account, Dr Farah (doctor only, in her clinics), the sixth review account.

Why not the original enrolment page (review.py): that page is protected by REVIEW_BOOTSTRAP_TOKEN,
can issue or rotate every invited account and stays open for as long as the token is set. The owner
deleted that token and asked for it never to be re-enabled. This module is narrower in every way:

- One account, fixed in code (PINNED below). The request carries no email, no role and no tenant;
  any form field other than code / password / password2 is refused. It never writes a membership.
- Role pinned: the enrolment refuses (409, audited, nothing written) unless Dr Farah's memberships
  are exactly what the synthetic seed gives her: role ``doctor`` only, only in the two seed clinics,
  including Synthetic City Clinic. A doctor who has gained tenant_admin, platform_admin or any other
  role, or a membership in any other organisation, is not enrolled.
- Activated only by REVIEW_ENROL_FARAH, a value the owner makes on his own computer
  (scripts/review-enrol-farah-value.py) and sets in Render himself: ``mbfe1.<expiry>.<sha256 hex>``.
  Render holds only the SHA-256 of the enrolment code (a 32+ character random value in the owner's
  password manager), never the code itself; the code is compared as a hash in constant time.
- Short-lived: the value carries its expiry (30 minutes by default). The server refuses a value whose
  expiry is in the past or more than 35 minutes ahead (30 minutes plus 5 minutes of clock skew), so
  a long-lived value cannot be made by editing it.
- Single use: success writes two markers keyed by the value's id: an immutable, hash-chained audit
  row (mb.audit_log is append-only by trigger) and a row in mb_auth.attempts. Either one closes the
  page for that value for good, even if the value stays in Render. A fresh value is needed to redo it
  (for example a lost phone), and it rotates Dr Farah's password and authenticator and signs her out.
- Self-closing: GET and POST answer 404 (exactly like an unknown path) when the variable is unset,
  malformed, expired, too long-lived, already used or locked by 5 wrong codes; and the module is
  mounted only when SAAS_ENV=review.
- Rate limited (10 requests per 15 minutes per IP, shared through the database) and audited
  (``review.enrol_farah`` denied rows with a reason, ``review.enrol_farah.issued`` on success; never a
  secret, a code or a hash in an audit row or a log line).
- The owner chooses Dr Farah's password himself (typed twice, 16 to 128 characters, stored only as
  scrypt); the page shows the new authenticator secret once (QR code and typed key), like the five
  original accounts. Sign-in afterwards is the same email + password + authenticator code.
"""

from __future__ import annotations

import hashlib
import hmac
import html
import os
import re
import time
from dataclasses import dataclass

from fastapi import APIRouter, Request
from fastapi.responses import HTMLResponse
from starlette.concurrency import run_in_threadpool

from . import secretbox, totp
from .db import DbContext, tx
from .review import NO_STORE, _page, _qr_svg, hash_password
from .settings import SaasSettings

ENV_VAR = "REVIEW_ENROL_FARAH"
PAGE_PATH = "/review/enrol-farah"
POST_PATH = "/api/v2/review/enrol-farah"
VALUE_RE = re.compile(r"^mbfe1\.(\d{10})\.([0-9a-f]{64})$")
MAX_LIFETIME_S = 30 * 60  # what scripts/review-enrol-farah-value.py makes by default and at most
CLOCK_SKEW_S = 5 * 60  # the owner's computer clock may be a few minutes ahead of the server
MAX_WRONG_CODES = 5  # wrong enrolment codes per value before it closes for good
MIN_CODE_LEN, MAX_CODE_LEN = 32, 256
MIN_PASSWORD_LEN, MAX_PASSWORD_LEN = 16, 128  # sign-in accepts 12 to 128; the owner's chosen one is longer
FORM_FIELDS = frozenset({"code", "password", "password2"})

CITY_CLINIC = "00000000-0000-0000-0000-0000000000c1"
GROUP_CLINIC = "00000000-0000-0000-0000-0000000000e2"


@dataclass(frozen=True)
class Pinned:
    email: str
    user_id: str
    label: str
    role: str
    allowed_tenants: frozenset[str]  # every active membership must be (one of these, role)
    required_tenant: str  # ... and this one must be among them


# db/seed/0001_synthetic.sql: user ...0005, doctor in Synthetic City Clinic (c1) and in Synthetic
# Group Clinic (e2), no other membership. The only account this module can ever enrol.
PINNED = Pinned(
    email="farah.doctor@example.test",
    user_id="10000000-0000-0000-0000-000000000005",
    label="Doctor only (synthetic)",
    role="doctor",
    allowed_tenants=frozenset({CITY_CLINIC, GROUP_CLINIC}),
    required_tenant=CITY_CLINIC,
)


def value_id(code_hash_hex: str) -> str:
    """A public id for one activation (never the hash itself in a marker or an audit row)."""
    return hashlib.sha256(b"mb-review-enrol-farah:" + code_hash_hex.encode()).hexdigest()[:32]


@dataclass(frozen=True)
class Activation:
    expires_at: int
    code_hash: str
    vid: str


def parse_value(raw: str | None, now: float | None = None) -> Activation | None:
    """The activation the env value describes, or None when it is unset, malformed, expired or claims
    a lifetime longer than allowed. Pure (no database)."""
    m = VALUE_RE.match((raw or "").strip())
    if not m:
        return None
    exp, h = int(m.group(1)), m.group(2)
    now = time.time() if now is None else now
    if not (now < exp <= now + MAX_LIFETIME_S + CLOCK_SKEW_S):
        return None
    return Activation(exp, h, value_id(h))


def code_matches(given: str, a: Activation) -> bool:
    if not (MIN_CODE_LEN <= len(given) <= MAX_CODE_LEN):
        return False
    return hmac.compare_digest(hashlib.sha256(given.encode()).hexdigest(), a.code_hash)


def _used_bucket(a: Activation) -> str:
    return f"review_farah_used:{a.vid}"


def _wrong_bucket(a: Activation) -> str:
    return f"review_farah_wrong:{a.vid}"


def _is_used(cur, a: Activation) -> bool:
    cur.execute("SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s", (_used_bucket(a),))
    return cur.fetchone()["n"] > 0


def _used_in_audit(a: Activation) -> bool:
    # The audit row's actor is Dr Farah, so it is readable in her RLS context (audit_read policy).
    with tx("mb_auth", DbContext(user_id=PINNED.user_id)) as cur:
        cur.execute(
            "SELECT count(*) AS n FROM mb.audit_log WHERE actor_user_id = %s AND action = 'review.enrol_farah.issued' AND details->>'value_id' = %s",
            (PINNED.user_id, a.vid),
        )
        return cur.fetchone()["n"] > 0


def _wrong_count(cur, a: Activation) -> int:
    cur.execute("SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s", (_wrong_bucket(a),))
    return cur.fetchone()["n"]


def current_activation() -> Activation | None:
    """The open activation, or None (then both paths answer 404)."""
    a = parse_value(os.environ.get(ENV_VAR))
    if a is None:
        return None
    with tx("mb_auth") as cur:
        if _is_used(cur, a) or _wrong_count(cur, a) >= MAX_WRONG_CODES:
            return None
    if _used_in_audit(a):
        return None
    return a


def role_pin_problem(cur) -> str | None:
    """Why Dr Farah may not be enrolled, or None. Reads only; never changes a membership."""
    cur.execute("SELECT id, is_synthetic, status, email::text AS email FROM mb.users WHERE email = %s FOR UPDATE", (PINNED.email,))
    u = cur.fetchone()
    if not u or str(u["id"]) != PINNED.user_id or not u["is_synthetic"] or u["status"] != "active" or not u["email"].endswith("@example.test"):
        return "account"
    cur.execute("SELECT tenant_id::text AS tenant_id, role_code, scope FROM mb.memberships WHERE user_id = %s AND status = 'active'", (PINNED.user_id,))
    rows = cur.fetchall()
    if any(r["role_code"] != PINNED.role for r in rows):
        return "extra_role"
    if any(r["tenant_id"] not in PINNED.allowed_tenants or r["scope"] != "tenant" for r in rows):
        return "other_tenant"
    if PINNED.required_tenant not in {r["tenant_id"] for r in rows}:
        return "no_clinic_membership"
    return None


def _not_found() -> HTMLResponse:
    return HTMLResponse("Not found", 404)


def _form_page(note: str = "") -> str:
    return _page(
        "MedBridge review: set up Dr Farah",
        (f"<p class='note' role='alert'>{html.escape(note)}</p>" if note else "") + "<p>For the project owner only. This page sets up one synthetic review account, "
        f"<b>{html.escape(PINNED.email)}</b>, as a <b>doctor only</b> (no clinic admin, no platform admin). "
        "It works once and closes by itself. Use a private window and do not share your screen.</p>"
        f"<form method='post' action='{POST_PATH}' class='card'>"
        "<label for='c'>Enrolment code (from your password manager)</label>"
        "<input id='c' name='code' type='password' autocomplete='off' required>"
        "<label for='p'>Choose Dr Farah's password (16 or more characters)</label>"
        "<input id='p' name='password' type='password' autocomplete='new-password' minlength='16' maxlength='128' required>"
        "<label for='p2'>Type the same password again</label>"
        "<input id='p2' name='password2' type='password' autocomplete='new-password' minlength='16' maxlength='128' required>"
        "<button type='submit'>Set up Dr Farah</button></form>",
    )


def router(provider, s: SaasSettings) -> APIRouter:
    r = APIRouter()

    def audit_denied(reason: str, a: Activation | None) -> None:
        with tx("mb_auth") as cur:
            provider._audit(cur, "review.enrol_farah", None, "denied", details={"reason": reason, **({"value_id": a.vid} if a else {})})

    @r.get(PAGE_PATH, response_class=HTMLResponse)
    async def enrol_farah_form():
        if await run_in_threadpool(current_activation) is None:
            return _not_found()
        return HTMLResponse(_form_page(), headers=NO_STORE)

    def limit_ip(ip: str) -> None:
        with tx("mb_auth") as cur:
            provider._limit(cur, "review_enrol_ip", ip)  # AuthError 429 keeps the counted attempt

    def wrong_code(a: Activation) -> None:
        with tx("mb_auth") as cur:
            cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (_wrong_bucket(a),))
            provider._audit(cur, "review.enrol_farah", None, "denied", details={"reason": "wrong_code", "value_id": a.vid})

    def issue(a: Activation, password: str) -> tuple[str | None, str | None]:
        """(authenticator secret, None) on success, (None, reason) when refused. One transaction."""
        uid = PINNED.user_id
        with tx("mb_auth") as cur:
            problem = role_pin_problem(cur)  # also locks the user row: concurrent tries run one at a time
            if problem is None and _is_used(cur, a):
                problem = "already_used"
            if problem:
                provider._audit(cur, "review.enrol_farah", uid if problem != "account" else None, "denied", details={"reason": problem, "value_id": a.vid})
                return None, problem
            secret = totp.new_secret()
            cur.execute(
                "INSERT INTO mb_auth.review_accounts (user_id, label) VALUES (%s, %s) ON CONFLICT (user_id) DO NOTHING",
                (uid, PINNED.label),
            )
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
            cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (uid,))  # a redo signs her out
            cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (_used_bucket(a),))
            provider._audit(cur, "review.enrol_farah.issued", uid, details={"value_id": a.vid, "role": PINNED.role, "factors": ["password", "totp"]})
        return secret, None

    @r.post(POST_PATH, response_class=HTMLResponse)
    async def enrol_farah(request: Request):
        a = await run_in_threadpool(current_activation)
        if a is None:
            return _not_found()
        ip = request.client.host if request.client else "0.0.0.0"
        await run_in_threadpool(limit_ip, ip)
        form = await request.form()
        keys = set(form.keys())
        if keys - FORM_FIELDS or any(len(form.getlist(k)) != 1 for k in keys) or not all(isinstance(form.get(k), str) for k in keys):
            await run_in_threadpool(audit_denied, "unexpected_field", a)
            return HTMLResponse(_page("Not allowed", "<p>This page only sets up Dr Farah as a doctor. Nothing was changed.</p>"), 400, headers=NO_STORE)
        code, pw, pw2 = (str(form.get(k) or "") for k in ("code", "password", "password2"))
        if not code_matches(code, a):
            await run_in_threadpool(wrong_code, a)
            return HTMLResponse(_page("Not allowed", "<p>That enrolment code is not right. Nothing was changed.</p>"), 403, headers=NO_STORE)
        if not (MIN_PASSWORD_LEN <= len(pw) <= MAX_PASSWORD_LEN) or not hmac.compare_digest(pw.encode(), pw2.encode()):
            return HTMLResponse(_form_page("The two passwords must match and be 16 to 128 characters. Nothing was changed."), 400, headers=NO_STORE)
        if await run_in_threadpool(_used_in_audit, a):
            return _not_found()
        secret, problem = await run_in_threadpool(issue, a, pw)
        if secret is None:
            if problem == "already_used":
                return _not_found()
            return HTMLResponse(
                _page("Not set up", "<p>Dr Farah's account does not match the doctor-only set-up, so nothing was changed. Tell Hark.</p>"),
                409,
                headers=NO_STORE,
            )
        uri = totp.otpauth_uri(secret, PINNED.email)
        body = (
            "<p>Dr Farah is set up as a <b>doctor only</b>. Scan this code in your authenticator app now "
            "(or type the key). This page will not show it again, and this enrolment link is now closed.</p>"
            f"<div class='card'><b>{html.escape(PINNED.label)}</b><br>{html.escape(PINNED.email)}<br>"
            "<span class='note'>Password: the one you just chose (it is not shown here).</span><br>"
            f"{_qr_svg(uri)}<br><span class='note'>Or type this key in the authenticator app:</span> <code>{html.escape(secret)}</code></div>"
            f"<p class='note'>Next: delete {ENV_VAR} in Render, then sign in on the review site with this email, "
            "your password and the 6-digit code.</p>"
        )
        return HTMLResponse(_page("Dr Farah: authenticator set-up", body), headers=NO_STORE)

    return r
