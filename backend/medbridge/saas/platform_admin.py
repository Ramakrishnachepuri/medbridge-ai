"""P4.1 (owner-approved consolidated assessment 2026-12-28, Platform Admin Phase 1, recommended options): the
Platform Admin dashboards. Synthetic data only in every test.

* Lists: Accounts, Doctors, Clinics (organisations) and Applications with server-side status filter, search on
  names and emails (2 to 64 characters, never clinical fields), sort and paging, and the counts for the tiles
  (adm_platform_list, migration 0057). Active (Pending, Waiting) by default, so suspended people's names are
  not sent unless asked.
* Public registration switch: an app-level setting stored in the database (feature flag
  registration.open_pilot, default on). It can only close open sign-ups or reopen them within what the server
  environment allows (SAAS_FLAG_OPEN_PILOT, the invite pilot and SAAS_PILOT_UNTIL always win). Changing it
  needs a fresh step-up (5 minutes), a reason, is rate limited and audited (registration.open or
  registration.close, plus flag.set from the database function). It changes no environment variable and
  only takes effect where this code is deployed.
* Provider status: the F0 registry (providers.status) without secrets, URLs or capability details beyond where
  a service runs, its region and its cost class.

Who: a platform admin on the platform tenant with a two-step session, checked here and again in the database
(adm_platform, aal2). Platform admin itself stays with the existing accounts (the owner's two): it cannot be
given by invitation in pilot modes, by an application or by registration (flags.platform_admin_locked,
0052, 0056); protection by user id is P4.2 (0058, admin_record_state). Every read of personal data and every
change writes an audit row; a refusal writes one with outcome denied. Search text is never stored.
"""

from __future__ import annotations

import json
import re
import time
from collections.abc import Callable
from dataclasses import dataclass, replace

import psycopg
from fastapi import Depends, FastAPI, Request
from pydantic import BaseModel, Field

from . import open_pilot as op
from . import providers
from .app import PLATFORM_TENANT, Ctx, Problem
from .db import tx
from .flags import OPEN_PILOT_DAY_ZONE, Flags, _iso
from .settings import SaasSettings

REG_FLAG = "registration.open_pilot"
LIST_KINDS = ("accounts", "doctors", "clinics", "applications")
SORTS = ("newest", "oldest", "name")
SWITCH_LIMIT = (10, 3600)  # changes per admin per hour (PLAN.md section 6)
SWITCH_BUCKET = "registration_switch:"
PROVIDER_FIELDS = ("slot", "service", "service_name", "interface", "adapter", "status", "activation", "available")
CAP_FIELDS = ("runs_on", "region", "cost")
REASON_SAFE = re.compile(r"^[A-Za-z0-9 ,.;:()'_/-]{0,160}$")


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    context: Callable
    require_mfa: Callable
    step_up: Callable
    audit: Callable


class RegistrationIn(BaseModel):
    on: bool
    reason: str = Field(min_length=5, max_length=200)


def _map(msg: str) -> tuple[int, str, str]:
    """A database refusal ("prefix: words") as a status, a code and a sentence."""
    head, sep, rest = msg.partition(": ")
    known = {"forbidden": (403, "forbidden"), "not_found": (404, "not_found"), "step_up_required": (403, "step_up_required")}
    st, code = known.get(head, (422, "invalid") if head == "refused" else (409, "refused")) if sep else (409, "refused")
    text = rest if sep else msg
    return st, code, (text[:1].upper() + text[1:]).rstrip(".") + "."


def registration_state(flags: Flags, switch: bool) -> dict:
    """Effective public registration: the server environment first, then the admin switch (env off always wins)."""
    if flags.env != "prod" or not flags.open_pilot or not flags.invite_pilot:
        reason = "server_off"
    elif not flags.pilot_open:
        reason = "ended"
    elif not switch:
        reason = "switch_off"
    else:
        reason = "open"
    return {"effective": reason == "open", "reason": reason}


def read_switch(cur, env: str) -> bool:
    """The database switch in its own savepoint; any error reads as closed (fail closed)."""
    try:
        with cur.connection.transaction():
            cur.execute("SELECT registration_switch(%s) AS on", (env,))
            r = cur.fetchone()
        return bool(r and r["on"])
    except psycopg.Error:
        return False


