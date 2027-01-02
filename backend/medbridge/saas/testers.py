"""Named testers (owner approval 2027-01-01 15:45 CST; design: uat-prod/testers/DESIGN.md; migration 0071).

At most five named people run UAT on production with made-up patient data and see every feature that is still
switched off for everyone else. Every other account keeps exactly today's behaviour.

    SAAS_NAMED_TESTERS   off | on   master switch (default off; pinned off in render.production.yaml until the owner
                                    approves the change). Off: nothing below is built and the API is today's API.

tester_access(user): the master switch is on, the user has an open, unexpired mb.named_testers row, the account is
active with two-step sign-in on (authenticator or passkey), and the session is a two-step session (aal2).

How the gates consult it: with the switch on, create_app builds a second app from the same code (the tester app)
with the restricted features on (TESTER_FEATURES) and every CA-1 clinical area approved (testers are treated like
synthetic accounts for clinical content), sharing the auth provider, mailer and settings. TesterDispatch, the
outermost layer of the normal app, sends a request to the tester app only for a verified tester's two-step bearer
token; every other request (every other account, and every request without a bearer token) stays in the normal app.
Inside the tester app every authenticated request checks tester_access again in the database.

Made-up data (tester_made profiles): inside the tester app, medicine reads on a tester_made profile may use the built-in
synthetic medicine reference (local data, no network, no model; doc_intel.tester_made_profile). The data class stays
personal.

Memory (2027-01-01, local, production switches as pinned): the API with the master switch on (both apps) used about
5 MB more resident memory than with it off (83.7 MB against 78.6 MB after 600 requests), far under Render's 512 MB, so
the second app copy is kept (REPORT.md).

Never overridden for a tester: real payments and referrals, admin and account deletion, the job scheduler, email
(messaging email, prescription emails, the mailer and its budgets), security controls (MFA, Turnstile, rate limits in
PostgreSQL, CSP and headers) and external AI (a tester account is a real account: its data class stays personal, so
every model path that is synthetic-only stays closed).
"""

from __future__ import annotations

import logging
import re
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import datetime

import psycopg
from fastapi import Depends, FastAPI, Request
from pydantic import BaseModel, Field

from . import tokens
from .db import tx
from .flags import FlagError, Flags
from .settings import SaasSettings

log = logging.getLogger("medbridge.saas.testers")

MASTER_ENV = "SAAS_NAMED_TESTERS"
MAX_TESTERS = 5
DEFAULT_UNTIL = "2027-02-26T23:59:00+05:30"  # owner: default end of tester access (end of day in India)
CACHE_TTL_S = 15.0
# The restricted features a tester sees (Flags field names). Nothing else changes for a tester.
TESTER_FEATURES = (
    "records_library",
    "document_analysis",
    "medicine_reads",
    "connected_history",
    "which_doctor",
    "voice_assistant",
    "messaging",
    "credits",
    "next_steps",
)
# Needed by the records library (the originals are kept there); dropped for testers when the server has no sealed store
LIBRARY_FEATURES = ("records_library", "document_analysis", "medicine_reads")
# Never turned on for a tester, whatever TESTER_FEATURES says (checked by tester_flags and the tests)
NEVER = (
    "admin_deletion",
    "account_deletion",
    "job_scheduler",
    "messaging_email",
    "email_notifications",
    "rx_patient_notify",
    "resend_webhooks",
    "verification_writes",
    "real_patient_onboarding",
    "argon2_rehash",
)
_UUID = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


def master_on(environ: dict | None = None) -> bool:
    import os

    env = os.environ if environ is None else environ
    raw = (env.get(MASTER_ENV) or "off").strip().lower()
    if raw in ("on", "true", "1", "yes"):
        return True
    if raw in ("", "off", "false", "0", "no"):
        return False
    raise FlagError(f"{MASTER_ENV} must be on or off")


def tester_flags(flags: Flags, s: SaasSettings) -> tuple[Flags, tuple[str, ...]]:
    """The server flags with the tester features on (messaging at price 0). Returns (flags, features left out)."""
    from . import records

    on = dict.fromkeys(TESTER_FEATURES, True)
    f = replace(flags, **on, messaging_price_cents=0)
    left_out: tuple[str, ...] = ()
    try:
        records.check_startup(s, f)
    except RuntimeError:
        # no sealed store for originals on this server (SAAS_BLOB_ADAPTER): the library and what reads from it stay as
        # the server has them, and the API still starts (a restart must never take production down)
        keep = {k: getattr(flags, k) for k in LIBRARY_FEATURES}
        f = replace(f, **keep)
        left_out = tuple(k for k in LIBRARY_FEATURES if not keep[k])
        log.warning("named testers: %s left out (SAAS_BLOB_ADAPTER=postgres_sealed is not set)", ", ".join(left_out))
    for k in NEVER:
        if getattr(f, k) != getattr(flags, k):  # pragma: no cover - a guard against a future edit of TESTER_FEATURES
            raise FlagError(f"named testers must never change {k}")
    return f, left_out


