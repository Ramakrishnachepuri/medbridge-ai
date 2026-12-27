"""M13: Google-first doctor and clinic onboarding workspace (flag SAAS_FLAG_PROFESSIONAL_ONBOARDING, off by
default; migration 0054). Every route answers 404 while the flag is off.

    GET  /api/v2/onboarding                  my drafts, my applications and what follows approval
    PUT  /api/v2/onboarding/{kind}           save my draft (doctor or clinic); partial details are fine
    POST /api/v2/onboarding/{kind}/submit    check the draft is complete, then send it to the platform admin

Rules:
* any signed-in person may use it (an applicant account made by Continue with Google has no role at all; an
  existing patient may apply too). It never gives a membership, a role or clinical access: submitting stores the
  same pending row as the M12 public forms (0052), linked to the account and with the account's own address, and
  only a platform admin's approval gives the role; a doctor then still needs two different platform admins to be
  verified (0053) and every clinical role needs the authenticator;
* the database functions are keyed on the signed-in person only (ctx_user()); nobody can read another person's
  draft or application here; the verification accounts (D5) cannot use it;
* plain text only (no control characters or angle brackets), fixed lists with caps, the whole details object
  within the 4,000 character limit of the table; fees and availability are proposals stored in the application
  only (never bookable before approval);
* no applicant detail in the logs; audit rows keep the kind only.
"""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from typing import Literal

import psycopg
from fastapi import Depends, FastAPI
from pydantic import BaseModel, Field

from .applications import _PHONE, clean_text
from .auth import PLATFORM_TENANT, AuthError, Principal
from .db import DbContext, tx
from .flags import Flags
from .settings import SaasSettings

DAYS = ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
_TIME = re.compile(r"^([01][0-9]|2[0-3]):[0-5][0-9]$")
MAX_DETAILS = 4000


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    provider: object
    principal: Callable
    is_verification: Callable[[str], bool] | None = None


class Qualification(BaseModel):
    degree: str = Field(default="", max_length=80)
    institution: str = Field(default="", max_length=120)
    year: int | None = Field(default=None, ge=1950, le=2100)


class Slot(BaseModel):
    day: Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    start: str = Field(max_length=5)
    end: str = Field(max_length=5)


class ClinicDoctor(BaseModel):
    name: str = Field(default="", max_length=120)
    registration_number: str = Field(default="", max_length=60)


class DoctorDraft(BaseModel):
    full_name: str = Field(default="", max_length=120)
    mobile: str = Field(default="", max_length=24)
    council: str = Field(default="", max_length=80)
    registration_number: str = Field(default="", max_length=60)
    qualifications: list[Qualification] = Field(default_factory=list, max_length=5)
    specialization: str = Field(default="", max_length=120)
    years_experience: int | None = Field(default=None, ge=0, le=70)
    consultation_fee_inr: int | None = Field(default=None, ge=0, le=100000)
    consultation_type: Literal["", "online", "in_person", "both"] = ""
    availability: list[Slot] = Field(default_factory=list, max_length=14)
    languages: list[str] = Field(default_factory=list, max_length=6)
    practice_name: str = Field(default="", max_length=160)
    city: str = Field(default="", max_length=80)
    country: str = Field(default="", max_length=80)


class ClinicDraft(BaseModel):
    clinic_name: str = Field(default="", max_length=160)
    contact_person: str = Field(default="", max_length=120)
    mobile: str = Field(default="", max_length=24)
    registration_number: str = Field(default="", max_length=60)
    issuing_authority: str = Field(default="", max_length=120)
    address: str = Field(default="", max_length=200)
    city: str = Field(default="", max_length=80)
    state: str = Field(default="", max_length=80)
    postal_code: str = Field(default="", max_length=12)
    country: str = Field(default="", max_length=80)
    services: list[str] = Field(default_factory=list, max_length=20)
    doctors: list[ClinicDoctor] = Field(default_factory=list, max_length=20)
    message: str = Field(default="", max_length=500)


class SaveIn(BaseModel):
    details: dict


class SubmitIn(BaseModel):
    accept_terms: bool = False


def _fail(code: str, status: int, message: str) -> AuthError:
    return AuthError(code, status, message)


