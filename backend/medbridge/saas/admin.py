"""Clinic and Admin workspace API (M4). Synthetic data only.

Thin routes over the adm_* database functions (db/migrations/0013_clinic_admin_workspace.sql). Each
route: (1) API wall: signed in, member of the tenant in X-MB-Tenant, two-step sign-in done, and for
sensitive actions a fresh step-up; (2) database wall: the function re-checks the roles in
role_permissions, aal2 and app.step_up, validates the input, makes the change and writes the audit row.
Refusals come back as a plain message; a refusal is audited with outcome "denied".

The in-browser demo (frontend/src/demo-env/pgliteAdmin.ts) calls the same functions.
"""

from __future__ import annotations

import csv
import io
import json
import re
from collections.abc import Callable
from dataclasses import dataclass, replace
from datetime import date

import psycopg
from fastapi import Depends, FastAPI, Header, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from . import adapters
from .app import Ctx, Problem, _uuid
from .audit_verify import verify as verify_audit_chain
from .db import DbContext, tx
from .settings import SaasSettings

PREFIX = {
    "forbidden": (403, "forbidden"),
    "not_found": (404, "not_found"),
    "step_up_required": (403, "step_up_required"),
    "entitlement_missing": (403, "entitlement_missing"),
    "protected": (409, "protected_account"),  # P4.2 (0058): the owner's protected platform admin accounts and the lock
}
ROLE_LABEL = {
    "doctor": "doctor",
    "doctor_assistant": "doctor's assistant",
    "front_desk": "front desk",
    "tenant_admin": "clinic admin",
    "billing_admin": "billing admin",
    "platform_admin": "platform admin",
    "platform_support": "platform support",
    "auditor": "auditor",
}
CSV_FIELDS = (
    "id",
    "occurred_at",
    "tenant_id",
    "actor_user_id",
    "actor_name",
    "actor_roles",
    "action",
    "entity_type",
    "entity_id",
    "patient_id",
    "break_glass_id",
    "outcome",
    "details",
)


@dataclass
class Helpers:
    s: SaasSettings
    context: Callable
    require_mfa: Callable
    audit: Callable
    step_up: Callable
    invitee: Callable | None = None  # /me/invitations: also an account with no role yet (app.invitee_context)
    member_email: Callable | None = None  # M15: the Resend path of Members, Invite (accounts.member_invite), production
    # M17 UAT-09: what really sends email (SAAS_EMAIL_SENDER and the SAAS_EMAIL_FROM domain only, never a key)
    email_sending: dict | None = None


# M17 UAT-09: adapter.email (migration 0001) is read by no code since M10 Phase 3 (mail goes through
# SAAS_EMAIL_SENDER, mailer.py); it is left out of Platform settings and cannot be changed, so the list never
# shows "Test mode" for a sender that is really on. The row stays in the database (no migration).
# P4.1 (0057): the public registration switch is changed only on its own card (platform_admin.py: reason,
# rate limit, registration.open / registration.close audit), never from the generic list.
HIDDEN_FLAGS = frozenset({"adapter.email", "registration.open_pilot"})


def email_sending_status(sender: str, email_from: str) -> dict:
    """Read-only Email sending status: the sender kind, on or off, and the sender domain only."""
    m = re.search(r"@([A-Za-z0-9.-]+)>?\s*$", email_from or "")
    on = sender == "resend"
    return {"sender": sender if sender in ("resend", "capture") else "none", "on": on, "domain": (m.group(1).lower() if m and sender != "none" else None)}


class SelfDoctorIn(BaseModel):
    """P3: a clinic owner who is also a doctor adds themself as a doctor of their own clinic. Only the registration
    details travel; the role, the tenant and the person come from the session, never from the body."""

    council: str = Field(default="", max_length=60)
    registration_number: str = Field(default="", max_length=30)


class InviteIn(BaseModel):
    email: str = Field(max_length=254)
    role: str = Field(max_length=40)
    scope: str = Field(default="tenant", pattern="^(tenant|subtree)$")
    lang: str = Field(default="", pattern="^(|en|te|hi)$")  # M15: the language of the invitation email


class FeatureRequestIn(BaseModel):
    """M7: a clinic admin asks the MedBridge team to turn a feature on or off (changes nothing itself)."""

    key: str = Field(min_length=3, max_length=60, pattern=r"^[a-z_.]+$")
    wanted: str = Field(pattern="^(on|off)$")
    note: str = Field(default="", max_length=300)


