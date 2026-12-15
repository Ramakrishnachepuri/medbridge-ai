"""M9 restore of the v1.1.1 patient features in the SaaS patient and family workspaces. Synthetic data only.

Thin routes over SECURITY DEFINER database functions, the same pattern as patient.py (M5): the API wall
(signed in, a patient or family member on the platform tenant), then the database function decides who
the caller is to the person (owner or guardian, or a family member with an active link, a live consent
and the scope), validates, changes and audits. The in-browser demo (frontend/src/demo-env/pgliteRestore.ts)
calls the same functions.

* Profiles (WP-P, migration 0020): create and edit one's own profile (date of birth or age, the date of
  birth wins; relationship, language, optional sex, conditions and notes) and family profiles a guardian
  looks after for people without an account. The name and the notes are sealed here (fieldcrypt).
* Medicines (WP-M, migration 0019): the full list with strength, the doctor's instructions as written,
  times, dates and notes; add, edit, delete; in-app reminders in the reminders table; medicine information
  from RxNorm, openFDA and MedlinePlus Connect through this server (only a medicine name is sent, words
  only, never a person, with the saved copy when the services are down). No AI, no dose advice.
* Data rights (WP-D, migration 0021): delete one person, delete all my data (every person the caller owns
  or looks after), each recorded in deletion_requests and audited; a confirmed import of reports and
  medicines from a backup file the browser read (a FHIR export or a v1.1.1 backup). Draft behaviour until
  the owner decides (legal advice pending, no legal claim): doctor-signed records are kept by default
  (setting privacy.keep_doctor_signed_records) with the name and date of birth so they still say whose
  they are; deleting everything does not close the sign-in account; the delete happens at once.
"""

from __future__ import annotations

import json
import re
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from functools import lru_cache

import psycopg
from fastapi import Depends, FastAPI, Query
from pydantic import BaseModel, Field

from . import fieldcrypt
from .admin import _map
from .app import Ctx, Problem, _uuid
from .auth import PLATFORM_TENANT
from .db import tx
from .patient import PT_PREFIX
from .settings import SaasSettings

# Only letters, spaces and hyphens: a medicine name, never a number, an id or a person.
MED_QUERY = re.compile(r"^[A-Za-z][A-Za-z \-]{1,59}$")


@dataclass
class Helpers:
    s: SaasSettings
    context: Callable
    audit: Callable
    require_mfa: Callable = lambda c: None


class MedicineIn(BaseModel):
    id: str | None = Field(default=None, max_length=40)
    name: str = Field(max_length=120)
    strength: str = Field(default="", max_length=40)
    instructions: str = Field(default="", max_length=200)
    times: list[str] = Field(default_factory=list, max_length=8)
    start_on: str = Field(default="", max_length=10)
    end_on: str = Field(default="", max_length=10)
    notes: str = Field(default="", max_length=300)
    origin: str = Field(default="typed", max_length=20)


class ProfileIn(BaseModel):
    kind: str = Field(default="self", max_length=10)
    name: str = Field(max_length=200)
    dob: str = Field(default="", max_length=10)
    age: int | None = None
    relationship: str = Field(default="", max_length=20)
    language: str = Field(default="en", max_length=2)
    sex: str = Field(default="", max_length=10)
    in_india: bool = True
    conditions: str = Field(default="", max_length=500)
    notes: str = Field(default="", max_length=500)


class ConfirmIn(BaseModel):
    confirm: bool = False


class ImportValueIn(BaseModel):
    name: str = Field(max_length=80)
    value_text: str = Field(default="", max_length=40)
    unit: str = Field(default="", max_length=20)
    ref_low: float | None = None
    ref_high: float | None = None
    unreadable: bool = False


class ImportReportIn(BaseModel):
    legacy_id: str | None = Field(default=None, max_length=80)
    report_date: str = Field(max_length=10)
    lab_name: str = Field(default="", max_length=120)
    values: list[ImportValueIn] = Field(max_length=60)


class ImportMedicineIn(MedicineIn):
    legacy_id: str | None = Field(default=None, max_length=80)
    origin: str = Field(default="imported", max_length=20)


class ImportIn(BaseModel):
    format: str = Field(max_length=12)
    reports: list[ImportReportIn] = Field(default_factory=list, max_length=200)
    medicines: list[ImportMedicineIn] = Field(default_factory=list, max_length=200)