def _t(v: str, name: str, required: bool) -> str:
    return clean_text(v, name, required=required)


def _list(vals: list[str], name: str, cap: int) -> list[str]:
    out = []
    for v in vals:
        t = clean_text(v, name, required=False)[:cap]
        if t and t not in out:
            out.append(t)
    return out


def _slots(slots: list[Slot]) -> list[dict]:
    out = []
    for sl in slots:
        if not (_TIME.match(sl.start) and _TIME.match(sl.end)) or sl.start >= sl.end:
            raise _fail("field_invalid", 422, "Each available time needs a start before its end (for example 09:00 to 13:00).")
        out.append({"day": sl.day, "start": sl.start, "end": sl.end})
    return sorted(out, key=lambda x: (DAYS.index(x["day"]), x["start"]))


def doctor_details(d: DoctorDraft, complete: bool) -> dict:
    """Clean a doctor draft. complete=True (submit) needs every required field; the keys the M12 admin screen and
    application_approve() read (full_name, mobile, qualification, specialization, council, registration_number,
    years_experience, practice_name, city, country, consultation_type) keep their meaning."""
    quals = []
    for q in d.qualifications:
        deg = clean_text(q.degree, "the degree", required=False)
        if deg:
            quals.append({"degree": deg, "institution": clean_text(q.institution, "the institution", required=False), "year": q.year})
    mobile = re.sub(r"\s+", " ", d.mobile or "").strip()
    if mobile and not _PHONE.match(mobile):
        raise _fail("invalid_mobile", 422, "Please enter a mobile number with digits only (a + and the country code are fine).")
    out = {
        "full_name": _t(d.full_name, "your full name", complete),
        "mobile": mobile,
        "council": _t(d.council, "your medical council", complete),
        "registration_number": _t(d.registration_number, "your medical registration number", complete),
        "qualifications": quals,
        "qualification": ", ".join(q["degree"] for q in quals)[:120],
        "specialization": _t(d.specialization, "your specialization", complete),
        "years_experience": d.years_experience,
        "consultation_fee_inr": d.consultation_fee_inr,
        "consultation_type": d.consultation_type,
        "availability": _slots(d.availability),
        "languages": _list(d.languages, "the languages", 40),
        "practice_name": _t(d.practice_name, "your clinic or hospital", False),
        "city": _t(d.city, "your city", complete),
        "country": _t(d.country, "your country", complete),
    }
    if complete:
        missing = [
            n
            for n, ok in (
                ("your mobile number", bool(mobile)),
                ("at least one qualification", bool(quals)),
                ("your years of experience", d.years_experience is not None),
                ("your proposed consultation fee", d.consultation_fee_inr is not None),
                ("how you consult", bool(d.consultation_type)),
                ("when you are available", bool(out["availability"])),
            )
            if not ok
        ]
        if missing:
            raise _fail("field_required", 422, f"Please fill in {missing[0]}.")
    return out


def clinic_details(c: ClinicDraft, complete: bool) -> dict:
    mobile = re.sub(r"\s+", " ", c.mobile or "").strip()
    if mobile and not _PHONE.match(mobile):
        raise _fail("invalid_mobile", 422, "Please enter a mobile number with digits only (a + and the country code are fine).")
    doctors = []
    for dr in c.doctors:
        nm = clean_text(dr.name, "the doctor's name", required=False)
        if nm:
            doctors.append({"name": nm, "registration_number": clean_text(dr.registration_number, "the registration number", required=False)})
    out = {
        "clinic_name": _t(c.clinic_name, "the clinic name", complete),
        "contact_person": _t(c.contact_person, "the contact person", complete),
        "mobile": mobile,
        "registration_number": _t(c.registration_number, "the clinic registration or licence number", complete),
        "issuing_authority": _t(c.issuing_authority, "who issued the registration", complete),
        "address": _t(c.address, "the address", complete),
        "city": _t(c.city, "the city", complete),
        "state": _t(c.state, "the state", complete),
        "postal_code": _t(c.postal_code, "the postal code", complete),
        "country": _t(c.country, "the country", complete),
        "services": _list(c.services, "the services", 80),
        "doctors": doctors,
        "doctors_count": max(1, len(doctors)),
        "message": _t(c.message, "your message", False),
    }
    if complete:
        if not mobile:
            raise _fail("field_required", 422, "Please fill in the mobile number.")
        if not out["services"]:
            raise _fail("field_required", 422, "Please add at least one service.")
    if len(out["clinic_name"]) and len(out["clinic_name"]) < 3 and complete:
        raise _fail("field_invalid", 422, "Please give the clinic's full name.")
    return out