def tester_approvals():
    """CA-1 for the tester app: every clinical area shown, as for a synthetic account (awaiting clinical sign-off)."""
    from . import clinical_gate

    return clinical_gate.Approvals({a: True for a in clinical_gate.AREAS}, {a: "named-tester-uat" for a in clinical_gate.AREAS})


def db_active(user_id: str) -> bool:
    """The database part of tester_access (open, unexpired row; active account; two-step sign-in on)."""
    if not _UUID.match(user_id or ""):
        return False
    with tx("mb_auth") as cur:
        cur.execute("SELECT mb.tester_active(%s::uuid) AS ok", (user_id,))
        return bool(cur.fetchone()["ok"])


def tester_access(master: bool, user_id: str, aal: str) -> bool:
    """The whole rule: master switch on, a two-step session, and the database part."""
    return bool(master) and aal == "aal2" and db_active(user_id)


def until(user_id: str) -> str | None:
    with tx("mb_auth") as cur:
        cur.execute("SELECT mb.tester_until(%s::uuid) AS t", (user_id,))
        t = cur.fetchone()["t"]
    return t.isoformat() if t else None


class Cache:
    """tester_active per user for CACHE_TTL_S in this process (one worker on Render); add and revoke clear it."""

    def __init__(self, ttl: float = CACHE_TTL_S, lookup: Callable[[str], bool] = db_active, size: int = 2000):
        self.ttl, self.lookup, self.size = ttl, lookup, size
        self._d: dict[str, tuple[float, bool]] = {}
        self._lock = threading.Lock()

    def active(self, user_id: str) -> bool:
        now = time.monotonic()
        with self._lock:
            hit = self._d.get(user_id)
            if hit and now - hit[0] < self.ttl:
                return hit[1]
        try:
            ok = self.lookup(user_id)
        except Exception:  # noqa: BLE001 - fail closed: the normal app answers
            log.warning("named testers: lookup failed; request stays in the normal app")
            return False
        with self._lock:
            if len(self._d) >= self.size:
                self._d.clear()
            self._d[user_id] = (now, ok)
        return ok

    def clear(self) -> None:
        with self._lock:
            self._d.clear()


def bearer_claims(scope: dict, secret: str, env: str) -> dict | None:
    for k, v in scope.get("headers") or ():
        if k == b"authorization":
            raw = v.decode("latin-1").strip()
            if raw[:7].lower() != "bearer ":
                return None
            try:
                return tokens.verify(raw[7:].strip(), secret, env=env)
            except tokens.TokenError:
                return None
    return None


class TesterDispatch:
    """Outermost ASGI layer of the normal app (only while the master switch is on): a verified tester's two-step
    bearer request goes to the tester app; everything else (lifespan included) goes on to the normal app unchanged."""

    def __init__(self, app, tester_app, cache: Cache, secret: str, env: str):
        self.app, self.tester_app, self.cache, self.secret, self.env = app, tester_app, cache, secret, env

    async def __call__(self, scope, receive, send):
        if scope.get("type") == "http":
            c = bearer_claims(scope, self.secret, self.env)
            if c and c.get("aal") == "aal2" and isinstance(c.get("sub"), str):
                from starlette.concurrency import run_in_threadpool

                if await run_in_threadpool(self.cache.active, c["sub"]):
                    await self.tester_app(scope, receive, send)
                    return
        await self.app(scope, receive, send)


