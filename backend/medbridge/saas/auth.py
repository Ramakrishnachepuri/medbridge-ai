"""Pluggable authentication (architecture.md 4).

AuthProvider is the port. LocalDevAuthProvider ("local"): MedBridge's own first-party sign-in engine:
short-lived access JWT, rotating refresh tokens with reuse detection, device revoke, TOTP MFA, plus (dev,
test, demo only) an email one-time code delivered to an in-process mock mailbox. The M10 account flows
(accounts.py: password, passkeys, Google) use it. On production (PROD-B1) it runs only with a Clearance
from prod_guard.require (every production safeguard on); the email-code routes stay closed there.
SupabaseAuthProvider is a stub for MVP and refuses to start in M1.
"""

from __future__ import annotations

import hashlib
import hmac
import logging
import secrets
import time
import uuid
from dataclasses import dataclass
from typing import Protocol

from . import client_ip, secretbox, tokens, totp
from .db import CommitAndRaise, DbContext, tx
from .settings import SaasSettings

log = logging.getLogger("medbridge.saas.auth")

PLATFORM_TENANT = "00000000-0000-0000-0000-000000000001"

# Brute-force limits (api.md 2.3 proposals): (bucket prefix, max events, window seconds)
LIMITS = {
    "otp_start_email": (5, 900),
    "otp_start_ip": (20, 900),
    "otp_verify_ip": (30, 900),
    "totp_user": (5, 300),
    "review_enrol_ip": (10, 900),  # review_farah.py: the single-use Dr Farah enrolment
}
# Security assessment SEC-01 (2026-12-30): "totp_user" above bounds authenticator tries to 5 per 5 minutes,
# which still allows 1,440 guesses a day against one account (about 0.4% a day, and likely within a year, of
# hitting one of the 3 codes the +-1 step window accepts). This second, long-window cap counts WRONG codes
# only (a person who signs in often is never locked out by their own correct codes): 20 wrong codes in 24
# hours refuse further authenticator tries for that account until the oldest falls out of the window
# (NIST SP 800-63B 5.2.2: at most 100 consecutive failed attempts; OWASP ASVS 4.0.3 2.2.1). Checked by every
# "totp_user" limit, recorded by every path that verifies an authenticator code.
TOTP_FAIL_CAP = (20, 86400)
# M10 Phase 3 (accounts.py), kept apart so the M1-M9 limits above stay exactly as they were. Every one of
# these is checked before the account is looked up (no enumeration through a different refusal).
M10_LIMITS = {
    "pw_login_ip": (20, 900),
    "pw_login_email": (10, 900),
    "reg_start_email": (3, 3600),
    "reg_start_ip": (10, 3600),
    "forgot_email": (3, 3600),
    "forgot_ip": (10, 3600),
    "flow_code_send": (3, 900),
    "code_verify_ip": (30, 900),
    "google_ip": (30, 900),
    "passkey_ip": (30, 900),
    "email_change_user": (3, 3600),
    "recovery_user": (3, 86400),
    "admin_reset_actor": (10, 3600),
    "invite_actor": (20, 3600),
    # M12 public application forms (applications.py): per address and per IP, before anything is stored
    "application_ip": (5, 3600),
    "application_email": (3, 86400),
    # M13 onboarding workspace (onboarding.py): draft saves and submissions per signed-in person
    "onboarding_user": (60, 3600),
    # Open pilot (open_pilot.py): new open sign-up accounts per client IP per day (Google or email), on top of
    # google_ip and reg_start_ip. Mobile carriers in India share addresses, so not lower than 5.
    "open_pilot_ip": (5, 86400),
    # Pilot email code sign-in (SAAS_FLAG_EMAIL_CODE_SIGNIN): at most 3 sign-in or step-up codes per address per
    # 15 minutes (with 60 seconds between two codes of one sign-in, accounts.code_pace)
    "login_code_email": (3, 900),
}
# Static-site rewrite (docs/security/client-ip.md, production finding 2026-12-21): a per-IP attempt that came
# through a Render-hosted caller (client_ip.ViaRewrite) also counts in one aggregate bucket per kind,
# "<kind>:rewrite", with REWRITE_FACTOR times the per-IP max and the same window. Any service on Render can
# write the left part of X-Forwarded-For, so this is what bounds such a caller in total whatever it forges;
# browser users through the rewrite get their own per-IP bucket inside it. The per-IP values above are
# unchanged. prod_guard C4 checks each against the per-IP value (more than it, at most 25 times it, at most
# 1000, same window).
REWRITE_FACTOR = client_ip.REWRITE_FACTOR
IP_KINDS = (
    "otp_start_ip",
    "otp_verify_ip",
    "review_enrol_ip",
    "pw_login_ip",
    "reg_start_ip",
    "forgot_ip",
    "code_verify_ip",
    "google_ip",
    "passkey_ip",
    "application_ip",
    "open_pilot_ip",
)
REWRITE_LIMITS = {k: ((LIMITS[k] if k in LIMITS else M10_LIMITS[k])[0] * REWRITE_FACTOR, (LIMITS[k] if k in LIMITS else M10_LIMITS[k])[1]) for k in IP_KINDS}