class StatusIn(BaseModel):
    status: str = Field(max_length=30)
    reason: str = Field(default="", max_length=300)


class PauseIn(BaseModel):
    paused: bool


DOCTOR_STAGE = {"waiting": ("applied", "under_review"), "done": ("verified", "suspended", "rejected")}
CANCEL_REASONS = ("doctor_unavailable", "clinic_closed", "patient_asked", "emergency", "other")


class ClinicIn(BaseModel):
    name: str = Field(max_length=120)
    city: str = Field(max_length=80)
    state_code: str = Field(max_length=2)
    timezone: str = Field(default="Asia/Kolkata", max_length=40)
    opening_hours: dict[str, list[str]] = {}
    default_fee_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    modes: list[str] = ["video"]
    front_desk_phone: str | None = Field(default=None, max_length=16)
    token_prefix: str = Field(default="A", max_length=3)


class DoctorProfileIn(BaseModel):
    council: str | None = Field(default=None, max_length=60)
    registration_number: str | None = Field(default=None, max_length=30)
    specialties: list[str] | None = None
    languages: list[str] | None = None
    clinic_ids: list[str] | None = None


class CheckIn(BaseModel):
    check_kind: str = Field(max_length=40)
    result: str = Field(max_length=20)
    source_url: str | None = Field(default=None, max_length=310)
    note: str | None = Field(default=None, max_length=300)


class ScheduleIn(BaseModel):
    doctor_id: str = Field(max_length=40)
    clinic_id: str | None = Field(default=None, max_length=40)
    weekday: int = Field(ge=1, le=7)
    start_local: str = Field(max_length=5)
    end_local: str = Field(max_length=5)
    slot_minutes: int
    modes: list[str]
    fee_paise: int | None = Field(default=None, ge=0, le=10_000_000)
    active: bool = True


class ExceptionIn(BaseModel):
    on_date: date
    reason: str = Field(max_length=80)
    doctor_id: str | None = Field(default=None, max_length=40)
    clinic_id: str | None = Field(default=None, max_length=40)


class GenerateIn(BaseModel):
    weeks: int = Field(ge=1, le=8)
    schedule_id: str | None = Field(default=None, max_length=40)


class BlockIn(BaseModel):
    blocked: bool


class RefundIn(BaseModel):
    amount_paise: int = Field(gt=0, le=10_000_000)
    reason: str = Field(min_length=5, max_length=200)


class FlagIn(BaseModel):
    value: bool | str
    tenant_id: str | None = Field(default=None, max_length=40)


class TenantIn(BaseModel):
    kind: str = Field(pattern="^(independent_doctor|clinic|organisation)$")
    name: str = Field(min_length=3, max_length=120)
    slug: str = Field(min_length=3, max_length=40)
    parent_id: str | None = Field(default=None, max_length=40)


def _brand(text: str) -> str:
    """M10 BRAND-01: database refusals written before the rename say "RSPRS AI"; a screen says MedBridge."""
    return text.replace("RSPRS AI platform", "MedBridge platform").replace("RSPRS AI", "MedBridge")


def _map(msg: str) -> tuple[int, str, str]:
    msg = _brand(msg)
    head, sep, rest = msg.partition(": ")
    if sep and head in PREFIX:
        st, code = PREFIX[head]
        return st, code, rest[:1].upper() + rest[1:] + ("" if rest.endswith(".") else ".")
    text = rest if sep and head == "refused" else msg
    return 409, "refused", text[:1].upper() + text[1:] + ("" if text.endswith(".") else ".")


