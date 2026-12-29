"""Doctor workspace and clinical records API (M2). Synthetic data only.

Every write runs as mb_app under the caller's RLS context; the database triggers hold the rules
(note and prescription state machines, TPG 2020 list gating, recording consent, step-up), and the
API maps their refusals to 409 with the trigger's plain-English message. AI drafts are written as
the separate mb_ai role, which can only insert drafts. Approval needs a fresh step-up.
"""

from __future__ import annotations

import hashlib
import json
import logging
import time
import uuid
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass, replace
from datetime import date

import psycopg
from fastapi import BackgroundTasks, Depends, FastAPI, Request, Response
from pydantic import BaseModel, Field

from . import clinical_ai as ai
from . import fieldcrypt, pilot
from .app import Ctx, Problem, _uuid
from .db import DbContext, tx
from .settings import SaasSettings

log = logging.getLogger("medbridge.saas.clinical")

# UAT QA D2: an AI or transcriber failure tells the doctor what happened in fixed plain words; the adapter's own
# text (the provider chain tried, internal codes such as whisper_self_disabled) goes to the server log only.
AI_DOWN_MESSAGES = {
    "ai_unavailable": "AI unavailable: no AI service can run on this MedBridge site right now. Write the note yourself, or try again later.",
    "transcriber_unavailable": "Transcription is not available on this MedBridge site right now. Use a scripted consultation or write the note yourself.",
}


def _ai_down(code: str, ex: BaseException) -> Problem:
    log.warning("%s: %s", code, ex)
    return Problem(503, code, AI_DOWN_MESSAGES[code])


@dataclass
class Helpers:
    s: SaasSettings
    context: Callable
    require_mfa: Callable
    need: Callable
    audit: Callable
    patient_or_404: Callable
    step_up: Callable
    # M10 track RX (rxnotify.py): in-app notice at signing (flag) and, after the signing commits, the
    # notification rows, verification id and the email (flag + consent). Both optional (tests, M2 callers).
    rx_patient_notify: bool = False
    after_sign: Callable | None = None


class EncounterIn(BaseModel):
    patient_id: uuid.UUID
    mode: str = Field(pattern="^(video|audio|text|in_person)$")
    appointment_id: uuid.UUID | None = None


class RecConsentIn(BaseModel):
    language: str = Field(default="en", pattern="^(en|te|hi)$")
    patient_said_yes: bool


class TranscriptIn(BaseModel):
    script_id: str = Field(max_length=40)
    audio_seconds: int = Field(default=0, ge=0, le=7200)
    source: str = Field(default="mock_script", pattern="^(mock_script|browser_audio_mock)$")


class NoteBody(BaseModel):
    subjective: str = Field(default="", max_length=4000)
    objective: str = Field(default="", max_length=4000)
    assessment: str = Field(default="", max_length=4000)
    plan: str = Field(default="", max_length=4000)


class CarePlanIn(BaseModel):
    note_id: uuid.UUID
    kind: str = Field(pattern="^(follow_up|test|medicine|lifestyle|task)$")
    title: str = Field(min_length=1, max_length=200)
    due_on: date | None = None


class CareStatusIn(BaseModel):
    status: str = Field(pattern="^(open|done|cancelled)$")


class RxIn(BaseModel):
    encounter_id: uuid.UUID
    diagnosis: str = Field(default="", max_length=500)
    advice: str = Field(default="", max_length=2000)


class RxUpdate(BaseModel):
    diagnosis: str = Field(default="", max_length=500)
    advice: str = Field(default="", max_length=2000)


class ItemIn(BaseModel):
    medicine_id: uuid.UUID
    strength: str = Field(default="", max_length=40)
    dose: str = Field(min_length=1, max_length=120)
    frequency: str = Field(min_length=1, max_length=120)
    days: int | None = Field(default=None, ge=1, le=365)
    instructions: str = Field(default="", max_length=300)


class ItemReview(BaseModel):
    dose: str | None = Field(default=None, max_length=120)
    frequency: str | None = Field(default=None, max_length=120)
    days: int | None = Field(default=None, ge=1, le=365)


class ApproveIn(BaseModel):
    acknowledge_checks: bool = False


# M10 final (0043): why a signed prescription is withdrawn, from a fixed list (never free text).
WITHDRAW_REASONS = ("entered_in_error", "wrong_patient", "wrong_medicine_or_dose", "no_longer_needed")


class WithdrawIn(BaseModel):
    reason: str = Field(pattern="^(" + "|".join(WITHDRAW_REASONS) + ")$")


class ProblemIn(BaseModel):
    description: str = Field(min_length=2, max_length=200)
    code: str = Field(default="", max_length=12)
    onset_on: date | None = None


class ProblemUpdate(BaseModel):
    status: str = Field(pattern="^(active|resolved|refuted)$")
    resolved_on: date | None = None


class VitalIn(BaseModel):
    kind: str = Field(pattern="^(bp_systolic|bp_diastolic|pulse|temperature_c|spo2|weight_kg|glucose_mg_dl)$")
    value: float


class AttachIn(BaseModel):
    report_id: uuid.UUID | None = None
    document_id: uuid.UUID | None = None
    note: str = Field(default="", max_length=300)


class IssueIn(BaseModel):
    pdf_sha256: str = Field(pattern="^[0-9a-f]{64}$")
    pdf_bytes: int = Field(gt=0, le=26214400)


class AskIn(BaseModel):
    question: str = Field(min_length=3, max_length=500)


NOTE_SQL = (
    "SELECT n.id, n.encounter_id, n.patient_id, n.version, n.supersedes_id, n.status, n.provenance, n.ai_run_id,"
    " n.body_enc, n.approved_by_user_id AS approved_by, n.approved_at, n.signed_by_user_id AS signed_by,"
    " n.signed_at, n.signature_method, n.signature_ref, n.created_at, n.is_simulated, n.doctor_edited_at, d.display_name AS doctor_name, d.council, d.registration_number"
    " FROM clinical_notes n JOIN doctors d ON d.id = n.author_doctor_id"
)
RX_SQL = (
    "SELECT r.id, r.encounter_id, r.patient_id, r.status, r.provenance, r.ai_run_id, r.diagnosis_enc, r.advice_enc, r.rule_check_passed, r.checks_acknowledged, r.checks_snapshot,"
    " r.approved_by_user_id AS approved_by, r.approved_at, r.signed_by_user_id AS signed_by, r.signed_at, r.signature_method, r.signature_ref,"
    " r.created_at, r.is_simulated, r.supersedes_id, r.replaced_by_id, r.withdraw_reason, r.revoked_at, d.display_name AS doctor_name, d.council, d.registration_number, e.mode_used, encounter_is_follow_up(r.encounter_id) AS follow_up"
    " FROM prescriptions r JOIN doctors d ON d.id = r.doctor_id LEFT JOIN encounters e ON e.id = r.encounter_id"
)
ITEM_SQL = (
    "SELECT i.id, i.prescription_id, i.medicine_id, i.name_as_written, i.strength, i.dose_text, i.frequency_text, i.duration_days, i.instructions,"
    " i.tm_list_at_issue, i.provenance, i.doctor_reviewed FROM prescription_items i WHERE i.prescription_id = ANY(%s) ORDER BY i.created_at, i.id"
)


PROBLEM_SQL = (
    "SELECT id, encounter_id, description, code, status, onset_on, resolved_on, provenance, created_at FROM patient_problems WHERE patient_id = %s ORDER BY status, created_at DESC"
)
VITAL_SQL = "SELECT id, encounter_id, kind, value::float AS value, measured_at, source FROM patient_vitals WHERE patient_id = %s ORDER BY measured_at DESC LIMIT 200"
ATTACH_SQL = (
    "SELECT a.id, a.encounter_id, a.report_id, a.document_id, a.note, a.created_at, r.report_date, r.lab_name, d.kind AS document_kind"
    " FROM encounter_attachments a LEFT JOIN reports r ON r.id = a.report_id LEFT JOIN documents d ON d.id = a.document_id"
)


DASHBOARD_SQL = (
    "SELECT"
    # M9-TZ: "today" is the clinic's calendar day (0027 ctx_today), not the UTC day of the database session
    " (SELECT count(*) FROM appointments a JOIN slots s ON s.id = a.slot_id WHERE a.doctor_id = my_doctor_id() AND zone_day(s.starts_at, ctx_tz()) = ctx_today()"
    "   AND a.status IN ('confirmed','checked_in','in_progress')) AS todays_appointments,"
    " (SELECT count(*) FROM encounters e WHERE e.doctor_id = my_doctor_id() AND e.started_at >= now() - interval '7 days') AS consultations_7d,"
    " (SELECT count(*) FROM clinical_notes n WHERE n.author_doctor_id = my_doctor_id() AND n.status IN ('ai_draft','draft')) AS pending_notes,"
    " (SELECT count(*) FROM encounters e WHERE e.doctor_id = my_doctor_id() AND e.status = 'open' AND EXISTS (SELECT 1 FROM recording_consents rc"
    "   JOIN consents k ON k.id = rc.consent_id WHERE rc.encounter_id = e.id AND k.withdrawn_at IS NULL)) AS scribe_active,"
    " (SELECT count(*) FROM care_plan_items cp WHERE cp.tenant_id = ctx_tenant() AND cp.kind = 'follow_up' AND cp.status = 'open' AND cp.due_on <= ctx_today() + 14) AS follow_ups_due"
)
# One chronological list; every branch runs under the caller's RLS, so each person sees only their part.
TIMELINE_SQL = (
    "SELECT * FROM ("
    " SELECT 'consultation' AS kind, e.id, e.started_at AS at, d.display_name || ', ' || e.mode_used AS title, e.status::text AS status FROM encounters e JOIN doctors d ON d.id = e.doctor_id WHERE e.patient_id = %(p)s"
    " UNION ALL SELECT 'note', n.id, coalesce(n.signed_at, n.created_at), 'Clinical note v' || n.version, n.status::text FROM clinical_notes n WHERE n.patient_id = %(p)s AND n.status <> 'discarded'"
    " UNION ALL SELECT 'prescription', r.id, coalesce(r.signed_at, r.created_at), 'Prescription', r.status::text FROM prescriptions r WHERE r.patient_id = %(p)s AND r.status <> 'discarded'"
    " UNION ALL SELECT 'report', r.id, r.report_date::timestamptz, coalesce(r.lab_name, 'Report'), 'confirmed' FROM reports r WHERE r.patient_id = %(p)s"
    " UNION ALL SELECT 'problem', x.id, x.created_at, x.description, x.status FROM patient_problems x WHERE x.patient_id = %(p)s"
    " UNION ALL SELECT 'vital', v.id, v.measured_at, v.kind || ' ' || v.value::text, v.source FROM patient_vitals v WHERE v.patient_id = %(p)s"
    " UNION ALL SELECT 'care_plan', cp.id, coalesce(cp.due_on::timestamptz, cp.created_at), cp.title, cp.status FROM care_plan_items cp WHERE cp.patient_id = %(p)s"
    ") t ORDER BY at DESC LIMIT 300"
)