def details_for(kind: str, raw: dict, complete: bool) -> dict:
    from pydantic import ValidationError

    try:
        d = doctor_details(DoctorDraft.model_validate(raw), complete) if kind == "doctor" else clinic_details(ClinicDraft.model_validate(raw), complete)
    except ValidationError as e:
        first = e.errors()[0]
        raise _fail("field_invalid", 422, f"Please check {'.'.join(str(x) for x in first.get('loc', ())) or 'the form'}.") from None
    if len(json.dumps(d)) > MAX_DETAILS:
        raise _fail("field_invalid", 422, "That is more than the form can hold. Please shorten the longer answers.")
    return d


def register(app: FastAPI, h: Helpers) -> None:
    S, F, P = h.s, h.flags, h.provider
    from .app import Problem

    def when(on: bool, deco):
        return deco if on else (lambda fn: fn)

    def me(p: Principal) -> DbContext:
        if h.is_verification and h.is_verification(p.email):
            raise Problem(403, "forbidden", "This account cannot apply.")
        if S.env == "prod":
            # Pilot accounts (open or pilot list) accept the current pilot notice before any application route
            # works: the same refusal as every other notice-gated route (app.context, app.invitee_context).
            from . import pilot

            with tx("mb_auth") as cur:
                required = pilot.notice_required(cur, p.user_id)
            if required:
                raise Problem(403, "pilot_notice_required", "Please read and accept the pilot notice first.")
        return DbContext(user_id=p.user_id, tenant_id=PLATFORM_TENANT, aal=p.aal)

    def run(ctx: DbContext, sql: str, params: tuple, limit: bool = False):
        with tx("mb_app", ctx) as cur:
            if limit:
                with tx("mb_auth") as acur:
                    P._limit(acur, "onboarding_user", ctx.user_id)
            try:
                with cur.connection.transaction():
                    cur.execute(f"SELECT {sql} AS r", params)
                    return cur.fetchone()["r"]
            except psycopg.errors.RaiseException as e:
                code, _, text = str(e.diag.message_primary or "refused").partition(":")
                st = {"already_submitted": 409, "not_found": 404, "forbidden": 403}.get(code, 422)
                raise Problem(st, code if st != 422 else "refused", text.strip() or "That did not work.") from e

    def kind_of(kind: str) -> str:
        if kind not in ("doctor", "clinic"):
            raise Problem(404, "not_found", "Not found.")
        return kind

    @when(F.professional_onboarding, app.get("/api/v2/onboarding"))
    def mine(p: Principal = Depends(h.principal)):
        return run(me(p), "mb.onboarding_mine()", ())

    @when(F.professional_onboarding, app.put("/api/v2/onboarding/{kind}"))
    def save(kind: str, body: SaveIn, p: Principal = Depends(h.principal)):
        k = kind_of(kind)
        d = details_for(k, body.details, complete=False)
        return run(me(p), "mb.onboarding_save_draft(%s, %s::jsonb)", (k, json.dumps(d)), limit=True)

    @when(F.professional_onboarding, app.post("/api/v2/onboarding/{kind}/submit", status_code=201))
    def submit(kind: str, body: SubmitIn, p: Principal = Depends(h.principal)):
        k = kind_of(kind)
        if not body.accept_terms:
            raise _fail("terms_required", 422, "Please agree to the Terms and Privacy notice.")
        ctx = me(p)
        draft = (run(ctx, "mb.onboarding_mine()", ())["drafts"] or {}).get(k)
        if not draft:
            raise Problem(404, "not_found", "Save your details first.")
        d = details_for(k, draft["details"], complete=True)
        return run(ctx, "mb.onboarding_submit(%s, %s::jsonb)", (k, json.dumps(d)), limit=True)

    _ = S
