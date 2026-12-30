"""GAPS (d), rows 10.16, P42-28, P43-19, P43-20: a platform admin deletes a REAL user's account with a grace period
(admin-lifecycle PLAN.md section 9, recommended options), behind SAAS_FLAG_ACCOUNT_DELETION (pinned off in
render.production.yaml) and never on the review site. Synthetic @example.test data only in every test.

* Request (Delete account, from View details): platform admin with a two-step session, a fresh step-up and a reason
  (5 to 200 characters). The database (0070 adm_account_delete_request) suspends the account at once, ends its
  sessions and writes a ledger row (mb.admin_account_deletions, kind 'account', status requested) with
  execute_after = now + SAAS_ACCOUNT_DELETION_GRACE_DAYS (default 30, 7 to 90). Refused: yourself, the owner's
  protected accounts, accounts with clinic or platform roles (their roles go first), a second open request.
* Notice: one email to the account's address through the existing sender (mailer.py, shared budget, priority
  notice), in the account's language (EN, TE or HI), template account_deletion_notice: the number of days only, no
  health information. Whether it went out is audited (account.delete_notice, outcome success or error); a notice
  that could not be sent does not undo the request (the admin sees notice_sent false).
* Cancel during the grace period: step-up and reason; the account gets its earlier status back.
* Finish after the grace period: a platform admin (step-up), or the scheduler job account_deletion_due (jobs.py).
  It runs the existing close path rights_close_core (0021): data erased except clinic-kept records, sign-in removed,
  tombstone kept for restores. An account reactivated meanwhile is not deleted (the request ends as cancelled).
* Export before delete (P43-21) is an open owner decision: not built. The ledger row carries export.status
  (not_required today) and the database refuses to finish while account_deletion_policy() asks for an export that is
  not done, so the step can be inserted later without changing this flow.
"""

from __future__ import annotations

import logging
import re
from collections.abc import Callable
from dataclasses import dataclass, replace

import psycopg
from fastapi import Depends, FastAPI
from pydantic import BaseModel, Field

from .app import PLATFORM_TENANT, Ctx, Problem
from .db import tx
from .flags import Flags
from .mailer import EmailUnavailable, Mailer, localized
from .settings import SaasSettings

log = logging.getLogger("medbridge.saas.account_deletion")
UUID_RE = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    mailer: Mailer
    context: Callable
    require_mfa: Callable
    step_up: Callable
    audit: Callable


class ReasonIn(BaseModel):
    reason: str = Field(min_length=5, max_length=200)


def _map(msg: str) -> tuple[int, str, str]:
    head, sep, rest = msg.partition(": ")
    known = {
        "forbidden": (403, "forbidden"),
        "not_found": (404, "not_found"),
        "step_up_required": (403, "step_up_required"),
        "protected": (409, "protected_account"),
        "rate_limited": (429, "rate_limited"),
        "refused": (409, "refused"),
    }
    st, code = known.get(head, (409, "refused")) if sep else (409, "refused")
    text = rest if sep else msg
    return st, code, (text[:1].upper() + text[1:]).rstrip(".") + "."


def register(app: FastAPI, h: Helpers) -> None:
    S, F = h.s, h.flags

    def rid(v: str) -> str:
        if not UUID_RE.match(v or ""):
            raise Problem(404, "not_found", "No such record.")
        return v.lower()

    def gate(c: Ctx, action: str, target: str | None) -> None:
        """Platform admin on the platform tenant with a two-step session, the flag on, not the review site."""
        h.require_mfa(c)
        why = None
        if c.tenant_id != PLATFORM_TENANT or "platform_admin" not in c.roles:
            why, err = "not_platform_admin", Problem(403, "forbidden", "Only a platform admin can do this.")
        elif not F.account_deletion or S.env == "review":
            why, err = "feature_off", Problem(404, "not_found", "This is not turned on here.")
        elif target and target in F.protected_admin_ids:
            why, err = "protected_account", Problem(409, "protected_account", "This account is protected. It can only be changed from the owner's terminal.")
        if why:
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, action, "user", target, outcome="denied", details={"reason": why})
            raise err

    def call(c: Ctx, action: str, target: str | None, sql: str, args: tuple, step_up: bool) -> dict:
        if step_up:
            try:
                h.step_up(c)
            except Problem:
                with tx("mb_app", c.db()) as cur:
                    h.audit(cur, c, action, "user", target, outcome="denied", details={"reason": "step_up_required"})
                raise
        with tx("mb_app", replace(c.db(), step_up=step_up)) as cur:
            try:
                with cur.connection.transaction():
                    cur.execute(sql, args)
                    return cur.fetchone()["r"]
            except psycopg.errors.RaiseException as e:
                st, code, msg = _map(str(e.diag.message_primary or "refused"))
                h.audit(cur, c, action, "user", target, outcome="denied", details={"reason": code})
                raise Problem(st, code, msg) from e

    @app.get("/api/v2/admin/platform/accounts/{uid}/deletion")
    def deletion_view(uid: str, c: Ctx = Depends(h.context)):
        u = rid(uid)
        gate(c, "account.deletion_read", u)
        out = call(c, "account.deletion_read", u, "SELECT adm_account_deletion_view(%s::uuid) AS r", (u,), False)
        out["grace_days"] = F.account_deletion_grace_days
        return out

    @app.post("/api/v2/admin/platform/accounts/{uid}/deletion")
    def deletion_request(uid: str, body: ReasonIn, c: Ctx = Depends(h.context)):
        u = rid(uid)
        gate(c, "account.delete_request", u)
        reason = body.reason.strip()
        if len(reason) < 5:
            raise Problem(422, "invalid", "Please give a reason (5 to 200 characters).")
        days = F.account_deletion_grace_days
        out = call(c, "account.delete_request", u, "SELECT adm_account_delete_request(%s::uuid, %s, %s) AS r", (u, reason, days), True)
        email, lang = out.pop("email", None), out.pop("language", None)
        sent = False
        if email:
            try:
                h.mailer.send(str(email), localized("account_deletion_notice", lang), {"days": days}, "notice")
                sent = True
            except EmailUnavailable as e:
                log.warning("deletion notice not sent: %s", e.code)
        call(c, "account.delete_notice", u, "SELECT adm_account_delete_notice(%s::uuid, %s) AS r", (out["id"], sent), False)
        out["notice_sent"] = sent
        return out

    @app.post("/api/v2/admin/platform/deletions/{did}/cancel")
    def deletion_cancel(did: str, body: ReasonIn, c: Ctx = Depends(h.context)):
        d = rid(did)
        gate(c, "account.delete_cancel", None)
        reason = body.reason.strip()
        if len(reason) < 5:
            raise Problem(422, "invalid", "Please give a reason (5 to 200 characters).")
        return call(c, "account.delete_cancel", None, "SELECT adm_account_delete_cancel(%s::uuid, %s) AS r", (d, reason), True)

    @app.post("/api/v2/admin/platform/deletions/{did}/finish")
    def deletion_finish(did: str, c: Ctx = Depends(h.context)):
        d = rid(did)
        gate(c, "account.delete_execute", None)
        return call(c, "account.delete_execute", None, "SELECT adm_account_delete_finish(%s::uuid) AS r", (d,), True)