class AuthError(CommitAndRaise):
    def __init__(self, code: str, status: int = 400, message: str = ""):
        super().__init__(code)
        self.code, self.status, self.message = code, status, message or code


@dataclass(frozen=True)
class Principal:
    user_id: str
    session_id: str
    aal: str
    mfa_at: float | None
    email: str
    reauth_at: float | None = None  # M9 WP-D: sign-in code or authenticator code re-entered for an irreversible action
    auth_at: float | None = None  # M10: when this session's sign-in step was verified
    auth_method: str = ""  # M10: how (email_code, password, password+totp, passkey, google, ...)


class AuthProvider(Protocol):
    name: str

    def start_otp(self, email: str, ip: str) -> dict: ...
    def verify_otp(self, challenge_id: str, code: str, ip: str, device_label: str) -> dict: ...
    def refresh(self, refresh_token: str) -> dict: ...
    def authenticate(self, access_token: str) -> Principal: ...
    def mfa_enrol(self, p: Principal) -> dict: ...
    def mfa_verify(self, p: Principal, code: str) -> dict: ...
    def logout(self, p: Principal) -> None: ...
    def devices(self, p: Principal) -> list[dict]: ...
    def revoke_device(self, p: Principal, device_id: str) -> None: ...
    def user_id_for_email(self, email: str) -> str | None: ...


class MockMailbox:
    """Dev/test delivery: codes are kept in memory for the dev mailbox endpoint, never logged."""

    def __init__(self) -> None:
        self._box: dict[str, list[dict]] = {}

    def send(self, to: str, subject: str, code: str) -> None:
        self._box.setdefault(to.lower(), []).append({"subject": subject, "code": code, "at": time.time()})

    def latest(self, to: str) -> dict | None:
        items = self._box.get(to.lower())
        return items[-1] if items else None


def _hash_code(code: str, salt: bytes) -> bytes:
    return hashlib.scrypt(code.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)


def _ip_hash(ip: str) -> bytes:
    return hashlib.sha256(("mb-ip:" + ip).encode()).digest()