class ReminderIn(BaseModel):
    on: bool
    timezone: str = Field(default="Asia/Kolkata", max_length=64)


@lru_cache(maxsize=256)
def _medicine_view_cached(query: str, live: bool) -> dict:
    from ..medicines.assistant import medicine_view

    return medicine_view(query, live=live)


def medicine_live(s: SaasSettings) -> bool:
    """Live lookups of the public NIH/FDA services on review and prod servers; dev, test and demo use the
    saved copies in data/cache/medicines only (no network in tests)."""
    import os

    flag = os.environ.get("SAAS_MEDICINE_LIVE", "")
    if flag in ("0", "1"):
        return flag == "1"
    return s.env in ("review", "prod")


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the restored routes
    S = h.s

    def wall(c: Ctx = Depends(h.context)) -> Ctx:
        if c.tenant_id != PLATFORM_TENANT or not {"patient", "family_member"} & set(c.roles):
            raise Problem(403, "no_workspace_access", "You have no access to this workspace.")
        return c

    ctx_dep = Depends(wall)

    def run(cur, c: Ctx, action: str, sql: str, params: tuple):
        try:
            with cur.connection.transaction():
                cur.execute(f"SELECT {sql} AS r", params)
                return cur.fetchone()["r"]
        except psycopg.errors.RaiseException as e:
            msg = str(e.diag.message_primary or "refused")
            head = msg.partition(": ")[0]
            if head in PT_PREFIX:
                st, code = PT_PREFIX[head]
                rest = msg.partition(": ")[2]
                text = rest[:1].upper() + rest[1:] + ("" if rest.endswith(".") else ".")
            else:
                st, code, text = _map(msg)
            h.audit(cur, c, action, "patient", None, outcome="denied", details={"reason": code, "status": st})
            raise Problem(st, code, text) from e
        except psycopg.errors.InsufficientPrivilege as e:
            h.audit(cur, c, action, "patient", None, outcome="denied", details={"reason": "privilege"})
            raise Problem(403, "forbidden", "You do not have access to this.") from e
        except (psycopg.errors.DataError, psycopg.errors.IntegrityError) as e:
            h.audit(cur, c, action, "patient", None, outcome="denied", details={"reason": "invalid"})
            raise Problem(409, "invalid", "That change is not allowed.") from e

    def call(c: Ctx, action: str, sql: str, params: tuple = ()):
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, action, sql, params)

    # ---------------- WP-M medicines ----------------
    @app.get("/api/v2/patient/{pid}/medicines")
    def medicines(pid: str, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT pt_reminders_fire() AS n")  # due in-app reminders of this person first
            return run(cur, c, "medicines.read", "pt_medicines(%s)", (pid,))

    @app.post("/api/v2/patient/{pid}/medicines/save")
    def medicine_save(pid: str, body: MedicineIn, c: Ctx = ctx_dep):
        mid = _uuid(body.id) if body.id else None
        p = body.model_dump(exclude={"id"})
        return call(c, "medicine.save", "pt_medicine_save(%s, %s, %s::jsonb)", (_uuid(pid), mid, json.dumps(p)))

    @app.delete("/api/v2/patient/medicines/{mid}")
    def medicine_delete(mid: str, c: Ctx = ctx_dep):
        return call(c, "medicine.delete", "pt_medicine_delete(%s)", (_uuid(mid),))

    @app.post("/api/v2/patient/medicines/{mid}/reminder")
    def medicine_reminder(mid: str, body: ReminderIn, c: Ctx = ctx_dep):
        return call(c, "reminder.set", "pt_reminder_set(%s, %s, %s)", (_uuid(mid), body.on, body.timezone))

    @app.get("/api/v2/medicine-info")
    def medicine_info(name: str = Query(default="", max_length=60), c: Ctx = ctx_dep):
        """Uses, side effects and warnings for one medicine name (dose sentences hidden). Only the name goes
        to the public services; the audit row records that a lookup happened, never the name."""
        q = " ".join(name.split()).lower()
        if not MED_QUERY.match(q):
            raise Problem(422, "query_not_allowed", "Type only the medicine name, in letters.")
        try:
            view = _medicine_view_cached(q, medicine_live(S))
        except Exception:  # the services are down and there is no saved copy
            view = {"name": q, "found": False, "origin": "missing"}
        with tx("mb_app", c.db()) as cur:
            h.audit(cur, c, "medicine_info.lookup", "medicine_info", None, details={"found": bool(view.get("found")), "origin": view.get("origin")})
        return view

    # ---------------- WP-P profiles ----------------
    def profile_values(pid: str, body: ProfileIn) -> tuple[str, bytes, bytes | None]:
        name = " ".join(body.name.split())
        if not name:
            raise Problem(409, "refused", "Please type a name.")
        if len(name) > 60:
            raise Problem(409, "refused", "Please keep the name under 60 letters.")
        extra = {"conditions": body.conditions.strip(), "notes": body.notes.strip()}
        notes = fieldcrypt.seal(S, "patients.notes_enc", pid, json.dumps(extra, ensure_ascii=False)) if any(extra.values()) else None
        p = body.model_dump(exclude={"name", "conditions", "notes"})
        return json.dumps(p), fieldcrypt.seal(S, "patients.display_name_enc", pid, name), notes

    @app.post("/api/v2/patient/profiles", status_code=201)
    def profile_create(body: ProfileIn, c: Ctx = Depends(h.context)):
        if c.tenant_id != PLATFORM_TENANT or "patient" not in c.roles:
            raise Problem(403, "no_workspace_access", "Profiles are made from the patient workspace.")
        pid = str(uuid.uuid4())
        p, name, notes = profile_values(pid, body)
        return call(c, "patient.create", "pt_profile_create(%s, %s::jsonb, %s, %s)", (pid, p, name, notes))

    @app.get("/api/v2/patient/{pid}/profile")
    def profile_get(pid: str, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        with tx("mb_app", c.db()) as cur:
            out = run(cur, c, "patient.profile", "pt_profile_get(%s)", (pid,))
            cur.execute("SELECT display_name_enc, notes_enc FROM patients WHERE id = %s", (pid,))
            row = cur.fetchone()
        extra = json.loads(fieldcrypt.open_(S, "patients.notes_enc", pid, row["notes_enc"]) or "{}") if row else {}
        name = fieldcrypt.open_(S, "patients.display_name_enc", pid, row["display_name_enc"]) if row else ""
        return {**out, "name": name, "conditions": extra.get("conditions", ""), "notes": extra.get("notes", "")}

    @app.put("/api/v2/patient/{pid}/profile")
    def profile_update(pid: str, body: ProfileIn, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        p, name, notes = profile_values(pid, body)
        return call(c, "patient.update", "pt_profile_update(%s, %s::jsonb, %s, %s)", (pid, p, name, notes))

    # ---------------- WP-D data rights ----------------
    def confirmed(body: ConfirmIn) -> None:
        if not body.confirm:
            raise Problem(409, "refused", "Please confirm the delete first.")

    @app.get("/api/v2/patient/data-rights")
    def data_rights(c: Ctx = ctx_dep):
        """What a delete keeps in this environment (the owner's setting), shown before the person decides."""
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT pt_keep_signed(%s) AS k", (S.env,))
            return {"keep_signed": bool(cur.fetchone()["k"]), "closes_account": False, "grace_days": 0}

    @app.post("/api/v2/patient/{pid}/erase")
    def erase_person(pid: str, body: ConfirmIn, c: Ctx = ctx_dep):
        """Delete one person: the person themself or the guardian of a family profile (the database checks)."""
        pid = _uuid(pid)
        h.require_mfa(c)
        confirmed(body)
        return call(c, "patient.erase", "pt_erase_person(%s, %s)", (S.env, pid))

    @app.post("/api/v2/patient/erase-all")
    def erase_all(body: ConfirmIn, c: Ctx = ctx_dep):
        """Delete every person the caller owns or looks after. The sign-in account stays (owner decision)."""
        h.require_mfa(c)
        confirmed(body)
        return {"items": call(c, "patient.erase_all", "pt_erase_all(%s)", (S.env,))}

    @app.post("/api/v2/patient/{pid}/import")
    def import_records(pid: str, body: ImportIn, c: Ctx = ctx_dep):
        """Add what the person ticked from a backup file the browser read. The file itself is never sent."""
        pid = _uuid(pid)
        h.require_mfa(c)
        if body.format not in ("fhir", "v1_backup"):
            raise Problem(422, "not_a_backup", "This is not a MedBridge or FHIR backup file.")
        if not body.reports and not body.medicines:
            raise Problem(409, "refused", "Please tick at least one report or medicine to add.")
        return call(c, "record.import", "pt_import(%s, %s::jsonb)", (pid, body.model_dump_json()))
