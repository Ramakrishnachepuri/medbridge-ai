"""M10 Phase 3 accounts: email registration and verification, password sign-in with risk-based second
step, forgot password and lost-authenticator recovery, email change, staff reset through an admin,
Continue with Google and passkeys. Every route here is behind a flag (flags.py), OFF by default; with
the flags off they answer 404 and the M9 API (and the review sign-in) is exactly as before.

Sign-in policy (eval 8.1, FR-17/18/20):

* Patients and family: email + password, Google, or a passkey. A second step only when a risk signal
  needs it: a browser this account has not finished a strong sign-in on (new_device), several wrong
  passwords just now (recent_failures), a recent reset or an open recovery. The second step is a
  passkey, an authenticator code, or an email code, in that order of preference.
* Doctors, clinic admins, platform admins (any role with requires_mfa): a strong second factor at EVERY
  sign-in, an authenticator code or a passkey with user verification. An email code never counts, by
  design and by a CHECK constraint on mb_auth.login_flows. Google never replaces it. A staff account with
  no factor yet gets an aal1 session that can only enrol one (as in M1-M9).
* Roles never come from Google or from registration: a new account is a patient on the platform tenant
  with no health records.

Neutral answers (no account enumeration): registration start, forgot password and password sign-in give
the same answer and do the same hashing work for known and unknown addresses; rate limits are checked
before any lookup. Codes and links are single use, scrypt/SHA-256 hashed, 10 minutes (links 15), and a
new request replaces the old one. A link works only together with the flow id the requesting browser
holds (a forwarded link alone is useless); the code works the same way.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
import os
import re
import secrets
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

import psycopg
from fastapi import BackgroundTasks, Depends, FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from . import client_ip, cookies, secretbox, stepup, totp
from . import open_pilot as op
from .auth import PLATFORM_TENANT, AuthError, Principal, _hash_code, _ip_hash
from .db import DbContext, tx
from .flags import Flags
from .links import WORKSPACE_PAGES, page_for_roles
from .mailer import CHANGES, CHANGES_L, EmailUnavailable, Mailer, localized
from .review import hash_password, needs_rehash, password_ok
from .settings import SaasSettings

log = logging.getLogger("medbridge.saas.accounts")

DEVICE_COOKIE = "mb_device"
GOOGLE_BIND_COOKIE = "mb_gbind"
GOOGLE_OIDC_COOKIE = "mb_goidc"
DEVICE_MAX_AGE = 180 * 24 * 3600
CODE_TTL = 600
LINK_TTL = 900
FLOW_TTL = 600
MAX_ATTEMPTS = 5
STAFF_RESET_HOURS = 24
INVITE_DAYS = 7
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
# account kinds made with no membership at all: a staff invitation (the clinic's member invitation gives the role)
# and an M13 Google-first applicant (only a platform admin's approval gives a role)
ROLELESS = ("staff", "applicant")
COMMON = {"password123", "1234567890", "qwertyuiop", "medbridge123", "iloveyou12", "password12", "123456789a", "abcdefghij"}
TERMS_VERSION = "2026-12-m10-draft"  # the Terms and Privacy notice shown at account creation (pending legal review)
PATIENT_CLOSED = "MedBridge is not open for new patient or family accounts yet. Clinic staff can join with an invitation from MedBridge."
INVITE_KINDS = ("staff", "patient")
# Pilot email code sign-in (SAAS_FLAG_EMAIL_CODE_SIGNIN): a new code no sooner than this after the last one
CODE_RESEND_S = 60
CODES_USED_UP = "Sign-in codes are used up for today. Please try again tomorrow, or use your authenticator app if you have one."
NEUTRAL_LOGIN = {"error": "login_invalid", "message": "That email or password is not right."}


# ---------------------------------------------------------------- request models
class PasswordLogin(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=128)
    device_label: str = Field(default="Browser", max_length=80)


class FlowIn(BaseModel):
    flow_id: str = Field(max_length=64)


class FlowVerify(BaseModel):
    flow_id: str = Field(max_length=64)
    method: str = Field(max_length=20)
    code: str = Field(max_length=12)
    device_label: str = Field(default="Browser", max_length=80)


class RegisterStart(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=128)
    display_name: str = Field(default="", max_length=80)
    invite: str = Field(default="", max_length=100)
    accept_terms: bool = False  # the a-create screen's "I agree to the Terms and Privacy notice"
    # M16 UAT-03: "Apply as a doctor / clinic" with email (signin.html?join=...): the account is made with no role
    intent: str = Field(default="", max_length=10)
    turnstile: str = Field(default="", max_length=2048)  # open pilot: optional Cloudflare Turnstile token


class RegisterResend(BaseModel):
    """P1 (2026-12-28): "Send a new code" on the email sign-up code screen. Bound to the flow that register/start
    gave (which already passed Turnstile); the address is the one the person typed on that same screen."""

    flow_id: str = Field(max_length=64)
    email: str = Field(max_length=254)


class CodeOrLink(BaseModel):
    flow_id: str = Field(max_length=64)
    code: str = Field(default="", max_length=12)
    link: str = Field(default="", max_length=100)
    device_label: str = Field(default="Browser", max_length=80)


Lang = Literal["", "en", "te", "hi"]  # M14: the language of the recovery email (the page's language; "" = English)


class ForgotIn(BaseModel):
    email: str = Field(max_length=254)
    lang: Lang = ""


class ResetIn(BaseModel):
    flow_id: str = Field(max_length=64)
    code: str = Field(default="", max_length=12)
    link: str = Field(default="", max_length=100)
    new_password: str = Field(max_length=128)
    totp_code: str = Field(default="", max_length=8)
    lost_factor: bool = False


class RecoveryIn(BaseModel):
    recovery_id: str = Field(max_length=64)
    code: str = Field(default="", max_length=12)
    lang: Lang = ""


class TokenIn(BaseModel):
    token: str = Field(max_length=100)


class StaffResetComplete(BaseModel):
    token: str = Field(max_length=100)
    new_password: str = Field(max_length=128)


class PasswordChange(BaseModel):
    current_password: str = Field(default="", max_length=128)
    new_password: str = Field(max_length=128)


class EmailChangeStart(BaseModel):
    new_email: str = Field(max_length=254)


class EmailChangeVerify(BaseModel):
    flow_id: str = Field(max_length=64)
    code: str = Field(max_length=12)


class StaffResetIn(BaseModel):
    reason: str = Field(default="", max_length=300)  # checked after the role check (10+ characters)
    identity_checked: bool = False
    # M14: the language of the person's email (en, te, hi). Empty: their account language (mb.users.language).
    lang: Lang = ""


class InviteIn(BaseModel):
    email: str = Field(default="", max_length=254)
    # staff: a clinic admin or doctor (the account gets no patient role; the clinic's member invitation gives
    # the role). patient: a patient or family account (closed on production while real patient onboarding is off).
    kind: str = Field(default="patient", pattern="^(staff|patient)$")


class GoogleIn(BaseModel):
    credential: str = Field(max_length=4096)
    device_label: str = Field(default="Browser", max_length=80)
    invite: str = Field(default="", max_length=100)
    accept_terms: bool = False  # needed only when this creates a new account
    # M13 (SAAS_FLAG_PROFESSIONAL_ONBOARDING): "Apply as a doctor / clinic"; only ever makes a role-less applicant
    intent: Literal["", "doctor", "clinic"] = ""
    turnstile: str = Field(default="", max_length=2048)  # open pilot: optional Cloudflare Turnstile token


class GoogleStartIn(BaseModel):
    device_label: str = Field(default="Browser", max_length=80)
    invite: str = Field(default="", max_length=100)
    accept_terms: bool = False  # needed only when this creates a new account
    intent: Literal["", "doctor", "clinic"] = ""  # M13: kept with the one-time state, never read from Google's return
    turnstile: str = Field(default="", max_length=2048)  # open pilot: optional Cloudflare Turnstile token


class StepUpCodeIn(BaseModel):
    code: str = Field(min_length=6, max_length=12)  # pilot: a step-up code emailed to the account


class GoogleCallbackIn(BaseModel):
    code: str = Field(min_length=1, max_length=2048)
    state: str = Field(min_length=16, max_length=256)


class LinkTicketIn(BaseModel):
    link_ticket: str = Field(max_length=100)


class PasskeyOptionsIn(BaseModel):
    flow_id: str = Field(default="", max_length=64)


class PasskeyVerifyIn(BaseModel):
    challenge_id: str = Field(max_length=64)
    credential: dict
    label: str = Field(default="Passkey", max_length=60)
    device_label: str = Field(default="Browser", max_length=80)


# ---------------------------------------------------------------- small helpers
# Login latency (2026-12-27): a code whose email did not go out is withdrawn (used) and marked send_failed, so a
# Resend may follow at once (code_pace) and nobody waits on an email that never left.
WITHDRAW_FAILED_SQL = (
    "UPDATE mb_auth.email_tokens SET consumed_at = now(), extra = extra || '{\"send_failed\": true}'::jsonb WHERE purpose = 'login' AND flow_id = %s AND consumed_at IS NULL"
)
CODE_SEND_FAILED = "We could not send the code. Please press Resend code to try again."
# P1 (2026-12-28): a pending email sign-up is remembered by one attempts row per code sent (bucket reg_flow:<flow id>,
# no address, nothing secret), so "Send a new code" paces and ends the same way for every address (no enumeration).
REG_FLOW_BUCKET = "reg_flow:"
REG_NEUTRAL = "If this email can be used, we sent a code to it."
REG_FLOW_OLD = "This sign-up took too long. Please start again."


def sha(v: str) -> bytes:
    return hashlib.sha256(("mb-m10:" + v).encode()).digest()


def new_code() -> str:
    return f"{secrets.randbelow(10**6):06d}"


def password_problem(pw: str, email: str) -> str | None:
    """Simple, explainable rules (elderly-friendly: length over symbols). None = acceptable."""
    if len(pw) < 10:
        return "Please use at least 10 characters."
    if len(set(pw)) < 4 or pw.lower() in COMMON:
        return "Please choose a password that is harder to guess."
    local = email.split("@", 1)[0].lower()
    if len(local) >= 4 and local in pw.lower():
        return "Please do not use your email name in the password."
    return None


def mask_email(email: str) -> str:
    """P1 (D6): "r\u2022\u2022\u2022@gmail.com", the first letter and the domain, for the Google code screen."""
    user, _, domain = email.strip().partition("@")
    return f"{user[:1]}\u2022\u2022\u2022@{domain}" if user and domain else ""


def _uuid_or_none(v: str) -> str | None:
    try:
        return str(uuid.UUID(v))
    except (ValueError, TypeError, AttributeError):
        return None


@dataclass
class AccountHooks:
    """What other route modules may use from here (M12: the way in after an approved application)."""

    approved_invite: Callable
    member_invite: Callable | None = None  # M15: admin.py Members, Invite through the Resend sender


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    provider: object
    mailer: Mailer
    context: Callable
    principal: Callable
    step_up: Callable  # app.step_up(c): staff aal2 + authenticator within the window
    audit: Callable


def register(app: FastAPI, h: Helpers) -> AccountHooks:  # noqa: C901 - one place for the M10 account routes
    S, F, P, M = h.s, h.flags, h.provider, h.mailer

    # Signing in to an existing account (F.sign_in) is separate from creating one (F.accounts, the
    # registration flag): on production sign-in is always on while registration stays off. The routes that
    # mail a code or a link (forgot, recovery, email change, staff reset) also need an email sender.
    email_on = F.sign_in and F.email
    # M15: on production a clinic admin's member invitation (admin.py) emails a single-use link through the
    # Resend sender; the invitee creates the account from it even with public registration off.
    staff_links = S.env == "prod" and F.email and not F.accounts

    def ip_of(request: Request) -> str:
        return client_ip.of(request, S)

    def fail(code: str, status: int, message: str) -> AuthError:
        return AuthError(code, status, message)

    turnstile = op.Turnstile()  # open pilot: used only when SAAS_TURNSTILE_SECRET is set
    app.state.turnstile = turnstile  # tests point its transport at a local fake siteverify

    def when(on: bool, deco):
        """Register the route only while its flag is on: with the flag off it does not exist (404)."""
        return deco if on else (lambda fn: fn)

    def gate(on: bool) -> None:
        if not on:
            raise fail("not_found", 404, "not_found")

    def same_site(request: Request) -> None:
        """Defence in depth for the routes that read or set sign-in cookies (device, Google binding, refresh):
        a browser Origin that is not ours is refused (the JSON body already rules out a plain form post)."""
        if not cookies.origin_allowed(S, request, required=False):
            raise fail("origin_not_allowed", 403, "This site may not call the API.")

    def link_for(path: str, token: str, page: str) -> str:
        # The token sits in the URL fragment: never sent to a server, never in a Referer header.
        # page: a SaaS workspace page (WORKSPACE_PAGES) whose sign-in reads the fragment once and clears it. Never
        # the site root: on production the root is the frozen v1.1.1 app, which reads none of these links.
        if page not in WORKSPACE_PAGES:
            raise ValueError("link page")
        return f"{F.app_base_url}/{page}#/{path}?t={token}"

    def home_page(cur, uid: str) -> str:
        """The workspace page an existing account signs in on: doctor.html for a doctor, admin.html for every
        other staff role, family.html for a family member who is not also a patient, else patient.html."""
        cur.execute(
            "SELECT coalesce(array_agg(DISTINCT m.role_code), '{}') AS roles, coalesce(bool_or(r.requires_mfa), false) AS staff"
            " FROM mb.memberships m JOIN mb.roles r ON r.code = m.role_code WHERE m.user_id = %s AND m.status = 'active'",
            (uid,),
        )
        row = cur.fetchone()
        return page_for_roles(row["roles"] or [], bool(row["staff"]))

    def send(to: str, template: str, params: dict, priority: str = "auth") -> bool:
        try:
            M.send(to, template, params, priority)
            return True
        except EmailUnavailable as e:
            log.warning("account email not sent: %s", e.code)
            return False

    def send_registration(to: str, template: str, params: dict) -> None:
        """P1 (D4, 2026-12-28): a sign-up email (the code, or "you already have an account") that did not go out is
        answered as not sent, never as "we sent a code". Both kinds fail the same way, so the answer still never
        tells whether the address has an account. A spent budget keeps its own words."""
        try:
            M.send(to, template, params, "auth")
        except EmailUnavailable as e:
            log.warning("sign-up email not sent: %s", e.code)
            if e.code == "email_budget":
                if F.email_code_signin:
                    raise fail("codes_used_up", 503, CODES_USED_UP) from None
                raise fail("email_busy", 503, "We cannot send email right now. Please try again tomorrow.") from None
            raise fail("code_send_failed", 503, CODE_SEND_FAILED) from None

    def send_code(to: str, params: dict, staff: bool) -> None:
        """Pilot email code sign-in: a sign-in or step-up code. Staff and platform admin codes may use the daily
        reserve (mailer budget); a spent budget answers codes_used_up (EN/TE/HI in the web app)."""
        try:
            M.send(to, "login_code", params, "reserve" if staff else "auth")
        except EmailUnavailable as e:
            log.warning("code email not sent: %s", e.code)
            if e.code == "email_budget":
                raise fail("codes_used_up", 503, CODES_USED_UP) from None
            # Resend failed, refused or timed out: the budget was given back (mailer), the code is withdrawn and the
            # failure audited by the caller; the person is told and may press Resend code at once
            raise fail("code_send_failed", 503, CODE_SEND_FAILED) from None

    def code_pace(cur, email: str, flow: str) -> int | None:
        """Pilot email codes: a new code for this flow no sooner than 60 seconds after the last one, and at most 3
        codes per address per 15 minutes (login_code_email), on top of flow_code_send and the per-IP limits.
        Login latency (2026-12-27): a second request while the code sent under 60 seconds ago is still good (not
        used, not expired, fewer than 5 wrong tries) is idempotent: the seconds until a new code may be asked are
        returned and the caller answers success without a second email (a double press, a retried request). A
        code whose send failed is marked used at once, so Resend works straight away after a failed send. Any other
        request inside the 60 seconds (the last code was locked by wrong tries) is still refused (code_wait)."""
        cur.execute(
            "SELECT extract(epoch FROM now() - created_at) AS age, (consumed_at IS NULL AND attempts < %s AND expires_at > now()) AS good"
            " FROM mb_auth.email_tokens WHERE purpose = 'login' AND flow_id = %s ORDER BY created_at DESC LIMIT 1",
            (MAX_ATTEMPTS, flow),
        )
        last = cur.fetchone()
        if last is not None and float(last["age"]) < CODE_RESEND_S:
            if last["good"]:
                return max(1, int(CODE_RESEND_S - float(last["age"]) + 0.999))
            if not _send_failed(cur, flow):
                raise fail("code_wait", 429, "Please wait a minute before asking for a new code.")
        P._limit(cur, "login_code_email", email)
        return None

    def _send_failed(cur, flow: str) -> bool:
        """The newest code of this flow was withdrawn because its email could not be sent (extra.send_failed)."""
        cur.execute(
            "SELECT coalesce((extra->>'send_failed') = 'true', false) AS f FROM mb_auth.email_tokens WHERE purpose = 'login' AND flow_id = %s ORDER BY created_at DESC LIMIT 1",
            (flow,),
        )
        r = cur.fetchone()
        return bool(r and r["f"])

    def notify(uid: str, what: str, lang: str = "") -> None:
        """Change notice to the account's own address (best effort, never blocks the change)."""
        if not M.enabled:
            return
        with tx("mb_auth") as cur:
            cur.execute("SELECT email FROM mb.users WHERE id = %s AND status = 'active'", (uid,))
            r = cur.fetchone()
        if r and r["email"] and M.accepts(str(r["email"])):
            text = CHANGES_L[lang][what] if lang in CHANGES_L else CHANGES[what]
            send(str(r["email"]), localized("account_changed", lang), {"what": text})

    # -------------------------------------------------- account facts
    def is_staff(cur, uid: str) -> bool:
        cur.execute(
            "SELECT coalesce(bool_or(r.requires_mfa), false) AS staff FROM mb.memberships m JOIN mb.roles r ON r.code = m.role_code WHERE m.user_id = %s AND m.status = 'active'",
            (uid,),
        )
        return bool(cur.fetchone()["staff"])

    def recovery_kind(cur, uid: str) -> str:
        """M14: who helps a person who may not reset their own sign-in by email (every requires_mfa role):
        platform_admin (another platform admin, else the owner's break-glass), clinic_admin (another admin of
        the clinic or organisation, else the MedBridge team), platform_team (an auditor or support account on
        the platform tenant: a platform admin) and staff (their clinic admin). "self" = may reset by email."""
        cur.execute(
            "SELECT coalesce(bool_or(m.role_code = 'platform_admin'), false) AS padmin, coalesce(bool_or(m.role_code = 'tenant_admin'), false) AS tadmin,"
            " coalesce(bool_or(r.requires_mfa AND m.tenant_id = %s), false) AS team, coalesce(bool_or(r.requires_mfa), false) AS staff"
            " FROM mb.memberships m JOIN mb.roles r ON r.code = m.role_code WHERE m.user_id = %s AND m.status = 'active'",
            (PLATFORM_TENANT, uid),
        )
        k = cur.fetchone()
        if k["padmin"]:
            return "platform_admin"
        if k["tadmin"]:
            return "clinic_admin"
        if k["team"]:
            return "platform_team"
        return "staff" if k["staff"] else "self"

    def has_google(cur, uid: str) -> bool:
        cur.execute("SELECT 1 FROM mb_auth.google_identities WHERE user_id = %s LIMIT 1", (uid,))
        return cur.fetchone() is not None

    def last_lang(cur, uid: str) -> str:
        """The language of this account's latest reset request (kept in the token's extra), for later emails."""
        cur.execute("SELECT extra->>'lang' AS l FROM mb_auth.email_tokens WHERE purpose = 'reset' AND user_id = %s ORDER BY created_at DESC LIMIT 1", (uid,))
        r = cur.fetchone()
        return r["l"] if r and r["l"] in ("te", "hi") else ""

    def factors(cur, uid: str) -> dict:
        cur.execute("SELECT confirmed_at IS NOT NULL AS ok FROM mb_auth.totp_factors WHERE user_id = %s", (uid,))
        t = cur.fetchone()
        cur.execute("SELECT count(*) AS n FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL", (uid,))
        return {"totp": bool(t and t["ok"]), "passkey": cur.fetchone()["n"] > 0}

    def strong_methods(f: dict) -> list[str]:
        out = []
        if f["passkey"] and F.passkeys:
            out.append("passkey")
        if f["totp"]:
            out.append("totp")
        return out

    def risk(cur, uid: str, device_token: str) -> list[str]:
        reasons = []
        cur.execute(
            "SELECT 1 FROM mb_auth.known_devices WHERE user_id = %s AND token_hash = %s AND revoked_at IS NULL",
            (uid, sha(device_token) if device_token else b"\0"),
        )
        if not cur.fetchone():
            reasons.append("new_device")
        cur.execute(
            "SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s AND created_at > now() - interval '15 minutes'",
            ("pw_fail:" + hashlib.sha256(uid.encode()).hexdigest()[:24],),
        )
        if cur.fetchone()["n"] >= 3:
            reasons.append("recent_failures")
        cur.execute("SELECT 1 FROM mb_auth.passwords WHERE user_id = %s AND set_reason IN ('reset','recovery') AND set_at > now() - interval '24 hours'", (uid,))
        if cur.fetchone():
            reasons.append("recent_reset")
        cur.execute("SELECT 1 FROM mb_auth.recoveries WHERE user_id = %s AND cancelled_at IS NULL AND completed_at IS NULL", (uid,))
        if cur.fetchone():
            reasons.append("recovery_open")
        return reasons

    # -------------------------------------------------- sessions
    def session(uid: str, label: str, ip: str, aal: str, method: str, remember: bool, request: Request, status: int = 200) -> JSONResponse:
        with tx("mb_auth") as cur:
            cur.execute(
                "INSERT INTO mb.user_devices (tenant_id, user_id, label, ua_family, ip_hash) VALUES (%s, %s, %s, %s, %s) RETURNING id",
                (PLATFORM_TENANT, uid, (label or "Browser")[:80], (label or "")[:40], _ip_hash(ip)),
            )
            device_id = cur.fetchone()["id"]
            cur.execute(
                "INSERT INTO mb_auth.sessions (user_id, device_id, env, expires_at, aal, mfa_at, auth_at, auth_method)"
                " VALUES (%s, %s, %s, now() + make_interval(secs => %s), %s, CASE WHEN %s THEN now() END, now(), %s) RETURNING id",
                (uid, device_id, S.env, S.session_max_s, aal, aal == "aal2", method),
            )
            sid = str(cur.fetchone()["id"])
            P._audit(cur, "session.start", uid, details={"device": str(device_id), "method": method})
            out = P._issue(cur, sid, uid, aal)
            token = ""
            if remember:
                token = secrets.token_urlsafe(32)
                cur.execute("INSERT INTO mb_auth.known_devices (user_id, token_hash) VALUES (%s, %s)", (uid, sha(token)))
            else:
                dt = request.cookies.get(DEVICE_COOKIE, "")
                if dt:
                    cur.execute("UPDATE mb_auth.known_devices SET last_seen_at = now() WHERE user_id = %s AND token_hash = %s", (uid, sha(dt)))
        # login latency (2026-12-27): the answer carries what GET /me would say, so the web app skips that call
        me_for = getattr(app.state, "me_for_tokens", None)
        me_now = me_for(out) if me_for else None
        resp = cookies.token_response(S, {**out, "me": me_now} if me_now is not None else out, status)
        if token:
            resp.set_cookie(DEVICE_COOKIE, token, max_age=DEVICE_MAX_AGE, path=cookies.REFRESH_PATH, secure=True, httponly=True, samesite=S.cookie_samesite)
            cookies._mark_partitioned(S, resp)
        return resp

    def after_first_factor(uid: str, first: str, label: str, ip: str, request: Request) -> JSONResponse:
        """Password or Google passed: a session now, or the second step the policy asks for."""
        with tx("mb_auth") as cur:
            staff = is_staff(cur, uid)
            f = factors(cur, uid)
            if F.email_code_signin:
                # pilot: every sign-in, every workspace, a code emailed to the account; an authenticator or a
                # passkey works instead (optional, never forced, also for staff)
                methods, reasons = strong_methods(f) + (["email_code"] if M.enabled else []), ["email_code_signin"]
                # login_flows.staff means "the staff policy (authenticator or passkey only) applies to this flow";
                # its check constraint (0029: no email code on a staff-policy flow) stays as it is. In this owner-
                # approved pilot mode the staff policy is replaced by the email code, so the flow is not marked
                # staff-policy; whether the person is staff is read again when a code is sent (the email reserve).
                staff = False
            elif staff:
                methods, reasons = strong_methods(f), ["staff_mfa"]
            else:
                reasons = risk(cur, uid, request.cookies.get(DEVICE_COOKIE, ""))
                methods = strong_methods(f) + (["email_code"] if reasons and M.enabled else [])
            if staff and not methods and not F.email_code_signin:  # no factor yet: an aal1 session that can only enrol one (mfa: enrol_required)
                flow = None
            elif reasons:
                if not methods:
                    raise fail("second_step_unavailable", 503, "We cannot check it is you right now. Please try again later.")
                cur.execute(
                    "INSERT INTO mb_auth.login_flows (user_id, first_factor, reasons, methods, staff, device_label, expires_at)"
                    " VALUES (%s, %s, %s, %s, %s, %s, now() + make_interval(secs => %s)) RETURNING id",
                    (uid, first, reasons, methods, staff, (label or "Browser")[:80], FLOW_TTL),
                )
                flow = str(cur.fetchone()["id"])
                P._audit(cur, "login.second_step", uid, details={"first": first, "reasons": reasons, "methods": methods})
            else:
                flow = None
        if flow:
            step = {"step": "verify", "flow_id": flow, "methods": methods, "reasons": reasons, "expires_in": FLOW_TTL}
            if first == "google" and "email_code" in methods:
                # P1 (D6): which inbox the code goes to (the Google account the person just chose), masked
                with tx("mb_auth") as cur:
                    cur.execute("SELECT email FROM mb.users WHERE id = %s", (uid,))
                    row = cur.fetchone()
                if row and mask_email(str(row["email"])):
                    step["email_hint"] = mask_email(str(row["email"]))
            return JSONResponse(step)
        return session(uid, label, ip, "aal1", first, False, request)

    def open_flow(cur, flow_id: str) -> dict:
        fid = _uuid_or_none(flow_id)
        cur.execute("SELECT * FROM mb_auth.login_flows WHERE id = %s FOR UPDATE", (fid,))
        fl = cur.fetchone() if fid else None
        if not fl or fl["consumed_at"] is not None or fl["expires_at"].timestamp() <= time.time():
            raise fail("flow_invalid", 400, "Please sign in again.")
        if fl["attempts"] >= MAX_ATTEMPTS:
            raise fail("code_locked", 400, "Too many wrong tries. Please sign in again.")
        return fl

    # -------------------------------------------------- email codes and links
    def issue_token(cur, purpose: str, email: str, uid: str | None, flow: str | None, with_link: bool, ttl: int, pending: bytes | None = None, extra: dict | None = None):
        import json

        code = new_code()
        salt = secrets.token_bytes(16)
        link = secrets.token_urlsafe(24) if with_link else ""
        cur.execute(
            "UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE purpose = %s AND email = %s AND consumed_at IS NULL AND (%s::uuid IS NULL OR user_id = %s::uuid OR user_id IS NULL)",
            (purpose, email, uid, uid),
        )
        cur.execute(
            "INSERT INTO mb_auth.email_tokens (purpose, email, user_id, flow_id, code_hash, salt, link_hash, pending_hash, extra, expires_at)"
            " VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s::jsonb, now() + make_interval(secs => %s)) RETURNING id",
            (purpose, email, uid, flow, _hash_code(code, salt), salt, sha(link) if link else None, pending, json.dumps(extra or {}), ttl),
        )
        return code, link

    def check_token(cur, purpose: str, flow: str | None, code: str, link: str, ip: str) -> dict:
        """The token for this flow; the code (or link) must match. Wrong tries are counted and kept."""
        P._limit(cur, "code_verify_ip", ip)
        fid = _uuid_or_none(flow or "")
        if not fid:
            raise fail("code_invalid", 400, "That code is not right.")
        cur.execute(
            "SELECT * FROM mb_auth.email_tokens WHERE purpose = %s AND flow_id = %s AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
            (purpose, fid),
        )
        t = cur.fetchone()
        if not t:
            raise fail("code_invalid", 400, "That code is not right.")
        if t["attempts"] >= MAX_ATTEMPTS:
            raise fail("code_locked", 400, "Too many wrong tries. Please ask for a new code.")
        limit = LINK_TTL if link else CODE_TTL
        if t["expires_at"].timestamp() <= time.time() or t["created_at"].timestamp() + limit <= time.time():
            raise fail("code_expired", 400, "This code has expired. Please ask for a new code.")
        ok = False
        if link and t["link_hash"]:
            ok = hmac.compare_digest(sha(link.strip()), bytes(t["link_hash"]))
        elif code and t["code_hash"]:
            ok = hmac.compare_digest(_hash_code(code.strip(), bytes(t["salt"])), bytes(t["code_hash"]))
        if not ok:
            cur.execute("UPDATE mb_auth.email_tokens SET attempts = attempts + 1 WHERE id = %s", (t["id"],))
            raise fail("code_invalid", 400, "That code is not right.")
        cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE id = %s", (t["id"],))
        return t

    def set_password(cur, uid: str, pw_hash: bytes, reason: str) -> None:
        cur.execute(
            "INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, %s)"
            " ON CONFLICT (user_id) DO UPDATE SET hash = EXCLUDED.hash, set_reason = EXCLUDED.set_reason, set_at = now()",
            (uid, pw_hash, reason),
        )

    def end_everything(cur, uid: str, keep_session: str | None = None) -> None:
        """Every session and known browser of the account ends (after a reset or a recovery)."""
        cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL AND id IS DISTINCT FROM %s", (uid, keep_session))
        cur.execute("UPDATE mb_auth.known_devices SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (uid,))
        cur.execute("UPDATE mb_auth.login_flows SET consumed_at = now() WHERE user_id = %s AND consumed_at IS NULL", (uid,))

    def patients_closed() -> AuthError:
        return fail("patient_onboarding_closed", 403, PATIENT_CLOSED)

    def kind_of(extra: dict | None) -> str:
        k = (extra or {}).get("kind", "patient")
        return k if k in INVITE_KINDS or k == "applicant" else "patient"  # M16: "applicant" only from register_start

    def open_refused(code: str, details: dict) -> AuthError:
        """Open pilot refusals (limits, end date, Turnstile): audited, clear words in the web app (EN/TE/HI)."""
        with tx("mb_auth") as cur:
            P._audit(cur, "pilot.open_signup", None, "denied", {"reason": code, **details})
        return fail(code, 429 if code in ("open_pilot_full", "open_pilot_today_full") else 403, op.TEXT[code])

    def pilot_closed_check(email: str, kind: str, invite: str) -> None:
        """Open pilot flag on but the pilot has ended (SAAS_PILOT_UNTIL passed while running): a clear answer."""
        if S.env == "prod" and F.open_pilot and not F.pilot_open and kind in ("patient", "applicant") and not invite.strip():
            raise open_refused("open_pilot_closed", {"kind": kind})

    def turnstile_check(token: str, ip: str, kind: str) -> None:
        """Optional Cloudflare Turnstile (SAAS_TURNSTILE_SECRET set): the step that can start an open sign-up."""
        if not (F.turnstile and F.open_pilot_on):
            return
        if not turnstile.verify(os.environ.get("SAAS_TURNSTILE_SECRET", "").strip(), token, ip):
            raise open_refused("turnstile_failed", {"kind": kind})

    def create_patient_account(email: str, display: str, pw_hash: bytes | None, google: dict | None, kind: str = "patient", ip: str = "") -> str:
        open_up = F.open_signup(email, kind)
        if open_up:
            # open pilot: a per-IP limit on new open accounts (on top of google_ip and reg_start_ip), audited
            with tx("mb_auth") as cur:
                try:
                    P._limit(cur, "open_pilot_ip", ip or "unknown")
                except AuthError:
                    P._audit(cur, "pilot.open_signup", None, "denied", {"reason": "ip_limit", "kind": kind})
                    raise
        if kind not in ROLELESS and not F.patient_signup_allows(email):  # last line of defence for every creation path
            with tx("mb_auth") as cur:
                P._audit(cur, "user.register", None, "denied", {"reason": "patient_onboarding_closed"})
            raise patients_closed()
        if S.env == "prod" and F.invite_pilot and not F.pilot_allows(email) and not open_up:
            # M15: while the invite-only pilot is on, every new production account (patient, family, applicant,
            # invited staff) must be on the pilot list; after its end date no new account is made at all
            with tx("mb_auth") as cur:
                P._audit(cur, "user.register", None, "denied", {"reason": "pilot_closed", "kind": kind})
            raise fail("registration_closed", 403, "Creating a new account is not open right now.")
        try:
            return _create_patient_account(email, display, pw_hash, google, kind, open_up)
        except psycopg.errors.UniqueViolation:  # the address (or Google account) was taken a moment ago
            raise fail("code_invalid", 400, "That code is not right.") from None

    def _create_patient_account(email: str, display: str, pw_hash: bytes | None, google: dict | None, kind: str = "patient", open_up: bool = False) -> str:
        uid = str(uuid.uuid4())
        via = "google" if google else "email"
        with tx("mb_auth", DbContext(signup=True)) as cur:
            if open_up:
                # open pilot limits, under one advisory lock held until this transaction ends (fail closed)
                refused, c = op.reserve(cur, F)
                if refused:
                    P._audit(cur, "pilot.open_signup", None, "denied", {"reason": refused, "kind": kind, "via": via, **c})
                    raise fail(refused, 429, op.TEXT[refused])
                if not op.switch_open(cur, S.env):
                    # P4.1: the Platform Admin closed public registration (the environment still allows it)
                    P._audit(cur, "pilot.open_signup", None, "denied", {"reason": "open_pilot_closed", "switch": "off", "kind": kind, "via": via})
                    raise fail("open_pilot_closed", 403, op.TEXT["open_pilot_closed"])
            cur.execute(
                "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, %s, %s, %s)",
                # M14: an account made in the production patient sign-up test window is a test account
                # M15: a pilot account is a real account (not synthetic)
                (
                    uid,
                    f"local:{uid}",
                    email,
                    (display.strip() or email.split("@")[0])[:80],
                    # open pilot: an open sign-up is a real account too (AI stays off: pilot.ai_blocked)
                    S.env != "prod" or (kind not in ROLELESS and not F.patient_accounts and not F.pilot_allows(email) and not open_up),
                ),
            )
            if S.env == "prod" and (F.pilot_allows(email) or open_up):
                # M15: the pilot marker; the pilot notice must be accepted before any workspace opens (pilot.py)
                cur.execute("INSERT INTO mb_auth.pilot_accounts (user_id, kind) VALUES (%s, %s)", (uid, kind))
            if open_up:
                op.mark(cur, uid, via)  # how it joined (open, google or email), for the limits and the admin list
                P._audit(cur, "pilot.open_signup", uid, details={"kind": kind, "via": via})
            # roles never come from registration or Google: a patient on the platform tenant, no records. A staff
            # invitation makes an account with no role at all; the clinic's member invitation gives the role.
            if kind not in ROLELESS:
                cur.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'patient')", (PLATFORM_TENANT, uid))
            if pw_hash:
                set_password(cur, uid, pw_hash, "register")
            if google:
                cur.execute("INSERT INTO mb_auth.google_identities (sub, user_id, email, last_used_at) VALUES (%s, %s, %s, now())", (google["sub"], uid, email))
            P._audit(cur, "user.register", uid, details={"via": via, "terms": TERMS_VERSION, "kind": kind, **({"open_pilot": True} if open_up else {})})
        return uid

    def invite_ok(cur, invite: str, email: str) -> dict | None:
        if not invite:
            return None
        cur.execute(
            "SELECT * FROM mb_auth.email_tokens WHERE purpose = 'invite' AND link_hash = %s AND consumed_at IS NULL AND expires_at > now() FOR UPDATE",
            (sha(invite.strip()),),
        )
        t = cur.fetchone()
        return t if t and str(t["email"]).lower() == email else None

    def valid_email(raw: str) -> str:
        email = raw.strip().lower()
        if not _EMAIL.match(email) or len(email) > 254:
            raise fail("invalid_email", 422, "Please enter a valid email address.")
        if S.env != "prod" and not email.endswith("@example.test"):
            raise fail("synthetic_only", 422, "This test environment accepts only @example.test addresses.")
        return email

    # ================================================== public options (always on; describes the flags)
    @app.get("/api/v2/auth/options")
    def options(request: Request):
        view = F.public_view()
        # CA-1 (WS6): which clinical areas are approved on this server (per account: GET /clinical/approvals)
        ca = getattr(request.app.state, "clinical_approvals", None)
        view["clinical_approval"] = ca.public() if ca is not None else {}
        hook = getattr(request.app.state, "tester_options", None)
        if hook is not None:  # named testers (0071): only in the tester app; the server's view for anyone else
            view = hook(request, view)
        if view.get("open_pilot"):
            # P4.1: the Platform Admin's registration switch (cached 15 s for this page; sign-ups re-read it)
            cached = getattr(request.app.state, "registration_switch_cached", None)
            if cached is None or not cached():
                view.update({"open_pilot": False, "open_pilot_until": None, "turnstile": False})
        return view

    if S.env in ("dev", "test") and F.email_sender == "capture":

        @app.get("/api/v2/dev/email-capture")
        def dev_capture(email: str):
            m = M.latest(email)
            if not m:
                raise fail("not_found", 404, "not_found")
            return {"template": m["template"], "subject": m["subject"], "text": m["text"], "params": m["params"], "note": "Test capture. Test environments only."}

    # ================================================== password sign-in and the second step
    @when(F.sign_in, app.post("/api/v2/auth/password/login"))
    def password_login(body: PasswordLogin, request: Request):
        gate(F.sign_in)
        same_site(request)
        ip = ip_of(request)
        email = body.email.strip().lower()[:254]
        with tx("mb_auth") as cur:
            P._limit(cur, "pw_login_ip", ip)
            P._limit(cur, "pw_login_email", email)
            cur.execute(
                "SELECT u.id, p.hash FROM mb.users u LEFT JOIN mb_auth.passwords p ON p.user_id = u.id WHERE u.email = %s AND u.status = 'active'",
                (email,),
            )
            row = cur.fetchone()
        ok = password_ok(body.password, row["hash"] if row and row["hash"] else None)  # same work for unknown accounts
        if not row or not ok:
            if row:
                with tx("mb_auth") as cur:
                    cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", ("pw_fail:" + hashlib.sha256(str(row["id"]).encode()).hexdigest()[:24],))
                    P._audit(cur, "login.password", str(row["id"]), "denied")
            return JSONResponse(NEUTRAL_LOGIN, 400)
        if needs_rehash(row["hash"]):  # SEC-03: only with SAAS_FLAG_ARGON2_REHASH on, a legacy scrypt hash becomes argon2id
            fresh = hash_password(body.password)
            with tx("mb_auth") as cur:
                cur.execute("UPDATE mb_auth.passwords SET hash = %s WHERE user_id = %s AND hash = %s", (fresh, row["id"], row["hash"]))
        return after_first_factor(str(row["id"]), "password", body.device_label, ip, request)

    @when(F.sign_in or F.google_signin, app.post("/api/v2/auth/login/email-code"))
    def login_email_code(body: FlowIn, request: Request):
        gate(F.sign_in or F.google_signin)
        with tx("mb_auth") as cur:
            fl = open_flow(cur, body.flow_id)
            if (fl["staff"] and not F.email_code_signin) or "email_code" not in fl["methods"]:
                P._audit(cur, "login.email_code", str(fl["user_id"]), "denied", {"reason": "not_allowed"})
                raise fail("method_not_allowed", 403, "Please use your authenticator app or passkey.")
            cur.execute("SELECT email FROM mb.users WHERE id = %s", (fl["user_id"],))
            email = str(cur.fetchone()["email"])
            wait = code_pace(cur, email, str(fl["id"])) if F.email_code_signin else None
            if wait is None:
                P._limit(cur, "flow_code_send", str(fl["id"]))
                code, _ = issue_token(cur, "login", email, str(fl["user_id"]), str(fl["id"]), False, CODE_TTL)
        if wait is not None:  # the code sent under a minute ago is still good: no second email (idempotent)
            return {"ok": True, "expires_in": CODE_TTL, "resend_after": wait, "already_sent": True}
        if F.email_code_signin:
            try:
                with tx("mb_auth") as cur:
                    staff_now = is_staff(cur, str(fl["user_id"]))
                send_code(email, {"code": code, "minutes": CODE_TTL // 60}, staff_now)
            except AuthError as e:
                with tx("mb_auth") as cur:
                    cur.execute(WITHDRAW_FAILED_SQL, (str(fl["id"]),))
                    P._audit(cur, "login.email_code", str(fl["user_id"]), "denied", {"reason": e.code})
                raise
            with tx("mb_auth") as cur:
                P._audit(cur, "login.email_code", str(fl["user_id"]), details={"staff": staff_now})
            return {"ok": True, "expires_in": CODE_TTL, "resend_after": CODE_RESEND_S}
        if not send(email, "login_code", {"code": code, "minutes": CODE_TTL // 60}):
            raise fail("email_busy", 503, "We could not send the code right now. Please try again later or use another way.")
        return {"ok": True, "expires_in": CODE_TTL}

    @when(F.sign_in or F.google_signin, app.post("/api/v2/auth/login/verify"))
    def login_verify(body: FlowVerify, request: Request):
        gate(F.sign_in or F.google_signin)
        same_site(request)
        ip = ip_of(request)
        method = body.method
        with tx("mb_auth") as cur:
            P._limit(cur, "code_verify_ip", ip)
            fl = open_flow(cur, body.flow_id)
            uid = str(fl["user_id"])
            if method not in fl["methods"] or method not in ("totp", "email_code") or (fl["staff"] and method == "email_code" and not F.email_code_signin):
                P._audit(cur, "login.verify", uid, "denied", {"method": method, "reason": "method_not_allowed"})
                raise fail("method_not_allowed", 403, "Please use your authenticator app or passkey.")
            ok = False
            if method == "totp":
                P._limit(cur, "totp_user", uid)
                cur.execute("SELECT * FROM mb_auth.totp_factors WHERE user_id = %s AND confirmed_at IS NOT NULL FOR UPDATE", (uid,))
                f = cur.fetchone()
                secret = (secretbox.open_(S, f["secret_enc"], uid) if f["secret_enc"] else f["secret_b32"]) if f else None
                step = totp.match(secret, body.code.strip(), f["last_used_step"]) if f else None
                if step is not None:
                    cur.execute("UPDATE mb_auth.totp_factors SET last_used_step = %s WHERE user_id = %s", (step, uid))
                    ok = True
                else:
                    P._totp_failed(cur, uid)  # SEC-01: counts toward the 24-hour wrong-code cap
            else:
                cur.execute(
                    "SELECT * FROM mb_auth.email_tokens WHERE purpose = 'login' AND flow_id = %s AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
                    (str(fl["id"]),),
                )
                t = cur.fetchone()
                if t and t["attempts"] < MAX_ATTEMPTS and t["expires_at"].timestamp() > time.time():
                    if hmac.compare_digest(_hash_code(body.code.strip(), bytes(t["salt"])), bytes(t["code_hash"])):
                        cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE id = %s", (t["id"],))
                        ok = True
                    else:
                        cur.execute("UPDATE mb_auth.email_tokens SET attempts = attempts + 1 WHERE id = %s", (t["id"],))
            if not ok:
                cur.execute("UPDATE mb_auth.login_flows SET attempts = attempts + 1 WHERE id = %s", (fl["id"],))
                P._audit(cur, "login.verify", uid, "denied", {"method": method})
                raise fail("code_invalid", 400, "That code is not right.")
            cur.execute("UPDATE mb_auth.login_flows SET consumed_at = now() WHERE id = %s", (fl["id"],))
            first, label = fl["first_factor"], fl["device_label"]
        # pilot email code sign-in: a verified emailed code is the second step (aal2 and mfa_at, as staff need)
        aal = "aal2" if method == "totp" or (method == "email_code" and F.email_code_signin) else "aal1"
        return session(uid, body.device_label or label, ip, aal, f"{first}+{method}", True, request)

    # ================================================== pilot: step-up with an emailed code (EMAIL_CODE_SIGNIN)
    # A sensitive action that answers step_up_required may be confirmed with a code emailed to the account (or the
    # authenticator, as before). The code is a 'login' email token bound to this session (flow_id = session id,
    # extra.stepup); the same rules as the sign-in code. A verified code marks the session fresh (reauth_at, and
    # mfa_at for an aal2 session) for the unchanged 5-minute step-up window.
    def stepup_email_start(p: Principal, ip: str) -> dict:
        if not F.email_code_signin:
            raise fail("not_found", 404, "not_found")
        with tx("mb_auth") as cur:
            P._limit(cur, "otp_start_ip", ip)
            cur.execute("SELECT email FROM mb.users WHERE id = %s AND status = 'active'", (p.user_id,))
            r = cur.fetchone()
            if not r:
                raise fail("reauth_unavailable", 409, "Please sign in again.")
            email = str(r["email"])
            staff = is_staff(cur, p.user_id)
            wait = code_pace(cur, email, p.session_id)
            if wait is None:
                code, _ = issue_token(cur, "login", email, p.user_id, p.session_id, False, CODE_TTL, None, {"stepup": True})
        if wait is not None:  # the step-up code sent under a minute ago is still good: no second email
            return {"method": "email_code", "challenge_id": p.session_id, "expires_in": CODE_TTL, "resend_after": wait, "already_sent": True}
        try:
            send_code(email, {"code": code, "minutes": CODE_TTL // 60}, staff)
        except AuthError as e:
            with tx("mb_auth") as cur:
                cur.execute(WITHDRAW_FAILED_SQL, (p.session_id,))
                P._audit(cur, "session.reauth", p.user_id, "denied", {"method": "email_code", "reason": e.code})
            raise
        return {"method": "email_code", "challenge_id": p.session_id, "expires_in": CODE_TTL, "resend_after": CODE_RESEND_S}

    def stepup_email_verify(p: Principal, code: str, ip: str) -> dict:
        if not F.email_code_signin:
            raise fail("not_found", 404, "not_found")
        with tx("mb_auth") as cur:
            P._limit(cur, "code_verify_ip", ip)
            cur.execute(
                "SELECT * FROM mb_auth.email_tokens WHERE purpose = 'login' AND flow_id = %s AND user_id = %s AND consumed_at IS NULL"
                " AND (extra->>'stepup') = 'true' ORDER BY created_at DESC LIMIT 1 FOR UPDATE",
                (p.session_id, p.user_id),
            )
            t = cur.fetchone()
            ok = False
            if t and t["attempts"] < MAX_ATTEMPTS and t["expires_at"].timestamp() > time.time():
                if hmac.compare_digest(_hash_code(code.strip(), bytes(t["salt"])), bytes(t["code_hash"])):
                    cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE id = %s", (t["id"],))
                    cur.execute("UPDATE mb_auth.sessions SET reauth_at = now(), mfa_at = CASE WHEN aal = 'aal2' THEN now() ELSE mfa_at END WHERE id = %s", (p.session_id,))
                    ok = True
                else:
                    cur.execute("UPDATE mb_auth.email_tokens SET attempts = attempts + 1 WHERE id = %s", (t["id"],))
            P._audit(cur, "session.reauth", p.user_id, "success" if ok else "denied", {"method": "email_code"})
            if not ok:
                if t and t["attempts"] >= MAX_ATTEMPTS:
                    raise fail("code_locked", 400, "Too many wrong tries. Please ask for a new code.")
                raise fail("code_invalid", 400, "That code is not right.")
        return {"ok": True, "method": "email_code", "fresh_for_s": S.step_up_window_s}

    app.state.email_stepup = (stepup_email_start, stepup_email_verify)

    @when(F.email_code_signin, app.post("/api/v2/auth/stepup/email-code"))
    def stepup_email_code(request: Request, p: Principal = Depends(h.principal)):
        same_site(request)
        return stepup_email_start(p, ip_of(request))

    @when(F.email_code_signin, app.post("/api/v2/auth/stepup/email-verify"))
    def stepup_email_check(body: StepUpCodeIn, request: Request, p: Principal = Depends(h.principal)):
        same_site(request)
        return stepup_email_verify(p, body.code, ip_of(request))

    # ================================================== registration (PUBLIC_REGISTRATION invite | public)
    # M16 UAT-03: professional onboarding (doctor and clinic applicants) also creates its account by email
    signup_on = (
        F.accounts or F.patient_signup_test or F.invite_pilot or staff_links or (F.professional_onboarding and email_on)
    )  # M14 test window, M15 pilot and member invitations
    STAFF_INVITE_GONE = "This invitation was already used or has expired."

    @when(signup_on, app.post("/api/v2/auth/register/start", status_code=202))
    def register_start(body: RegisterStart, request: Request):
        # M16 UAT-03 (owner, 2026-12-24): a doctor or clinic applicant who cannot use Google (a Gmail plus address
        # such as name+doctor@gmail.com is never what Google returns) applies with email. Before M16 the email
        # form on signin.html?join=doctor made a PATIENT account; now it makes an account with no role
        # ("applicant", the same as Apply with Google), only while onboarding is open for this address.
        applicant = body.intent in ("doctor", "clinic") and not body.invite.strip()
        # the open pilot has ended (SAAS_PILOT_UNTIL passed): a clear, audited answer instead of a bare 404
        pilot_closed_check(body.email, "applicant" if applicant else "patient", body.invite)
        gate(F.accounts or F.patient_test_open or F.pilot_open or (staff_links and bool(body.invite.strip())) or (applicant and F.onboarding_open and email_on))
        ip = ip_of(request)
        email = valid_email(body.email)
        if not body.accept_terms:
            raise fail("terms_required", 422, "Please agree to the Terms and Privacy notice to create an account.")
        problem = password_problem(body.password, email)
        if problem:
            raise fail("weak_password", 422, problem)
        if M.remaining_today() <= 0:
            if F.email_code_signin:  # pilot email budget: the shared pool is spent for today or this month
                raise fail("codes_used_up", 503, CODES_USED_UP)
            raise fail("email_busy", 503, "We cannot send email right now. Please try again tomorrow.")
        open_kind = "applicant" if applicant else "patient"
        if not body.invite.strip() and F.open_signup(email, open_kind):
            # open pilot: the optional Turnstile check, then no code is emailed while the open pilot is full
            turnstile_check(body.turnstile, ip, open_kind)
            with tx("mb_auth") as cur:
                c = op.counts(cur)
                switch_on = op.switch_open(cur, S.env)
            if not switch_on:  # P4.1: closed by the Platform Admin's switch: no code is emailed
                raise open_refused("open_pilot_closed", {"kind": open_kind, "via": "email", "step": "start", "switch": "off"})
            refused = op.refusal(c, F)
            if refused:
                raise open_refused(refused, {"kind": open_kind, "via": "email", "step": "start", **c})
        pending = hash_password(body.password)  # same work on every path
        flow = str(uuid.uuid4())
        with tx("mb_auth") as cur:
            P._limit(cur, "reg_start_ip", ip)
            P._limit(cur, "reg_start_email", email)
            inv = invite_ok(cur, body.invite, email) if (F.accounts or staff_links) else None
            if F.registration == "invite" and not inv:
                raise fail("invite_required", 403, "Creating an account needs an invitation right now.")
            if staff_links and body.invite.strip() and not (inv and kind_of(inv["extra"]) == "staff"):
                raise fail("invite_required", 403, STAFF_INVITE_GONE)  # M15: only a staff member invitation opens this
            kind = kind_of(inv["extra"]) if inv else ("applicant" if applicant else "patient")
            pilot_quiet = F.pilot_open and not (F.onboarding_allows(email) if kind == "applicant" else F.patient_signup_allows(email))
            if kind == "applicant" and not pilot_quiet and not (F.onboarding_open and F.onboarding_allows(email)):
                # the same answer as Apply with Google outside the window or the allow-list (never says which)
                P._audit(cur, "register.start", None, "denied", {"reason": "onboarding_closed", "applicant": body.intent})
                raise fail("applications_closed", 403, "Online applications are not open for this account right now.")
            if kind not in ("staff", "applicant") and not F.patient_signup_allows(email) and not pilot_quiet:
                P._audit(cur, "register.start", None, "denied", {"reason": "patient_onboarding_closed"})
                raise patients_closed()
            if pilot_quiet or (kind == "staff" and S.env == "prod" and F.invite_pilot and not F.pilot_allows(email)):
                # M15: an address that is not on the pilot list gets the same neutral answer as a listed one and
                # no email (so the answer never tells whether an address is on the list); nothing is stored
                P._audit(cur, "register.start", None, "denied", {"reason": "pilot_not_listed"})
                cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (REG_FLOW_BUCKET + flow,))  # P1: same resend rules
                return {"flow_id": flow, "expires_in": CODE_TTL, "message": REG_NEUTRAL}
            cur.execute("SELECT id FROM mb.users WHERE email = %s", (email,))
            found = cur.fetchone()
            exists = found is not None
            # the confirmation link opens the page this kind of account starts on (no role yet for staff)
            page = home_page(cur, str(found["id"])) if exists else ("admin.html" if kind == "staff" else "patient.html")
            if exists:
                code = link = ""
                # P1: the flow is remembered like a new one (a code no one is told, never usable: register_verify
                # refuses an "exists" token), so Send a new code answers and sends exactly as for a new address
                issue_token(cur, "register", email, None, flow, False, LINK_TTL, pending, {"exists": True})
                P._audit(cur, "register.start", None, details={"existing": True})
            else:
                extra = {"display_name": body.display_name.strip()[:80], "terms": TERMS_VERSION}
                if inv:
                    extra["invite_id"] = str(inv["id"])
                    extra["kind"] = kind
                elif kind == "applicant":
                    extra["kind"] = "applicant"
                code, link = issue_token(cur, "register", email, None, flow, True, LINK_TTL, pending, extra)
                P._audit(cur, "register.start", None, details={"applicant": body.intent} if kind == "applicant" else None)
            cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (REG_FLOW_BUCKET + flow,))
        try:
            if exists:
                send_registration(email, "register_exists", {"link": f"{F.app_base_url}/{page}"})
            else:
                send_registration(email, "register_code", {"code": code, "link": link_for("create/verify", link, page), "minutes": CODE_TTL // 60, "link_minutes": LINK_TTL // 60})
        except AuthError as e:
            # P1 (D4): never "we sent a code" when the email did not go out; the code is withdrawn and the refusal audited
            with tx("mb_auth") as cur:
                withdraw_registration(cur, flow)
                P._audit(cur, "register.start", None, "denied", {"reason": e.code})
            raise
        return {"flow_id": flow, "expires_in": CODE_TTL, "message": REG_NEUTRAL}

    def withdraw_registration(cur, flow: str) -> None:
        cur.execute(
            "UPDATE mb_auth.email_tokens SET consumed_at = now(), extra = extra || '{\"send_failed\": true}'::jsonb WHERE purpose = 'register' AND flow_id = %s AND consumed_at IS NULL",
            (flow,),
        )

    @when(signup_on, app.post("/api/v2/auth/register/resend"))
    def register_resend(body: RegisterResend, request: Request):
        """P1 (D1, 2026-12-28): "Send a new code" on the email sign-up code screen. It used to call register/start
        again, which asks Cloudflare Turnstile again; the widget is gone by then and its token is single use, so
        every resend was refused (turnstile_failed). This route cannot create an account or a new flow: it only
        re-sends for a flow that register/start already started, after its Turnstile check. The rules are those
        of every emailed code: 60 seconds between codes (a second press inside them sends nothing and says so),
        at most 3 codes per address per 15 minutes, 3 per flow per 15 minutes, the register per-address and per-IP
        limits and the email budget; a flow older than 15 minutes must start again. Every flow, whether the
        address is new, already has an account, or (invite pilot) is not on the list, is paced, limited and
        answered the same way, so the answer never tells which; only a new address gets a code."""
        gate(F.accounts or F.patient_test_open or F.pilot_open or staff_links or (F.onboarding_open and email_on))
        same_site(request)
        ip = ip_of(request)
        email = valid_email(body.email)
        fid = _uuid_or_none(body.flow_id)
        if not fid:
            raise fail("flow_invalid", 400, REG_FLOW_OLD)
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT extract(epoch FROM now() - min(created_at)) AS first_age, extract(epoch FROM now() - max(created_at)) AS last_age FROM mb_auth.attempts WHERE bucket = %s",
                (REG_FLOW_BUCKET + fid,),
            )
            ages = cur.fetchone()
            if ages is None or ages["first_age"] is None or float(ages["first_age"]) > LINK_TTL:
                P._audit(cur, "register.resend", None, "denied", {"reason": "flow_invalid"})
                raise fail("flow_invalid", 400, REG_FLOW_OLD)
            if float(ages["last_age"]) < CODE_RESEND_S:  # the code sent under a minute ago: no second email (idempotent)
                return {
                    "ok": True,
                    "expires_in": CODE_TTL,
                    "resend_after": max(1, int(CODE_RESEND_S - float(ages["last_age"]) + 0.999)),
                    "already_sent": True,
                    "message": REG_NEUTRAL,
                }
        if M.remaining_today() <= 0:
            if F.email_code_signin:
                raise fail("codes_used_up", 503, CODES_USED_UP)
            raise fail("email_busy", 503, "We cannot send email right now. Please try again tomorrow.")
        with tx("mb_auth") as cur:
            P._limit(cur, "reg_start_ip", ip)
            P._limit(cur, "reg_start_email", email)
            P._limit(cur, "login_code_email", email)
            P._limit(cur, "flow_code_send", fid)
            cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s) RETURNING id", (REG_FLOW_BUCKET + fid,))
            pace_id = cur.fetchone()["id"]
            cur.execute("SELECT * FROM mb_auth.email_tokens WHERE purpose = 'register' AND flow_id = %s ORDER BY created_at DESC LIMIT 1", (fid,))
            t = cur.fetchone()
            what, params = None, {}
            if t is not None and str(t["email"]).lower() == email:  # never to another address than the flow's own
                extra = dict(t["extra"] or {})
                extra.pop("send_failed", None)
                cur.execute("SELECT id FROM mb.users WHERE email = %s", (email,))
                u = cur.fetchone()
                if u:  # the address has an account (from the start, or made since): the same email as register/start
                    what, params = "register_exists", {"link": f"{F.app_base_url}/{home_page(cur, str(u['id']))}"}
                elif not extra.get("exists") and t["pending_hash"] is not None:
                    page = "admin.html" if kind_of(extra) == "staff" else "patient.html"
                    code, link = issue_token(cur, "register", email, None, fid, True, LINK_TTL, bytes(t["pending_hash"]), extra)
                    what, params = "register_code", {"code": code, "link": link_for("create/verify", link, page), "minutes": CODE_TTL // 60, "link_minutes": LINK_TTL // 60}
            P._audit(cur, "register.resend", None)
        if what:
            try:
                send_registration(email, what, params)
            except AuthError as e:
                with tx("mb_auth") as cur:
                    if what == "register_code":
                        withdraw_registration(cur, fid)
                    cur.execute("DELETE FROM mb_auth.attempts WHERE id = %s", (pace_id,))  # a failed send may be retried at once
                    P._audit(cur, "register.resend", None, "denied", {"reason": e.code})
                raise
        return {"ok": True, "expires_in": CODE_TTL, "resend_after": CODE_RESEND_S, "message": REG_NEUTRAL}

    @when(signup_on, app.post("/api/v2/auth/register/verify", status_code=201))
    def register_verify(body: CodeOrLink, request: Request):
        gate(F.accounts or F.patient_test_open or F.pilot_open or staff_links or (F.onboarding_open and email_on))
        same_site(request)
        ip = ip_of(request)
        with tx("mb_auth") as cur:
            t = check_token(cur, "register", body.flow_id, body.code, body.link, ip)
            if (t["extra"] or {}).get("exists") or t["pending_hash"] is None:  # P1: the "already has an account" flow
                raise fail("code_invalid", 400, "That code is not right.")
            inv_id = (t["extra"] or {}).get("invite_id")
            staff_link = staff_links and kind_of(t["extra"]) == "staff" and bool(inv_id)
            applicant = kind_of(t["extra"]) == "applicant" and F.onboarding_open and F.onboarding_allows(str(t["email"]))  # M16 UAT-03
            if not (F.accounts or F.patient_test_open or F.pilot_open or staff_link or applicant):
                raise fail("not_found", 404, "not_found")
            if F.registration == "invite" or staff_link:  # M15: the member invitation link is single use
                cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE id = %s AND purpose = 'invite' AND consumed_at IS NULL RETURNING id", (inv_id,))
                if not inv_id or not cur.fetchone():
                    raise fail("invite_required", 403, "This invitation was already used or has expired.")
            email, pending, display = str(t["email"]), bytes(t["pending_hash"]), (t["extra"] or {}).get("display_name", "")
            cur.execute("SELECT 1 FROM mb.users WHERE email = %s", (email,))
            if cur.fetchone():
                raise fail("code_invalid", 400, "That code is not right.")
        uid = create_patient_account(email, display, pending, None, kind_of(t["extra"]), ip)
        return session(uid, body.device_label, ip, "aal1", "email_code", True, request, 201)

    # ================================================== forgot password, reset, recovery
    @when(email_on, app.post("/api/v2/auth/password/forgot", status_code=202))
    def forgot(body: ForgotIn, request: Request, background: BackgroundTasks):
        """M14: the same answer, the same work and the same time for every address. The email itself says what
        to do: a code and a link for an account that may reset itself, or who can help for a staff account
        (no code, no link: a staff reset never bypasses the authenticator). The email is sent after the answer
        (background), so a slow email provider cannot tell a known address from an unknown one."""
        gate(email_on)
        ip = ip_of(request)
        email = valid_email(body.email)
        if M.remaining_today() <= 0:  # checked before any lookup: the same answer for every address
            if F.email_code_signin:  # pilot email budget: the shared pool is spent for today or this month
                raise fail("codes_used_up", 503, CODES_USED_UP)
            raise fail("email_busy", 503, "We cannot send email right now. Please try again tomorrow.")
        flow = str(uuid.uuid4())
        lang = body.lang if body.lang in ("te", "hi") else ""
        template, params = None, {}
        with tx("mb_auth") as cur:
            P._limit(cur, "forgot_ip", ip)
            P._limit(cur, "forgot_email", email)
            cur.execute("SELECT id FROM mb.users WHERE email = %s AND status = 'active'", (email,))
            row = cur.fetchone()
            if row:
                uid = str(row["id"])
                kind = recovery_kind(cur, uid)
                if kind != "self":
                    _hash_code(new_code(), secrets.token_bytes(16))  # same work as the other paths
                    template = localized(f"reset_{kind}", lang)  # who can help; no code, no link
                    P._audit(cur, "password.forgot", uid, "denied", {"reason": "staff_admin_reset", "kind": kind, **({"lang": lang} if lang else {})})
                else:
                    code, link = issue_token(cur, "reset", email, uid, flow, True, LINK_TTL, extra={"lang": lang} if lang else None)
                    base = "reset_code_google" if has_google(cur, uid) else "reset_code"
                    template, params = (
                        localized(base, lang),
                        {"code": code, "link": link_for("forgot/reset", link, home_page(cur, uid)), "minutes": CODE_TTL // 60, "link_minutes": LINK_TTL // 60},
                    )
                    P._audit(cur, "password.forgot", uid)
            else:
                _hash_code(new_code(), secrets.token_bytes(16))  # same work for an unknown address
        if template:
            background.add_task(send, email, template, params)
        return {"flow_id": flow, "expires_in": CODE_TTL, "message": "If an account uses this email, we sent instructions to it. Please follow the email."}

    @when(email_on, app.post("/api/v2/auth/password/reset"))
    def reset(body: ResetIn, request: Request):
        gate(email_on)
        ip = ip_of(request)
        recovery = None
        with tx("mb_auth") as cur:
            P._limit(cur, "code_verify_ip", ip)
            fid = _uuid_or_none(body.flow_id)
            cur.execute("SELECT * FROM mb_auth.email_tokens WHERE purpose = 'reset' AND flow_id = %s AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1", (fid,))
            peek = cur.fetchone() if fid else None
            uid = str(peek["user_id"]) if peek else ""
            email = str(peek["email"]) if peek else ""
            lang = ((peek["extra"] or {}).get("lang") if peek else "") or ""
            problem = password_problem(body.new_password, email or "x@x")
            if problem:
                raise fail("weak_password", 422, problem)
            f = factors(cur, uid) if uid else {"totp": False, "passkey": False}
            if uid and (f["totp"] or f["passkey"]) and not body.totp_code and not body.lost_factor:
                # the code itself is still unused; the person adds their authenticator code, or chooses recovery
                ok_code = (
                    peek["attempts"] < MAX_ATTEMPTS
                    and peek["expires_at"].timestamp() > time.time()
                    and (
                        (body.link and peek["link_hash"] and hmac.compare_digest(sha(body.link.strip()), bytes(peek["link_hash"])))
                        or (body.code and hmac.compare_digest(_hash_code(body.code.strip(), bytes(peek["salt"])), bytes(peek["code_hash"])))
                    )
                )
                if not ok_code:
                    cur.execute("UPDATE mb_auth.email_tokens SET attempts = attempts + 1 WHERE id = %s", (peek["id"],))
                    raise fail("code_invalid", 400, "That code is not right.")
                return JSONResponse(
                    {
                        "error": "factor_required",
                        "message": "Please also enter the code from your authenticator app, or choose 'I lost it'.",
                        "methods": strong_methods(f) + ["lost_factor"],
                    },
                    409,
                )
            t = check_token(cur, "reset", body.flow_id, body.code, body.link, ip)
            uid = str(t["user_id"])
            if is_staff(cur, uid):
                raise fail("code_invalid", 400, "That code is not right.")
            new_hash = hash_password(body.new_password)
            if f["totp"] or f["passkey"]:
                if body.totp_code and f["totp"]:
                    P._limit(cur, "totp_user", uid)
                    cur.execute("SELECT * FROM mb_auth.totp_factors WHERE user_id = %s FOR UPDATE", (uid,))
                    row = cur.fetchone()
                    step = totp.match(secretbox.open_(S, row["secret_enc"], uid) if row["secret_enc"] else row["secret_b32"], body.totp_code.strip(), row["last_used_step"])
                    if step is None:
                        P._totp_failed(cur, uid)  # SEC-01
                        P._audit(cur, "password.reset", uid, "denied", {"reason": "totp"})
                        raise fail("code_invalid", 400, "That code is not right.")
                    cur.execute("UPDATE mb_auth.totp_factors SET last_used_step = %s WHERE user_id = %s", (step, uid))
                elif body.lost_factor or not f["totp"]:
                    P._limit(cur, "recovery_user", uid)
                    cancel = secrets.token_urlsafe(24)
                    cur.execute("SELECT 1 FROM mb_auth.recoveries WHERE user_id = %s AND cancelled_at IS NULL AND completed_at IS NULL", (uid,))
                    if cur.fetchone():
                        raise fail("recovery_open", 409, "A recovery is already waiting for this account.")
                    cur.execute(
                        "INSERT INTO mb_auth.recoveries (user_id, new_hash, cancel_hash, not_before) VALUES (%s, %s, %s, now() + make_interval(secs => %s)) RETURNING id, not_before",
                        (uid, new_hash, sha(cancel), F.recovery_delay_s),
                    )
                    r = cur.fetchone()
                    recovery = {"recovery_id": str(r["id"]), "not_before": r["not_before"].isoformat(), "cancel": cancel, "page": home_page(cur, uid)}
                    P._audit(cur, "recovery.request", uid, details={"delay_s": F.recovery_delay_s})
                else:
                    raise fail("code_invalid", 400, "That code is not right.")
            if not recovery:
                set_password(cur, uid, new_hash, "reset")
                end_everything(cur, uid)
                P._audit(cur, "password.reset", uid)
        if recovery:
            send(
                email,
                localized("recovery_requested", lang),
                {"hours": max(1, F.recovery_delay_s // 3600), "link": link_for("recovery/cancel", recovery.pop("cancel"), recovery.pop("page"))},
            )
            return JSONResponse({"status": "recovery_pending", **recovery, "message": "For your safety, recovery completes after the waiting time. We emailed you."}, 202)
        notify(uid, "password", lang)
        return {"ok": True, "message": "Your password is changed. Please sign in."}

    @when(email_on, app.post("/api/v2/auth/recovery/cancel"))
    def recovery_cancel(body: TokenIn):
        gate(email_on)
        with tx("mb_auth") as cur:
            cur.execute(
                "UPDATE mb_auth.recoveries SET cancelled_at = now() WHERE cancel_hash = %s AND cancelled_at IS NULL AND completed_at IS NULL RETURNING user_id",
                (sha(body.token.strip()),),
            )
            r = cur.fetchone()
            if r:
                P._audit(cur, "recovery.cancel", str(r["user_id"]))
        return {"ok": True, "message": "If a recovery was waiting, it is cancelled."}

    @when(email_on, app.post("/api/v2/auth/recovery/finish/start"))
    def recovery_finish_start(body: RecoveryIn):
        gate(email_on)
        rid = _uuid_or_none(body.recovery_id)
        with tx("mb_auth") as cur:
            cur.execute("SELECT r.*, u.email FROM mb_auth.recoveries r JOIN mb.users u ON u.id = r.user_id WHERE r.id = %s AND u.status = 'active'", (rid,))
            r = cur.fetchone() if rid else None
            if not r or r["cancelled_at"] or r["completed_at"]:
                raise fail("recovery_invalid", 400, "This recovery is not waiting any more.")
            if r["not_before"].timestamp() > time.time():
                return JSONResponse({"error": "recovery_waiting", "message": "Recovery is still in its waiting time.", "not_before": r["not_before"].isoformat()}, 409)
            P._limit(cur, "flow_code_send", rid)
            lang = body.lang if body.lang in ("te", "hi") else last_lang(cur, str(r["user_id"]))
            code, _ = issue_token(cur, "recovery", str(r["email"]), str(r["user_id"]), rid, False, CODE_TTL)
        if not send(str(r["email"]), localized("recovery_code", lang), {"code": code, "minutes": CODE_TTL // 60}):
            raise fail("email_busy", 503, "We could not send the code right now. Please try again later.")
        return {"ok": True, "expires_in": CODE_TTL}

    @when(email_on, app.post("/api/v2/auth/recovery/finish/verify"))
    def recovery_finish_verify(body: RecoveryIn, request: Request):
        gate(email_on)
        with tx("mb_auth") as cur:
            t = check_token(cur, "recovery", body.recovery_id, body.code, "", ip_of(request))
            cur.execute(
                "UPDATE mb_auth.recoveries SET completed_at = now() WHERE id = %s AND cancelled_at IS NULL AND completed_at IS NULL AND not_before <= now() RETURNING user_id, new_hash",
                (_uuid_or_none(body.recovery_id),),
            )
            r = cur.fetchone()
            if not r or str(r["user_id"]) != str(t["user_id"]):
                raise fail("recovery_invalid", 400, "This recovery is not waiting any more.")
            uid = str(r["user_id"])
            set_password(cur, uid, bytes(r["new_hash"]), "recovery")
            cur.execute("DELETE FROM mb_auth.totp_factors WHERE user_id = %s", (uid,))
            cur.execute("UPDATE mb.users SET mfa_enrolled = false WHERE id = %s", (uid,))
            cur.execute("UPDATE mb_auth.webauthn_credentials SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (uid,))
            end_everything(cur, uid)
            P._audit(cur, "recovery.complete", uid)
            lang = body.lang if body.lang in ("te", "hi") else last_lang(cur, uid)
        notify(uid, "recovered", lang)
        return {"ok": True, "message": "Your account is recovered. Please sign in and set up your second step again."}

    # ================================================== signed-in account changes (step-up)
    @when(F.sign_in, app.post("/api/v2/auth/password/change"))
    def password_change(body: PasswordChange, p: Principal = Depends(h.principal)):
        gate(F.sign_in)
        stepup.require(P, p, S.step_up_window_s, "password.change")
        problem = password_problem(body.new_password, p.email)
        if problem:
            raise fail("weak_password", 422, problem)
        with tx("mb_auth") as cur:
            cur.execute("SELECT hash FROM mb_auth.passwords WHERE user_id = %s", (p.user_id,))
            row = cur.fetchone()
        if row and not password_ok(body.current_password, row["hash"]):
            raise fail("password_invalid", 400, "Your current password is not right.")
        with tx("mb_auth") as cur:
            set_password(cur, p.user_id, hash_password(body.new_password), "change")
            end_everything(cur, p.user_id, keep_session=p.session_id)
            P._audit(cur, "password.change", p.user_id)
        notify(p.user_id, "password")
        return {"ok": True}

    @when(email_on, app.post("/api/v2/auth/email/change/start", status_code=202))
    def email_change_start(body: EmailChangeStart, p: Principal = Depends(h.principal)):
        gate(email_on)
        stepup.require(P, p, S.step_up_window_s, "email.change")
        new = valid_email(body.new_email)
        flow = str(uuid.uuid4())
        with tx("mb_auth") as cur:
            P._limit(cur, "email_change_user", p.user_id)
            cur.execute("SELECT 1 FROM mb_auth.review_accounts WHERE user_id = %s", (p.user_id,))
            if cur.fetchone():
                raise fail("not_allowed", 409, "Review accounts keep their email address.")
            cur.execute("SELECT 1 FROM mb.users WHERE email = %s", (new,))
            taken = cur.fetchone() is not None
            code = ""
            if not taken:
                code, _ = issue_token(cur, "email_change", new, p.user_id, flow, False, CODE_TTL, extra={"new_email": new})
        if code:
            send(new, "email_change_code", {"code": code, "minutes": CODE_TTL // 60})
        return {"flow_id": flow, "expires_in": CODE_TTL, "message": "If this email can be used, we sent a code to it."}

    @when(email_on, app.post("/api/v2/auth/email/change/verify"))
    def email_change_verify(body: EmailChangeVerify, request: Request, p: Principal = Depends(h.principal)):
        gate(email_on)
        with tx("mb_auth") as cur:
            t = check_token(cur, "email_change", body.flow_id, body.code, "", ip_of(request))
            if str(t["user_id"]) != p.user_id:
                raise fail("code_invalid", 400, "That code is not right.")
            cur.execute("SELECT email FROM mb.users WHERE id = %s", (p.user_id,))
            old = str(cur.fetchone()["email"] or "")
            cur.execute("SELECT 1 FROM mb.users WHERE email = %s", (str(t["email"]),))
            if cur.fetchone():
                raise fail("code_invalid", 400, "That code is not right.")
            cur.execute("UPDATE mb.users SET email = %s, updated_at = now() WHERE id = %s", (str(t["email"]), p.user_id))
            P._audit(cur, "email.change", p.user_id)
        if old and M.accepts(old):
            send(old, "account_changed", {"what": CHANGES["email_changed"]})
        return {"ok": True}

    @when(F.sign_in or F.passkeys, app.post("/api/v2/auth/mfa/remove"))
    def mfa_remove(p: Principal = Depends(h.principal)):
        gate(F.sign_in or F.passkeys)
        stepup.require(P, p, S.step_up_window_s, "mfa.remove")
        with tx("mb_auth") as cur:
            f = factors(cur, p.user_id)
            if not f["totp"]:
                raise fail("not_found", 404, "not_found")
            if is_staff(cur, p.user_id) and not f["passkey"]:
                raise fail("last_factor", 409, "Add a passkey first: a staff account always keeps a second step.")
            cur.execute("DELETE FROM mb_auth.totp_factors WHERE user_id = %s", (p.user_id,))
            cur.execute("UPDATE mb.users SET mfa_enrolled = false WHERE id = %s", (p.user_id,))
            P._audit(cur, "mfa.remove", p.user_id)
        notify(p.user_id, "authenticator_removed")
        return {"ok": True}

    # ================================================== staff reset through an admin; invitations
    @when(email_on, app.post("/api/v2/admin/staff/{uid}/reset-sign-in"))
    def staff_reset(uid: str, body: StaffResetIn, c=Depends(h.context)):
        gate(email_on)
        h.step_up(c)  # admin: aal2 + an authenticator code or passkey in the last 5 minutes
        target = _uuid_or_none(uid)
        if not {"tenant_admin", "platform_admin"} & set(c.roles) or not target:
            raise fail("forbidden", 403, "You do not have access to this.")
        if len(body.reason.strip()) < 10:
            raise fail("reason_required", 422, "Please write why (at least 10 characters).")
        if not body.identity_checked:
            raise fail("identity_check_required", 422, "Confirm that you checked this person's identity first.")
        if target == c.p.user_id:
            raise fail("forbidden", 403, "Ask another admin to reset your own sign-in.")
        if not M.enabled:
            raise fail("email_unavailable", 503, "Email is not set up, so a reset link cannot be sent.")
        with tx("mb_auth") as cur:
            P._limit(cur, "admin_reset_actor", c.p.user_id)
            cur.execute(
                "SELECT u.email, u.language::text AS language, bool_or(r.requires_mfa) AS staff, bool_or(m.role_code = 'platform_admin') AS padmin,"
                " bool_or(m.role_code = 'doctor') AS doctor,"
                " bool_or(m.tenant_id = %s) AS here FROM mb.users u JOIN mb.memberships m ON m.user_id = u.id AND m.status = 'active'"
                " JOIN mb.roles r ON r.code = m.role_code WHERE u.id = %s AND u.status = 'active' GROUP BY u.email, u.language",
                (c.tenant_id, target),
            )
            t = cur.fetchone()
            allowed = t and t["staff"] and ("platform_admin" in c.roles or (t["here"] and not t["padmin"]))
            if not allowed:
                P._audit(cur, "staff.reset", c.p.user_id, "denied", {"target": target})
                raise fail("not_found", 404, "not_found")
            # GAPS (b): one of the owner's protected platform admin accounts (database lock or SAAS_PROTECTED_ADMIN_IDS)
            # is never reset by another admin; only the owner's terminal can (bootstrap recover-platform-admin)
            cur.execute("SELECT mb.is_protected_admin(%s) AS p", (target,))
            if cur.fetchone()["p"] or target in F.protected_admin_ids:
                P._audit(cur, "staff.reset", c.p.user_id, "denied", {"target": target, "reason": "protected_account"})
                raise fail("protected_account", 409, "This account is protected. It can only be changed from the owner's terminal.")
            cur.execute("DELETE FROM mb_auth.totp_factors WHERE user_id = %s", (target,))
            cur.execute("DELETE FROM mb_auth.passwords WHERE user_id = %s", (target,))
            cur.execute("UPDATE mb_auth.webauthn_credentials SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (target,))
            cur.execute("UPDATE mb.users SET mfa_enrolled = false WHERE id = %s", (target,))
            end_everything(cur, target)
            token = secrets.token_urlsafe(24)
            cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE purpose = 'staff_reset' AND user_id = %s AND consumed_at IS NULL", (target,))
            cur.execute(
                "INSERT INTO mb_auth.email_tokens (purpose, email, user_id, link_hash, expires_at, extra) VALUES ('staff_reset', %s, %s, %s, now() + make_interval(hours => %s), %s::jsonb)",
                (t["email"], target, sha(token), STAFF_RESET_HOURS, '{"by":"admin"}'),
            )
            P._audit(cur, "staff.reset", c.p.user_id, details={"target": target, "reason_len": len(body.reason), "identity_checked": True})
            # M14: the email in the language the admin chose, else the person's own account language (mb.users.language)
            lang = body.lang if body.lang in ("te", "hi") else ("" if body.lang else str(t["language"] or ""))
            lang = lang if lang in ("te", "hi") else ""
        # Staff sign in on a workspace page, not the patient site root: a doctor on doctor.html, every other staff role on admin.html.
        page = "doctor.html" if t["doctor"] else "admin.html"
        send(str(t["email"]), localized("staff_reset", lang), {"link": link_for("staff/reset", token, page), "hours": STAFF_RESET_HOURS})
        return {"ok": True, "message": "Their sign-in is reset and every device is signed out. They got a link to set a new password."}

    @when(F.sign_in, app.post("/api/v2/auth/staff-reset/complete"))
    def staff_reset_complete(body: StaffResetComplete):
        gate(F.sign_in)
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT id, user_id, email FROM mb_auth.email_tokens WHERE purpose = 'staff_reset' AND link_hash = %s AND consumed_at IS NULL AND expires_at > now() FOR UPDATE",
                (sha(body.token.strip()),),
            )
            t = cur.fetchone()
            if not t:
                raise fail("link_invalid", 400, "This link was already used or has expired. Ask your clinic admin for a new one.")
            # a weak password is refused BEFORE the link is used up, so the person can try again with the same link
            # (the first platform admin's one-time setup link cannot be issued twice: bootstrap.py)
            problem = password_problem(body.new_password, str(t["email"]))
            if problem:
                raise fail("weak_password", 422, problem)
            cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE id = %s", (t["id"],))
            set_password(cur, str(t["user_id"]), hash_password(body.new_password), "staff_reset")
            P._audit(cur, "staff.reset.complete", str(t["user_id"]))
        return {"ok": True, "message": "Your new password is set. Sign in, then set up your authenticator or passkey."}

    @when(F.registration == "invite", app.post("/api/v2/admin/registration-invites", status_code=201))
    def registration_invite(body: InviteIn, c=Depends(h.context)):
        gate(F.registration == "invite")
        h.step_up(c)
        if "platform_admin" not in c.roles:
            raise fail("forbidden", 403, "You do not have access to this.")
        email = valid_email(body.email)
        if body.kind != "staff" and not F.patient_accounts:
            with tx("mb_auth") as cur:
                P._audit(cur, "registration.invite", c.p.user_id, "denied", {"reason": "patient_onboarding_closed", "kind": body.kind})
            raise patients_closed()
        token = secrets.token_urlsafe(24)
        with tx("mb_auth") as cur:
            P._limit(cur, "invite_actor", c.p.user_id)
            cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE purpose = 'invite' AND email = %s AND consumed_at IS NULL", (email,))
            cur.execute(
                "INSERT INTO mb_auth.email_tokens (purpose, email, link_hash, expires_at, extra) VALUES ('invite', %s, %s, now() + make_interval(days => %s), %s::jsonb)",
                (email, sha(token), INVITE_DAYS, json.dumps({"kind": body.kind})),
            )
            P._audit(cur, "registration.invite", c.p.user_id, details={"kind": body.kind})
        # The site root is the frozen v1.1.1 app on production, so the link opens a SaaS workspace page whose
        # sign-in reads #/create?t= (pageInvite) and offers Create your account: admin.html for clinic staff
        # (as a staff reset for non-doctor staff; the role comes later from their clinic), patient.html for a
        # patient or family member.
        page = "admin.html" if body.kind == "staff" else "patient.html"
        if not send(email, "invite", {"link": link_for("create", token, page), "days": INVITE_DAYS}):
            raise fail("email_busy", 503, "We could not send the invitation right now.")
        return {"ok": True, "expires_in_days": INVITE_DAYS, "kind": body.kind}

    # ================================================== M12: the way in after an approved application
    ROLE_WORDS = {"doctor": "doctor", "tenant_admin": "clinic admin"}

    def approved_invite(email: str, role: str, existing: bool) -> str:
        """After a platform admin approved a Work with Us or Partner with Us application (applications.py): tell the
        applicant how to get in. An existing account signs in and finds the new role (its authenticator first); a new
        person gets a single-use staff invitation link to create the account (password with an email code, or
        Continue with Google), then accepts the clinic invitation. "sent", or "not_sent" when no email can go (no
        sender, or accounts are off): the admin screen then shows the way in to pass on."""
        words = ROLE_WORDS.get(role, "staff member")
        if not M.enabled or not M.accepts(email):
            return "not_sent"
        if existing:
            return "sent" if send(email, "application_approved_existing", {"link": f"{F.app_base_url}/signin.html", "role": words}) else "not_sent"
        if not (F.accounts or staff_links):
            return "not_sent"
        token = secrets.token_urlsafe(24)
        with tx("mb_auth") as cur:
            cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE purpose = 'invite' AND email = %s AND consumed_at IS NULL", (email,))
            cur.execute(
                "INSERT INTO mb_auth.email_tokens (purpose, email, link_hash, expires_at, extra) VALUES ('invite', %s, %s, now() + make_interval(days => %s), %s::jsonb)",
                (email, sha(token), INVITE_DAYS, json.dumps({"kind": "staff"})),
            )
            P._audit(cur, "registration.invite", None, details={"kind": "staff", "via": "application"})
        return "sent" if send(email, "application_approved", {"link": link_for("create", token, "admin.html"), "days": INVITE_DAYS, "role": words}) else "not_sent"

    # ================================================== M15: a clinic admin's member invitation by email
    MEMBER_ROLE_L = {
        "en": {
            "doctor": "a doctor",
            "doctor_assistant": "a doctor's assistant",
            "front_desk": "front desk staff",
            "tenant_admin": "a clinic admin",
            "billing_admin": "a billing admin",
        },
        "te": {"doctor": "డాక్టర్", "doctor_assistant": "డాక్టర్ సహాయకుడు", "front_desk": "ఫ్రంట్ డెస్క్ సిబ్బంది", "tenant_admin": "క్లినిక్ అడ్మిన్", "billing_admin": "బిల్లింగ్ అడ్మిన్"},
        "hi": {"doctor": "डॉक्टर", "doctor_assistant": "डॉक्टर के सहायक", "front_desk": "फ्रंट डेस्क स्टाफ़", "tenant_admin": "क्लिनिक एडमिन", "billing_admin": "बिलिंग एडमिन"},
    }

    def member_invite(email: str, clinic: str, role: str, days: int, lang: str = "", probe: bool = False) -> str | None:
        """Send a member invitation through the Resend sender (production). None: not this path (dev, test and
        review keep the invitation adapter). "sent" or "not_sent"; "not_listed" while the pilot is on and the
        address is not on the pilot list (the invitation could not be used). A person with no account gets a
        single-use staff link (7 days at most, never longer than the invitation) that creates a roleless
        account even with registration off; the role comes when they accept the invitation."""
        if S.env != "prod" or not F.email:
            return None
        if probe:  # admin.py asks only whether this path is on
            return "on"
        email = email.strip().lower()
        if not M.accepts(email):
            return "not_sent"
        lang = lang if lang in ("te", "hi") else "en"
        words = MEMBER_ROLE_L[lang].get(role) or MEMBER_ROLE_L["en"].get(role) or "a staff member"
        clinic = " ".join(clinic.split())[:120] or "Your clinic"
        days = max(1, min(int(days), INVITE_DAYS))
        with tx("mb_auth") as cur:
            cur.execute("SELECT id FROM mb.users WHERE email = %s", (email,))
            existing = cur.fetchone() is not None
            # no audit row here: the caller (admin.py) holds the audit chain in its own transaction and audits
            # member.invite_email with the outcome (a second connection writing audit_log would wait on it)
            if not existing and F.invite_pilot and not F.pilot_allows(email):
                return "not_listed"
            if not existing:
                token = secrets.token_urlsafe(24)
                cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE purpose = 'invite' AND email = %s AND consumed_at IS NULL", (email,))
                cur.execute(
                    "INSERT INTO mb_auth.email_tokens (purpose, email, link_hash, expires_at, extra) VALUES ('invite', %s, %s, now() + make_interval(days => %s), %s::jsonb)",
                    (email, sha(token), days, json.dumps({"kind": "staff", "via": "member_invitation"})),
                )
        if existing:
            ok = send(email, localized("member_invite_existing", lang), {"link": f"{F.app_base_url}/signin.html", "days": days, "clinic": clinic, "role": words})
        else:
            ok = send(email, localized("member_invite", lang), {"link": link_for("create", token, "admin.html"), "days": days, "clinic": clinic, "role": words})
        return "sent" if ok else "not_sent"

    # ================================================== Continue with Google (GOOGLE_SIGNIN)
    from .idtoken import GoogleTokenError, GoogleVerifier

    verifier = GoogleVerifier(F.google_client_id, F.google_issuers, F.google_jwks_url)
    app.state.google_verifier = verifier  # tests point its transport at a local fake issuer

    @when(F.google_signin, app.post("/api/v2/auth/google/nonce"))
    def google_nonce(request: Request):
        gate(F.google_signin)
        same_site(request)
        with tx("mb_auth") as cur:
            P._limit(cur, "google_ip", ip_of(request))
            nonce, bind = secrets.token_urlsafe(24), secrets.token_urlsafe(24)
            cur.execute(
                "INSERT INTO mb_auth.google_nonces (nonce_hash, binding_hash, expires_at) VALUES (%s, %s, now() + interval '10 minutes')",
                (sha(nonce), sha(bind)),
            )
        resp = JSONResponse({"nonce": nonce, "client_id": F.google_client_id})
        resp.set_cookie(GOOGLE_BIND_COOKIE, bind, max_age=600, path="/api/v2/auth/google", secure=True, httponly=True, samesite=S.cookie_samesite)
        cookies._mark_partitioned(S, resp)
        return resp

    @when(F.google_signin, app.post("/api/v2/auth/google/signin"))
    def google_signin(body: GoogleIn, request: Request):
        gate(F.google_signin)
        same_site(request)
        ip = ip_of(request)
        with tx("mb_auth") as cur:
            P._limit(cur, "google_ip", ip)
        if body.accept_terms and not body.invite.strip():  # the step that can create an account
            turnstile_check(body.turnstile, ip, "applicant" if body.intent else "patient")
        try:
            claims = verifier.verify(body.credential)
        except GoogleTokenError as e:
            with tx("mb_auth") as cur:
                P._audit(cur, "login.google", None, "denied", {"reason": e.reason})
            raise fail("google_invalid", 401, "Google sign-in did not work. Please try again.") from None
        bind = request.cookies.get(GOOGLE_BIND_COOKIE, "")
        with tx("mb_auth") as cur:
            cur.execute(
                "UPDATE mb_auth.google_nonces SET used_at = now() WHERE nonce_hash = %s AND binding_hash = %s AND used_at IS NULL AND expires_at > now() RETURNING id",
                (sha(claims["nonce"]), sha(bind) if bind else b"\0"),
            )
            if not cur.fetchone():
                P._audit(cur, "login.google", None, "denied", {"reason": "nonce"})
                raise fail("google_invalid", 401, "Google sign-in did not work. Please try again.")
        return google_outcome(claims, body.invite, body.accept_terms, body.device_label, ip, request, body.intent)

    def google_outcome(claims: dict, invite: str, accept_terms: bool, device_label: str, ip: str, request: Request, intent: str = "") -> JSONResponse:
        """After a verified ID token (script or redirect flow): the linked account, a link_required answer for
        an address that already has an account, or a new patient account (registration rules apply). M13: with
        SAAS_FLAG_PROFESSIONAL_ONBOARDING on and an "Apply as a doctor / clinic" intent, an unknown Google account
        becomes an applicant account with no membership and no role (registration and patient onboarding may stay
        off); roles still come only from a platform admin's approval, and clinical roles need the authenticator."""
        with tx("mb_auth") as cur:
            cur.execute("SELECT g.user_id, u.status FROM mb_auth.google_identities g JOIN mb.users u ON u.id = g.user_id WHERE g.sub = %s", (claims["sub"],))
            linked = cur.fetchone()
            if linked:
                if linked["status"] != "active":
                    raise fail("account_inactive", 403, "This account is closed.")
                cur.execute("UPDATE mb_auth.google_identities SET last_used_at = now() WHERE sub = %s", (claims["sub"],))
            email = claims["email"]
            existing = None
            if not linked:
                cur.execute("SELECT id FROM mb.users WHERE email = %s", (email,))
                existing = cur.fetchone()
                if existing:
                    ticket = secrets.token_urlsafe(24)
                    cur.execute(
                        "INSERT INTO mb_auth.google_link_tickets (ticket_hash, sub, email, user_id, expires_at) VALUES (%s, %s, %s, %s, now() + interval '15 minutes')",
                        (sha(ticket), claims["sub"], email, existing["id"]),
                    )
                    P._audit(cur, "login.google", str(existing["id"]), "denied", {"reason": "link_required"})
        if linked:
            return after_first_factor(str(linked["user_id"]), "google", device_label, ip, request)
        if existing:
            return JSONResponse(
                # 200 like the "verify" step (M10 INTEG): a next step, not an error. A 409 made the web client's
                # request layer throw and drop the link ticket, so the link screen could never open.
                {"step": "link_required", "link_ticket": ticket, "message": "You already have a MedBridge account with this email. Sign in with it once to link Google."},
                200,
            )
        if S.env != "prod" and not email.endswith("@example.test"):
            raise fail("synthetic_only", 403, "This test environment accepts only @example.test addresses.")
        pilot_closed_check(email, "applicant" if intent in ("doctor", "clinic") else "patient", invite)
        if intent in ("doctor", "clinic") and not invite.strip() and F.professional_onboarding and not F.onboarding_allows(email):
            # M14: outside the window, or a Google account not on SAAS_ONBOARDING_ALLOWED_EMAILS: the normal "not
            # open" answer, and no account is made (never a fall through to patient registration). Its own code
            # (applications_closed) so the screen speaks to an applicant, not about invitations; it never says why
            # (window over or not on the list), so the allow-list is not revealed.
            with tx("mb_auth") as cur:
                P._audit(cur, "login.google", None, "denied", {"reason": "onboarding_closed", "applicant": intent})
            raise fail("applications_closed", 403, "Online applications are not open for this account right now.")
        if F.onboarding_open and intent in ("doctor", "clinic") and not invite.strip():
            with tx("mb_auth") as cur:
                if not accept_terms:
                    P._audit(cur, "login.google", None, "denied", {"reason": "terms_required", "applicant": intent})
                    raise fail("terms_required", 422, "Please agree to the Terms and Privacy notice to create an account.")
                P._audit(cur, "login.google", None, "success", {"applicant": intent})
            uid = create_patient_account(email, claims["name"], None, claims, "applicant", ip)
            return new_google_session(uid, device_label, ip, request)
        if not F.accounts and (F.patient_test_open or F.pilot_open) and not invite.strip() and intent not in ("doctor", "clinic") and F.patient_signup_allows(email):
            # M14: the production patient sign-up test window (allow-listed address only; Google verified the email)
            with tx("mb_auth") as cur:
                if not accept_terms:
                    raise fail("terms_required", 422, "Please agree to the Terms and Privacy notice to create an account.")
                P._audit(cur, "login.google", None, "success", {"pilot": True} if F.pilot_open else {"patient_signup_window": True})
            uid = create_patient_account(email, claims["name"], None, claims, "patient", ip)
            return new_google_session(uid, device_label, ip, request)
        with tx("mb_auth") as cur:
            inv = invite_ok(cur, invite, email)
            staff_link = staff_links and bool(inv) and kind_of(inv["extra"]) == "staff"  # M15: a member invitation link
            if (F.registration == "off" and not staff_link) or (F.registration == "invite" and not inv):
                raise fail("registration_closed", 403, "Creating a new account is not open right now.")
            kind = kind_of(inv["extra"]) if inv else "patient"
            if kind != "staff" and not F.patient_accounts:
                P._audit(cur, "login.google", None, "denied", {"reason": "patient_onboarding_closed"})
                raise patients_closed()
            if not accept_terms:
                raise fail("terms_required", 422, "Please agree to the Terms and Privacy notice to create an account.")
            if inv:
                cur.execute("UPDATE mb_auth.email_tokens SET consumed_at = now() WHERE id = %s", (inv["id"],))
        uid = create_patient_account(email, claims["name"], None, claims, kind, ip)
        return new_google_session(uid, device_label, ip, request)

    def new_google_session(uid: str, device_label: str, ip: str, request: Request) -> JSONResponse:
        """A new account made by Continue with Google (patient, applicant or invited member).
        Pilot UAT-10 (owner, 2026-12-28): with SAAS_FLAG_EMAIL_CODE_SIGNIN on, the agreed rule is an emailed code for
        every sign-in in all five workspaces, and the owner was told a new Google account also gets one
        (LIVE-VERIFY-PILOT steps 16 and 17). Before this fix the first Google session opened the workspace at
        once (aal1, no code), and only the second sign-in asked for the code. Now the new account goes through
        the same second step as every later Google sign-in (after_first_factor: step verify, email_code); the
        account itself is made first (Google verified the address), exactly as before. Flag off: unchanged."""
        if F.email_code_signin:
            return after_first_factor(uid, "google", device_label, ip, request)
        return session(uid, device_label, ip, "aal1", "google", True, request, 201)

    # ---------------------------------------- Continue with Google by redirect (OIDC code + PKCE + state + nonce)
    from . import oidc
    from .integrations.gcal import pkce_pair

    goidc = oidc.GoogleOidc(F.google_client_id, F.google_signin_redirect_uri, F.google_auth_url, F.google_token_url)
    app.state.google_oidc = goidc  # tests point its transport at a local fake Google
    redirect_on = F.google_signin and bool(F.google_signin_redirect_uri)

    @when(redirect_on, app.post("/api/v2/auth/google/start"))
    def google_start(body: GoogleStartIn, request: Request):
        gate(redirect_on)
        same_site(request)
        with tx("mb_auth") as cur:
            P._limit(cur, "google_ip", ip_of(request))
        if body.accept_terms and not body.invite.strip():  # only this step can lead to a new account
            turnstile_check(body.turnstile, ip_of(request), "applicant" if body.intent else "patient")
        with tx("mb_auth") as cur:
            state, nonce, bind = secrets.token_urlsafe(32), secrets.token_urlsafe(24), secrets.token_urlsafe(24)
            verifier, challenge = pkce_pair()
            aad = "goidc:" + sha(state).hex()
            cur.execute(
                "INSERT INTO mb_auth.google_oidc_states (state_hash, binding_hash, nonce_hash, verifier_enc, invite_enc, accept_terms, device_label, intent, journey, expires_at)"
                " VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, now() + interval '10 minutes')",
                (
                    sha(state),
                    sha(bind),
                    sha(nonce),
                    secretbox.seal(S, verifier, aad),
                    secretbox.seal(S, body.invite.strip(), aad + ":invite") if body.invite.strip() else None,
                    body.accept_terms,
                    body.device_label[:80],
                    body.intent if (F.onboarding_open and body.intent) else None,
                    # GAPS (a), P3-5: the Work with Us / Partner with Us page this sign-in started from, answered back
                    # after Google so the workspace opens that application (never a role, never an account)
                    body.intent or None,
                ),
            )
            cur.execute("DELETE FROM mb_auth.google_oidc_states WHERE expires_at < now() - interval '1 day'")
        resp = JSONResponse({"auth_url": goidc.auth_url(state, nonce, challenge)})
        resp.set_cookie(GOOGLE_OIDC_COOKIE, bind, max_age=600, path="/api/v2/auth/google", secure=True, httponly=True, samesite=S.cookie_samesite)
        cookies._mark_partitioned(S, resp)
        return resp

    @when(redirect_on, app.post("/api/v2/auth/google/callback"))
    def google_callback(body: GoogleCallbackIn, request: Request):
        gate(redirect_on)
        same_site(request)
        ip = ip_of(request)
        bad = "Google sign-in did not work. Please try again."
        bind = request.cookies.get(GOOGLE_OIDC_COOKIE, "")
        with tx("mb_auth") as cur:
            P._limit(cur, "google_ip", ip)
            cur.execute(
                "UPDATE mb_auth.google_oidc_states SET used_at = now() WHERE state_hash = %s AND binding_hash = %s AND used_at IS NULL AND expires_at > now()"
                " RETURNING state_hash, nonce_hash, verifier_enc, invite_enc, accept_terms, device_label, intent, journey",
                (sha(body.state.strip()), sha(bind) if bind else b"\0"),
            )
            st = cur.fetchone()
            if not st:
                P._audit(cur, "login.google", None, "denied", {"reason": "state"})
                raise fail("google_invalid", 401, bad)
        aad = "goidc:" + bytes(st["state_hash"]).hex()
        pkce_verifier = secretbox.open_(S, bytes(st["verifier_enc"]), aad)
        invite = secretbox.open_(S, bytes(st["invite_enc"]), aad + ":invite") if st["invite_enc"] else ""
        try:
            claims = verifier.verify(goidc.exchange(body.code, pkce_verifier))
        except (oidc.OidcError, GoogleTokenError) as e:
            with tx("mb_auth") as cur:
                P._audit(cur, "login.google", None, "denied", {"reason": e.reason})
            raise fail("google_invalid", 401, bad) from None
        if not hmac.compare_digest(sha(str(claims.get("nonce", ""))), bytes(st["nonce_hash"])):
            with tx("mb_auth") as cur:
                P._audit(cur, "login.google", None, "denied", {"reason": "nonce"})
            raise fail("google_invalid", 401, bad)
        resp = google_outcome(claims, invite, bool(st["accept_terms"]), st["device_label"], ip, request, st["intent"] or "")
        resp.delete_cookie(GOOGLE_OIDC_COOKIE, path="/api/v2/auth/google")
        return with_apply(resp, st["journey"])

    def with_apply(resp: JSONResponse, journey: str | None) -> JSONResponse:
        """GAPS (a), P3-5: add `apply` (doctor or clinic, from the one-time state only) to the callback answer, whatever
        its step (a session, the second step, or link_required), so the page Google returns to opens that application
        once the person is signed in, as after the email sign-in. Cookies set on the answer are kept."""
        if journey not in ("doctor", "clinic"):
            return resp
        data = json.loads(bytes(resp.body))
        data["apply"] = journey
        resp.body = resp.render(data)
        resp.headers["content-length"] = str(len(resp.body))
        return resp

    @when(F.google_signin, app.post("/api/v2/auth/google/link"))
    def google_link(body: LinkTicketIn, p: Principal = Depends(h.principal)):
        """Link Google to an existing account only after that account's own sign-in: password (+ its
        second step when it has one, always for staff) in this session within the step-up window."""
        gate(F.google_signin)
        with tx("mb_auth") as cur:
            staff = is_staff(cur, p.user_id)
            f = factors(cur, p.user_id)
            needs_mfa = staff or f["totp"] or f["passkey"]
            fresh = p.auth_at and time.time() - p.auth_at <= S.step_up_window_s
            ok_signin = (p.auth_method or "").startswith("password") and fresh and (not needs_mfa or p.aal == "aal2")
            if not ok_signin:
                P._audit(cur, "google.link", p.user_id, "denied", {"reason": "password_signin_required"})
                raise fail("step_up_required", 403, "Please sign in with your password (and second step) first, then link Google.")
            cur.execute(
                "UPDATE mb_auth.google_link_tickets SET used_at = now() WHERE ticket_hash = %s AND user_id = %s AND used_at IS NULL AND expires_at > now() RETURNING sub, email, user_id",
                (sha(body.link_ticket.strip()), p.user_id),
            )
            t = cur.fetchone()
            if not t or str(t["user_id"]) != p.user_id:
                raise fail("link_invalid", 400, "This link request has expired. Please try Continue with Google again.")
            cur.execute("SELECT 1 FROM mb_auth.google_identities WHERE sub = %s OR user_id = %s", (t["sub"], p.user_id))
            if cur.fetchone():
                raise fail("already_linked", 409, "A Google account is already linked.")
            cur.execute("INSERT INTO mb_auth.google_identities (sub, user_id, email) VALUES (%s, %s, %s)", (t["sub"], p.user_id, t["email"]))
            P._audit(cur, "google.link", p.user_id)
        notify(p.user_id, "google_linked")
        return {"ok": True}

    # ================================================== passkeys (PASSKEYS)
    def pk():
        from . import passkeys

        return passkeys

    def challenge_row(cur, cid: str, purpose: str) -> dict:
        c_id = _uuid_or_none(cid)
        cur.execute(
            "UPDATE mb_auth.webauthn_challenges SET used_at = now() WHERE id = %s AND purpose = %s AND used_at IS NULL AND expires_at > now() RETURNING *",
            (c_id, purpose),
        )
        r = cur.fetchone() if c_id else None
        if not r:
            raise fail("passkey_invalid", 400, "That did not work. Please try again.")
        return r

    def bootstrap_or_fresh(cur, p: Principal, action: str) -> None:
        """Adding a factor is a factor change (step-up), except a staff account's first factor."""
        if is_staff(cur, p.user_id) and not any(factors(cur, p.user_id).values()):
            return
        if not stepup.is_fresh(p, S.step_up_window_s):
            P._audit(cur, action, p.user_id, "denied", {"reason": "step_up_required"})
            raise fail("step_up_required", 403, "Please confirm it is you again first.")

    @when(F.passkeys, app.post("/api/v2/auth/passkeys/register/options"))
    def passkey_register_options(p: Principal = Depends(h.principal)):
        gate(F.passkeys)
        with tx("mb_auth") as cur:
            bootstrap_or_fresh(cur, p, "passkey.add")
            cur.execute("SELECT credential_id FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL", (p.user_id,))
            exclude = [bytes(r["credential_id"]) for r in cur.fetchall()]
            ch = pk().new_challenge()
            cur.execute(
                "INSERT INTO mb_auth.webauthn_challenges (purpose, user_id, session_id, challenge, expires_at) VALUES ('register', %s, %s, %s, now() + interval '5 minutes') RETURNING id",
                (p.user_id, p.session_id, ch),
            )
            cid = str(cur.fetchone()["id"])
        opts = pk().registration_options(F.webauthn_rp_id, F.webauthn_rp_name, uuid.UUID(p.user_id).bytes, p.email or "MedBridge user", ch, exclude)
        return {"challenge_id": cid, "publicKey": opts}

    @when(F.passkeys, app.post("/api/v2/auth/passkeys/register/verify", status_code=201))
    def passkey_register_verify(body: PasskeyVerifyIn, p: Principal = Depends(h.principal)):
        gate(F.passkeys)
        with tx("mb_auth") as cur:
            ch = challenge_row(cur, body.challenge_id, "register")
            if str(ch["user_id"]) != p.user_id or str(ch["session_id"]) != p.session_id:
                raise fail("passkey_invalid", 400, "That did not work. Please try again.")
        try:
            v = pk().verify_registration(body.credential, bytes(ch["challenge"]), F.webauthn_rp_id, F.webauthn_origins)
        except pk().PasskeyError as e:
            with tx("mb_auth") as cur:
                P._audit(cur, "passkey.add", p.user_id, "denied", {"reason": e.reason})
            raise fail("passkey_invalid", 400, "That did not work. Please try again.") from None
        transports = [t for t in (body.credential.get("response", {}).get("transports") or []) if isinstance(t, str)][:6]
        with tx("mb_auth") as cur:
            cur.execute("SELECT 1 FROM mb_auth.webauthn_credentials WHERE credential_id = %s", (v.credential_id,))
            if cur.fetchone():
                raise fail("passkey_exists", 409, "This passkey is already saved.")
            cur.execute(
                "INSERT INTO mb_auth.webauthn_credentials (user_id, credential_id, public_key, sign_count, transports, aaguid, backed_up, label, rp_id)"
                " VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
                (
                    p.user_id,
                    v.credential_id,
                    v.credential_public_key,
                    v.sign_count,
                    transports,
                    str(v.aaguid),
                    bool(v.credential_backed_up),
                    body.label.strip()[:60] or "Passkey",
                    F.webauthn_rp_id,
                ),
            )
            kid = str(cur.fetchone()["id"])
            # a passkey with user verification is a strong factor: this session now counts as two-step
            P._audit(cur, "passkey.add", p.user_id, details={"passkey": kid})
            out = P._elevate(cur, p.session_id, p.user_id)  # aal2; the session's aal1 refresh tokens are retired
        notify(p.user_id, "passkey_added")
        return cookies.token_response(S, {**out, "passkey_id": kid}, 201)

    @when(F.passkeys, app.post("/api/v2/auth/passkeys/login/options"))
    def passkey_login_options(body: PasskeyOptionsIn, request: Request):
        gate(F.passkeys)
        with tx("mb_auth") as cur:
            P._limit(cur, "passkey_ip", ip_of(request))
            allow: list[bytes] = []
            flow = None
            if body.flow_id:
                fl = open_flow(cur, body.flow_id)
                if "passkey" not in fl["methods"]:
                    raise fail("method_not_allowed", 403, "Please use another way.")
                flow = str(fl["id"])
                cur.execute("SELECT credential_id FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL", (fl["user_id"],))
                allow = [bytes(r["credential_id"]) for r in cur.fetchall()]
            ch = pk().new_challenge()
            cur.execute(
                "INSERT INTO mb_auth.webauthn_challenges (purpose, flow_id, challenge, expires_at) VALUES ('login', %s, %s, now() + interval '5 minutes') RETURNING id",
                (flow, ch),
            )
            cid = str(cur.fetchone()["id"])
        return {"challenge_id": cid, "publicKey": pk().authentication_options(F.webauthn_rp_id, ch, allow)}

    def check_assertion(cur, credential: dict, challenge: bytes, user_id: str | None) -> dict:
        try:
            cred_id = pk().credential_id_of(credential)
        except pk().PasskeyError:
            raise fail("passkey_invalid", 400, "That did not work. Please try again.") from None
        cur.execute("SELECT * FROM mb_auth.webauthn_credentials WHERE credential_id = %s AND revoked_at IS NULL FOR UPDATE", (cred_id,))
        row = cur.fetchone()
        if not row or (user_id and str(row["user_id"]) != user_id):
            raise fail("passkey_invalid", 400, "That did not work. Please try again.")
        try:
            v = pk().verify_authentication(credential, challenge, F.webauthn_rp_id, F.webauthn_origins, bytes(row["public_key"]), int(row["sign_count"]))
        except pk().PasskeyError as e:
            P._audit(cur, "passkey.use", str(row["user_id"]), "denied", {"reason": e.reason, "passkey": str(row["id"])})
            raise fail("passkey_invalid", 400, "That did not work. Please try again.") from None
        cur.execute("UPDATE mb_auth.webauthn_credentials SET sign_count = %s, last_used_at = now() WHERE id = %s", (v.new_sign_count, row["id"]))
        return row

    @when(F.passkeys, app.post("/api/v2/auth/passkeys/login/verify"))
    def passkey_login_verify(body: PasskeyVerifyIn, request: Request):
        gate(F.passkeys)
        same_site(request)
        ip = ip_of(request)
        refusal: AuthError | None = None
        with tx("mb_auth") as cur:
            P._limit(cur, "passkey_ip", ip)
            ch = challenge_row(cur, body.challenge_id, "login")
            fl = None
            if ch["flow_id"]:
                cur.execute("SELECT * FROM mb_auth.login_flows WHERE id = %s AND consumed_at IS NULL AND expires_at > now() FOR UPDATE", (ch["flow_id"],))
                fl = cur.fetchone()
                if not fl:
                    raise fail("flow_invalid", 400, "Please sign in again.")
            try:
                row = check_assertion(cur, body.credential, bytes(ch["challenge"]), str(fl["user_id"]) if fl else None)
            except AuthError as e:
                refusal = e  # keep the audit row and the used challenge
            if not refusal:
                uid = str(row["user_id"])
                cur.execute("SELECT status FROM mb.users WHERE id = %s", (uid,))
                if cur.fetchone()["status"] != "active":
                    raise fail("passkey_invalid", 400, "That did not work. Please try again.")
                if fl:
                    cur.execute("UPDATE mb_auth.login_flows SET consumed_at = now() WHERE id = %s", (fl["id"],))
        if refusal:
            raise refusal
        method = f"{fl['first_factor']}+passkey" if fl else "passkey"
        return session(uid, body.device_label, ip, "aal2", method, True, request)

    @when(F.passkeys, app.post("/api/v2/auth/passkeys/reauth/options"))
    def passkey_reauth_options(p: Principal = Depends(h.principal)):
        gate(F.passkeys)
        with tx("mb_auth") as cur:
            cur.execute("SELECT credential_id FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL", (p.user_id,))
            allow = [bytes(r["credential_id"]) for r in cur.fetchall()]
            if not allow:
                raise fail("not_found", 404, "not_found")
            ch = pk().new_challenge()
            cur.execute(
                "INSERT INTO mb_auth.webauthn_challenges (purpose, user_id, session_id, challenge, expires_at) VALUES ('reauth', %s, %s, %s, now() + interval '5 minutes') RETURNING id",
                (p.user_id, p.session_id, ch),
            )
            cid = str(cur.fetchone()["id"])
        return {"challenge_id": cid, "publicKey": pk().authentication_options(F.webauthn_rp_id, ch, allow)}

    @when(F.passkeys, app.post("/api/v2/auth/passkeys/reauth/verify"))
    def passkey_reauth_verify(body: PasskeyVerifyIn, p: Principal = Depends(h.principal)):
        gate(F.passkeys)
        refusal: AuthError | None = None
        with tx("mb_auth") as cur:
            ch = challenge_row(cur, body.challenge_id, "reauth")
            if str(ch["user_id"]) != p.user_id or str(ch["session_id"]) != p.session_id:
                raise fail("passkey_invalid", 400, "That did not work. Please try again.")
            try:
                check_assertion(cur, body.credential, bytes(ch["challenge"]), p.user_id)
            except AuthError as e:
                refusal = e
            if not refusal:
                # a verified passkey is a strong factor: fresh for deletes (reauth_at) and staff step-up (mfa_at)
                cur.execute("UPDATE mb_auth.sessions SET reauth_at = now(), mfa_at = CASE WHEN aal = 'aal2' THEN now() ELSE mfa_at END WHERE id = %s", (p.session_id,))
                P._audit(cur, "session.reauth", p.user_id, details={"method": "passkey"})
        if refusal:
            raise refusal
        return {"ok": True, "method": "passkey", "fresh_for_s": S.step_up_window_s}

    @when(F.passkeys, app.get("/api/v2/auth/passkeys"))
    def passkey_list(p: Principal = Depends(h.principal)):
        gate(F.passkeys)
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT id, label, created_at, last_used_at, backed_up FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL ORDER BY created_at",
                (p.user_id,),
            )
            return {"items": [{**r, "id": str(r["id"])} for r in cur.fetchall()]}

    @when(F.passkeys, app.post("/api/v2/auth/passkeys/{kid}/remove"))
    def passkey_remove(kid: str, p: Principal = Depends(h.principal)):
        gate(F.passkeys)
        stepup.require(P, p, S.step_up_window_s, "passkey.remove")
        with tx("mb_auth") as cur:
            f = factors(cur, p.user_id)
            cur.execute("SELECT count(*) AS n FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL", (p.user_id,))
            n = cur.fetchone()["n"]
            if is_staff(cur, p.user_id) and not f["totp"] and n <= 1:
                raise fail("last_factor", 409, "Add another passkey or an authenticator first: a staff account always keeps a second step.")
            cur.execute(
                "UPDATE mb_auth.webauthn_credentials SET revoked_at = now() WHERE id = %s AND user_id = %s AND revoked_at IS NULL RETURNING id", (_uuid_or_none(kid), p.user_id)
            )
            if not cur.fetchone():
                raise fail("not_found", 404, "not_found")
            P._audit(cur, "passkey.remove", p.user_id, details={"passkey": kid})
        notify(p.user_id, "passkey_removed")
        return {"ok": True}

    return AccountHooks(approved_invite=approved_invite, member_invite=member_invite)
