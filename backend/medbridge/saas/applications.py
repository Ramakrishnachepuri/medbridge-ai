"""M12 UI/UX release: the public "Work with Us" (doctor) and "Partner with Us" (clinic) forms, and the platform
admin's review of what they send (migration 0052, table mb.onboarding_applications).

    POST /api/v2/applications/doctor   flag SAAS_FLAG_DOCTOR_APPLICATIONS (off by default)
    POST /api/v2/applications/clinic   flag SAAS_FLAG_CLINIC_APPLICATIONS (off by default)
    GET  /api/v2/admin/applications                  platform admin, two-step session
    POST /api/v2/admin/applications/{id}/decision    platform admin, fresh authenticator code (step-up)

Rules (the database enforces the same ones through RLS and a trigger):
* a submitted application is only a request: storing it gives nobody an account, a membership or a role;
* approval is never automatic: only a platform admin with aal2 and a fresh authenticator code approves
  (mb.application_approve, migration 0052), and the decision names who decided. In the same transaction the
  approval gives what was applied for, to the applicant's own address only: a new practice or clinic, and the
  doctor or clinic admin role as an active membership when that address already has an account, else as a
  clinic invitation. The applicant is then sent (or the admin is shown) the way in: create the account with
  that address (password with an email code, or Continue with Google) from the staff invitation link, then
  accept the clinic invitation. Both roles need the authenticator app before any clinic or clinical screen;
  platform roles are never given this way;
* the public routes are flagged off by default, rate limited per IP and per address before anything is stored,
  refuse a foreign browser Origin and anything that is not a JSON body (no cross-site form post), and answer the
  same way whether or not the address already has an open application (no enumeration, no duplicate rows);
* no applicant detail is written to the logs; the audit row keeps the kind only.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from typing import Literal

import psycopg
from fastapi import Depends, FastAPI, Request
from pydantic import BaseModel, Field

from . import client_ip, cookies
from .auth import PLATFORM_TENANT, AuthError
from .db import tx
from .flags import Flags
from .settings import SaasSettings

_EMAIL = re.compile(r"^[^@\s<>\"']{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$")
_PHONE = re.compile(r"^\+?[0-9][0-9 ()-]{5,18}[0-9]$")
_CTRL = re.compile(r"[\x00-\x1f\x7f<>]")
RECEIVED = "Thank you. We have your details. Our team checks every application and will write to you."


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    provider: object
    context: Callable
    require_mfa: Callable
    step_up: Callable
    audit: Callable
    # accounts.register's approved_invite(email, role, existing) -> "sent" | "not_sent": the applicant's way in
    approved_invite: Callable | None = None


class DoctorApplicationIn(BaseModel):
    full_name: str = Field(max_length=120)
    email: str = Field(max_length=254)
    mobile: str = Field(max_length=24)
    qualification: str = Field(max_length=120)
    specialization: str = Field(max_length=120)
    council: str = Field(max_length=80)
    registration_number: str = Field(max_length=60)
    years_experience: int = Field(ge=0, le=70)
    practice_name: str = Field(default="", max_length=160)
    city: str = Field(max_length=80)
    country: str = Field(max_length=80)
    consultation_type: Literal["online", "in_person", "both"]
    accept_terms: bool = False


class ClinicApplicationIn(BaseModel):
    clinic_name: str = Field(max_length=160)
    contact_person: str = Field(max_length=120)
    email: str = Field(max_length=254)
    mobile: str = Field(max_length=24)
    address: str = Field(default="", max_length=200)
    city: str = Field(max_length=80)
    country: str = Field(max_length=80)
    doctors_count: int = Field(ge=1, le=1000)
    message: str = Field(default="", max_length=500)
    accept_terms: bool = False


class DecisionIn(BaseModel):
    decision: Literal["approve", "reject"]
    note: str = Field(default="", max_length=500)


def _fail(code: str, status: int, message: str) -> AuthError:
    return AuthError(code, status, message)


def clean_text(v: str, name: str, required: bool = True) -> str:
    """One line of plain text: trimmed, inner spaces folded, no control characters or angle brackets."""
    t = re.sub(r"\s+", " ", v or "").strip()
    if not t and required:
        raise _fail("field_required", 422, f"Please fill in {name}.")
    if _CTRL.search(t):
        raise _fail("field_invalid", 422, f"Please use plain letters and numbers in {name}.")
    return t


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the M12 application routes
    S, F, P = h.s, h.flags, h.provider
    from .app import Ctx, Problem

    def when(on: bool, deco):
        return deco if on else (lambda fn: fn)

    def email_of(raw: str) -> str:
        e = (raw or "").strip().lower()
        if not _EMAIL.match(e) or len(e) > 254:
            raise _fail("invalid_email", 422, "Please enter a valid email address.")
        if S.env != "prod" and not e.endswith("@example.test"):
            raise _fail("synthetic_only", 422, "This test environment accepts only @example.test addresses.")
        return e

    def phone_of(raw: str) -> str:
        p = re.sub(r"\s+", " ", raw or "").strip()
        if not _PHONE.match(p):
            raise _fail("invalid_mobile", 422, "Please enter a mobile number with digits only (a + and the country code are fine).")
        return p

    def guard(request: Request) -> None:
        # CSRF: a JSON body only (a cross-site HTML form cannot send one) and never a foreign browser Origin
        if not (request.headers.get("content-type", "").split(";")[0].strip().lower() == "application/json"):
            raise _fail("json_required", 415, "Please send the form from the MedBridge page.")
        if not cookies.origin_allowed(S, request, required=False):
            raise _fail("origin_not_allowed", 403, "This site may not call the API.")

    def store(request: Request, kind: str, email: str, details: dict) -> dict:
        import json

        with tx("mb_auth") as cur:
            P._limit(cur, "application_ip", client_ip.of(request, S))
            P._limit(cur, "application_email", f"{kind}:{email}")
            repeat = False
            try:
                with cur.connection.transaction():  # one open application per address and kind (unique index)
                    cur.execute(
                        "INSERT INTO mb.onboarding_applications (id, kind, email, details) VALUES (%s, %s, %s, %s::jsonb)",
                        (str(uuid.uuid4()), kind, email, json.dumps(details)),
                    )
            except psycopg.errors.UniqueViolation:
                repeat = True
            P._audit(cur, f"application.{kind}.submit", None, details={"kind": kind, "repeat": repeat})
        return {"status": "received", "message": RECEIVED}

    @when(F.doctor_applications, app.post("/api/v2/applications/doctor", status_code=202))
    def doctor_application(body: DoctorApplicationIn, request: Request):
        guard(request)
        if not body.accept_terms:
            raise _fail("terms_required", 422, "Please agree to the Terms and Privacy notice.")
        email = email_of(body.email)
        details = {
            "full_name": clean_text(body.full_name, "your full name"),
            "mobile": phone_of(body.mobile),
            "qualification": clean_text(body.qualification, "your medical qualification"),
            "specialization": clean_text(body.specialization, "your specialization"),
            "council": clean_text(body.council, "your medical council"),
            "registration_number": clean_text(body.registration_number, "your medical registration number"),
            "years_experience": body.years_experience,
            "practice_name": clean_text(body.practice_name, "your clinic or hospital", required=False),
            "city": clean_text(body.city, "your city"),
            "country": clean_text(body.country, "your country"),
            "consultation_type": body.consultation_type,
        }
        return store(request, "doctor", email, details)

    @when(F.clinic_applications, app.post("/api/v2/applications/clinic", status_code=202))
    def clinic_application(body: ClinicApplicationIn, request: Request):
        guard(request)
        if not body.accept_terms:
            raise _fail("terms_required", 422, "Please agree to the Terms and Privacy notice.")
        email = email_of(body.email)
        details = {
            "clinic_name": clean_text(body.clinic_name, "the clinic name"),
            "contact_person": clean_text(body.contact_person, "the contact person"),
            "mobile": phone_of(body.mobile),
            "address": clean_text(body.address, "the address", required=False),
            "city": clean_text(body.city, "the city"),
            "country": clean_text(body.country, "the country"),
            "doctors_count": body.doctors_count,
            "message": clean_text(body.message, "your message", required=False),
        }
        return store(request, "clinic", email, details)

    # ------------------------------------------------ platform admin review (exists while either form is on)
    def platform_admin(c: Ctx) -> None:
        h.require_mfa(c)
        if c.tenant_id != PLATFORM_TENANT or "platform_admin" not in c.roles:
            raise Problem(403, "forbidden", "Only a platform admin can review applications.")

    @when(F.applications, app.get("/api/v2/admin/applications"))
    def list_applications(status: Literal["pending", "approved", "rejected", "all"] = "pending", c: Ctx = Depends(h.context)):
        platform_admin(c)
        with tx("mb_app", c.db()) as cur:
            cur.execute(
                "SELECT id, kind, email, details, status, created_at, reviewed_at, review_note FROM mb.onboarding_applications"
                " WHERE (%s = 'all' OR status = %s) ORDER BY created_at DESC LIMIT 200",
                (status, status),
            )
            items = cur.fetchall()
            # M15 (0056): a clinic needs two platform admins; show the first approval and whether it was mine
            cur.execute("SELECT application_id, approved_at, by_me FROM mb.application_first_approvals()")
            first = {str(r["application_id"]): r for r in cur.fetchall()}
            for i in items:
                f = first.get(str(i["id"]))
                i["first_approval"] = {"at": f["approved_at"], "by_me": bool(f["by_me"])} if f else None
            h.audit(cur, c, "application.list", "onboarding_application", None, details={"status": status, "count": len(items)})
        return {"items": items}

    @when(F.applications, app.post("/api/v2/admin/applications/{aid}/decision"))
    def decide(aid: str, body: DecisionIn, c: Ctx = Depends(h.context)):
        platform_admin(c)
        try:
            app_id = str(uuid.UUID(aid))
        except ValueError as e:
            raise Problem(404, "not_found", "That application was not found.") from e
        note = clean_text(body.note, "the note", required=False) or None
        h.step_up(c)  # every decision needs a fresh authenticator code
        if body.decision == "approve":
            with tx("mb_app", replace(c.db(), step_up=True)) as cur:
                cur.execute("SELECT email, kind FROM mb.onboarding_applications WHERE id = %s", (app_id,))
                found = cur.fetchone()
                if not found:
                    raise Problem(404, "not_found", "That application was not found.")
                first_step = False
                if found["kind"] == "clinic":
                    # M15 (0056): the first platform admin records a first approval; a different one approves
                    cur.execute("SELECT 1 FROM mb.application_first_approvals() WHERE application_id = %s", (app_id,))
                    first_step = cur.fetchone() is None
                try:
                    with cur.connection.transaction():
                        if first_step:
                            cur.execute("SELECT mb.application_first_approve(%s) AS r", (app_id,))
                        else:
                            cur.execute("SELECT mb.application_approve(%s, %s, %s) AS r", (app_id, note, S.env != "prod"))
                        r = cur.fetchone()["r"]
                except psycopg.errors.RaiseException as e:
                    msg = str(e.diag.message_primary or "refused")
                    code, _, text = msg.partition(":")
                    st = {"already_decided": 409, "not_found": 404, "forbidden": 403, "step_up_required": 403}.get(code, 422)
                    h.audit(cur, c, "application.approve", "onboarding_application", app_id, outcome="denied", details={"reason": code})
                    raise Problem(st, code if st != 422 else "refused", text.strip() or "This application cannot be approved.") from e
            if first_step:
                return {**r, "next": "second_admin_needed"}
            email = str(found["email"])
            way_in = "membership_active" if r["membership"] else "invitation_created"
            if h.approved_invite:
                way_in += "_email_sent" if h.approved_invite(email, r["role"], bool(r["existing_account"])) == "sent" else ""
            return {**r, "next": way_in}
        with tx("mb_app", c.db()) as cur:
            try:
                with cur.connection.transaction():
                    cur.execute(
                        "UPDATE mb.onboarding_applications SET status = 'rejected', reviewed_by = ctx_user(), reviewed_at = now(), review_note = %s"
                        " WHERE id = %s AND status = 'pending' RETURNING id, kind, status, reviewed_at",
                        (note, app_id),
                    )
                    row = cur.fetchone()
            except psycopg.errors.InsufficientPrivilege as e:
                raise Problem(403, "forbidden", "You do not have access to this.") from e
            if not row:
                cur.execute("SELECT status FROM mb.onboarding_applications WHERE id = %s", (app_id,))
                if cur.fetchone():
                    raise Problem(409, "already_decided", "This application was already decided.")
                raise Problem(404, "not_found", "That application was not found.")
            h.audit(cur, c, "application.reject", "onboarding_application", app_id, details={"kind": row["kind"]})
        return {**row, "next": None}