class LocalDevAuthProvider:
    name = "local"

    def __init__(self, settings: SaasSettings, mailbox: MockMailbox | None = None, clearance=None):
        if settings.env == "prod":
            from .prod_guard import Clearance

            if not isinstance(clearance, Clearance) or clearance.settings_id != id(settings):
                raise RuntimeError("the local auth provider runs in prod only after the production check (prod_guard.require)")
        self.s = settings
        self.mailbox = mailbox or MockMailbox()

    # -- rate limiting (shared through the database, so it holds across API processes) --
    def _limit(self, cur, kind: str, key: str) -> None:
        mx, window = LIMITS[kind] if kind in LIMITS else M10_LIMITS[kind]
        buckets = client_ip.limit_buckets(kind, key, mx, REWRITE_LIMITS)  # + "<kind>:rewrite" via the rewrite
        for bucket, m in buckets:
            cur.execute("SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s AND created_at > now() - make_interval(secs => %s)", (bucket, window))
            if cur.fetchone()["n"] >= m:
                raise AuthError("rate_limited", 429, "Too many tries. Please wait a few minutes and try again.")
        if kind == "totp_user":
            self._totp_fail_cap(cur, key)
        for bucket, _m in buckets:
            cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (bucket,))

    @staticmethod
    def _totp_fail_bucket(user_id: str) -> str:
        return "totp_fail:" + hashlib.sha256(str(user_id).encode()).hexdigest()[:24]

    def _totp_fail_cap(self, cur, user_id: str) -> None:
        """SEC-01: refuse an authenticator try once the account has TOTP_FAIL_CAP wrong codes in the window."""
        mx, window = TOTP_FAIL_CAP
        cur.execute(
            "SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s AND created_at > now() - make_interval(secs => %s)",
            (self._totp_fail_bucket(user_id), window),
        )
        if cur.fetchone()["n"] >= mx:
            raise AuthError("rate_limited", 429, "Too many wrong codes. Please try again tomorrow, or use your passkey.")

    def _totp_failed(self, cur, user_id: str) -> None:
        """SEC-01: one wrong authenticator code for this account (kept: callers commit refusals)."""
        cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (self._totp_fail_bucket(user_id),))

    def _audit(self, cur, action: str, user_id: str | None, outcome: str = "success", details: dict | None = None) -> None:
        import json

        cur.execute(
            "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details) VALUES (%s, %s, %s, 'auth', %s, %s, %s::jsonb)",
            (PLATFORM_TENANT, user_id, action, user_id, outcome, json.dumps(details or {})),
        )

    # -- email one-time code --
    def start_otp(self, email: str, ip: str) -> dict:
        email = email.strip().lower()
        if "@" not in email or len(email) > 254:
            raise AuthError("invalid_email", 422, "Please enter a valid email address.")
        if self.s.env != "prod" and not email.endswith("@example.test"):
            # synthetic-data rule: non-production environments accept only test addresses
            raise AuthError("synthetic_only", 422, "This test environment accepts only @example.test addresses.")
        code = f"{secrets.randbelow(10**6):06d}"
        salt = secrets.token_bytes(16)
        with tx("mb_auth") as cur:
            # The 6th wrong attempt check in verify needs these committed even on refusal.
            self._limit(cur, "otp_start_email", email)
            self._limit(cur, "otp_start_ip", ip)
            cur.execute(
                "INSERT INTO mb_auth.otp_challenges (email, code_hash, salt, expires_at) VALUES (%s, %s, %s, now() + make_interval(secs => %s)) RETURNING id",
                (email, _hash_code(code, salt), salt, self.s.otp_ttl_s),
            )
            cid = str(cur.fetchone()["id"])
        self.mailbox.send(email, "Your MedBridge sign-in code", code)  # M10: MedBridge alone
        log.info("otp issued challenge=%s", cid)
        return {"challenge_id": cid, "expires_in": self.s.otp_ttl_s}

    def verify_otp(self, challenge_id: str, code: str, ip: str, device_label: str) -> dict:
        try:
            uuid.UUID(challenge_id)
        except ValueError as e:
            raise AuthError("code_invalid", 400, "That code is not right.") from e
        outcome: AuthError | None = None
        with tx("mb_auth") as cur:
            self._limit(cur, "otp_verify_ip", ip)
            cur.execute("SELECT * FROM mb_auth.otp_challenges WHERE id = %s FOR UPDATE", (challenge_id,))
            ch = cur.fetchone()
            if not ch or ch["consumed_at"] is not None:
                outcome = AuthError("code_invalid", 400, "That code is not right.")
            elif ch["attempts"] >= self.s.otp_max_attempts:
                outcome = AuthError("code_locked", 400, "Too many wrong tries. Please ask for a new code.")
            elif ch["expires_at"].timestamp() <= time.time():
                outcome = AuthError("code_expired", 400, "This code has expired. Please ask for a new code.")
            elif not hmac.compare_digest(_hash_code(code.strip(), bytes(ch["salt"])), bytes(ch["code_hash"])):
                cur.execute("UPDATE mb_auth.otp_challenges SET attempts = attempts + 1 WHERE id = %s", (challenge_id,))
                outcome = AuthError("code_invalid", 400, "That code is not right.")
            if outcome:
                # commit the attempt counter, then refuse
                pass
            else:
                cur.execute("UPDATE mb_auth.otp_challenges SET consumed_at = now() WHERE id = %s", (challenge_id,))
                email = ch["email"]
        if outcome:
            raise outcome
        user_id = self._find_or_create_user(email)
        return self._new_session(user_id, device_label, ip, method="email_code")

    def _find_or_create_user(self, email: str) -> str:
        with tx("mb_auth", DbContext(signup=True)) as cur:
            cur.execute("SELECT id, status FROM mb.users WHERE email = %s", (email,))
            row = cur.fetchone()
            if row:
                if row["status"] != "active":
                    raise AuthError("account_inactive", 403)
                return str(row["id"])
            if self.s.env == "prod":  # the email-code sign-up is a dev path: it never creates an account on production
                raise AuthError("registration_closed", 403)
            uid = str(uuid.uuid4())
            cur.execute(
                "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, %s, %s, %s)",
                (uid, f"local:{uid}", email, email.split("@")[0], self.s.env != "prod"),
            )
            self._audit(cur, "user.signup", uid)
            # a new person starts as a patient on the platform tenant
            cur.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'patient')", (PLATFORM_TENANT, uid))
        return uid

    def _mfa_state(self, cur, user_id: str) -> str:
        cur.execute(
            "SELECT bool_or(r.requires_mfa) AS need FROM mb.memberships m JOIN mb.roles r ON r.code = m.role_code WHERE m.user_id = %s AND m.status = 'active'",
            (user_id,),
        )
        need = bool(cur.fetchone()["need"])
        if not need:
            return "not_required"
        cur.execute("SELECT confirmed_at FROM mb_auth.totp_factors WHERE user_id = %s", (user_id,))
        f = cur.fetchone()
        return "verify_required" if f and f["confirmed_at"] else "enrol_required"

    def _issue(self, cur, session_id: str, user_id: str, aal: str) -> dict:
        now = int(time.time())
        access = tokens.sign({"sub": user_id, "sid": session_id, "aal": aal, "env": self.s.env, "typ": "access", "iat": now, "exp": now + self.s.access_ttl_s}, self.s.jwt_secret)
        raw, digest = tokens.new_refresh_token()
        cur.execute("INSERT INTO mb_auth.refresh_tokens (session_id, token_hash) VALUES (%s, %s)", (session_id, digest))
        return {
            "access_token": access,
            "refresh_token": raw,
            "token_type": "bearer",
            "expires_in": self.s.access_ttl_s,
            "aal": aal,
            "mfa": self._mfa_state(cur, user_id) if aal == "aal1" else "done",
        }

    def _elevate(self, cur, session_id: str, user_id: str) -> dict:
        """The session has just proven a second factor: it becomes aal2 and gets a new refresh token. Every refresh
        token issued before (at aal1) is retired first (marked used, as a rotation would), so a refresh cookie
        captured before the second factor can never mint an aal2 session; presenting it afterwards counts as reuse
        and ends the session (OWASP ASVS 4.0.3 3.2.1 / 3.3.x: a new session token on any change of privilege).
        Security assessment live test, 2026-12-30."""
        cur.execute("UPDATE mb_auth.sessions SET aal = 'aal2', mfa_at = now() WHERE id = %s", (session_id,))
        cur.execute("UPDATE mb_auth.refresh_tokens SET used_at = now() WHERE session_id = %s AND used_at IS NULL", (session_id,))
        return self._issue(cur, session_id, user_id, "aal2")

    def _new_session(self, user_id: str, device_label: str, ip: str, method: str | None = None) -> dict:
        with tx("mb_auth") as cur:
            cur.execute(
                "INSERT INTO mb.user_devices (tenant_id, user_id, label, ua_family, ip_hash) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                (PLATFORM_TENANT, user_id, (device_label or "Browser")[:80], (device_label or "")[:40], _ip_hash(ip)),
            )
            device_id = cur.fetchone()["id"]
            cur.execute(
                "INSERT INTO mb_auth.sessions (user_id, device_id, env, expires_at, auth_at, auth_method)"
                " VALUES (%s, %s, %s, now() + make_interval(secs => %s), CASE WHEN %s::text IS NULL THEN NULL ELSE now() END, %s) RETURNING id",
                (user_id, device_id, self.s.env, self.s.session_max_s, method, method),
            )
            sid = str(cur.fetchone()["id"])
            self._audit(cur, "session.start", user_id, details={"device": str(device_id)})
            return self._issue(cur, sid, user_id, "aal1")

    def refresh(self, refresh_token: str) -> dict:
        """Rotate: the presented token is marked used and a new one is issued for the same session.
        A second use of a used token means it was copied: the whole session ends (reuse detection).
        M9 DEC-7: a token unused for the idle window (session_idle_s) or a session past its absolute
        limit (sessions.expires_at, 12 hours from sign-in) ends the session too; so does a revoked
        session or device and an inactive account."""
        reused = False
        ended: AuthError | None = None
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT t.id, t.used_at, (t.created_at <= now() - make_interval(secs => %s)) AS idle, s.id AS sid, s.user_id, s.aal, s.revoked_at,"
                " (s.expires_at <= now()) AS expired, d.revoked_at AS dev_revoked, u.status"
                " FROM mb_auth.refresh_tokens t JOIN mb_auth.sessions s ON s.id = t.session_id JOIN mb.users u ON u.id = s.user_id"
                " LEFT JOIN mb.user_devices d ON d.id = s.device_id"
                " WHERE t.token_hash = %s FOR UPDATE OF t",
                (self.s.session_idle_s, tokens.hash_refresh(refresh_token)),
            )
            row = cur.fetchone()
            if not row:
                raise AuthError("invalid_refresh", 401)
            if row["used_at"] is not None:
                # reuse of a rotated token: assume theft, end the whole session
                cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE id = %s AND revoked_at IS NULL", (row["sid"],))
                self._audit(cur, "session.refresh_reuse", str(row["user_id"]), "denied")
                reused = True
            elif row["revoked_at"] or row["dev_revoked"] or row["status"] != "active":
                raise AuthError("session_ended", 401, "Please sign in again.")
            elif row["expired"] or row["idle"]:
                # past the idle window or the absolute limit: end it for good (commit, then refuse)
                cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE id = %s AND revoked_at IS NULL", (row["sid"],))
                cur.execute("UPDATE mb_auth.refresh_tokens SET used_at = now() WHERE id = %s", (row["id"],))
                self._audit(cur, "session.expire", str(row["user_id"]), "denied", {"reason": "absolute" if row["expired"] else "idle"})
                ended = AuthError("session_expired", 401, "You were signed out after a while without activity. Please sign in again.")
            else:
                cur.execute("UPDATE mb_auth.refresh_tokens SET used_at = now() WHERE id = %s", (row["id"],))
                return self._issue(cur, str(row["sid"]), str(row["user_id"]), row["aal"])
        if reused:
            raise AuthError("refresh_reused", 401, "Please sign in again.")
        if ended:
            raise ended
        raise AuthError("invalid_refresh", 401)

    def authenticate(self, access_token: str) -> Principal:
        try:
            c = tokens.verify(access_token, self.s.jwt_secret, env=self.s.env)
        except tokens.TokenError as e:
            raise AuthError("unauthenticated", 401, str(e)) from e
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT s.revoked_at, s.expires_at, s.aal, s.mfa_at, s.reauth_at, s.auth_at, s.auth_method, d.revoked_at AS dev_revoked, u.email, u.status"
                " FROM mb_auth.sessions s JOIN mb.users u ON u.id = s.user_id LEFT JOIN mb.user_devices d ON d.id = s.device_id WHERE s.id = %s AND s.user_id = %s",
                (c["sid"], c["sub"]),
            )
            s = cur.fetchone()
        if not s or s["revoked_at"] or s["dev_revoked"] or s["expires_at"].timestamp() <= time.time() or s["status"] != "active":
            raise AuthError("unauthenticated", 401, "session ended")
        aal = "aal2" if (c["aal"] == "aal2" and s["aal"] == "aal2") else "aal1"
        return Principal(
            c["sub"],
            c["sid"],
            aal,
            s["mfa_at"].timestamp() if s["mfa_at"] else None,
            s["email"] or "",
            s["reauth_at"].timestamp() if s["reauth_at"] else None,
            auth_at=s["auth_at"].timestamp() if s["auth_at"] else None,
            auth_method=s["auth_method"] or "",
        )

    # -- TOTP MFA --
    def mfa_enrol(self, p: Principal) -> dict:
        with tx("mb_auth") as cur:
            cur.execute("SELECT confirmed_at FROM mb_auth.totp_factors WHERE user_id = %s", (p.user_id,))
            f = cur.fetchone()
            if f and f["confirmed_at"]:
                raise AuthError("mfa_already_enrolled", 409)
            secret = totp.new_secret()
            cur.execute(
                "INSERT INTO mb_auth.totp_factors (user_id, secret_enc, secret_b32) VALUES (%s, %s, NULL)"
                " ON CONFLICT (user_id) DO UPDATE SET secret_enc = EXCLUDED.secret_enc, secret_b32 = NULL",
                (p.user_id, secretbox.seal(self.s, secret, p.user_id)),
            )
        return {"secret": secret, "otpauth_uri": totp.otpauth_uri(secret, p.email)}

    def mfa_verify(self, p: Principal, code: str) -> dict:
        with tx("mb_auth") as cur:
            self._limit(cur, "totp_user", p.user_id)
            cur.execute("SELECT * FROM mb_auth.totp_factors WHERE user_id = %s FOR UPDATE", (p.user_id,))
            f = cur.fetchone()
            secret = (secretbox.open_(self.s, f["secret_enc"], p.user_id) if f["secret_enc"] else f["secret_b32"]) if f else None
            step = totp.match(secret, code.strip(), f["last_used_step"]) if f else None
            if step is None:
                self._totp_failed(cur, p.user_id)
                self._audit(cur, "mfa.verify", p.user_id, "denied")
            else:
                cur.execute(
                    "UPDATE mb_auth.totp_factors SET last_used_step = %s, confirmed_at = coalesce(confirmed_at, now()), secret_enc = %s, secret_b32 = NULL WHERE user_id = %s",
                    (step, secretbox.seal(self.s, secret, p.user_id), p.user_id),
                )
                cur.execute("UPDATE mb.users SET mfa_enrolled = true WHERE id = %s", (p.user_id,))
                self._audit(cur, "mfa.verify", p.user_id)
                return self._elevate(cur, p.session_id, p.user_id)
        raise AuthError("mfa_invalid", 400, "That code is not right.")

    # -- confirm it is you again, before an irreversible action (M9 WP-D) --
    def reauth_start(self, p: Principal, ip: str) -> dict:
        """With an authenticator set up (every review account, every staff account) the person types its
        code; otherwise a new one-time code goes to the account's own email address."""
        with tx("mb_auth") as cur:
            cur.execute("SELECT confirmed_at FROM mb_auth.totp_factors WHERE user_id = %s", (p.user_id,))
            f = cur.fetchone()
            staff = self._mfa_state(cur, p.user_id) != "not_required"
            cur.execute("SELECT count(*) AS n FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL", (p.user_id,))
            has_passkey = cur.fetchone()["n"] > 0
        if f and f["confirmed_at"]:
            return {"method": "authenticator"}
        if staff:
            # M10 (FR-18): an email code never counts as a staff second factor, so a staff account without an
            # authenticator confirms with its passkey (POST /auth/passkeys/reauth/...) or not at all.
            if has_passkey:
                return {"method": "passkey"}
            raise AuthError("reauth_unavailable", 409, "Please set up your authenticator or passkey first.")
        if self.s.env == "review" or not p.email:
            raise AuthError("reauth_unavailable", 409, "Please set up your authenticator first.")
        return {"method": "email_code", **self.start_otp(p.email, ip)}

    def reauth_verify(self, p: Principal, challenge_id: str, code: str, ip: str) -> dict:
        with tx("mb_auth") as cur:
            cur.execute("SELECT confirmed_at FROM mb_auth.totp_factors WHERE user_id = %s", (p.user_id,))
            f = cur.fetchone()
        if f and f["confirmed_at"]:
            with tx("mb_auth") as cur:
                self._limit(cur, "totp_user", p.user_id)
                cur.execute("SELECT * FROM mb_auth.totp_factors WHERE user_id = %s FOR UPDATE", (p.user_id,))
                f = cur.fetchone()
                secret = secretbox.open_(self.s, f["secret_enc"], p.user_id) if f["secret_enc"] else f["secret_b32"]
                step = totp.match(secret, code.strip(), f["last_used_step"])
                if step is not None:
                    cur.execute("UPDATE mb_auth.totp_factors SET last_used_step = %s WHERE user_id = %s", (step, p.user_id))
                    cur.execute("UPDATE mb_auth.sessions SET reauth_at = now(), mfa_at = now() WHERE id = %s", (p.session_id,))
                else:
                    self._totp_failed(cur, p.user_id)
                self._audit(cur, "session.reauth", p.user_id, "success" if step is not None else "denied", {"method": "authenticator"})
            if step is None:
                raise AuthError("code_invalid", 400, "That code is not right.")
            return {"ok": True, "method": "authenticator", "fresh_for_s": self.s.step_up_window_s}
        with tx("mb_auth") as cur:
            if self._mfa_state(cur, p.user_id) != "not_required":  # M10: never an email code for staff
                self._audit(cur, "session.reauth", p.user_id, "denied", {"method": "email_code", "reason": "staff"})
                raise AuthError("reauth_unavailable", 409, "Please set up your authenticator or passkey first.")
        try:
            uuid.UUID(challenge_id)
        except ValueError as e:
            raise AuthError("code_invalid", 400, "That code is not right.") from e
        bad: AuthError | None = None
        with tx("mb_auth") as cur:
            self._limit(cur, "otp_verify_ip", ip)
            cur.execute("SELECT * FROM mb_auth.otp_challenges WHERE id = %s FOR UPDATE", (challenge_id,))
            ch = cur.fetchone()
            if not ch or ch["consumed_at"] is not None or str(ch["email"]).lower() != p.email.lower():
                bad = AuthError("code_invalid", 400, "That code is not right.")
            elif ch["attempts"] >= self.s.otp_max_attempts:
                bad = AuthError("code_locked", 400, "Too many wrong tries. Please ask for a new code.")
            elif ch["expires_at"].timestamp() <= time.time():
                bad = AuthError("code_expired", 400, "This code has expired. Please ask for a new code.")
            elif not hmac.compare_digest(_hash_code(code.strip(), bytes(ch["salt"])), bytes(ch["code_hash"])):
                cur.execute("UPDATE mb_auth.otp_challenges SET attempts = attempts + 1 WHERE id = %s", (challenge_id,))
                bad = AuthError("code_invalid", 400, "That code is not right.")
            else:
                cur.execute("UPDATE mb_auth.otp_challenges SET consumed_at = now() WHERE id = %s", (challenge_id,))
                cur.execute("UPDATE mb_auth.sessions SET reauth_at = now() WHERE id = %s", (p.session_id,))
            self._audit(cur, "session.reauth", p.user_id, "denied" if bad else "success", {"method": "email_code"})
        if bad:
            raise bad
        return {"ok": True, "method": "email_code", "fresh_for_s": self.s.step_up_window_s}

    # -- sessions and devices --
    def logout(self, p: Principal) -> None:
        with tx("mb_auth") as cur:
            cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE id = %s", (p.session_id,))
            self._audit(cur, "session.end", p.user_id)

    def logout_refresh(self, refresh_token: str) -> bool:
        """M9 DEC-7: sign out with the refresh cookie alone (the access token may have expired, or the
        page was reloaded). Ends the session that token belongs to, used or not."""
        with tx("mb_auth") as cur:
            cur.execute(
                "UPDATE mb_auth.sessions s SET revoked_at = coalesce(s.revoked_at, now()) FROM mb_auth.refresh_tokens t"
                " WHERE t.session_id = s.id AND t.token_hash = %s RETURNING s.user_id",
                (tokens.hash_refresh(refresh_token),),
            )
            row = cur.fetchone()
            if not row:
                return False
            self._audit(cur, "session.end", str(row["user_id"]), details={"via": "cookie"})
            return True

    def revoke_other_sessions(self, p: Principal) -> int:
        """M9 DEC-7: end every other session of this person (and sign out their devices); this one stays."""
        with tx("mb_auth") as cur:
            cur.execute(
                "UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id = %s AND id <> %s AND revoked_at IS NULL RETURNING device_id",
                (p.user_id, p.session_id),
            )
            rows = cur.fetchall()
            devices = [r["device_id"] for r in rows if r["device_id"]]
            cur.execute("SELECT device_id FROM mb_auth.sessions WHERE id = %s", (p.session_id,))
            mine = cur.fetchone()["device_id"]
            others = [d for d in devices if d != mine]
            if others:
                cur.execute("UPDATE mb.user_devices SET revoked_at = now() WHERE user_id = %s AND id = ANY(%s) AND revoked_at IS NULL", (p.user_id, others))
            self._audit(cur, "session.revoke_others", p.user_id, details={"sessions": len(rows)})
            return len(rows)

    def devices(self, p: Principal) -> list[dict]:
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT d.id, d.label, d.first_seen_at, d.last_seen_at, d.revoked_at, (s.id = %s) AS current FROM mb.user_devices d"
                " LEFT JOIN mb_auth.sessions s ON s.device_id = d.id WHERE d.user_id = %s ORDER BY d.first_seen_at DESC",
                (p.session_id, p.user_id),
            )
            return [{**r, "id": str(r["id"]), "current": bool(r["current"])} for r in cur.fetchall()]

    def revoke_device(self, p: Principal, device_id: str) -> None:
        with tx("mb_auth") as cur:
            cur.execute("UPDATE mb.user_devices SET revoked_at = now() WHERE id = %s AND user_id = %s AND revoked_at IS NULL RETURNING id", (device_id, p.user_id))
            if not cur.fetchone():
                raise AuthError("not_found", 404)
            cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE device_id = %s AND revoked_at IS NULL", (device_id,))
            self._audit(cur, "device.revoke", p.user_id, details={"device": device_id})

    def user_id_for_email(self, email: str) -> str | None:
        with tx("mb_auth") as cur:
            cur.execute("SELECT id FROM mb.users WHERE email = %s AND status = 'active'", (email.strip().lower(),))
            r = cur.fetchone()
            return str(r["id"]) if r else None


class SupabaseAuthProvider:
    """MVP adapter (architecture.md 4.1): verify Supabase JWTs with the project JWKS and map
    auth.uid() to users.idp_subject. Not activated in M1: no project, no keys, $0 rule."""

    name = "supabase"

    def __init__(self, settings: SaasSettings):
        raise RuntimeError("Supabase Auth adapter is not activated in M1 (stub only)")


def make_provider(settings: SaasSettings, mailbox: MockMailbox | None = None, clearance=None) -> AuthProvider:
    if settings.auth_provider == "local":
        return LocalDevAuthProvider(settings, mailbox, clearance)
    if settings.auth_provider == "supabase":
        return SupabaseAuthProvider(settings)
    raise RuntimeError(f"unknown auth provider {settings.auth_provider!r} (fails closed)")