def safe_reason(text: str) -> str:
    """A provider's unavailability reason without anything that could be a value (no URL, no key, no '=')."""
    t = (text or "").strip()
    if not t:
        return ""
    if "://" in t or "=" in t or not REASON_SAFE.match(t) or re.search(r"[A-Za-z0-9_-]{24,}", t):
        return "not available"
    return t


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the P4.1 routes
    S = h.s
    F = h.flags

    def platform_admin(c: Ctx, action: str) -> None:
        h.require_mfa(c)
        if c.tenant_id != PLATFORM_TENANT or "platform_admin" not in c.roles:
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, action, "admin_list", None, outcome="denied", details={"reason": "not_platform_admin"})
            raise Problem(403, "forbidden", "Only a platform admin can open this.")

    # ---------------- lists ----------------
    @app.get("/api/v2/admin/platform/lists/{kind}")
    def platform_list(kind: str, status: str = "", q: str = "", sort: str = "newest", limit: int = 25, cursor: str = "", c: Ctx = Depends(h.context)):
        platform_admin(c, "platform.list_read")
        if kind not in LIST_KINDS:
            raise Problem(404, "not_found")
        q = q.strip()
        if len(q) == 1 or len(q) > 64:
            raise Problem(422, "invalid", "Search with 2 to 64 characters.")
        if sort not in SORTS or not re.fullmatch(r"[a-z]{0,12}", status) or not re.fullmatch(r"\d{0,6}", cursor) or not 10 <= limit <= 100:
            raise Problem(422, "invalid", "That filter is not valid.")
        params = {"status": status, "q": q, "sort": sort, "limit": limit, "offset": int(cursor or 0)}
        with tx("mb_app", c.db()) as cur:
            try:
                with cur.connection.transaction():
                    cur.execute("SELECT adm_platform_list(%s, %s::jsonb) AS r", (kind, json.dumps(params)))
                    out = cur.fetchone()["r"]
            except psycopg.errors.RaiseException as e:
                st, code, msg = _map(str(e.diag.message_primary or "refused"))
                h.audit(cur, c, "platform.list_read", "admin_list", kind, outcome="denied", details={"reason": code})
                raise Problem(st, code, msg) from e
        if kind == "accounts":
            from .pilot import NOTICE_VERSION

            for i in out["items"]:
                pa = i.get("pilot")
                if pa:
                    pa["notice_current"] = pa.get("notice_version") == NOTICE_VERSION
        nxt = out.pop("next_offset", None)
        out["next_cursor"] = str(nxt) if nxt is not None else None
        return out

    # ---------------- public registration ----------------
    def registration_view(cur, request: Request | None) -> dict:
        switch = read_switch(cur, S.env)
        c = op.counts(cur) if F.open_pilot else {"total": 0, "today": 0}
        mailer = getattr(request.app.state, "mailer", None) if request is not None else None
        return {
            "env": S.env,
            "editable": S.env != "review",
            "server": {"open_pilot": F.open_pilot, "invite_pilot": F.invite_pilot, "pilot_open": F.pilot_open, "ends_at": _iso(F.pilot_until) if F.pilot_until else None},
            "switch": switch,
            **registration_state(F, switch),
            "limits": {"total": c["total"], "max": F.open_pilot_max, "today": c["today"], "daily_max": F.open_pilot_daily_max, "day_zone": OPEN_PILOT_DAY_ZONE},
            "email": mailer.usage() if mailer is not None and F.email else None,
        }

    @app.get("/api/v2/admin/platform/registration")
    def registration_get(request: Request, c: Ctx = Depends(h.context)):
        platform_admin(c, "registration.read")
        with tx("mb_auth") as cur:
            view = registration_view(cur, request)
        with tx("mb_app", c.db()) as cur:
            h.audit(cur, c, "registration.read", "feature_flag", REG_FLAG, details={"switch": view["switch"], "effective": view["effective"]})
        return view

    @app.put("/api/v2/admin/platform/registration")
    def registration_set(body: RegistrationIn, request: Request, c: Ctx = Depends(h.context)):
        platform_admin(c, "registration.change")
        if S.env == "review":
            raise Problem(409, "refused", "Settings are read-only on the review site.")
        try:
            h.step_up(c)
        except Problem:
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, "registration.change", "feature_flag", REG_FLAG, outcome="denied", details={"reason": "step_up_required"})
            raise
        reason = body.reason.strip()
        if len(reason) < 5:
            raise Problem(422, "invalid", "Please give a reason (5 to 200 characters).")
        bucket = SWITCH_BUCKET + c.p.user_id
        with tx("mb_auth") as cur:
            cur.execute("SELECT count(*) AS n FROM mb_auth.attempts WHERE bucket = %s AND created_at > now() - make_interval(secs => %s)", (bucket, SWITCH_LIMIT[1]))
            if cur.fetchone()["n"] >= SWITCH_LIMIT[0]:
                limited = True
            else:
                limited = False
                cur.execute("INSERT INTO mb_auth.attempts (bucket) VALUES (%s)", (bucket,))
        if limited:
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, "registration.change", "feature_flag", REG_FLAG, outcome="denied", details={"reason": "rate_limited"})
            raise Problem(429, "rate_limited", "Too many changes. Please wait an hour and try again.")
        with tx("mb_app", replace(c.db(), step_up=True)) as cur:
            before = read_switch(cur, S.env)
            try:
                with cur.connection.transaction():
                    cur.execute("SELECT adm_flag_set(%s, %s, NULL, %s::jsonb) AS r", (REG_FLAG, S.env, json.dumps(body.on)))
                    cur.fetchone()
            except psycopg.errors.RaiseException as e:
                st, code, msg = _map(str(e.diag.message_primary or "refused"))
                h.audit(cur, c, "registration.change", "feature_flag", REG_FLAG, outcome="denied", details={"reason": code})
                raise Problem(st, code, msg) from e
            after = read_switch(cur, S.env)
            h.audit(
                cur,
                c,
                "registration.open" if body.on else "registration.close",
                "feature_flag",
                REG_FLAG,
                details={
                    "from": before,
                    "to": after,
                    "env": S.env,
                    "server_open_pilot": F.open_pilot,
                    "effective": registration_state(F, after)["effective"],
                    "reason": reason[:200],
                },
            )
        options_cache.clear()
        with tx("mb_auth") as cur:
            return registration_view(cur, request)

    # ---------------- provider status (F0 registry) ----------------
    @app.get("/api/v2/admin/platform/providers")
    def provider_status(c: Ctx = Depends(h.context)):
        platform_admin(c, "providers.read")
        items = []
        for row in providers.status(S.env):
            item = {k: row.get(k) for k in PROVIDER_FIELDS}
            caps = row.get("capabilities") or {}
            item["capabilities"] = {k: caps.get(k) for k in CAP_FIELDS if k in caps}
            item["reason"] = "" if row.get("available") else safe_reason(str(row.get("reason") or ""))
            items.append(item)
        with tx("mb_app", c.db()) as cur:
            h.audit(cur, c, "providers.read", "provider_registry", None, details={"slots": len(items)})
        counts = {s: sum(1 for i in items if i["status"] == s) for s in ("working", "mock", "needs_paid_activation", "none")}
        return {"env": S.env, "items": items, "counts": counts, "unavailable": sum(1 for i in items if not i["available"])}

    # ---------------- what GET /auth/options may say about open sign-ups ----------------
    options_cache: dict[str, tuple[float, bool]] = {}
    OPTIONS_TTL_S = 15.0

    def options_switch() -> bool:
        """The switch for the public sign-in page, cached for 15 s in this process (write paths read it
        uncached in their own transaction, so a flip is enforced at once; only this display can lag)."""
        hit = options_cache.get("on")
        if hit and time.monotonic() - hit[0] < OPTIONS_TTL_S:
            return hit[1]
        try:
            with tx("mb_auth") as cur:
                on = read_switch(cur, S.env)
        except Exception:  # noqa: BLE001 - the sign-in page shows closed rather than failing (fail closed)
            on = False
        options_cache["on"] = (time.monotonic(), on)
        return on

    app.state.registration_switch_cached = options_switch