def _csv_cell(v) -> str:
    """Audit export: plain text, and never a spreadsheet formula (CSV injection)."""
    s = "" if v is None else (json.dumps(v, sort_keys=True, default=str) if isinstance(v, (dict, list)) else str(v))
    return "'" + s if s[:1] in ("=", "+", "-", "@", "\t", "\r") else s


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the admin routes
    ctx_dep = Depends(h.context)
    S = h.s
    _email: list = []
    _pay: list = []

    def email_adapter() -> adapters.EmailAdapter:
        if not _email:
            try:
                _email.append(adapters.make_email(S.email_adapter, S.env))
            except adapters.AdapterConfigError as e:
                raise Problem(503, "adapter_unavailable", "Email is not set up on this server.") from e
        return _email[0]

    def pay_adapter() -> adapters.PaymentAdapter:
        if not _pay:
            try:
                _pay.append(adapters.make_payments(S.payment_adapter, S.env))
            except adapters.AdapterConfigError as e:
                raise Problem(503, "adapter_unavailable", "Refunds are not set up on this server.") from e
        return _pay[0]

    app.state.email_adapter = email_adapter

    def db_ctx(c: Ctx, sensitive: bool) -> DbContext:
        h.require_mfa(c)
        if sensitive:
            h.step_up(c)
            return replace(c.db(), step_up=True)
        return c.db()

    def run(cur, c: Ctx, action: str, sql: str, params: tuple):
        """One adm_* call in a savepoint; a refusal becomes a clear 4xx and an audit row 'denied'."""
        try:
            with cur.connection.transaction():
                cur.execute(f"SELECT {sql} AS r", params)
                return cur.fetchone()["r"]
        except psycopg.errors.RaiseException as e:
            st, code, msg = _map(str(e.diag.message_primary or "refused"))
            h.audit(cur, c, action, "admin", None, outcome="denied", details={"reason": code, "status": st})
            raise Problem(st, code, msg) from e
        except psycopg.errors.InsufficientPrivilege as e:
            h.audit(cur, c, action, "admin", None, outcome="denied", details={"reason": "privilege"})
            raise Problem(403, "forbidden", "You do not have access to this.") from e
        except (psycopg.errors.DataError, psycopg.errors.IntegrityError) as e:
            h.audit(cur, c, action, "admin", None, outcome="denied", details={"reason": "invalid"})
            raise Problem(409, "invalid", "That change is not allowed.") from e

    def call(c: Ctx, action: str, sql: str, params: tuple = (), sensitive: bool = False):
        with tx("mb_app", db_ctx(c, sensitive)) as cur:
            return run(cur, c, action, sql, params)

    def uid(v: str | None) -> str | None:
        return None if v in (None, "") else _uuid(v)

    # ---------------- overview, members, invitations ----------------
    @app.get("/api/v2/admin/overview")
    def overview(c: Ctx = ctx_dep):
        return call(c, "admin.overview", "adm_overview()")

    @app.get("/api/v2/admin/members")
    def members(c: Ctx = ctx_dep):
        return call(c, "member.list", "adm_members()")

    def platform_admin_locked() -> bool:
        """Pilot modes (flags), or P4.2: the owner armed the database lock (platform admin stays with the
        protected accounts by user id, migration 0058); the database refuses a third admin either way."""
        f = getattr(app.state, "flags", None)
        if f and f.platform_admin_locked:
            return True
        try:
            with tx("mb_app") as cur:
                cur.execute("SELECT platform_admin_lock_armed() AS on")
                return bool(cur.fetchone()["on"])
        except psycopg.Error:
            return True  # fail closed: no platform admin invitation when the lock cannot be read

    @app.post("/api/v2/admin/members/invite", status_code=201)
    def invite(body: InviteIn, c: Ctx = ctx_dep):
        if body.role.strip() == "platform_admin" and platform_admin_locked():
            # pilot modes (open pilot, email code sign-in): platform admin stays with the existing accounts only
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, "member.invite", "member_invitation", None, outcome="denied", details={"reason": "platform_admin_locked"})
            raise Problem(403, "platform_admin_locked", "Platform admin cannot be given by invitation during the pilot.")
        sensitive = c.tenant_id == "00000000-0000-0000-0000-000000000001"  # platform roles need a fresh step-up
        if h.member_email is not None and h.member_email("probe@invalid.invalid", "", "", 0, probe=True) is not None:
            return invite_by_sender(body, c, sensitive)
        if not email_adapter().accepts(body.email):
            raise Problem(422, "email_refused", "We could not send an invitation to that address. Test environments accept only @example.test addresses.")
        with tx("mb_app", db_ctx(c, sensitive)) as cur:
            r = run(cur, c, "member.invite", "adm_invite(%s, %s, %s)", (body.email, body.role, body.scope))
            exp = str(r["expires_at"])[:10]
            text = (
                f"Hello,\n\n{r['tenant_name']} has invited you to join MedBridge as {ROLE_LABEL.get(r['role'], r['role'])}.\n\n"
                f"To accept, sign in to MedBridge with this email address and open Invitations. The invitation is open until {exp}.\n"
                "If you were not expecting this, you can ignore this email.\n\nMedBridge\n"
                "This is a test environment with synthetic data only."
            )
            try:
                mid = email_adapter().send(r["email"], f"Invitation to join {r['tenant_name']} on MedBridge", text)
            except adapters.AdapterRefused as e:
                run(cur, c, "member.invite_revoke", "adm_invite_revoke(%s)", (r["id"],))  # no email, no open invitation
                raise Problem(422, "email_refused", "We could not send the invitation email, so the invitation was withdrawn.") from e
            h.audit(cur, c, "member.invite_email", "member_invitation", str(r["id"]), details={"adapter": email_adapter().name, "message": mid})
            return {**r, "email_sent": True}

    def invite_by_sender(body: InviteIn, c: Ctx, sensitive: bool):
        """M15: production sends the invitation through the Resend sender (no SAAS_EMAIL_ADAPTER needed). The
        invitation row and its email are one step: when no email can go, the invitation is withdrawn."""
        import math
        from datetime import UTC, datetime

        with tx("mb_app", db_ctx(c, sensitive)) as cur:
            r = run(cur, c, "member.invite", "adm_invite(%s, %s, %s)", (body.email, body.role, body.scope))
            exp = r["expires_at"]
            exp = exp if isinstance(exp, datetime) else datetime.fromisoformat(str(exp))
            days = max(1, math.floor((exp - datetime.now(UTC)).total_seconds() / 86400))
            out = h.member_email(str(r["email"]), str(r["tenant_name"]), str(r["role"]), days, lang=body.lang)
            if out != "sent":
                run(cur, c, "member.invite_revoke", "adm_invite_revoke(%s)", (r["id"],))  # no email, no open invitation
                h.audit(cur, c, "member.invite_email", "member_invitation", str(r["id"]), outcome="denied", details={"reason": out})
                if out == "not_listed":
                    raise Problem(422, "pilot_not_listed", "This address is not on the pilot list, so the invitation was withdrawn.")
                raise Problem(503, "email_busy", "We could not send the invitation email, so the invitation was withdrawn.")
            h.audit(cur, c, "member.invite_email", "member_invitation", str(r["id"]), details={"adapter": "resend"})
            return {**r, "email_sent": True}

    @app.post("/api/v2/admin/members/self-doctor", status_code=201)
    def self_doctor(body: SelfDoctorIn, c: Ctx = ctx_dep):
        """P3 (assessment section 6, decision 8, recommended option): "Add yourself as a doctor of this clinic".
        The clinic admin's own invitation and its acceptance in one transaction (adm_invite, accept_invitation: the
        same rules, seat limit and audit rows as any doctor invitation, no email to oneself), then the registration
        details and "send for review" (adm_doctor_profile, adm_doctor_submit). The doctor row is under review: two
        different platform admins still verify it (0013 doctor_verify_guard, 0053) before any patient is shared.
        Needs the clinic's tenant_admin role in the tenant of the request, the authenticator level and a fresh
        identity check. Never on the platform tenant. Any refusal rolls the whole step back."""
        if c.tenant_id == "00000000-0000-0000-0000-000000000001" or "tenant_admin" not in c.roles:
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, "member.self_doctor", "membership", None, outcome="denied", details={"reason": "not_clinic_admin"})
            raise Problem(403, "forbidden", "Only a clinic admin can add themself as a doctor of their clinic.")
        if len(body.council.strip()) < 2 or len(body.registration_number.strip()) < 2:
            raise Problem(422, "field_required", "Please give your medical council and registration number.")
        with tx("mb_app", db_ctx(c, True)) as cur:
            try:
                # one savepoint around every step: tx() commits on a refusal (to keep the denied audit row), so a later
                # refusal (seat limit, council, registration number in use) must undo the invitation and membership here
                with cur.connection.transaction():
                    inv = run(cur, c, "member.self_doctor", "adm_invite(%s, %s, %s)", (c.p.email, "doctor", "tenant"))
                    acc = run(cur, c, "member.self_doctor", "accept_invitation(%s)", (inv["id"],))
                    cur.execute("SELECT id::text AS id FROM doctors WHERE tenant_id = %s AND user_id = ctx_user()", (c.tenant_id,))
                    row = cur.fetchone()
                    if not row:
                        raise Problem(409, "refused", "That change is not allowed.")
                    prof = json.dumps({"council": body.council.strip(), "registration_number": body.registration_number.strip()})
                    run(cur, c, "member.self_doctor", "adm_doctor_profile(%s, %s::jsonb)", (row["id"], prof))
                    sub = run(cur, c, "member.self_doctor", "adm_doctor_submit(%s)", (row["id"],))
            except Problem as e:
                h.audit(cur, c, "member.self_doctor", "membership", None, outcome="denied", details={"reason": e.code, "status": e.status})
                raise
            h.audit(cur, c, "member.self_doctor", "doctor", row["id"], details={"membership": str(acc["membership_id"])})
            return {"doctor_id": row["id"], "membership_id": str(acc["membership_id"]), "role": "doctor", "status": sub["status"], "tenant_id": str(acc["tenant_id"])}

    @app.post("/api/v2/admin/invitations/{iid}/revoke")
    def invite_revoke(iid: str, c: Ctx = ctx_dep):
        return call(c, "member.invite_revoke", "adm_invite_revoke(%s)", (_uuid(iid),))

    @app.post("/api/v2/admin/members/{mid}/status")
    def member_status(mid: str, body: StatusIn, c: Ctx = ctx_dep):
        sensitive = c.tenant_id == "00000000-0000-0000-0000-000000000001"
        return call(c, "member.status", "adm_member_set_status(%s, %s)", (_uuid(mid), body.status), sensitive)

    invitee_dep = Depends(h.invitee or h.context)

    @app.get("/api/v2/me/invitations")
    def my_invitations(c: Ctx = invitee_dep):
        with tx("mb_app", c.db()) as cur:
            return {"items": run(cur, c, "member.invitations", "my_invitations()", ())}

    @app.post("/api/v2/me/invitations/{iid}/accept")
    def accept(iid: str, c: Ctx = invitee_dep):
        if platform_admin_locked():
            refused = False
            with tx("mb_app", c.db()) as cur:
                mine = run(cur, c, "member.invitations", "my_invitations()", ())
                if any(str(i.get("id")) == iid and i.get("role") == "platform_admin" for i in (mine or [])):
                    h.audit(cur, c, "member.invite_accept", "member_invitation", iid[:40], outcome="denied", details={"reason": "platform_admin_locked"})
                    refused = True
            if refused:
                raise Problem(403, "platform_admin_locked", "Platform admin cannot be given by invitation during the pilot.")
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "member.invite_accept", "accept_invitation(%s)", (_uuid(iid),))

    # ---------------- clinics and doctors ----------------
    @app.get("/api/v2/admin/clinics")
    def clinics(c: Ctx = ctx_dep):
        return {"items": call(c, "clinic.list", "adm_clinics()")}

    @app.post("/api/v2/admin/clinics", status_code=201)
    def clinic_create(body: ClinicIn, c: Ctx = ctx_dep):
        return call(c, "clinic.create", "adm_clinic_save(%s::jsonb)", (json.dumps(body.model_dump()),))

    @app.put("/api/v2/admin/clinics/{cid}")
    def clinic_update(cid: str, body: ClinicIn, c: Ctx = ctx_dep):
        return call(c, "clinic.update", "adm_clinic_save(%s::jsonb)", (json.dumps({**body.model_dump(), "id": _uuid(cid)}),))

    @app.get("/api/v2/admin/doctors")
    def doctors(status: str = "", stage: str = "", c: Ctx = ctx_dep):
        # M10 final (I3): Doctor checks show two lists, Waiting (applied, under review) and Done (verified,
        # suspended, rejected); `stage` picks one, `status` still filters to one status.
        if stage and stage not in DOCTOR_STAGE:
            raise Problem(422, "invalid", "Stage is waiting or done.")
        items = call(c, "doctor.list", "adm_doctors(%s)", (status or None,))
        return {"items": [d for d in items if not stage or d["status"] in DOCTOR_STAGE[stage]]}

    @app.post("/api/v2/admin/doctors/{did}/pause")
    def doctor_pause(did: str, body: PauseIn, c: Ctx = ctx_dep):
        return call(c, "doctor.pause", "adm_doctor_pause(%s, %s)", (_uuid(did), body.paused))

    @app.put("/api/v2/admin/doctors/{did}/profile")
    def doctor_profile(did: str, body: DoctorProfileIn, c: Ctx = ctx_dep):
        return call(c, "doctor.profile", "adm_doctor_profile(%s, %s::jsonb)", (_uuid(did), json.dumps(body.model_dump(exclude_none=True))))

    @app.post("/api/v2/admin/doctors/{did}/submit")
    def doctor_submit(did: str, c: Ctx = ctx_dep):
        return call(c, "doctor.submit", "adm_doctor_submit(%s)", (_uuid(did),))

    @app.get("/api/v2/admin/doctors/{did}/checks")
    def doctor_checks(did: str, c: Ctx = ctx_dep):
        return call(c, "doctor.checks", "adm_doctor_checks(%s)", (_uuid(did),))

    @app.post("/api/v2/admin/doctors/{did}/verification-checks", status_code=201)
    def record_check(did: str, body: CheckIn, c: Ctx = ctx_dep):
        return call(c, "doctor.check", "adm_record_check(%s, %s, %s, %s, %s)", (_uuid(did), body.check_kind, body.result, body.source_url, body.note))

    @app.post("/api/v2/admin/doctors/{did}/verify")
    def verify_doctor(did: str, c: Ctx = ctx_dep):
        return call(c, "doctor.verify", "adm_verify_doctor(%s)", (_uuid(did),), sensitive=True)

    @app.post("/api/v2/admin/doctors/{did}/status")
    def doctor_status(did: str, body: StatusIn, c: Ctx = ctx_dep):
        return call(c, "doctor.status", "adm_set_doctor_status(%s, %s, %s)", (_uuid(did), body.status, body.reason), sensitive=True)

    # ---------------- schedules and slots ----------------
    @app.get("/api/v2/admin/schedules")
    def schedules(c: Ctx = ctx_dep):
        return call(c, "schedule.list", "adm_schedules()")

    @app.post("/api/v2/admin/schedules", status_code=201)
    def schedule_create(body: ScheduleIn, c: Ctx = ctx_dep):
        return call(c, "schedule.create", "adm_schedule_save(%s::jsonb)", (json.dumps(body.model_dump()),))

    @app.put("/api/v2/admin/schedules/{sid}")
    def schedule_update(sid: str, body: ScheduleIn, c: Ctx = ctx_dep):
        return call(c, "schedule.update", "adm_schedule_save(%s::jsonb)", (json.dumps({**body.model_dump(), "id": _uuid(sid)}),))

    @app.post("/api/v2/admin/schedules/exceptions", status_code=201)
    def exception_add(body: ExceptionIn, c: Ctx = ctx_dep):
        return call(c, "schedule.exception_add", "adm_exception_add(%s::jsonb)", (json.dumps(body.model_dump(mode="json")),))

    @app.delete("/api/v2/admin/schedules/exceptions/{eid}")
    def exception_remove(eid: str, c: Ctx = ctx_dep):
        return call(c, "schedule.exception_remove", "adm_exception_remove(%s)", (_uuid(eid),))

    @app.post("/api/v2/admin/schedules/generate")
    def generate(body: GenerateIn, c: Ctx = ctx_dep):
        return call(c, "schedule.generate_slots", "adm_generate_slots(%s, %s)", (body.weeks, uid(body.schedule_id)))

    # UAT 2026-12-19 (owner item 3, migration 0048): saving weekly hours opens the times patients can book in
    # the same step, and a weekly session can be removed (its open, never booked times go with it).
    @app.post("/api/v2/admin/schedules/{sid}/open-times")
    def schedule_open_times(sid: str, body: GenerateIn, c: Ctx = ctx_dep):
        return call(c, "schedule.open_times", "adm_schedule_open_times(%s, %s)", (_uuid(sid), body.weeks))

    @app.post("/api/v2/admin/schedules/{sid}/remove")
    def schedule_remove(sid: str, c: Ctx = ctx_dep):
        return call(c, "schedule.remove", "adm_schedule_remove(%s)", (_uuid(sid),))

    @app.post("/api/v2/admin/slots/{sid}/block")
    def block(sid: str, body: BlockIn, c: Ctx = ctx_dep):
        return call(c, "slot.block", "adm_slot_block(%s, %s)", (_uuid(sid), body.blocked))

    # ---------------- front desk ----------------
    @app.get("/api/v2/admin/queue")
    def queue(day: date | None = None, c: Ctx = ctx_dep):
        return call(c, "appointment.queue", "adm_queue(%s)", (day,))

    @app.post("/api/v2/admin/appointments/{aid}/check-in")
    def check_in(aid: str, c: Ctx = ctx_dep):
        return call(c, "appointment.check_in", "adm_check_in(%s)", (_uuid(aid),))

    @app.post("/api/v2/admin/appointments/{aid}/status")
    def appt_status(aid: str, body: StatusIn, c: Ctx = ctx_dep):
        # M10 final (gap 2): a clinic cancel carries one of the fixed reason codes (CANCEL_REASONS)
        return call(c, "appointment.status", "adm_set_appointment_status(%s, %s, %s)", (_uuid(aid), body.status, body.reason or None))

    # ---------------- plan, payments, refunds ----------------
    @app.get("/api/v2/admin/subscription")
    def subscription(c: Ctx = ctx_dep):
        return call(c, "plan.read", "adm_subscription()")

    @app.get("/api/v2/admin/billing/payments")
    def payments(c: Ctx = ctx_dep):
        return {"items": call(c, "payment.list", "adm_payments()")}

    @app.post("/api/v2/admin/payments/{pid}/refund")
    def refund(pid: str, body: RefundIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="", max_length=80)):
        pid = _uuid(pid)
        if not re.fullmatch(r"[A-Za-z0-9_-]{8,80}", idempotency_key):
            raise Problem(422, "idempotency_key_required", "Send an Idempotency-Key header (8 to 80 letters, digits, _ or -).")
        with tx("mb_app", db_ctx(c, True)) as cur:
            r = run(cur, c, "payment.refund", "adm_refund_begin(%s, %s, %s, %s)", (pid, body.amount_paise, idempotency_key, body.reason))
            if r["status"] != "pending":
                return r
            ad = pay_adapter()
            if r["provider"] not in ad.providers:
                raise Problem(503, "adapter_unavailable", f"Refunds for {r['provider']} payments are not set up on this server.")
            try:
                res = ad.refund(r["provider_payment_id"], body.amount_paise, idempotency_key)
                ok, ref = res.status == "processed", res.provider_refund_id
            except adapters.AdapterRefused:
                ok, ref = False, None
            return run(cur, c, "payment.refund", "adm_refund_finish(%s, %s, %s)", (r["id"], ref, ok))

    # ---------------- analytics and audit ----------------
    @app.get("/api/v2/admin/analytics")
    def analytics(days: int = 30, c: Ctx = ctx_dep):
        return call(c, "analytics.read", "adm_analytics(%s)", (days,))

    def audit_filters(actor: str, patient: str, action: str, outcome: str, from_: str, to: str, before_id: int | None, limit: int) -> str:
        return json.dumps({"actor": uid(actor), "patient": uid(patient), "action": action, "outcome": outcome, "from": from_, "to": to, "before_id": before_id, "limit": limit})

    @app.get("/api/v2/admin/audit")
    def audit_list(
        request: Request, actor: str = "", patient: str = "", action: str = "", outcome: str = "", to: str = "", before_id: int | None = None, limit: int = 100, c: Ctx = ctx_dep
    ):
        f = audit_filters(actor, patient, action, outcome, request.query_params.get("from", ""), to, before_id, min(max(limit, 1), 500))
        return call(c, "audit.read", "adm_audit_search(%s::jsonb)", (f,))

    @app.get("/api/v2/admin/audit/export")
    def audit_export(request: Request, actor: str = "", patient: str = "", action: str = "", outcome: str = "", to: str = "", c: Ctx = ctx_dep):
        f = audit_filters(actor, patient, action, outcome, request.query_params.get("from", ""), to, None, 500)
        with tx("mb_app", db_ctx(c, False)) as cur:
            rows = run(cur, c, "audit.export", "adm_audit_search(%s::jsonb)", (f,))["items"]
            h.audit(cur, c, "audit.export", "audit_log", None, details={"rows": len(rows)})
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(CSV_FIELDS)
        for r in rows:
            w.writerow([_csv_cell(r.get(k)) for k in CSV_FIELDS])
        return Response(buf.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": 'attachment; filename="medbridge-audit.csv"'})

    @app.get("/api/v2/admin/audit/verify")
    def audit_verify(c: Ctx = ctx_dep):
        h.require_mfa(c)
        if "platform_admin" not in c.roles and "auditor" not in c.roles:
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, "audit.verify", "audit_log", None, outcome="denied")
            raise Problem(403, "forbidden", "Only platform admins and auditors can check the audit chain.")
        with tx("mb_app", c.db()) as cur:
            res = verify_audit_chain(cur.connection)
            h.audit(cur, c, "audit.verify", "audit_log", None, details={"ok": res["ok"], "rows": res["rows"]})
            return {"ok": res["ok"], "rows": res["rows"], "problems": res.get("problems", [])[:20], "gaps": len(res.get("gaps", []))}

    # ---------------- break-glass oversight ----------------
    @app.get("/api/v2/admin/break-glass")
    def bg_list(c: Ctx = ctx_dep):
        return {"items": call(c, "break_glass.list", "adm_break_glass_list()")}

    @app.post("/api/v2/admin/break-glass/{bid}/end")
    def bg_end(bid: str, c: Ctx = ctx_dep):
        return call(c, "break_glass.end", "adm_break_glass_end(%s)", (_uuid(bid),))

    @app.post("/api/v2/admin/break-glass/{bid}/review")
    def bg_review(bid: str, c: Ctx = ctx_dep):
        return call(c, "break_glass.review", "adm_break_glass_review(%s)", (_uuid(bid),), sensitive=True)

    # ---------------- feature flags ----------------
    @app.get("/api/v2/admin/flags")
    def flags(c: Ctx = ctx_dep):
        out = call(c, "flag.list", "adm_flags(%s)", (S.env,))
        if isinstance(out, dict):
            out = {**out, "items": [i for i in out.get("items") or [] if i.get("key") not in HIDDEN_FLAGS]}
            out["email_sending"] = h.email_sending or email_sending_status("none", "")
        return out

    @app.put("/api/v2/admin/flags/{key}")
    def flag_set(key: str, body: FlagIn, c: Ctx = ctx_dep):
        if S.env == "review":
            raise Problem(409, "refused", "Flags are read-only on the review site.")
        if not re.fullmatch(r"[a-z_.]{3,60}", key) or key in HIDDEN_FLAGS:
            raise Problem(404, "not_found")
        return call(c, "flag.set", "adm_flag_set(%s, %s, %s, %s::jsonb)", (key, S.env, uid(body.tenant_id), json.dumps(body.value)), sensitive=True)

    @app.delete("/api/v2/admin/flags/{key}")
    def flag_clear(key: str, tenant_id: str = "", c: Ctx = ctx_dep):
        if S.env == "review":
            raise Problem(409, "refused", "Flags are read-only on the review site.")
        if not re.fullmatch(r"[a-z_.]{3,60}", key) or key in HIDDEN_FLAGS:
            raise Problem(404, "not_found")
        return call(c, "flag.clear", "adm_flag_clear(%s, %s, %s)", (key, S.env, uid(tenant_id)), sensitive=True)

    # ---------------- M7: feature change requests (tracker #7) ----------------
    @app.get("/api/v2/admin/feature-requests")
    def feature_requests(c: Ctx = ctx_dep):
        return {"items": call(c, "feature.request_list", "adm_feature_requests()")}

    @app.post("/api/v2/admin/feature-requests", status_code=201)
    def feature_request(body: FeatureRequestIn, c: Ctx = ctx_dep):
        return call(c, "feature.change_requested", "adm_feature_request(%s, %s, %s)", (body.key, body.wanted, body.note))

    # ---------------- tenants (platform admins) ----------------
    @app.get("/api/v2/admin/tenants")
    def tenants(c: Ctx = ctx_dep):
        return {"items": call(c, "tenant.list", "adm_tenants()")}

    @app.post("/api/v2/admin/tenants", status_code=201)
    def tenant_create(body: TenantIn, c: Ctx = ctx_dep):
        payload = json.dumps({"kind": body.kind, "name": body.name, "slug": body.slug, "parent_id": uid(body.parent_id)})
        return call(c, "tenant.create", "adm_tenant_create(%s::jsonb, %s)", (payload, S.env != "prod"), sensitive=True)

    @app.post("/api/v2/admin/tenants/{tid}/status")
    def tenant_status(tid: str, body: StatusIn, c: Ctx = ctx_dep):
        return call(c, "tenant.status", "adm_tenant_set_status(%s, %s)", (_uuid(tid), body.status), sensitive=True)

    if S.env in ("dev", "test"):

        @app.get("/api/v2/dev/outbox")
        def dev_outbox(email: str):
            latest = getattr(email_adapter(), "latest", None)  # only the mock keeps mail in memory (M6: outbox/smtp do not)
            m = latest(email) if latest else None
            if not m:
                raise Problem(404, "not_found")
            return {"subject": m["subject"], "text": m["text"], "note": "Dev outbox (mock email adapter). Test environments only."}