def note_label(n: dict) -> str:
    base = _note_label(n)
    return f"Simulated, demo only. {base}" if n.get("is_simulated") else base


def rx_label(r: dict) -> str:
    base = _rx_label(r)
    return f"Simulated, demo only. {base}" if r.get("is_simulated") else base


def _note_label(n: dict) -> str:
    st, pv = n["status"], n["provenance"]
    if st == "ai_draft":
        return "AI draft, not reviewed by a doctor"
    if st == "draft":
        return "AI draft, edited by the doctor, not signed yet" if pv in ("ai", "ai_edited") else "Draft, not signed yet"
    if st == "signed":
        return f"Signed by {n['doctor_name']}"
    if st == "amended":
        return "Replaced by a newer signed version"
    return "Discarded"


def _rx_label(r: dict) -> str:
    st = r["status"]
    if st == "ai_draft":
        return "AI draft, not reviewed by a doctor"
    if st == "draft":
        return "Draft, not approved"
    if st in ("signed", "issued"):
        return f"Signed by {r['doctor_name']} ({r['council']} {r['registration_number']}). Demo signature, not a valid prescription"
    if st == "revoked":  # M10 final (0043): withdrawn by the doctor
        return "Withdrawn by the doctor"
    if st == "superseded":
        return "Replaced by a newer version"
    return st.capitalize()


SOAP_PARTS = ("subjective", "objective", "assessment", "plan")


def open_or_blank(st: SaasSettings, column: str, pid: str, blob, kind: str, row_id) -> tuple[str, bool]:
    """M10 docfix: one stored value that cannot be opened (not in the field format, sealed for another
    patient or with another key) must never fail a whole list. It reads as blank and the row is marked
    unreadable; the log names the column, the row and the error class, never the value."""
    try:
        return fieldcrypt.open_(st, column, pid, blob), True
    except Exception as e:  # noqa: BLE001 - FieldCryptoError, cryptography InvalidTag, UnicodeDecodeError
        log.warning("unreadable stored field %s on %s %s (%s)", column, kind, row_id, type(e).__name__)
        return "", False


def note_body(text: str) -> tuple[dict, bool]:
    """A note body as the screens expect it: a JSON object whose SOAP parts are text. Bodies written by
    older builds or broken in storage (null, a list, a bare string, a part that is not text) are shaped
    into that form; only a body that is not JSON at all counts as unreadable."""
    if not text:
        return {}, True
    try:
        raw = json.loads(text)
    except (json.JSONDecodeError, ValueError):
        return {}, False
    if isinstance(raw, str):  # an older plain-text note: keep its words where a doctor reads them first
        return {"subjective": raw}, True
    if not isinstance(raw, dict):
        return {}, raw is None
    body = dict(raw)
    for k in SOAP_PARTS:
        v = body.get(k)
        if v is not None and not isinstance(v, str):
            body[k] = json.dumps(v, ensure_ascii=False) if isinstance(v, dict | list) else str(v)
    return body, True


def _note(row: dict, st: SaasSettings) -> dict:
    """NOTE_SQL row -> API shape. body_enc is opened with the field key (S6). One row that cannot be
    opened is returned blank and marked unreadable (M10 docfix), never an error for the whole list."""
    text, ok = open_or_blank(st, "clinical_notes.body_enc", str(row["patient_id"]), row.pop("body_enc"), "note", row.get("id"))
    row["body"], shaped = note_body(text) if ok else ({}, False)
    row["unreadable"] = not (ok and shaped)
    try:
        row["label"] = note_label(row)
    except (KeyError, TypeError):
        row["label"] = "Clinical note"
    return row


def _rx(row: dict, st: SaasSettings) -> dict:
    """RX_SQL row: open diagnosis and advice (S6); a value that cannot be opened reads blank (M10 docfix)."""
    pid = str(row["patient_id"])
    row["diagnosis"], d_ok = open_or_blank(st, "prescriptions.diagnosis_enc", pid, row.pop("diagnosis_enc"), "prescription", row.get("id"))
    row["advice"], a_ok = open_or_blank(st, "prescriptions.advice_enc", pid, row.pop("advice_enc"), "prescription", row.get("id"))
    row["unreadable"] = not (d_ok and a_ok)
    return row


def rx_label_safe(r: dict) -> str:
    try:
        return rx_label(r)
    except (KeyError, TypeError, AttributeError):
        return "Prescription"


