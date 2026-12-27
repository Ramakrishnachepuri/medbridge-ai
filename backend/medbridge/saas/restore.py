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
* Data rights (WP-D, migration 0021, the owner's rules of 14 Dec 2026): delete parts of one person's
  records (reports with their files, medicines, readings, Ask history), one person, all my personal data
  (the sign-in stays) or my whole account (the sign-in closes too). Each is irreversible, so each needs a
  fresh identity check (a sign-in code or authenticator code entered in the last 5 minutes, checked here
  from the session and again in the database through app.step_up) and the typed word. Doctor-signed
  records are erased with the person unless the clinic marked one as required to keep and set its own
  keeping period (a design choice pending legal advice, not a legal claim). A confirmed import of reports
  and medicines from a backup file the browser read (a FHIR export or a v1.1.1 backup).
"""

from __future__ import annotations

import json
import logging
import re
import time
import uuid
from collections.abc import Callable
from dataclasses import dataclass, replace
from functools import lru_cache

import psycopg
from fastapi import Depends, FastAPI, Header, Query, Request
from pydantic import BaseModel, Field

from . import client_ip, fieldcrypt, replay
from .admin import _map
from .app import Ctx, Problem, _uuid
from .auth import PLATFORM_TENANT, AuthError
from .db import tx
from .patient import PT_PREFIX
from .settings import SaasSettings

log = logging.getLogger("medbridge.saas.restore")

# Only letters, spaces and hyphens: a medicine name, never a number, an id or a person.
MED_QUERY = re.compile(r"^[A-Za-z][A-Za-z \-]{1,59}$")


@dataclass
class Helpers:
    s: SaasSettings
    context: Callable
    audit: Callable
    require_mfa: Callable = lambda c: None
    step_up: Callable = lambda c: None
    provider: object = None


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
    # M10 final: the person chose to type fresh details over a stored name or notes that could not be read
    replace_unreadable: bool = False


class ConfirmIn(BaseModel):
    confirm_text: str = Field(default="", max_length=40)


class EraseItemsIn(ConfirmIn):
    kinds: list[str] = Field(default_factory=list, max_length=4)


class ReauthIn(BaseModel):
    challenge_id: str = Field(default="", max_length=40)
    code: str = Field(max_length=10)


class RetentionIn(BaseModel):
    keep_days: int | None = None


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
    def medicine_save(pid: str, body: MedicineIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="")):
        mid = _uuid(body.id) if body.id else None
        p = body.model_dump(exclude={"id"})

        def run_it():
            return call(c, "medicine.save", "pt_medicine_save(%s, %s, %s::jsonb)", (_uuid(pid), mid, json.dumps(p)))

        if mid:  # an edit is the same change twice: no guard needed
            return run_it()
        # UAT 2026-12-19: a new medicine pressed twice is added once (replay.py)
        return replay.once(replay.key_of(c.p.user_id, f"medicine.save:{_uuid(pid)}", body.model_dump(mode="json"), idempotency_key), run_it)

    @app.delete("/api/v2/patient/medicines/{mid}")
    def medicine_delete(mid: str, c: Ctx = ctx_dep):
        out = call(c, "medicine.delete", "pt_medicine_delete(%s)", (_uuid(mid),))
        replay.forget_user(c.p.user_id)  # deleted then added again: a new row
        return out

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
        p = body.model_dump(exclude={"name", "conditions", "notes", "replace_unreadable"})
        return json.dumps(p), fieldcrypt.seal(S, "patients.display_name_enc", pid, name), notes

    @app.post("/api/v2/patient/profiles", status_code=201)
    def profile_create(body: ProfileIn, c: Ctx = Depends(h.context), idempotency_key: str = Header(default="")):
        if c.tenant_id != PLATFORM_TENANT or "patient" not in c.roles:
            raise Problem(403, "no_workspace_access", "Profiles are made from the patient workspace.")

        def make():
            pid = str(uuid.uuid4())
            p, name, notes = profile_values(pid, body)
            return call(c, "patient.create", "pt_profile_create(%s, %s::jsonb, %s, %s)", (pid, p, name, notes))

        # UAT 2026-12-19: Create profile pressed twice makes one profile (replay.py)
        # Keyed on the Idempotency-Key only: a deliberate second create gets its own answer (409 for a second
        # own profile), never a replay of the first; a double press is stopped in the browser (pendingSubmit).
        return replay.once(replay.key_of(c.p.user_id, "patient.create", None, idempotency_key, body_dedupe=False), make)

    def stored_profile(cur, pid: str) -> dict | None:
        """The stored name and notes of one profile, opened leniently: an older-shaped or unreadable value
        reads blank and is marked (M10 final legacy audit), never a 500. None when the row is not visible."""
        cur.execute("SELECT display_name_enc, notes_enc FROM patients WHERE id = %s", (pid,))
        row = cur.fetchone()
        if not row:
            return None
        raw, notes_ok = fieldcrypt.open_lenient(S, "patients.notes_enc", pid, row["notes_enc"], "patient")
        try:
            extra = json.loads(raw or "{}")
        except ValueError:
            extra, notes_ok = {}, False
        if not isinstance(extra, dict):
            extra, notes_ok = {}, False
        name, name_ok = fieldcrypt.open_lenient(S, "patients.display_name_enc", pid, row["display_name_enc"], "patient")
        text = lambda v: v if isinstance(v, str) else ""  # noqa: E731
        return {"name": name, "conditions": text(extra.get("conditions", "")), "notes": text(extra.get("notes", "")), "name_ok": name_ok, "notes_ok": notes_ok}

    @app.get("/api/v2/patient/{pid}/profile")
    def profile_get(pid: str, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        with tx("mb_app", c.db()) as cur:
            out = run(cur, c, "patient.profile", "pt_profile_get(%s)", (pid,))
            st = stored_profile(cur, pid) or {"name": "", "conditions": "", "notes": "", "name_ok": True, "notes_ok": True}
        return {
            **out,
            "name": st["name"],
            "conditions": st["conditions"],
            "notes": st["notes"],
            "unreadable": not (st["name_ok"] and st["notes_ok"]),
            "name_unreadable": not st["name_ok"],
            "notes_unreadable": not st["notes_ok"],
        }

    @app.put("/api/v2/patient/{pid}/profile")
    def profile_update(pid: str, body: ProfileIn, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        p, name, notes = profile_values(pid, body)
        with tx("mb_app", c.db()) as cur:
            st = stored_profile(cur, pid)
            bad = [k for k in ("name", "notes") if st and not st[f"{k}_ok"]]
            if bad and not body.replace_unreadable:
                # M10 final: never write over a stored name or notes that could not be read without the
                # person saying so (same rule as the note amend refusal); the audit names the parts only.
                h.audit(cur, c, "patient.update", "patient", pid, outcome="denied", details={"reason": "unreadable", "fields": bad})
                raise Problem(
                    409,
                    "unreadable",
                    "Some saved details of this person could not be opened, so they were not changed. To replace them, type fresh details and choose to replace them.",
                )
            return run(cur, c, "patient.update", "pt_profile_update(%s, %s::jsonb, %s, %s)", (pid, p, name, notes))

    # ---------------- WP-D data rights ----------------
    def fresh(c: Ctx):
        """The identity check an irreversible delete needs: a code entered for this session within the
        step-up window (5 minutes). The database checks it again (app.step_up) and the typed word."""
        h.require_mfa(c)
        last = max(c.p.reauth_at or 0.0, c.p.mfa_at or 0.0)
        if not last or time.time() - last > S.step_up_window_s:
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, "patient.erase", "patient", None, outcome="denied", details={"reason": "step_up_required"})
            raise Problem(403, "step_up_required", "Please confirm it is you again before deleting.")
        return replace(c.db(), step_up=True)

    def gated(c: Ctx, action: str, sql: str, params: tuple):
        dbc = fresh(c)
        with tx("mb_app", dbc) as cur:
            return run(cur, c, action, sql, params)

    def ip_of(request: Request) -> str:
        return client_ip.of(request, h.s)

    def auth_call(fn, *a):
        try:
            return fn(*a)
        except AuthError as e:
            raise Problem(e.status, e.code, e.message) from e

    def email_stepup(request: Request, c: Ctx):
        """Pilot email code sign-in (SAAS_FLAG_EMAIL_CODE_SIGNIN): an account with no authenticator confirms with a
        code sent through the real email sender (accounts.stepup_email_*), staff included."""
        flags = getattr(request.app.state, "flags", None)
        hooks = getattr(request.app.state, "email_stepup", None)
        if not (flags and flags.email_code_signin and hooks):
            return None
        with tx("mb_auth") as cur:
            cur.execute("SELECT 1 FROM mb_auth.totp_factors WHERE user_id = %s AND confirmed_at IS NOT NULL", (c.p.user_id,))
            if cur.fetchone():
                return None  # the authenticator, as before
        return hooks

    @app.post("/api/v2/auth/reauth/start")
    def reauth_start(request: Request, c: Ctx = Depends(h.context)):
        """Confirm it is you: an authenticator code if one is set up, else a new code to your own email."""
        hooks = email_stepup(request, c)
        if hooks:
            return auth_call(hooks[0], c.p, ip_of(request))
        return auth_call(h.provider.reauth_start, c.p, ip_of(request))

    @app.post("/api/v2/auth/reauth/verify")
    def reauth_verify(body: ReauthIn, request: Request, c: Ctx = Depends(h.context)):
        hooks = email_stepup(request, c)
        if hooks and body.challenge_id == c.p.session_id:
            return auth_call(hooks[1], c.p, body.code, ip_of(request))
        return auth_call(h.provider.reauth_verify, c.p, body.challenge_id, body.code, ip_of(request))

    @app.get("/api/v2/patient/data-rights")
    def data_rights(c: Ctx = ctx_dep):
        """What a delete keeps for this person, shown before they decide."""
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT pt_retention_view() AS v")
            v = cur.fetchone()["v"]
        return {"kept_records": int(v["marked"] or 0), "keep_days": v["max_days"], "reauth_window_s": S.step_up_window_s}

    @app.post("/api/v2/patient/{pid}/erase-items")
    def erase_items(pid: str, body: EraseItemsIn, c: Ctx = ctx_dep):
        """Delete parts of one person's records: reports, medicines, readings, chats."""
        return gated(c, "patient.erase_items", "pt_erase_items(%s, %s::text[], %s)", (_uuid(pid), body.kinds, body.confirm_text))

    @app.post("/api/v2/patient/{pid}/erase")
    def erase_person(pid: str, body: ConfirmIn, c: Ctx = ctx_dep):
        """Delete one person: the person themself or the guardian of a family profile (the database checks)."""
        return gated(c, "patient.erase", "pt_erase_person(%s, %s)", (_uuid(pid), body.confirm_text))

    def google_grant_of(request: Request, c: Ctx):
        """A Google Calendar grant this account holds (a doctor who is also a patient here, or a former
        doctor), read before the delete runs; None when there is none or scheduling is not set up."""
        sched = getattr(request.app.state, "scheduling", None)
        return (sched, sched.google_grant(c.p.user_id)) if sched else (None, None)

    def end_google_grant(sched, c: Ctx, token, why: str) -> None:
        if sched and token is not None:
            try:
                sched.end_google_grant(c.p.user_id, token, why)
            except Exception as e:  # noqa: BLE001 - best effort; the close trigger deletes the token row anyway
                log.warning("google grant cleanup failed on %s: %s", why, e.__class__.__name__)

    @app.post("/api/v2/patient/erase-all")
    def erase_all(body: ConfirmIn, request: Request, c: Ctx = ctx_dep):
        """Delete all my personal data: every person the caller owns or looks after. The sign-in stays.
        A Google Calendar grant of this account is revoked at Google (best effort) and its tokens deleted."""
        sched, token = google_grant_of(request, c)
        items = gated(c, "patient.erase_all", "pt_erase_all(%s)", (body.confirm_text,))
        end_google_grant(sched, c, token, "erase_all")
        return {"items": items}

    @app.post("/api/v2/account/close")
    def close_account(body: ConfirmIn, request: Request, c: Ctx = ctx_dep):
        """Permanently delete my account: all my personal data, then the sign-in itself (every session ends).
        A Google Calendar grant of this account is revoked at Google (best effort) and its tokens deleted."""
        sched, token = google_grant_of(request, c)
        out = gated(c, "account.close", "pt_close_account(%s)", (body.confirm_text,))
        end_google_grant(sched, c, token, "account_close")
        return out

    # the clinic side: which signed records must be kept, and for how long (the clinic's own setting)
    def clinic(c: Ctx = Depends(h.context)) -> Ctx:
        if c.tenant_id == PLATFORM_TENANT or not {"doctor", "tenant_admin"} & set(c.roles):
            raise Problem(403, "forbidden", "You do not have access to this.")
        h.require_mfa(c)
        return c

    @app.post("/api/v2/clinic/records/{kind}/{rid}/keep")
    def record_keep(kind: str, rid: str, c: Ctx = Depends(clinic)):
        return call(c, "record.keep_mark", "cl_record_keep(%s, %s)", (kind[:20], _uuid(rid)))

    @app.put("/api/v2/clinic/retention")
    def retention_set(body: RetentionIn, c: Ctx = Depends(clinic)):
        h.step_up(c)
        with tx("mb_app", replace(c.db(), step_up=True)) as cur:
            return run(cur, c, "retention.set", "cl_retention_set(%s)", (body.keep_days,))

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
