"""M15 (owner, 2026-12-24): the invite-only pilot on production (owner's family, friends, family doctor).

Not a commercial launch and not a medical service. With SAAS_FLAG_INVITE_PILOT on (flags.py), only the
addresses on SAAS_PILOT_ALLOWED_EMAILS can create an account (accounts.py). Each such account is marked in
mb_auth.pilot_accounts (migration 0056) and is a real account (not synthetic), so:

* it must read and accept the pilot notice (NOTICE_VERSION) once before any workspace opens: until then every
  workspace route answers 403 pilot_notice_required (app.context) and the web app shows the notice;
* AI features are not available to it (ai_blocked): the routes answer "not available during the pilot" and
  nothing is sent to any provider;
* a platform admin can revoke it (sign-in off, every session ended, audit pilot.revoke).

The same revoke closes a patient test account from the M14 sign-up test window (a synthetic account on
production that is not a verification account), which cleanup-onboarding-test.sql refuses because it owns
patient records. Whether pilot users may enter their real health information is the owner's decision
(pending); this code does not decide it: the allow-list and the notice are the only controls.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass

from fastapi import Depends, FastAPI, Request
from pydantic import BaseModel, Field

from . import open_pilot as op
from .app import PLATFORM_TENANT, Problem, _uuid
from .db import tx
from .flags import OPEN_PILOT_DAY_ZONE, Flags, _iso
from .settings import SaasSettings
from .verification import USER_IDS

VERIFY_IDS = list(USER_IDS)  # the six production verification accounts are never test-window accounts

# Bump when the notice text changes (frontend/src/saas/shell/pilotNotice.ts keeps the same value): everyone
# accepts the new version once.
# Open pilot (2026-12-27): the text now says made-up information only and testing only, so every pilot account
# (pilot list and open sign-ups) accepts this version once.
NOTICE_VERSION = "pilot-2026-12-27"

AI_PILOT_TEXT = {
    "en": "AI features are not available during the pilot. Nothing was sent to any AI service.",
    "te": "పైలట్ సమయంలో AI సౌకర్యాలు అందుబాటులో లేవు. ఏ AI సేవకూ ఏదీ పంపబడలేదు.",
    "hi": "पायलट के दौरान AI सुविधाएँ उपलब्ध नहीं हैं। किसी भी AI सेवा को कुछ नहीं भेजा गया।",
}


def ai_blocked(cur, user_id: str) -> bool:
    """True when the acting account is a real (non-synthetic) account: AI stays for synthetic data only
    (owner rule until Groq zero data retention and terms are verified). Any database role can read its own
    users row (mb_app through RLS, mb_auth directly)."""
    cur.execute("SELECT is_synthetic FROM mb.users WHERE id = %s", (user_id,))
    r = cur.fetchone()
    return not (r and r["is_synthetic"])


def ai_problem(lang: str = "en") -> Problem:
    return Problem(403, "ai_pilot_off", AI_PILOT_TEXT.get(lang, AI_PILOT_TEXT["en"]))


def notice_required(cur, user_id: str) -> bool:
    """A pilot account that has not accepted the current notice (mb_auth role)."""
    cur.execute("SELECT notice_version FROM mb_auth.pilot_accounts WHERE user_id = %s AND revoked_at IS NULL", (user_id,))
    r = cur.fetchone()
    return bool(r) and r["notice_version"] != NOTICE_VERSION


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    provider: object
    principal: Callable
    context: Callable
    require_mfa: Callable
    step_up: Callable


class AcceptIn(BaseModel):
    version: str = Field(max_length=40)


class RevokeIn(BaseModel):
    reason: str = Field(default="", max_length=200)


def register(app: FastAPI, h: Helpers) -> None:
    P = h.provider

    @app.get("/api/v2/me/pilot")
    def my_pilot(p=Depends(h.principal)):
        with tx("mb_auth") as cur:
            cur.execute("SELECT notice_version, accepted_at FROM mb_auth.pilot_accounts WHERE user_id = %s AND revoked_at IS NULL", (p.user_id,))
            r = cur.fetchone()
        return {"pilot": bool(r), "notice_required": bool(r) and r["notice_version"] != NOTICE_VERSION, "version": NOTICE_VERSION}

    @app.post("/api/v2/me/pilot/accept")
    def accept(body: AcceptIn, p=Depends(h.principal)):
        if body.version != NOTICE_VERSION:
            raise Problem(409, "notice_changed", "The pilot notice changed. Please read it again.")
        with tx("mb_auth") as cur:
            cur.execute(
                "UPDATE mb_auth.pilot_accounts SET notice_version = %s, accepted_at = now() WHERE user_id = %s AND revoked_at IS NULL RETURNING accepted_at",
                (NOTICE_VERSION, p.user_id),
            )
            r = cur.fetchone()
            if not r:
                raise Problem(404, "not_found", "This account is not a pilot account.")
            P._audit(cur, "pilot.notice_accept", p.user_id, details={"version": NOTICE_VERSION})
        return {"ok": True, "version": NOTICE_VERSION, "accepted_at": r["accepted_at"]}

    def platform_admin(c) -> None:
        h.require_mfa(c)
        if c.tenant_id != PLATFORM_TENANT or "platform_admin" not in c.roles:
            raise Problem(403, "forbidden", "Only a platform admin can manage pilot accounts.")

    TEST_WINDOW_SQL = (
        # M14 test-window patients: synthetic accounts on production that are not verification accounts and not
        # seed people (the seed never runs on production), with a patient membership on the platform tenant
        "SELECT u.id, u.email, u.display_name, u.status::text AS status, u.created_at, 'test_window' AS kind, NULL::text AS notice_version,"
        " NULL::timestamptz AS accepted_at, NULL::timestamptz AS revoked_at, 'test_window' AS joined, " + op.LAST_SIGN_IN_SQL.format(u="u.id") + " AS last_sign_in"
        " FROM mb.users u"
        " WHERE u.is_synthetic AND NOT (u.id = ANY(%s::uuid[])) AND EXISTS (SELECT 1 FROM mb.memberships m WHERE m.user_id = u.id AND m.tenant_id = %s AND m.role_code = 'patient')"
        " AND NOT EXISTS (SELECT 1 FROM mb_auth.pilot_accounts a WHERE a.user_id = u.id)"
    )

    @app.get("/api/v2/admin/pilot/accounts")
    def list_accounts(request: Request, c=Depends(h.context)):
        platform_admin(c)
        with tx("mb_auth") as cur:
            cur.execute(
                "SELECT u.id, u.email, u.display_name, u.status::text AS status, a.added_at AS created_at, a.kind, a.notice_version, a.accepted_at, a.revoked_at,"
                " " + op.VIA_SQL.format(u="a.user_id") + " AS joined, " + op.LAST_SIGN_IN_SQL.format(u="a.user_id") + " AS last_sign_in"
                " FROM mb_auth.pilot_accounts a JOIN mb.users u ON u.id = a.user_id ORDER BY a.added_at DESC LIMIT 1000"
            )
            items = [dict(r) for r in cur.fetchall()]
            counts = op.counts(cur)
            if h.s.env == "prod":
                cur.execute(TEST_WINDOW_SQL + " ORDER BY u.created_at DESC LIMIT 200", (VERIFY_IDS, PLATFORM_TENANT))
                items += [dict(r) for r in cur.fetchall()]
            P._audit(cur, "pilot.list", c.p.user_id, details={"count": len(items)})
        for i in items:
            i["id"] = str(i["id"])
            i["notice_current"] = i["notice_version"] == NOTICE_VERSION
        f = h.flags
        open_view = {
            # the open pilot's limits for the admin (patients and applicants together; the day is the India day)
            "on": f.open_pilot_on,
            "flag": f.open_pilot,
            "total": counts["total"],
            "max": f.open_pilot_max,
            "today": counts["today"],
            "daily_max": f.open_pilot_daily_max,
            "ends_at": _iso(f.pilot_until) if f.pilot_until else None,
            "day_zone": OPEN_PILOT_DAY_ZONE,
        }
        mailer = getattr(request.app.state, "mailer", None)
        email = mailer.usage() if mailer is not None and f.email else None  # every email this month and today (no address)
        return {"items": items, "pilot_open": f.pilot_open, "notice_version": NOTICE_VERSION, "open_pilot": open_view, "email": email}

    @app.post("/api/v2/admin/pilot/accounts/{uid}/revoke")
    def revoke(uid: str, body: RevokeIn, c=Depends(h.context)):
        """Sign-in off for a pilot account (or an M14 test-window patient): status suspended, every session,
        known browser and open sign-in flow ended, the pilot marker revoked. Records stay (export or deletion on
        request goes through the data rights routes). Needs a fresh authenticator code."""
        platform_admin(c)
        h.step_up(c)
        target = _uuid(uid)
        if target == c.p.user_id:
            raise Problem(409, "refused", "You cannot revoke your own account.")
        with tx("mb_auth") as cur:
            cur.execute("SELECT 1 FROM mb_auth.pilot_accounts WHERE user_id = %s", (target,))
            pilot = cur.fetchone() is not None
            test_window = False
            if not pilot and h.s.env == "prod":
                cur.execute(TEST_WINDOW_SQL + " AND u.id = %s", (VERIFY_IDS, PLATFORM_TENANT, target))
                test_window = cur.fetchone() is not None
            if not pilot and not test_window:
                raise Problem(404, "not_found", "That is not a pilot or test account.")
            cur.execute(
                "SELECT 1 FROM mb.memberships m JOIN mb.roles r ON r.code = m.role_code WHERE m.user_id = %s AND m.status = 'active' AND m.role_code = 'platform_admin'", (target,)
            )
            if cur.fetchone():
                raise Problem(409, "refused", "A platform admin account is not revoked here.")
            cur.execute("UPDATE mb.users SET status = 'suspended' WHERE id = %s AND status = 'active'", (target,))
            cur.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (target,))
            cur.execute("UPDATE mb_auth.known_devices SET revoked_at = now() WHERE user_id = %s AND revoked_at IS NULL", (target,))
            cur.execute("UPDATE mb_auth.login_flows SET consumed_at = now() WHERE user_id = %s AND consumed_at IS NULL", (target,))
            if pilot:
                cur.execute("UPDATE mb_auth.pilot_accounts SET revoked_at = coalesce(revoked_at, now()) WHERE user_id = %s", (target,))
            P._audit(cur, "pilot.revoke", c.p.user_id, details={"target": target, "kind": "pilot" if pilot else "test_window", "reason": body.reason.strip()[:200]})
        return {"ok": True, "id": target, "status": "suspended"}