def _sha(b: bytes) -> bytes:
    return hashlib.sha256(b).digest()


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the clinical routes
    ctx_dep = Depends(h.context)
    S = h.s

    def note_(row: dict) -> dict:
        return _note(row, S)

    def seal(column: str, pid, text: str) -> bytes:
        return fieldcrypt.seal(S, column, str(pid), text)

    @contextmanager
    def guarded(cur, c: Ctx, action: str, entity: str, eid: str | None, pid: str | None) -> Iterator[None]:
        """Run DB writes in a savepoint; a trigger or policy refusal becomes a clear 4xx and is audited."""
        try:
            with cur.connection.transaction():
                yield
        except psycopg.errors.NoDataFound as e:
            raise Problem(404, "not_found") from e
        except psycopg.errors.RaiseException as e:
            msg = str(e.diag.message_primary or "refused")
            h.audit(cur, c, action, entity, eid, pid, outcome="denied", details={"reason": msg[:200]})
            if msg.startswith("entitlement_missing: "):  # M4 (L1): the tenant's plan does not include this
                raise Problem(403, "entitlement_missing", (lambda m: m[:1].upper() + m[1:] + ".")(msg.removeprefix("entitlement_missing: "))) from e
            raise Problem(409, "refused", msg) from e
        except psycopg.errors.InsufficientPrivilege as e:
            h.audit(cur, c, action, entity, eid, pid, outcome="denied", details={"reason": "policy"})
            raise Problem(403, "forbidden", "You do not have access to this.") from e
        except psycopg.errors.IntegrityError as e:
            h.audit(cur, c, action, entity, eid, pid, outcome="denied", details={"reason": "constraint"})
            raise Problem(409, "invalid", "That change is not allowed.") from e

    def doctor_ctx(c: Ctx) -> None:
        h.require_mfa(c)
        if "doctor" not in c.roles:
            raise Problem(403, "forbidden", "Only doctors can do this.")

    def fresh(c: Ctx) -> DbContext:
        h.step_up(c)
        return replace(c.db(), step_up=True)

    @app.get("/api/v2/doctor/step-up")
    def step_up_status(c: Ctx = ctx_dep):
        """UAT fix (owner item 1, Sign note): how long the doctor's last authenticator check stays fresh. The
        visit asks for the code at once when it is not, while it saves the note, instead of after a save and a
        refused signature one after the other. Reads the session only; no database call of its own."""
        doctor_ctx(c)
        left = 0
        if c.p.aal == "aal2" and c.p.mfa_at:
            left = max(0, int(S.step_up_window_s - (time.time() - c.p.mfa_at)))
        return {"fresh": left > 0, "seconds_left": left}

    def encounter_or_404(cur, c: Ctx, eid: str) -> dict:
        cur.execute("SELECT e.*, (d.user_id = ctx_user()) AS mine FROM encounters e JOIN doctors d ON d.id = e.doctor_id WHERE e.id = %s", (eid,))
        e = cur.fetchone()
        if not e:
            h.audit(cur, c, "encounter.read", "encounter", eid, None, outcome="denied")
            raise Problem(404, "not_found")
        return e

    def once(cur, key: str) -> None:
        """UAT fix 2026-12-19 (owner item 1): one create at a time per visit, note or prescription. A second
        press of the same button waits here for the first to commit, then finds its row and gets that row
        back instead of a copy (transaction-scoped advisory lock; released at commit or rollback)."""
        cur.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (key,))

    # ---------------- doctor: patients ----------------
    @app.get("/api/v2/doctor/patients")
    def doctor_patients(q: str = "", c: Ctx = ctx_dep):
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "profile.read")
            # M9: one row per patient. A doctor holds one grant per booked visit, so a patient with two live
            # visits used to be listed twice (the same next visit on both rows). Scopes are the union of the
            # active grants, valid_until the latest one; the next visit is the earliest live one.
            cur.execute(
                "WITH live AS (SELECT patient_id, scopes, valid_until FROM access_grants"
                "   WHERE grantee_user_id = ctx_user() AND tenant_id = ctx_tenant() AND status = 'active' AND now() >= valid_from AND now() < valid_until)"
                " SELECT l.patient_id, p.display_name_enc, p.dob, p.sex, p.language,"
                " (SELECT array_agg(DISTINCT sc ORDER BY sc) FROM live l2, unnest(l2.scopes) sc WHERE l2.patient_id = l.patient_id) AS scopes,"
                " max(l.valid_until) AS valid_until,"
                " (SELECT row_to_json(x) FROM (SELECT a.id, a.kind, a.mode, a.status, s.starts_at FROM appointments a JOIN slots s ON s.id = a.slot_id"
                "   WHERE a.patient_id = l.patient_id AND a.doctor_id = my_doctor_id() AND a.status NOT IN ('cancelled_by_patient','cancelled_by_clinic','refunded') AND zone_day(s.starts_at, ctx_tz()) >= ctx_today() ORDER BY s.starts_at LIMIT 1) x) AS next_appointment"
                " FROM live l JOIN patients p ON p.id = l.patient_id"
                " WHERE has_grant(l.patient_id, 'demographics') GROUP BY l.patient_id, p.id",
            )
            # S6: names are ciphertext in the database, so the search and the sort run here.
            needle = q.strip()[:60].casefold()
            items = []
            for r in cur.fetchall():
                # M10 docfix: a name that cannot be opened lists the patient without a name, never a failed list
                name, ok = open_or_blank(S, "patients.display_name_enc", str(r["patient_id"]), r.pop("display_name_enc"), "patient", r["patient_id"])
                if not needle or needle in name.casefold():
                    items.append({"patient_id": r["patient_id"], "name": name, "name_unreadable": not ok, **{k: v for k, v in r.items() if k != "patient_id"}})
            items.sort(key=lambda r: r["name"])
            h.audit(cur, c, "doctor.patients.list", "patient", None, details={"count": len(items)})
            return {"items": items}

    @app.get("/api/v2/doctor/patients/{pid}/record")
    def doctor_record(pid: str, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.read")
            h.patient_or_404(cur, c, pid)
            cur.execute("SELECT id, display_name_enc, dob, sex, language FROM patients WHERE id = %s", (pid,))
            patient = cur.fetchone()
            if not patient:
                h.audit(cur, c, "patient.read", "patient", pid, pid, outcome="denied")
                raise Problem(404, "not_found")
            name, name_ok = open_or_blank(S, "patients.display_name_enc", str(patient["id"]), patient["display_name_enc"], "patient", patient["id"])
            patient = {"id": patient["id"], "name": name, "name_unreadable": not name_ok, **{k: patient[k] for k in ("dob", "sex", "language")}}
            out: dict = {"patient": patient, "areas": {}, "unavailable": []}
            for area in ("reports", "medicines", "notes", "prescriptions"):
                cur.execute("SELECT can_read(%s, %s) AS ok", (pid, area))
                out["areas"][area] = bool(cur.fetchone()["ok"])

            def part(key: str, fill: Callable[[], object]) -> None:
                """M10 docfix: each part of the record is read in its own savepoint, so one part the database
                cannot return (rows written by an older build) leaves that part empty and named in
                'unavailable' while the rest of the record still opens. Logged without any values."""
                try:
                    with cur.connection.transaction():
                        out[key] = fill()
                except psycopg.Error as e:
                    log.warning("doctor record part %s unavailable for patient %s (%s)", key, pid, type(e).__name__)
                    out[key] = []
                    out["unavailable"].append(key)

            def q(sql: str, args: tuple) -> list:
                cur.execute(sql, args)
                return cur.fetchall()

            if out["areas"]["reports"]:
                part("reports", lambda: q("SELECT id, report_date, lab_name, source FROM reports WHERE patient_id = %s ORDER BY report_date DESC", (pid,)))
            if out["areas"]["medicines"]:
                part("medicines", lambda: q("SELECT id, name_as_written, schedule_text, source FROM patient_medications WHERE patient_id = %s ORDER BY created_at", (pid,)))
                part("allergies", lambda: q("SELECT id, substance, allergy_class, reaction FROM patient_allergies WHERE patient_id = %s", (pid,)))

            def encounters() -> list:
                rows = q(
                    "SELECT e.id, e.mode_used, e.status, e.started_at, e.ended_at, d.display_name AS doctor_name, (d.user_id = ctx_user()) AS mine,"
                    " e.provisional_diagnosis_enc, encounter_is_follow_up(e.id) AS follow_up,"
                    " EXISTS (SELECT 1 FROM recording_consents rc JOIN consents k ON k.id = rc.consent_id WHERE rc.encounter_id = e.id AND k.withdrawn_at IS NULL) AS recording_consent"
                    " FROM encounters e JOIN doctors d ON d.id = e.doctor_id WHERE e.patient_id = %s ORDER BY e.started_at DESC",
                    (pid,),
                )
                for e in rows:
                    e["provisional_diagnosis"], _ = open_or_blank(S, "encounters.provisional_diagnosis_enc", pid, e.pop("provisional_diagnosis_enc"), "encounter", e["id"])
                return rows

            def prescriptions() -> list:
                rx = [_rx(r, S) for r in q(RX_SQL + " WHERE r.patient_id = %s ORDER BY r.created_at DESC", (pid,))]
                items = q(ITEM_SQL, ([r["id"] for r in rx],)) if rx else []
                for r in rx:
                    r["items"] = [i for i in items if i["prescription_id"] == r["id"]]
                    r["label"] = rx_label_safe(r)
                return rx

            part("encounters", encounters)
            part("notes", lambda: [note_(r) for r in q(NOTE_SQL + " WHERE n.patient_id = %s ORDER BY n.created_at DESC, n.version DESC", (pid,))])
            part("prescriptions", prescriptions)
            part(
                "care_plan",
                lambda: q(
                    "SELECT id, encounter_id, note_id, kind, title, due_on, status FROM care_plan_items WHERE patient_id = %s ORDER BY due_on NULLS LAST, created_at", (pid,)
                ),
            )
            part("problems", lambda: q(PROBLEM_SQL, (pid,)))
            part("vitals", lambda: q(VITAL_SQL, (pid,)))
            part("attachments", lambda: q(ATTACH_SQL + " WHERE a.patient_id = %s ORDER BY a.created_at", (pid,)))
            unreadable = sum(1 for n in out["notes"] if n.get("unreadable")) + sum(1 for r in out["prescriptions"] if r.get("unreadable"))
            details = {"view": "doctor_record", "areas": [a for a, ok in out["areas"].items() if ok]}
            if out["unavailable"] or unreadable:
                details |= {"unavailable": out["unavailable"], "unreadable": unreadable}
            h.audit(cur, c, "patient.read", "patient", pid, pid, details=details)
            return out

    # ---------------- encounters and scribe ----------------
    @app.post("/api/v2/encounters", status_code=201)
    def open_encounter(body: EncounterIn, c: Ctx = ctx_dep):
        doctor_ctx(c)
        pid = str(body.patient_id)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.write")
            h.patient_or_404(cur, c, pid)
            with guarded(cur, c, "encounter.open", "encounter", None, pid):
                cur.execute(
                    "INSERT INTO encounters (tenant_id, patient_id, doctor_id, appointment_id, mode_used, consent_basis, identity_checked, age_checked)"
                    " VALUES (ctx_tenant(), %s, my_doctor_id(), %s, %s, 'explicit', true, true) RETURNING id",
                    (pid, str(body.appointment_id) if body.appointment_id else None, body.mode),
                )
                eid = str(cur.fetchone()["id"])
            h.audit(cur, c, "encounter.open", "encounter", eid, pid, details={"mode": body.mode})
            return {"id": eid}

    @app.post("/api/v2/encounters/{eid}/close")
    def close_encounter(eid: str, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.write")
            e = encounter_or_404(cur, c, eid)
            with guarded(cur, c, "encounter.close", "encounter", eid, str(e["patient_id"])):
                cur.execute("UPDATE encounters SET status = 'closed', ended_at = now() WHERE id = %s", (eid,))
            h.audit(cur, c, "encounter.close", "encounter", eid, str(e["patient_id"]))
            return {"ok": True}

    @app.post("/api/v2/encounters/{eid}/recording-consent", status_code=201)
    def recording_consent(eid: str, body: RecConsentIn, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        if not body.patient_said_yes:
            raise Problem(422, "consent_needed", "Record only after the patient clearly says yes.")
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "note.ai_draft.create")
            e = encounter_or_404(cur, c, eid)
            pid = str(e["patient_id"])
            with guarded(cur, c, "scribe.consent", "encounter", eid, pid):
                cur.execute(
                    "INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method)"
                    " SELECT ctx_tenant(), p.id, coalesce(p.owner_user_id, p.guardian_user_id), 'consult_recording', '{}',"
                    " (SELECT max(n.version) FROM consent_notices n WHERE n.purpose = 'consult_recording' AND n.language = %s::lang_code), %s, 'verbal_recorded_by_doctor'"
                    " FROM patients p WHERE p.id = %s RETURNING id, notice_version",
                    (body.language, body.language, pid),
                )
                row = cur.fetchone()
                cid, notice = str(row["id"]), row["notice_version"]
                cur.execute(
                    "INSERT INTO recording_consents (tenant_id, encounter_id, patient_id, consent_id, recorded_by_user_id) VALUES (ctx_tenant(), %s, %s, %s, ctx_user())",
                    (eid, pid, cid),
                )
            h.audit(cur, c, "scribe.consent", "consent", cid, pid, details={"encounter": eid, "language": body.language, "notice": notice})
            return {"consent_id": cid}

    @app.post("/api/v2/encounters/{eid}/recording-consent/withdraw")
    def recording_withdraw(eid: str, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            e = encounter_or_404(cur, c, eid)
            pid = str(e["patient_id"])
            with guarded(cur, c, "scribe.withdraw", "encounter", eid, pid):
                cur.execute(
                    "UPDATE consents SET withdrawn_at = now() WHERE id IN (SELECT consent_id FROM recording_consents WHERE encounter_id = %s) AND withdrawn_at IS NULL RETURNING id",
                    (eid,),
                )
                n = len(cur.fetchall())
            h.audit(cur, c, "scribe.withdraw", "encounter", eid, pid, details={"withdrawn": n, "transcript_deleted": True})
            return {"withdrawn": n, "transcript_deleted": True}

    def store_transcript(c: Ctx, eid: str, t: dict, source: str, script_id: str | None, audio_seconds: int) -> dict:
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "note.ai_draft.create")
            e = encounter_or_404(cur, c, eid)
            pid = str(e["patient_id"])
            cur.execute(
                "SELECT rc.consent_id FROM recording_consents rc JOIN consents k ON k.id = rc.consent_id WHERE rc.encounter_id = %s AND k.withdrawn_at IS NULL ORDER BY rc.created_at DESC LIMIT 1",
                (eid,),
            )
            rc = cur.fetchone()
            if not rc:
                h.audit(cur, c, "scribe.transcribe", "encounter", eid, pid, outcome="denied", details={"reason": "no_recording_consent"})
                raise Problem(409, "refused", "Record the patient's consent to recording first.")
            seg = json.dumps(t["segments"], ensure_ascii=False).encode()  # hashed for the ai_run; stored encrypted
            with guarded(cur, c, "scribe.transcribe", "encounter", eid, pid):
                cur.execute(
                    "INSERT INTO ai_runs (tenant_id, user_id, patient_id, encounter_id, purpose, lane, provider, model, consent_id, input_sha256, audio_seconds, outcome, is_simulated, model_version)"
                    " VALUES (ctx_tenant(), ctx_user(), %s, %s, 'scribe_transcribe', 'personal', %s, %s, %s, %s, %s, 'ok', %s, %s) RETURNING id",
                    (pid, eid, t["provider"], t["model"], rc["consent_id"], _sha(seg), audio_seconds, t["is_simulated"], t["version"]),
                )
                run = cur.fetchone()["id"]
                cur.execute(
                    "INSERT INTO scribe_transcripts (tenant_id, encounter_id, patient_id, consent_id, ai_run_id, language, source, script_id, segments_enc, audio_seconds)"
                    " VALUES (ctx_tenant(), %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING id",
                    (eid, pid, rc["consent_id"], run, t["language"], source, script_id, seal("scribe_transcripts.segments_enc", pid, seg.decode()), audio_seconds),
                )
                tid = str(cur.fetchone()["id"])
            h.audit(
                cur,
                c,
                "scribe.transcribe",
                "transcript",
                tid,
                pid,
                details={"provider": t["provider"], "model": t["model"], "version": t["version"], "simulated": t["is_simulated"], "audio_kept": False},
            )
            label = "Simulated transcript (scripted, demo only), audio not kept" if t["is_simulated"] else "AI transcript (self-hosted), audio not kept"
            return {"id": tid, "language": t["language"], "segments": t["segments"], "label": label, "is_simulated": t["is_simulated"]}

    def no_ai_for_real_accounts(c: Ctx) -> None:
        """M15: AI features run for synthetic accounts only; a real (pilot) account gets "not available during the
        pilot" before anything is read, stored or sent to any provider."""
        with tx("mb_app", c.db()) as cur:
            blocked = pilot.ai_blocked(cur, c.p.user_id)
        if blocked:
            raise pilot.ai_problem()

    @app.post("/api/v2/encounters/{eid}/transcript", status_code=201)
    def transcript(eid: str, body: TranscriptIn, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        no_ai_for_real_accounts(c)
        try:
            ai.require_simulation(h.s.env)
        except ai.AIUnavailable as e:
            raise _ai_down("ai_unavailable", e) from e
        try:
            t = ai.transcribe_mock(body.script_id)
        except ai.AdapterError as e:
            raise Problem(422, "unknown_script") from e
        return store_transcript(c, eid, t, body.source, body.script_id, body.audio_seconds)

    def _transcript(cur, eid: str) -> dict | None:
        cur.execute(
            "SELECT id, patient_id, consent_id, language, script_id, segments_enc, created_at FROM scribe_transcripts WHERE encounter_id = %s ORDER BY created_at DESC LIMIT 1",
            (eid,),
        )
        r = cur.fetchone()
        if not r:
            return None
        # M10 final (legacy audit): an older-shaped transcript reads as no segments, marked unreadable
        seg, ok = fieldcrypt.open_lenient(S, "scribe_transcripts.segments_enc", str(r["patient_id"]), r["segments_enc"], "scribe_transcript", r["id"])
        try:
            segments = json.loads(seg) if seg else []
        except ValueError:
            segments, ok = [], False
        if not isinstance(segments, list):
            segments, ok = [], False
        return {
            "id": str(r["id"]),
            "consent_id": str(r["consent_id"]),
            "language": r["language"],
            "script_id": r["script_id"],
            "segments": segments,
            "unreadable": not ok,
            "created_at": r["created_at"],
        }

    @app.post("/api/v2/encounters/{eid}/note-draft", status_code=201)
    def note_draft(eid: str, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        no_ai_for_real_accounts(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "note.ai_draft.create")
            e = encounter_or_404(cur, c, eid)
            if not e["mine"] or e["status"] != "open":
                raise Problem(409, "refused", "Only the treating doctor drafts notes on an open consultation.")
            t = _transcript(cur, eid)
            if not t:
                raise Problem(409, "refused", "There is no transcript for this consultation yet.")
            # UAT fix: a second press of "Stop and draft the note" for the same transcript returns the draft
            # already made from it, never a second AI draft.
            once(cur, f"note:{eid}")
            cur.execute(
                "SELECT id FROM clinical_notes WHERE encounter_id = %s AND status = 'ai_draft' AND created_at >= %s ORDER BY created_at DESC LIMIT 1",
                (eid, t["created_at"]),
            )
            made = cur.fetchone()
            if made:
                cur.execute(NOTE_SQL + " WHERE n.id = %s", (str(made["id"]),))
                out = note_(cur.fetchone())
                out["care_plan_suggestions"] = ai.care_plan_mock(t["script_id"])
                out["duplicate"] = True
                return out
            cur.execute("SELECT e.tenant_id, e.patient_id, e.doctor_id, p.is_synthetic FROM encounters e JOIN patients p ON p.id = e.patient_id WHERE e.id = %s", (eid,))
            ids = cur.fetchone()
        try:
            res = ai.draft_note(t, h.s.env, synthetic=bool(ids["is_synthetic"]))
        except ai.AdapterError as ex:
            raise _ai_down("ai_unavailable", ex) from ex
        note, prov, model = res["note"], res["provider"], res["model"]
        raw = json.dumps(note, ensure_ascii=False).encode()
        with tx("mb_ai", DbContext(user_id=c.p.user_id, tenant_id=c.tenant_id)) as cur:  # the AI worker role can only insert drafts
            cur.execute(
                "INSERT INTO ai_runs (tenant_id, user_id, patient_id, encounter_id, purpose, lane, provider, model, consent_id, input_sha256, outcome, is_simulated, model_version)"
                " VALUES (%s, %s, %s, %s, 'scribe_note', 'personal', %s, %s, %s, %s, 'ok', %s, %s) RETURNING id",
                (ids["tenant_id"], c.p.user_id, ids["patient_id"], eid, prov, model, t["consent_id"], _sha(raw), res["is_simulated"], res["version"]),
            )
            run = cur.fetchone()["id"]
            cur.execute(
                "INSERT INTO clinical_notes (tenant_id, encounter_id, patient_id, author_doctor_id, status, provenance, ai_run_id, body_enc) VALUES (%s,%s,%s,%s,'ai_draft','ai',%s,%s) RETURNING id",
                (ids["tenant_id"], eid, ids["patient_id"], ids["doctor_id"], run, seal("clinical_notes.body_enc", ids["patient_id"], raw.decode())),
            )
            nid = str(cur.fetchone()["id"])
        with tx("mb_app", c.db()) as cur:
            h.audit(
                cur,
                c,
                "note.ai_draft.create",
                "note",
                nid,
                str(ids["patient_id"]),
                details={"provider": prov, "model": model, "version": res["version"], "simulated": res["is_simulated"], "tried": res["tried"], "data_class": res["data_class"]},
            )
            cur.execute(NOTE_SQL + " WHERE n.id = %s", (nid,))
            out = note_(cur.fetchone())
            out["care_plan_suggestions"] = ai.care_plan_mock(t["script_id"])  # the doctor adds them; the AI writes none
            return out

    @app.post("/api/v2/encounters/{eid}/notes", status_code=201)
    def note_manual(eid: str, body: NoteBody, response: Response, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.write")
            e = encounter_or_404(cur, c, eid)
            # UAT fix: "Write a note" pressed twice opens the doctor's own unsigned note already there with the
            # same text, never a second one. Another text (or an AI draft on the visit) still opens a new note,
            # as before.
            once(cur, f"note:{eid}")
            cur.execute(
                NOTE_SQL + " WHERE n.encounter_id = %s AND n.status = 'draft' AND n.provenance = 'human' ORDER BY n.created_at DESC LIMIT 1",
                (eid,),
            )
            live = cur.fetchone()
            if live:
                same = note_(live)
                want = body.model_dump()
                if all((same.get("body") or {}).get(k, "") == v for k, v in want.items()):
                    response.status_code = 200
                    return {**same, "duplicate": True}
            raw = json.dumps({**body.model_dump(), "language": "en"}, ensure_ascii=False).encode()
            with guarded(cur, c, "note.create", "note", None, str(e["patient_id"])):
                cur.execute(
                    "INSERT INTO clinical_notes (tenant_id, encounter_id, patient_id, author_doctor_id, status, provenance, body_enc) VALUES (%s,%s,%s,%s,'draft','human',%s) RETURNING id",
                    (e["tenant_id"], eid, e["patient_id"], e["doctor_id"], seal("clinical_notes.body_enc", e["patient_id"], raw.decode())),
                )
                nid = str(cur.fetchone()["id"])
            h.audit(cur, c, "note.create", "note", nid, str(e["patient_id"]))
            cur.execute(NOTE_SQL + " WHERE n.id = %s", (nid,))
            return note_(cur.fetchone())

    def _note_or_404(cur, c: Ctx, nid: str) -> dict:
        cur.execute(NOTE_SQL + " WHERE n.id = %s", (nid,))
        n = cur.fetchone()
        if not n:
            h.audit(cur, c, "note.read", "note", nid, None, outcome="denied")
            raise Problem(404, "not_found")
        return n

    @app.put("/api/v2/notes/{nid}")
    def note_edit(nid: str, body: NoteBody, c: Ctx = ctx_dep):
        nid = _uuid(nid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.write")
            n = _note_or_404(cur, c, nid)
            old_enc = bytes(n["body_enc"])
            old_txt, ok = open_or_blank(S, "clinical_notes.body_enc", str(n["patient_id"]), old_enc, "note", nid)
            old, shaped = note_body(old_txt) if ok else ({}, False)
            if not (ok and shaped):  # M10 docfix: never write over a stored note that cannot be read
                h.audit(cur, c, "note.edit", "note", nid, str(n["patient_id"]), outcome="denied", details={"reason": "unreadable"})
                raise Problem(409, "unreadable", "This note could not be opened, so it cannot be changed. Please tell the MedBridge team.")
            new = {**old, **body.model_dump(exclude_unset=True)}  # fields not sent keep their text
            # S6: unchanged content keeps its ciphertext, so the database still sees "no edit" (0008).
            enc = old_enc if new == old else seal("clinical_notes.body_enc", n["patient_id"], json.dumps(new, ensure_ascii=False))
            with guarded(cur, c, "note.edit", "note", nid, str(n["patient_id"])):
                cur.execute("UPDATE clinical_notes SET status = 'draft', body_enc = %s WHERE id = %s", (enc, nid))
                if cur.rowcount == 0:
                    raise psycopg.errors.InsufficientPrivilege()
            h.audit(cur, c, "note.edit", "note", nid, str(n["patient_id"]))
            return note_(_note_or_404(cur, c, nid))

    @app.post("/api/v2/notes/{nid}/approve")
    def note_approve(nid: str, c: Ctx = ctx_dep):
        nid = _uuid(nid)
        doctor_ctx(c)
        dbc = fresh(c)
        with tx("mb_app", dbc) as cur:
            h.need(cur, c, "note.approve")
            n = _note_or_404(cur, c, nid)
            with guarded(cur, c, "note.approve_sign", "note", nid, str(n["patient_id"])):
                cur.execute("SELECT note_approve_sign(%s) AS h", (nid,))
                digest = cur.fetchone()["h"]
            h.audit(cur, c, "note.approve_sign", "note", nid, str(n["patient_id"]), details={"hash": digest, "method": "demo_hash"})
            return note_(_note_or_404(cur, c, nid))

    @app.post("/api/v2/notes/{nid}/amend", status_code=201)
    def note_amend(nid: str, body: NoteBody, c: Ctx = ctx_dep):
        nid = _uuid(nid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.write")
            n = _note_or_404(cur, c, nid)
            _, ok = open_or_blank(S, "clinical_notes.body_enc", str(n["patient_id"]), n["body_enc"], "note", nid)
            if not ok:  # M10 docfix: an amendment starts from the signed text, so that text must be readable
                h.audit(cur, c, "note.amend", "note", nid, str(n["patient_id"]), outcome="denied", details={"reason": "unreadable"})
                raise Problem(409, "unreadable", "This signed note could not be opened, so it cannot be amended. Please tell the MedBridge team.")
            raw = json.dumps({**body.model_dump(), "language": "en"}, ensure_ascii=False).encode()
            with guarded(cur, c, "note.amend", "note", nid, str(n["patient_id"])):
                cur.execute("SELECT note_amend(%s, %s) AS id", (nid, seal("clinical_notes.body_enc", n["patient_id"], raw.decode())))
                new = str(cur.fetchone()["id"])
            h.audit(cur, c, "note.amend", "note", new, str(n["patient_id"]), details={"supersedes": nid})
            return note_(_note_or_404(cur, c, new))

    @app.post("/api/v2/encounters/{eid}/care-plan", status_code=201)
    def care_plan_add(eid: str, body: CarePlanIn, response: Response, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.write")
            e = encounter_or_404(cur, c, eid)
            # UAT fix (owner item 1: nine identical follow-ups): the same item on the same note is kept once.
            # A repeat gets the first one back (200, duplicate); migration 0045 refuses a copy in the database too.
            once(cur, f"care_plan:{body.note_id}")
            cur.execute(
                "SELECT id FROM care_plan_items WHERE note_id = %s AND kind = %s AND lower(btrim(title)) = lower(btrim(%s)) AND due_on IS NOT DISTINCT FROM %s AND status = 'open' LIMIT 1",
                (str(body.note_id), body.kind, body.title, body.due_on),
            )
            same = cur.fetchone()
            if same:
                response.status_code = 200
                return {"id": str(same["id"]), "duplicate": True}
            with guarded(cur, c, "care_plan.add", "care_plan", None, str(e["patient_id"])):
                cur.execute(
                    "INSERT INTO care_plan_items (tenant_id, patient_id, encounter_id, note_id, kind, title, due_on, created_by_user_id)"
                    " VALUES (ctx_tenant(), %s, %s, %s, %s, %s, %s, ctx_user()) RETURNING id",
                    (e["patient_id"], eid, str(body.note_id), body.kind, body.title, body.due_on),
                )
                cid = str(cur.fetchone()["id"])
            h.audit(cur, c, "care_plan.add", "care_plan", cid, str(e["patient_id"]))
            return {"id": cid}

    @app.delete("/api/v2/care-plan/{cid}")
    def care_plan_remove(cid: str, c: Ctx = ctx_dep):
        """UAT fix (owner item 1): the doctor removes a care plan item while its note is still unsigned. Once
        the note is signed the item is part of the signed record: it stays, and can only be marked done (or
        changed through an amendment of the note)."""
        cid = _uuid(cid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.write")
            cur.execute("SELECT cp.patient_id, cp.note_id, note_is_signed(cp.note_id) AS locked FROM care_plan_items cp WHERE cp.id = %s", (cid,))
            row = cur.fetchone()
            if not row:
                raise Problem(404, "not_found")
            pid = str(row["patient_id"])
            if row["locked"]:
                h.audit(cur, c, "care_plan.remove", "care_plan", cid, pid, outcome="denied", details={"reason": "signed"})
                raise Problem(409, "locked", "This follow-up is part of a signed note, so it stays on record. Amend the note to change it.")
            with guarded(cur, c, "care_plan.remove", "care_plan", cid, pid):
                cur.execute("DELETE FROM care_plan_items WHERE id = %s", (cid,))
                if cur.rowcount == 0:
                    raise psycopg.errors.InsufficientPrivilege()
            h.audit(cur, c, "care_plan.remove", "care_plan", cid, pid, details={"note": str(row["note_id"])})
            return {"ok": True}

    # ---------------- prescriptions ----------------
    def _rx_or_404(cur, c: Ctx, rid: str) -> dict:
        cur.execute(RX_SQL + " WHERE r.id = %s", (rid,))
        r = cur.fetchone()
        if not r:
            h.audit(cur, c, "rx.read", "prescription", rid, None, outcome="denied")
            raise Problem(404, "not_found")
        _rx(r, S)
        cur.execute(ITEM_SQL, ([r["id"]],))
        r["items"] = cur.fetchall()
        r["label"] = rx_label_safe(r)
        return r

    @app.get("/api/v2/medicine-catalog")
    def catalog(c: Ctx = ctx_dep):
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            cur.execute(
                "SELECT id, generic_name, tm_list, schedule_x, ndps, drug_class, default_strength, tag_note, reviewed_by_pharmacist FROM medicine_catalog ORDER BY generic_name"
            )
            return {"items": cur.fetchall(), "note": "Synthetic catalogue. List tags are illustrative and not reviewed by a pharmacist."}

    @app.post("/api/v2/prescriptions", status_code=201)
    def rx_create(body: RxIn, response: Response, c: Ctx = ctx_dep):
        doctor_ctx(c)
        eid = str(body.encounter_id)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "rx.draft.create")
            e = encounter_or_404(cur, c, eid)
            # UAT fix: "New prescription" pressed twice opens the draft already there, never a second draft
            once(cur, f"rx:{eid}")
            cur.execute("SELECT id FROM prescriptions WHERE encounter_id = %s AND status IN ('draft','ai_draft') ORDER BY created_at DESC LIMIT 1", (eid,))
            live = cur.fetchone()
            if live:
                response.status_code = 200
                return {**_rx_or_404(cur, c, str(live["id"])), "duplicate": True}
            with guarded(cur, c, "rx.draft.create", "prescription", None, str(e["patient_id"])):
                cur.execute(
                    "INSERT INTO prescriptions (tenant_id, encounter_id, patient_id, doctor_id, status, provenance, diagnosis_enc, advice_enc)"
                    " VALUES (%s,%s,%s,%s,'draft','human', %s, %s) RETURNING id",
                    (
                        e["tenant_id"],
                        eid,
                        e["patient_id"],
                        e["doctor_id"],
                        fieldcrypt.seal_opt(S, "prescriptions.diagnosis_enc", str(e["patient_id"]), body.diagnosis.strip()),
                        fieldcrypt.seal_opt(S, "prescriptions.advice_enc", str(e["patient_id"]), body.advice.strip()),
                    ),
                )
                rid = str(cur.fetchone()["id"])
            h.audit(cur, c, "rx.draft.create", "prescription", rid, str(e["patient_id"]))
            return _rx_or_404(cur, c, rid)

    @app.post("/api/v2/encounters/{eid}/rx-draft", status_code=201)
    def rx_ai_draft(eid: str, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        no_ai_for_real_accounts(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "rx.draft.create")
            e = encounter_or_404(cur, c, eid)
            if not e["mine"] or e["status"] != "open":
                raise Problem(409, "refused", "Only the treating doctor drafts a prescription on an open consultation.")
            t = _transcript(cur, eid)
            if not t:
                raise Problem(409, "refused", "There is no transcript for this consultation yet.")
        try:
            ai.require_simulation(h.s.env)  # the only prescription suggester today is the simulation
        except ai.AIUnavailable as ex:
            raise _ai_down("ai_unavailable", ex) from ex
        sugg = ai.suggest_rx_mock(t["script_id"])
        skipped: list[dict] = []
        raw = json.dumps(sugg).encode()
        with tx("mb_ai", DbContext(user_id=c.p.user_id, tenant_id=c.tenant_id)) as cur:
            cur.execute(
                "INSERT INTO ai_runs (tenant_id, user_id, patient_id, encounter_id, purpose, lane, provider, model, consent_id, input_sha256, outcome, is_simulated, model_version)"
                " VALUES (%s,%s,%s,%s,'rx_suggest','personal','mock','rx-mock',%s,%s,'ok',true,'1') RETURNING id",
                (e["tenant_id"], c.p.user_id, e["patient_id"], eid, t["consent_id"], _sha(raw)),
            )
            run = cur.fetchone()["id"]
            cur.execute(
                "INSERT INTO prescriptions (tenant_id, encounter_id, patient_id, doctor_id, status, provenance, ai_run_id) VALUES (%s,%s,%s,%s,'ai_draft','ai',%s) RETURNING id",
                (e["tenant_id"], eid, e["patient_id"], e["doctor_id"], run),
            )
            rid = str(cur.fetchone()["id"])
            for s_ in sugg:
                try:
                    with cur.connection.transaction():
                        cur.execute(
                            "INSERT INTO prescription_items (tenant_id, prescription_id, medicine_id, name_as_written, strength, dose_text, frequency_text, duration_days, tm_list_at_issue, provenance, ai_run_id)"
                            " SELECT %s, %s, m.id, m.generic_name, m.default_strength, %s, %s, %s, 'not_listed', 'ai', %s FROM medicine_catalog m WHERE lower(m.generic_name) = lower(%s)",
                            (e["tenant_id"], rid, s_["dose"], s_["frequency"], s_["days"], run, s_["generic"]),
                        )
                except psycopg.errors.RaiseException as ex:
                    skipped.append({"medicine": s_["generic"], "reason": str(ex.diag.message_primary)})
        with tx("mb_app", c.db()) as cur:
            h.audit(
                cur,
                c,
                "rx.ai_draft.create",
                "prescription",
                rid,
                str(e["patient_id"]),
                details={"provider": "mock", "model": "rx-mock", "version": "1", "simulated": True, "skipped": len(skipped)},
            )
            out = _rx_or_404(cur, c, rid)
            out["skipped"] = skipped
            return out

    @app.post("/api/v2/prescriptions/{rid}/review")
    def rx_review(rid: str, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "rx.draft.create")
            r = _rx_or_404(cur, c, rid)
            with guarded(cur, c, "rx.review", "prescription", rid, str(r["patient_id"])):
                cur.execute("UPDATE prescriptions SET status = 'draft' WHERE id = %s AND status = 'ai_draft'", (rid,))
            h.audit(cur, c, "rx.review", "prescription", rid, str(r["patient_id"]))
            return _rx_or_404(cur, c, rid)

    @app.put("/api/v2/prescriptions/{rid}")
    def rx_update(rid: str, body: RxUpdate, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "rx.draft.create")
            r = _rx_or_404(cur, c, rid)
            pid_ = str(r["patient_id"])
            cur.execute("SELECT diagnosis_enc, advice_enc FROM prescriptions WHERE id = %s", (rid,))
            old = cur.fetchone()
            with guarded(cur, c, "rx.edit", "prescription", rid, pid_):
                cur.execute(
                    "UPDATE prescriptions SET diagnosis_enc = %s, advice_enc = %s WHERE id = %s",
                    (
                        # S6: an unchanged field keeps its ciphertext (signed rows refuse any change)
                        fieldcrypt.reseal(S, "prescriptions.diagnosis_enc", pid_, body.diagnosis.strip(), old["diagnosis_enc"]),
                        fieldcrypt.reseal(S, "prescriptions.advice_enc", pid_, body.advice.strip(), old["advice_enc"]),
                        rid,
                    ),
                )
                if cur.rowcount == 0:
                    raise psycopg.errors.InsufficientPrivilege()
            h.audit(cur, c, "rx.edit", "prescription", rid, str(r["patient_id"]))
            return _rx_or_404(cur, c, rid)

    @app.post("/api/v2/prescriptions/{rid}/items", status_code=201)
    def rx_item_add(rid: str, body: ItemIn, response: Response, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "rx.draft.create")
            r = _rx_or_404(cur, c, rid)
            # UAT fix: the same medicine with the same dose, frequency and days is added once
            once(cur, f"rx_item:{rid}")
            cur.execute(
                "SELECT 1 FROM prescription_items WHERE prescription_id = %s AND medicine_id = %s AND dose_text = %s AND frequency_text = %s AND duration_days IS NOT DISTINCT FROM %s",
                (rid, str(body.medicine_id), body.dose, body.frequency, body.days),
            )
            if cur.fetchone():
                response.status_code = 200
                return {**r, "duplicate": True}
            with guarded(cur, c, "rx.item.add", "prescription", rid, str(r["patient_id"])):
                cur.execute(
                    "INSERT INTO prescription_items (tenant_id, prescription_id, medicine_id, name_as_written, strength, dose_text, frequency_text, duration_days, instructions, tm_list_at_issue, provenance, doctor_reviewed)"
                    " SELECT ctx_tenant(), %s, m.id, m.generic_name, nullif(%s, ''), %s, %s, %s, nullif(%s, ''), 'not_listed', 'human', true FROM medicine_catalog m WHERE m.id = %s",
                    (rid, body.strength, body.dose, body.frequency, body.days, body.instructions, str(body.medicine_id)),
                )
                if cur.rowcount == 0:
                    raise psycopg.errors.NoDataFound()
            h.audit(cur, c, "rx.item.add", "prescription", rid, str(r["patient_id"]))
            return _rx_or_404(cur, c, rid)

    @app.post("/api/v2/prescriptions/{rid}/items/{iid}/review")
    def rx_item_review(rid: str, iid: str, body: ItemReview, c: Ctx = ctx_dep):
        rid, iid = _uuid(rid), _uuid(iid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "rx.draft.create")
            r = _rx_or_404(cur, c, rid)
            with guarded(cur, c, "rx.item.review", "prescription", rid, str(r["patient_id"])):
                cur.execute(
                    "UPDATE prescription_items SET doctor_reviewed = true, dose_text = coalesce(%s, dose_text), frequency_text = coalesce(%s, frequency_text),"
                    " duration_days = coalesce(%s, duration_days) WHERE id = %s AND prescription_id = %s",
                    (body.dose, body.frequency, body.days, iid, rid),
                )
                if cur.rowcount == 0:
                    raise psycopg.errors.NoDataFound()
            h.audit(cur, c, "rx.item.review", "prescription", rid, str(r["patient_id"]))
            return _rx_or_404(cur, c, rid)

    @app.delete("/api/v2/prescriptions/{rid}/items/{iid}")
    def rx_item_delete(rid: str, iid: str, c: Ctx = ctx_dep):
        rid, iid = _uuid(rid), _uuid(iid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "rx.draft.create")
            r = _rx_or_404(cur, c, rid)
            with guarded(cur, c, "rx.item.delete", "prescription", rid, str(r["patient_id"])):
                cur.execute("DELETE FROM prescription_items WHERE id = %s AND prescription_id = %s", (iid, rid))
                if cur.rowcount == 1:  # M9 revoke (0024): a deletion tombstone, so a backup restore cannot bring it back
                    cur.execute("SELECT rx_item_tombstone(%s, %s)", (rid, iid))
            h.audit(cur, c, "rx.item.delete", "prescription", rid, str(r["patient_id"]))
            return _rx_or_404(cur, c, rid)

    @app.get("/api/v2/prescriptions/{rid}/checks")
    def rx_checks(rid: str, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            r = _rx_or_404(cur, c, rid)
            cur.execute("SELECT rx_checks(%s) AS c", (rid,))
            checks = cur.fetchone()["c"]
            h.audit(cur, c, "rx.checks", "prescription", rid, str(r["patient_id"]), details={"count": len(checks)})
            return {"items": checks}

    @app.post("/api/v2/prescriptions/{rid}/approve")
    def rx_approve(rid: str, body: ApproveIn, background: BackgroundTasks, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        doctor_ctx(c)
        dbc = fresh(c)
        in_app = None
        with tx("mb_app", dbc) as cur:
            h.need(cur, c, "rx.approve")
            r = _rx_or_404(cur, c, rid)
            pid = str(r["patient_id"])
            with guarded(cur, c, "rx.approve_sign", "prescription", rid, pid):
                cur.execute("SELECT rx_approve_sign(%s, %s) AS h", (rid, body.acknowledge_checks))
                digest = cur.fetchone()["h"]
            h.audit(cur, c, "rx.approve_sign", "prescription", rid, pid, details={"hash": digest, "method": "demo_hash", "acknowledged": body.acknowledge_checks})
            # Patient notification is Simulated in M2 (recorded, not delivered), with no medicine names.
            h.audit(cur, c, "notify.simulated", "prescription", rid, pid, details={"text": "Your doctor has signed a prescription. Open MedBridge to see it."})
            if h.rx_patient_notify:  # M10 track RX: in-app notice in the signing transaction, never undoes it
                from .integrations.notify import notify_patient_safely

                in_app = notify_patient_safely(cur, S.env, pid, "rx_ready")
            out = _rx_or_404(cur, c, rid)
        if h.after_sign:  # after the commit: notification rows, verification id, email in the background
            h.after_sign(c, rid, pid, in_app, background)
        return out

    @app.get("/api/v2/verify/prescription/{rid}")
    def rx_verify(rid: str, hash: str = "", c: Ctx = ctx_dep):
        rid = _uuid(rid)
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT rx_verify(%s, %s) AS ok", (rid, hash[:64]))
            return {"valid_in_demo": bool(cur.fetchone()["ok"]), "note": "Demo check only. A demo prescription is never legally valid."}

    # ---------------- patient and family side ----------------
    @app.get("/api/v2/patients/{pid}/clinical")
    def patient_clinical(pid: str, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        h.require_mfa(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.read")
            h.patient_or_404(cur, c, pid)
            cur.execute(NOTE_SQL + " WHERE n.patient_id = %s AND n.status IN ('signed','amended') ORDER BY n.signed_at DESC", (pid,))
            notes = [note_(r) for r in cur.fetchall()]
            cur.execute(RX_SQL + " WHERE r.patient_id = %s AND r.status IN ('signed','issued','revoked','superseded') ORDER BY r.signed_at DESC", (pid,))
            rx = [_rx(r, S) for r in cur.fetchall()]
            cur.execute(ITEM_SQL, ([r["id"] for r in rx],))
            items = cur.fetchall()
            for r in rx:
                r["items"] = [i for i in items if i["prescription_id"] == r["id"]]
                r["label"] = rx_label_safe(r)
            cur.execute("SELECT id, kind, title, due_on, status, done_at FROM care_plan_items WHERE patient_id = %s ORDER BY due_on NULLS LAST, created_at", (pid,))
            plan = cur.fetchall()
            cur.execute(PROBLEM_SQL, (pid,))
            problems = cur.fetchall()
            cur.execute(VITAL_SQL, (pid,))
            vitals = cur.fetchall()
            h.audit(cur, c, "clinical.read", "patient", pid, pid, details={"notes": len(notes), "prescriptions": len(rx), "care_plan": len(plan)})
            return {"notes": notes, "prescriptions": rx, "care_plan": plan, "problems": problems, "vitals": vitals}

    @app.post("/api/v2/care-plan/{cid}/status")
    def care_status(cid: str, body: CareStatusIn, c: Ctx = ctx_dep):
        cid = _uuid(cid)
        h.require_mfa(c)
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT patient_id FROM care_plan_items WHERE id = %s", (cid,))
            row = cur.fetchone()
            if not row:
                raise Problem(404, "not_found")
            pid = str(row["patient_id"])
            with guarded(cur, c, "care_plan.status", "care_plan", cid, pid):
                cur.execute("UPDATE care_plan_items SET status = %s WHERE id = %s", (body.status, cid))
                if cur.rowcount == 0:
                    raise psycopg.errors.InsufficientPrivilege()
            h.audit(cur, c, "care_plan.status", "care_plan", cid, pid, details={"status": body.status})
            return {"ok": True}

    # ---------------- problems, vitals, attachments, issue ----------------
    @app.post("/api/v2/encounters/{eid}/problems", status_code=201)
    def problem_add(eid: str, body: ProblemIn, response: Response, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.write")
            e = encounter_or_404(cur, c, eid)
            pid = str(e["patient_id"])
            # UAT fix: the same problem added twice in one visit is kept once
            once(cur, f"problem:{eid}")
            cur.execute(
                "SELECT id FROM patient_problems WHERE encounter_id = %s AND lower(btrim(description)) = lower(btrim(%s)) AND code IS NOT DISTINCT FROM nullif(%s, '') LIMIT 1",
                (eid, body.description, body.code),
            )
            same = cur.fetchone()
            if same:
                response.status_code = 200
                return {"id": str(same["id"]), "duplicate": True}
            with guarded(cur, c, "problem.add", "problem", None, pid):
                cur.execute(
                    "INSERT INTO patient_problems (tenant_id, patient_id, encounter_id, description, code, onset_on, recorded_by_user_id)"
                    " VALUES (ctx_tenant(), %s, %s, %s, nullif(%s, ''), %s, ctx_user()) RETURNING id",
                    (pid, eid, body.description, body.code, body.onset_on),
                )
                rid = str(cur.fetchone()["id"])
            h.audit(cur, c, "problem.add", "problem", rid, pid)
            return {"id": rid}

    @app.put("/api/v2/problems/{rid}")
    def problem_update(rid: str, body: ProblemUpdate, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT patient_id FROM patient_problems WHERE id = %s", (rid,))
            row = cur.fetchone()
            if not row:
                raise Problem(404, "not_found")
            pid = str(row["patient_id"])
            with guarded(cur, c, "problem.update", "problem", rid, pid):
                cur.execute(
                    "UPDATE patient_problems SET status = %s, resolved_on = CASE WHEN %s = 'resolved' THEN coalesce(%s, ctx_today()) END WHERE id = %s",
                    (body.status, body.status, body.resolved_on, rid),
                )
                if cur.rowcount == 0:
                    raise psycopg.errors.InsufficientPrivilege()
            h.audit(cur, c, "problem.update", "problem", rid, pid, details={"status": body.status})
            return {"ok": True}

    @app.post("/api/v2/encounters/{eid}/vitals", status_code=201)
    def vital_add(eid: str, body: VitalIn, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.write")
            e = encounter_or_404(cur, c, eid)
            pid = str(e["patient_id"])
            with guarded(cur, c, "vital.add", "vital", None, pid):
                cur.execute(
                    "INSERT INTO patient_vitals (tenant_id, patient_id, encounter_id, kind, value, source, recorded_by_user_id) VALUES (ctx_tenant(), %s, %s, %s, %s, 'doctor', ctx_user()) RETURNING id",
                    (pid, eid, body.kind, body.value),
                )
                vid = str(cur.fetchone()["id"])
            h.audit(cur, c, "vital.add", "vital", vid, pid, details={"kind": body.kind})
            return {"id": vid}

    @app.post("/api/v2/patients/{pid}/vitals", status_code=201)
    def vital_self(pid: str, body: VitalIn, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        with tx("mb_app", c.db()) as cur:
            h.patient_or_404(cur, c, pid)
            with guarded(cur, c, "vital.self_report", "vital", None, pid):
                cur.execute(
                    "INSERT INTO patient_vitals (tenant_id, patient_id, kind, value, source, recorded_by_user_id) VALUES (platform_tenant(), %s, %s, %s, 'patient_reported', ctx_user()) RETURNING id",
                    (pid, body.kind, body.value),
                )
                vid = str(cur.fetchone()["id"])
            h.audit(cur, c, "vital.self_report", "vital", vid, pid, details={"kind": body.kind})
            return {"id": vid}

    @app.post("/api/v2/encounters/{eid}/attachments", status_code=201)
    def attach(eid: str, body: AttachIn, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        doctor_ctx(c)
        if (body.report_id is None) == (body.document_id is None):
            raise Problem(422, "one_of", "Attach one report or one document.")
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "reports.read")
            e = encounter_or_404(cur, c, eid)
            pid = str(e["patient_id"])
            with guarded(cur, c, "attachment.add", "encounter", eid, pid):
                cur.execute(
                    "INSERT INTO encounter_attachments (tenant_id, encounter_id, patient_id, report_id, document_id, note, attached_by_user_id)"
                    " VALUES (ctx_tenant(), %s, %s, %s, %s, nullif(%s, ''), ctx_user()) RETURNING id",
                    (eid, pid, str(body.report_id) if body.report_id else None, str(body.document_id) if body.document_id else None, body.note),
                )
                aid = str(cur.fetchone()["id"])
            h.audit(cur, c, "attachment.add", "attachment", aid, pid)
            return {"id": aid}

    @app.get("/api/v2/encounters/{eid}/attachments")
    def attachments(eid: str, c: Ctx = ctx_dep):
        eid = _uuid(eid)
        h.require_mfa(c)
        with tx("mb_app", c.db()) as cur:
            # RLS decides: the patient (owner) or a doctor inside the grant; others get an empty list
            cur.execute(ATTACH_SQL + " WHERE a.encounter_id = %s ORDER BY a.created_at", (eid,))
            items = cur.fetchall()
            cur.execute("SELECT patient_id FROM encounter_attachments WHERE encounter_id = %s LIMIT 1", (eid,))
            row = cur.fetchone()
            h.audit(cur, c, "attachment.read", "encounter", eid, str(row["patient_id"]) if row else None, details={"count": len(items)})
            return {"items": items}

    @app.post("/api/v2/prescriptions/{rid}/issue")
    def rx_issue(rid: str, body: IssueIn, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "rx.approve")
            r = _rx_or_404(cur, c, rid)
            with guarded(cur, c, "rx.issue_demo", "prescription", rid, str(r["patient_id"])):
                cur.execute("SELECT rx_issue_demo(%s, %s, %s) AS d", (rid, bytes.fromhex(body.pdf_sha256), body.pdf_bytes))
                did = str(cur.fetchone()["d"])
            from .integrations.notify import notify_patient_safely  # M6: in-app notice, no medicine names

            sent = notify_patient_safely(cur, S.env, str(r["patient_id"]), "rx_issued")
            h.audit(cur, c, "rx.issue_demo", "prescription", rid, str(r["patient_id"]), details={"document": did, "pdf_sha256": body.pdf_sha256, "notify": sent})
            return _rx_or_404(cur, c, rid)

    # M10 final (0043): the signing doctor withdraws a signed prescription (reason from a fixed list) or starts a
    # newer version that replaces it once signed (like a note amendment). Both need a fresh identity check.
    @app.post("/api/v2/prescriptions/{rid}/withdraw")
    def rx_withdraw(rid: str, body: WithdrawIn, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        doctor_ctx(c)
        dbc = fresh(c)
        with tx("mb_app", dbc) as cur:
            h.need(cur, c, "rx.approve")
            # Safety (0044): the signing doctor can withdraw their own signed prescription even after the care
            # grant ended. The care-grant read may no longer see it; rx_withdraw (definer) checks the tenant,
            # the doctor role, the signer, the state, the fresh step-up and the reason for itself.
            cur.execute(RX_SQL + " WHERE r.id = %s", (rid,))
            seen = cur.fetchone()
            pid = str(seen["patient_id"]) if seen else None
            with guarded(cur, c, "rx.withdraw", "prescription", rid, pid):
                cur.execute("SELECT rx_withdraw(%s, %s) AS w", (rid, body.reason))
                w = cur.fetchone()["w"]
            pid = str(w["patient_id"])
            h.audit(cur, c, "rx.withdraw", "prescription", rid, pid, details={"reason": body.reason, "care_grant_active": bool(w["care_grant_active"])})
            if w["care_grant_active"]:
                return _rx_or_404(cur, c, rid)
            # no active grant: only the outcome, never the prescription's content
            return {
                "id": rid,
                "status": w["status"],
                "withdraw_reason": w["withdraw_reason"],
                "revoked_at": w["revoked_at"],
                "label": "Withdrawn by the doctor",
                "care_grant_active": False,
            }

    @app.post("/api/v2/prescriptions/{rid}/replace", status_code=201)
    def rx_replace(rid: str, c: Ctx = ctx_dep):
        rid = _uuid(rid)
        doctor_ctx(c)
        dbc = fresh(c)
        with tx("mb_app", dbc) as cur:
            h.need(cur, c, "rx.draft.create")
            r = _rx_or_404(cur, c, rid)
            pid = str(r["patient_id"])
            if r["unreadable"]:  # a newer version starts from the signed text, so that text must be readable
                h.audit(cur, c, "rx.replace", "prescription", rid, pid, outcome="denied", details={"reason": "unreadable"})
                raise Problem(409, "unreadable", "This signed prescription could not be opened, so it cannot be replaced. Please tell the MedBridge team.")
            once(cur, f"rx_replace:{rid}")
            cur.execute("SELECT id FROM prescriptions WHERE supersedes_id = %s AND status IN ('draft','ai_draft') LIMIT 1", (rid,))
            open_new = cur.fetchone()
            if open_new:  # UAT fix: Replace pressed twice opens the one newer draft, never a second one
                return {**_rx_or_404(cur, c, str(open_new["id"])), "duplicate": True}
            with guarded(cur, c, "rx.replace", "prescription", rid, pid):
                cur.execute("SELECT rx_replace(%s) AS id", (rid,))
                new = str(cur.fetchone()["id"])
            h.audit(cur, c, "rx.replace", "prescription", new, pid, details={"supersedes": rid})
            return _rx_or_404(cur, c, new)

    # ---------------- dashboard and timeline ----------------
    @app.get("/api/v2/doctor/dashboard")
    def dashboard(c: Ctx = ctx_dep):
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.read")
            cur.execute(DASHBOARD_SQL)
            out = cur.fetchone()
            cur.execute(
                "SELECT n.id, n.patient_id, n.status, n.created_at FROM clinical_notes n WHERE n.author_doctor_id = my_doctor_id() AND n.status IN ('ai_draft','draft') ORDER BY n.created_at"
            )
            out["pending_notes"] = cur.fetchall()
            cur.execute(
                "SELECT cp.id, cp.patient_id, cp.title, cp.due_on, cp.status FROM care_plan_items cp WHERE cp.tenant_id = ctx_tenant() AND cp.kind = 'follow_up'"
                " AND cp.status = 'open' AND cp.due_on IS NOT NULL ORDER BY cp.due_on LIMIT 200"  # M7: every open follow-up (Follow-ups tab); Today shows the next 14 days
            )
            out["follow_ups"] = cur.fetchall()
            # M10 final (gap 5): the doctor's own visits of today (the clinic's calendar day), still waiting
            # (booked, checked in, in progress) or done (seen, did not come); cancelled visits are left out.
            # Ids and times only: names come from the patients list, under the doctor's grants.
            cur.execute(
                "SELECT a.id, a.patient_id, a.status::text AS status, a.mode, a.kind, s.starts_at FROM appointments a JOIN slots s ON s.id = a.slot_id"
                " WHERE a.doctor_id = my_doctor_id() AND zone_day(s.starts_at, ctx_tz()) = ctx_today()"
                " AND a.status IN ('confirmed','checked_in','in_progress','completed','no_show') ORDER BY s.starts_at, a.id LIMIT 200"
            )
            out["today"] = cur.fetchall()
            h.audit(cur, c, "doctor.dashboard", "dashboard", None)
            return out

    @app.get("/api/v2/doctor/my-hours")
    def my_hours(c: Ctx = ctx_dep):
        # M10 final (gap 6): Schedule > My hours, read only (the clinic admin sets hours in Schedules)
        doctor_ctx(c)
        with tx("mb_app", c.db()) as cur:
            try:
                with cur.connection.transaction():
                    cur.execute("SELECT dr_my_hours() AS r")
                    return cur.fetchone()["r"]
            except psycopg.errors.RaiseException as e:
                msg = str(e.diag.message_primary or "")
                code = msg.partition(": ")[0]
                h.audit(cur, c, "doctor.hours_read", "doctor", None, outcome="denied", details={"reason": code or "refused"})
                raise Problem(
                    404 if code == "not_found" else 403, code if code in ("not_found", "forbidden") else "forbidden", "Your hours at this clinic could not be opened."
                ) from e

    @app.get("/api/v2/patients/{pid}/timeline")
    def timeline(pid: str, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        h.require_mfa(c)
        with tx("mb_app", c.db()) as cur:
            h.need(cur, c, "encounter.read")
            h.patient_or_404(cur, c, pid)
            cur.execute(TIMELINE_SQL, {"p": pid})
            items = cur.fetchall()
            h.audit(cur, c, "timeline.read", "patient", pid, pid, details={"count": len(items)})
            return {"items": items}

    # ---------------- self-hosted transcription (optional) ----------------
    @app.post("/api/v2/encounters/{eid}/transcript-audio", status_code=201)
    async def transcript_audio(eid: str, request: Request, language: str = "en", c: Ctx = ctx_dep):
        """Real speech-to-text with self-hosted faster-whisper (MIT) when SCRIBE_TRANSCRIBER=whisper_self.
        The audio stays in this process's memory and is dropped after transcription; it is never
        stored and never sent to any third party. Off by default (501)."""
        eid = _uuid(eid)
        doctor_ctx(c)
        no_ai_for_real_accounts(c)
        if not ai.whisper_enabled():
            raise Problem(501, "transcriber_off", "Self-hosted transcription is not switched on here. Use a scripted consultation.")
        audio = await request.body()
        if not audio or len(audio) > 25 * 1024 * 1024:
            raise Problem(422, "bad_audio")
        with tx("mb_app", c.db()) as cur:
            encounter_or_404(cur, c, eid)
            cur.execute(
                "SELECT 1 FROM recording_consents rc JOIN consents k ON k.id = rc.consent_id WHERE rc.encounter_id = %s AND k.withdrawn_at IS NULL LIMIT 1",
                (eid,),
            )
            if not cur.fetchone():
                raise Problem(409, "refused", "Record the patient's consent to recording first.")
        try:
            t = ai.transcribe_whisper_self(audio, language if language in ("en", "te", "hi") else "en")
        except ai.AdapterError as ex:
            raise _ai_down("transcriber_unavailable", ex) from ex
        finally:
            del audio
        return store_transcript(c, eid, t, "whisper_self", None, int(t.get("audio_seconds", 0)))

    # ---------------- reference assistant ----------------
    @app.post("/api/v2/assistant/ask")
    def assistant(body: AskIn, c: Ctx = ctx_dep):
        doctor_ctx(c)
        no_ai_for_real_accounts(c)
        res = ai.ask(body.question)
        with tx("mb_app", c.db()) as cur:
            cur.execute(
                "INSERT INTO ai_runs (tenant_id, user_id, purpose, lane, provider, model, input_sha256, outcome, model_version) VALUES (ctx_tenant(), ctx_user(), 'ask', 'non_personal', %s, %s, %s, %s, %s)",
                (
                    res["retrieval"],
                    "all-MiniLM-L6-v2+faiss" if res["retrieval"] == "faiss" else "bm25",
                    _sha(body.question.encode()),
                    "ok" if res["covered"] else "refused",
                    "medlineplus-corpus-2026-12",
                ),
            )
            h.audit(cur, c, "assistant.ask", "assistant", None, details={"provider": res["retrieval"], "covered": res["covered"], "citations": len(res["citations"])})
        return res