# ---------------------------------------------------------------- Platform Admin
class AddIn(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    reason: str = Field(min_length=5, max_length=200)
    expires_at: str | None = Field(default=None, max_length=40)


class RevokeIn(BaseModel):
    reason: str = Field(min_length=5, max_length=200)


@dataclass
class Helpers:
    s: SaasSettings
    master: bool
    cache: Cache | None
    context: Callable
    require_mfa: Callable
    step_up: Callable
    audit: Callable


def _map(msg: str) -> tuple[int, str, str]:
    head, sep, rest = msg.partition(": ")
    known = {
        "forbidden": (403, "forbidden"),
        "not_found": (404, "not_found"),
        "step_up_required": (403, "step_up_required"),
        "refused": (409, "refused"),
    }
    st, code = known.get(head, (409, "refused")) if sep else (409, "refused")
    text = rest if sep else msg
    return st, code, (text[:1].upper() + text[1:]).rstrip(".") + "."


def _when(raw: str | None) -> datetime:
    from .app import Problem

    try:
        t = datetime.fromisoformat((raw or DEFAULT_UNTIL).replace("Z", "+00:00"))
    except ValueError as e:
        raise Problem(422, "invalid", "Please give the end date as a date and time with its zone.") from e
    if t.tzinfo is None:
        raise Problem(422, "invalid", "Please give the end date as a date and time with its zone.")
    return t


def register(app: FastAPI, h: Helpers) -> None:
    """GET/POST /api/v2/admin/platform/testers and POST .../testers/{id}/revoke (platform admin, two-step session)."""
    from .app import PLATFORM_TENANT, Ctx, Problem

    S = h.s

    def gate(c: Ctx, action: str, target: str | None, write: bool) -> None:
        h.require_mfa(c)
        why = None
        if c.tenant_id != PLATFORM_TENANT or "platform_admin" not in c.roles:
            why, err = "not_platform_admin", Problem(403, "forbidden", "Only a platform admin can do this.")
        elif write and S.env == "review":
            why, err = "read_only", Problem(409, "refused", "Settings are read-only on the review site.")
        if why:
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, action, "named_tester", target, outcome="denied", details={"reason": why})
            raise err

    def call(c: Ctx, action: str, target: str | None, sql: str, args: tuple, step_up: bool) -> dict:
        if step_up:
            try:
                h.step_up(c)
            except Problem:
                with tx("mb_app", c.db()) as cur:
                    h.audit(cur, c, action, "named_tester", target, outcome="denied", details={"reason": "step_up_required"})
                raise
        with tx("mb_app", replace(c.db(), step_up=step_up)) as cur:
            try:
                with cur.connection.transaction():
                    cur.execute(sql, args)
                    return cur.fetchone()["r"]
            except psycopg.errors.RaiseException as e:
                st, code, msg = _map(str(e.diag.message_primary or "refused"))
                h.audit(cur, c, action, "named_tester", target, outcome="denied", details={"reason": code})
                raise Problem(st, code, msg) from e

    @app.get("/api/v2/admin/platform/testers")
    def testers_list(c: Ctx = Depends(h.context)):
        gate(c, "tester.list", None, False)
        out = call(c, "tester.list", None, "SELECT adm_testers_list() AS r", (), False)
        out["master_switch"] = h.master
        out["default_until"] = DEFAULT_UNTIL
        out["editable"] = S.env != "review"
        return out

    @app.post("/api/v2/admin/platform/testers", status_code=201)
    def testers_add(body: AddIn, c: Ctx = Depends(h.context)):
        gate(c, "tester.add", None, True)
        reason = body.reason.strip()
        if len(reason) < 5:
            raise Problem(422, "invalid", "Please give a reason (5 to 200 characters).")
        out = call(c, "tester.add", None, "SELECT adm_tester_add(%s, %s, %s) AS r", (body.email.strip().lower(), reason, _when(body.expires_at)), True)
        if h.cache is not None:
            h.cache.clear()
        return out

    @app.post("/api/v2/admin/platform/testers/{tid}/revoke")
    def testers_revoke(tid: str, body: RevokeIn, c: Ctx = Depends(h.context)):
        if not _UUID.match(tid or ""):
            raise Problem(404, "not_found", "No such named tester.")
        gate(c, "tester.revoke", tid, True)
        reason = body.reason.strip()
        if len(reason) < 5:
            raise Problem(422, "invalid", "Please give a reason (5 to 200 characters).")
        out = call(c, "tester.revoke", tid, "SELECT adm_tester_revoke(%s::uuid, %s) AS r", (tid.lower(), reason), False)
        if h.cache is not None:
            h.cache.clear()
        return out


# ---------------------------------------------------------------- what a tester's web app reads
def options_hook(base_flags: Flags, features: tuple[str, ...], provider, master: bool) -> Callable[[Request, dict], dict]:
    """GET /auth/options in the tester app: the tester view for a verified tester; the server's view otherwise."""

    def hook(request: Request, view: dict) -> dict:
        auth = request.headers.get("authorization", "")
        uid = None
        if auth[:7].lower() == "bearer ":
            try:
                p = provider.authenticate(auth[7:].strip())
                if tester_access(master, p.user_id, p.aal):
                    uid = p.user_id
            except Exception:  # noqa: BLE001 - not a tester: the server's view
                uid = None
        if uid is None:
            out = base_flags.public_view()
            out["clinical_approval"] = getattr(request.app.state, "base_clinical_public", {})
            return out
        view.update(tester=True, tester_until=until(uid), effective_features=list(features))
        return view

    return hook
