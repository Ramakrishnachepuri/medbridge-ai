"""Patient and Family workspace API (M5). Synthetic data only.

Thin routes over the pt_* / fam_* database functions (db/migrations/0014_patient_family_workspace.sql).
Each route: (1) API wall: signed in and a member of the platform tenant (patient or family member);
(2) database wall: the function checks who the caller is to the patient (owner or guardian, or a family
member with an active link, a live consent and the needed scope), validates, changes and audits.
Refusals come back as a plain message and are audited with outcome "denied".

The in-browser demo (frontend/src/demo-env/pglitePatient.ts) calls the same functions.

Also here: the public doctor directory (K4) and Ask MedBridge for patients, with the privacy guard: a
question that carries the person's own values or identifiers is never sent to any AI provider; it is
answered with a plain note and no AI. Other questions get a cited answer from the local MedlinePlus
library (retrieval on our own server, no external model).
"""

from __future__ import annotations

import hashlib
import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date
from functools import lru_cache
from typing import Annotated, Literal

import psycopg
from fastapi import Depends, FastAPI, Header
from pydantic import BaseModel, Field

from . import clinical_ai, emergency, fieldcrypt, pilot, replay
from .admin import PREFIX, _map
from .app import Ctx, Problem, _uuid
from .auth import PLATFORM_TENANT
from .db import DbContext, tx
from .settings import REPO_ROOT, SaasSettings

PT_PREFIX = {**PREFIX, "consent_required": (403, "consent_required")}
DRAFTS_PATH = REPO_ROOT / "data" / "doctors" / "draft-profiles.json"
DRAFT_LABEL = "Draft profile, pending verification"
LANGS = ("en", "te", "hi")

PRIVATE_TEXT = {
    "en": "Your question has your own details in it, so we kept it private: no AI saw it. Please ask your doctor about your own values, or ask a general question without your numbers or name.",
    "te": "మీ ప్రశ్నలో మీ స్వంత వివరాలు ఉన్నాయి, అందుకే దీన్ని గోప్యంగా ఉంచాము: ఏ AI కూ ఇది చూపలేదు. మీ విలువల గురించి మీ డాక్టర్‌ను అడగండి, లేదా మీ సంఖ్యలు, పేరు లేకుండా సాధారణ ప్రశ్న అడగండి.",
    "hi": "आपके सवाल में आपकी अपनी जानकारी है, इसलिए हमने इसे निजी रखा: किसी AI ने इसे नहीं देखा। अपनी वैल्यू के बारे में अपने डॉक्टर से पूछें, या अपने नंबर और नाम के बिना सामान्य सवाल पूछें।",
}
# The emergency answer is country-specific (M9 UAT-02): medbridge/saas/emergency.py.
SCOPE_TEXT = {
    "en": "MedBridge cannot advise on doses, medicine changes, diagnosis or prescriptions. Please ask your doctor or pharmacist.",
    "te": "మోతాదు, మందుల మార్పు, రోగ నిర్ధారణ లేదా ప్రిస్క్రిప్షన్ గురించి MedBridge సలహా ఇవ్వదు. దయచేసి మీ డాక్టర్ లేదా ఫార్మసిస్ట్‌ను అడగండి.",
    "hi": "MedBridge खुराक, दवा बदलने, बीमारी पहचानने या पर्चे के बारे में सलाह नहीं दे सकता। कृपया अपने डॉक्टर या फार्मासिस्ट से पूछें।",
}
# P5.C: the Ask library answer needs credits and the person has none left (or reached their family limit)
CREDITS_TEXT = {
    "en": "You have no credits left for library answers right now. Your credits renew each month.",
    "te": "లైబ్రరీ సమాధానాల కోసం ఇప్పుడు మీ వద్ద క్రెడిట్లు లేవు. మీ క్రెడిట్లు ప్రతి నెలా తిరిగి వస్తాయి.",
    "hi": "अभी लाइब्रेरी उत्तरों के लिए आपके पास क्रेडिट नहीं बचे हैं। आपके क्रेडिट हर महीने फिर से मिलते हैं।",
}
NOT_COVERED_TEXT = {
    "en": "The MedlinePlus library here does not cover this question. Please ask your doctor.",
    "te": "ఇక్కడి MedlinePlus లైబ్రరీలో ఈ ప్రశ్నకు సమాచారం లేదు. దయచేసి మీ డాక్టర్‌ను అడగండి.",
    "hi": "यहाँ की MedlinePlus लाइब्रेरी में इस सवाल की जानकारी नहीं है। कृपया अपने डॉक्टर से पूछें।",
}
LANG_NOTE = "AI-written, not medically or legally reviewed"


def _no_fresh_check(c, action: str) -> None:
    """Fail closed when no step-up check was wired in: the sensitive action is refused."""
    from .auth import AuthError

    raise AuthError("step_up_required", 403, "Please confirm it is you again first.")


@dataclass
class Helpers:
    s: SaasSettings
    context: Callable
    audit: Callable
    sched: object = None  # M10 scheduling hooks (scheduling.Scheduling), set by app.py; None = none
    booking_env: Callable | None = None  # D5 writes: verification.booking_env (None: the environment itself)
    who: Callable | None = None  # app.principal, for the optional sign-in on the public slots list (D5 only)
    fresh: Callable = _no_fresh_check  # M10 step-up (app.fresh_identity): consent changes need a fresh identity check (default refuses: fail closed)
    connected_history: bool = False  # P5.5 SAAS_FLAG_CONNECTED_HISTORY: GET /api/v2/patient/{pid}/history exists only while on


class ReportValueIn(BaseModel):
    name: str = Field(max_length=80)
    value_text: str = Field(default="", max_length=40)
    unit: str = Field(default="", max_length=20)
    ref_low: float | None = None
    ref_high: float | None = None
    ref_text: str = Field(default="", max_length=60)
    unreadable: bool = False
    # M9 reports (0017): the lab catalog id the device reader matched, and whether the person changed
    # what the reader found (then the value counts as typed by the person).
    test_id: str = Field(default="", max_length=40)
    edited: bool = False


class ReportIn(BaseModel):
    report_date: date
    lab_name: str = Field(default="", max_length=120)
    # where the values were read on the device; the file itself never reaches the server
    source: Literal["manual", "pdf", "image"] = "manual"
    values: list[ReportValueIn] = Field(min_length=1, max_length=60)


class ValueCorrectIn(BaseModel):
    name: str = Field(max_length=80)
    value_text: str = Field(default="", max_length=40)
    unit: str = Field(default="", max_length=20)
    ref_low: float | None = None
    ref_high: float | None = None
    unreadable: bool = False


class MedicineIn(BaseModel):
    name: str = Field(max_length=120)
    schedule: str = Field(max_length=200)


class ConsentGiveIn(BaseModel):
    purpose: str = Field(max_length=40)
    language: str = Field(default="en", max_length=2)


class InviteIn(BaseModel):
    email: str = Field(max_length=254)
    relationship: str = Field(max_length=40)
    scopes: list[str] = Field(min_length=1, max_length=12)
    is_nri: bool = False
    language: str = Field(default="en", max_length=2)


class ScopesIn(BaseModel):
    scopes: list[str] = Field(min_length=1, max_length=12)


class BookIn(BaseModel):
    slot_id: str = Field(max_length=40)
    consent: bool = False
    language: str = Field(default="en", max_length=2)
    reason: str = Field(default="", max_length=300)
    share_reports: bool = True
    share_medicines: bool = True


class AskIn(BaseModel):
    question: str = Field(min_length=2, max_length=500)
    language: str = Field(default="en", max_length=2)
    # M9 parity #26: the country the person confirmed on the Ask screen (a code of data/emergency.json, or
    # "other"); missing = the profile rule. Used only to pick the emergency numbers.
    country: str | None = Field(default=None, max_length=8)
    # M9 parity #25: the person's earlier general questions in this conversation (newest last, at most 6),
    # so a follow-up such as "what are its symptoms?" stays on the same topic. Questions only, never an
    # answer or a "From your report" part; a private one makes the whole question private (v1.1.1 rule).
    history: list[Annotated[str, Field(max_length=500)]] = Field(default_factory=list, max_length=6)


def _lang(v: str) -> str:
    return v if v in LANGS else "en"


@lru_cache
def draft_profiles() -> tuple[dict, ...]:
    """The six draft doctor profiles of the v2 prototype (frontend/src/app/proto/doctors.ts, kept equal by
    a unit test). Shown only in the demo environment, labelled, never bookable."""
    return tuple(json.loads(DRAFTS_PATH.read_text(encoding="utf-8"))["doctors"])


def is_private(question: str) -> bool:
    """Privacy guard for patient questions: own values with a personal reference (the hosted Ask rule),
    or any identifier the hosted scrubber would remove (name, phone, email, ID numbers)."""
    from ..hosted import privacy as hp

    return hp.states_personal_values(question) or hp.scrub(question) != question


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the patient and family routes
    S = h.s

    def wall(c: Ctx = Depends(h.context)) -> Ctx:
        """API wall: the patient and family workspace lives on the platform tenant, for patients and
        family members only. Clinic staff, doctors (in their clinic) and platform admins get no data here."""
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

    def name_of(cur, pid: str) -> str:
        cur.execute("SELECT display_name_enc FROM patients WHERE id = %s", (pid,))
        row = cur.fetchone()
        return fieldcrypt.open_lenient(S, "patients.display_name_enc", pid, row["display_name_enc"], "patient")[0] if row else ""

    def names_for(c: Ctx, pids: list[str]) -> dict[str, str]:
        """Names are encrypted at rest: decrypt only the ones RLS lets this caller read (owner, or a family
        member with view_summary)."""
        if not pids:
            return {}
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT id::text, display_name_enc FROM patients WHERE id = ANY(%s::uuid[])", (pids,))
            return {r["id"]: fieldcrypt.open_lenient(S, "patients.display_name_enc", r["id"], r["display_name_enc"], "patient")[0] for r in cur.fetchall()}

    def pid_of(v: str) -> str:
        return _uuid(v)

    def key_of(idem: str) -> str:
        if not idem or len(idem) > 80:
            raise Problem(400, "idempotency_key_required", "A booking needs an Idempotency-Key header.")
        return idem

    # ---------------- public doctor directory (K4) ----------------
    @app.get("/api/v2/directory/doctors")
    def directory(specialty: str = "", language: str = ""):
        with tx("mb_app", DbContext()) as cur:
            cur.execute("SELECT pt_directory(%s, %s, %s) AS r", (S.env, specialty[:60] or None, language[:2] or None))
            items = cur.fetchone()["r"]
        drafts = [{**d, "label": "draft", "label_text": DRAFT_LABEL, "bookable": False} for d in draft_profiles()] if S.env == "demo" else []
        return {"items": [{**i, "bookable": True} for i in items], "drafts": drafts, "environment": S.env, "synthetic_only": S.env != "prod"}

    def env_for(email: str | None) -> str:
        return h.booking_env(email) if h.booking_env else S.env

    def env_of_request(authorization: str) -> str:
        """The public slots list is the same for everyone; only a D5 verification session (writes on) sees the
        verification doctor's slots instead (verification.booking_env). Any sign-in problem: the public list."""
        if not h.booking_env or not h.who or not authorization.lower().startswith("bearer "):
            return S.env
        try:
            return env_for(h.who(authorization).email)
        except Exception:  # noqa: BLE001 - a bad or old token simply gets the public list
            return S.env

    @app.get("/api/v2/directory/doctors/{did}/slots")
    def slots(did: str, days: int = 14, authorization: str = Header(default="")):
        env = env_of_request(authorization)
        with tx("mb_app", DbContext()) as cur:
            try:
                cur.execute("SELECT pt_slots(%s, %s, %s) AS r", (env, _uuid(did), max(1, min(days, 60))))
            except psycopg.errors.RaiseException as e:
                st, code, msg = _map(str(e.diag.message_primary or "refused"))
                raise Problem(st, code, msg) from e
            items = cur.fetchone()["r"]
        if h.sched:  # M10: hide slots the doctor is busy in on their connected Google Calendar (flag)
            items = h.sched.filter_slots(_uuid(did), items)
        return {"items": items}

    # ---------------- patient: profiles, home, records ----------------
    @app.get("/api/v2/patient/profiles")
    def profiles(c: Ctx = ctx_dep):
        items = call(c, "patient.profiles", "pt_profiles()")
        names = names_for(c, [i["id"] for i in items])
        return {"items": [{**i, "name": names.get(i["id"], "")} for i in items]}

    @app.get("/api/v2/patient/{pid}/home")
    def home(pid: str, c: Ctx = ctx_dep):
        pid = pid_of(pid)
        with tx("mb_app", c.db()) as cur:
            r = run(cur, c, "patient.home", "pt_home(%s)", (pid,))
            r["name"] = name_of(cur, pid) if r.get("show_name") else None
            # M10 final (gap 3): emergency access requests the person can still refuse (owner only, else null)
            r["emergency_waiting"] = run(cur, c, "patient.home", "pt_emergency_waiting(%s)", (pid,))
            return r

    @app.get("/api/v2/patient/{pid}/records")
    def records(pid: str, c: Ctx = ctx_dep):
        return call(c, "patient.records", "pt_records(%s)", (pid_of(pid),))

    if h.connected_history:
        from ..medical import timeline

        @app.get("/api/v2/patient/{pid}/history")
        def connected_history(pid: str, c: Ctx = ctx_dep):
            """P5.5 connected history, read only. pt_records checks the relation (a stranger gets not_found), the
            live consent and family scope of each area and writes records.read (or family.records.read);
            visits come from pt_appointments only when the reader may see appointments (owner, or the
            view_appointments scope), so a family member without it gets visits as not shared, never an error.
            One history.read audit row says which areas were shared. No new table, grant or migration."""
            pid = pid_of(pid)
            with tx("mb_app", c.db()) as cur:
                rec = run(cur, c, "patient.history", "pt_records(%s)", (pid,))
                scopes = rec.get("my_scopes")
                appts = run(cur, c, "patient.history", "pt_appointments(%s)", (pid,)) if scopes is None or "view_appointments" in scopes else None
                out = timeline.build(rec, appts, timeline.today_india())
                h.audit(cur, c, "history.read", "patient", pid, pid, details={"by": rec.get("relation"), "shared": out["shared"]})
            return out

    @app.post("/api/v2/patient/{pid}/reports", status_code=201)
    def add_report(pid: str, body: ReportIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="")):
        # UAT 2026-12-19: a double press or a retried upload adds the report once (replay.py)
        pid = pid_of(pid)
        k = replay.key_of(c.p.user_id, f"report.add:{pid}", body.model_dump(mode="json"), idempotency_key)
        return replay.once(k, lambda: call(c, "report.add", "pt_report_add(%s, %s::jsonb)", (pid, body.model_dump_json())))

    @app.post("/api/v2/patient/values/{vid}/correct")
    def correct_value(vid: str, body: ValueCorrectIn, c: Ctx = ctx_dep):
        return call(c, "report.value.correct", "pt_report_value_correct(%s, %s::jsonb)", (_uuid(vid), body.model_dump_json()))

    @app.post("/api/v2/patient/reports/{rid}/delete")
    def delete_report(rid: str, c: Ctx = ctx_dep):
        out = call(c, "report.delete", "pt_report_delete(%s)", (_uuid(rid),))
        replay.forget_user(c.p.user_id)  # deleted then added again: a new row
        return out

    @app.post("/api/v2/patient/{pid}/medicines", status_code=201)
    def add_medicine(pid: str, body: MedicineIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="")):
        pid = pid_of(pid)
        k = replay.key_of(c.p.user_id, f"medicine.add:{pid}", body.model_dump(mode="json"), idempotency_key)
        return replay.once(k, lambda: call(c, "medicine.add", "pt_medicine_add(%s, %s, %s)", (pid, body.name, body.schedule)))

    # ---------------- consents ----------------
    @app.get("/api/v2/patient/{pid}/consents")
    def consents(pid: str, c: Ctx = ctx_dep):
        return {"items": call(c, "consent.list", "pt_consents(%s)", (pid_of(pid),))}

    @app.post("/api/v2/patient/{pid}/consents", status_code=201)
    def consent_give(pid: str, body: ConsentGiveIn, c: Ctx = ctx_dep):
        h.fresh(c, "consent.give")  # M10 step-up: consent change
        return call(c, "consent.give", "pt_consent_give(%s, %s, %s)", (pid_of(pid), body.purpose, _lang(body.language)))

    @app.post("/api/v2/patient/consents/{cid}/withdraw")
    def consent_withdraw(cid: str, c: Ctx = ctx_dep):
        h.fresh(c, "consent.withdraw")  # M10 step-up: consent change
        return call(c, "consent.withdraw", "pt_consent_withdraw(%s)", (_uuid(cid),))

    # ---------------- doctors with access, family and caregivers ----------------
    @app.get("/api/v2/patient/{pid}/grants")
    def grants(pid: str, c: Ctx = ctx_dep):
        return {"items": call(c, "grant.list", "pt_grants(%s)", (pid_of(pid),))}

    @app.post("/api/v2/patient/grants/{gid}/revoke")
    def grant_revoke(gid: str, c: Ctx = ctx_dep):
        h.fresh(c, "grant.revoke")  # M10 step-up: consent change
        return call(c, "grant.revoke", "pt_grant_revoke(%s)", (_uuid(gid),))

    @app.get("/api/v2/patient/{pid}/family")
    def family_links(pid: str, c: Ctx = ctx_dep):
        return {"items": call(c, "family.list", "pt_family_links(%s)", (pid_of(pid),))}

    @app.post("/api/v2/patient/{pid}/family/invite", status_code=201)
    def family_invite(pid: str, body: InviteIn, c: Ctx = ctx_dep):
        h.fresh(c, "family.invite")  # M10 step-up: consent change
        return call(
            c,
            "family.invite",
            "pt_family_invite(%s, %s, %s, %s::text[], %s, %s)",
            (pid_of(pid), body.email, body.relationship, body.scopes, body.is_nri, _lang(body.language)),
        )

    @app.post("/api/v2/patient/family/{lid}/scopes")
    def family_scopes(lid: str, body: ScopesIn, c: Ctx = ctx_dep):
        h.fresh(c, "family.scopes")  # M10 step-up: consent change
        return call(c, "family.scopes", "pt_family_scopes(%s, %s::text[])", (_uuid(lid), body.scopes))

    @app.post("/api/v2/patient/family/{lid}/revoke")
    def family_revoke(lid: str, c: Ctx = ctx_dep):
        h.fresh(c, "family.revoke")  # M10 step-up: consent change
        return call(c, "family.revoke", "pt_family_revoke(%s)", (_uuid(lid),))

    @app.get("/api/v2/patient/{pid}/access-history")
    def history(pid: str, c: Ctx = ctx_dep):
        return call(c, "access_history.read", "pt_access_history(%s)", (pid_of(pid),))

    @app.post("/api/v2/patient/emergency-access/{bid}/refuse")
    def emergency_refuse(bid: str, c: Ctx = ctx_dep):
        # M10 final (gap 3): the person refuses an emergency access request (or ends an open one). Refusing
        # only takes access away, so it needs no fresh code; it is audited as break_glass.refused.
        return call(c, "break_glass.refuse", "pt_emergency_refuse(%s)", (_uuid(bid),))

    # ---------------- family workspace ----------------
    @app.get("/api/v2/family/people")
    def people(c: Ctx = ctx_dep):
        items = call(c, "family.people", "fam_people()")
        names = names_for(c, [i["patient_id"] for i in items if i.get("show_name")])
        return {"items": [{**i, "name": names.get(i["patient_id"])} for i in items]}

    @app.post("/api/v2/family/links/{lid}/accept")
    def family_accept(lid: str, c: Ctx = ctx_dep):
        return call(c, "family.accept", "fam_accept(%s)", (_uuid(lid),))

    # ---------------- appointments ----------------
    @app.get("/api/v2/patient/{pid}/appointments")
    def appointments(pid: str, c: Ctx = ctx_dep):
        return {"items": call(c, "appointment.list", "pt_appointments(%s)", (pid_of(pid),))}

    def reason_blob(pid: str, reason: str) -> bytes | None:
        return fieldcrypt.seal(S, "appointments.reason_enc", pid, reason.strip()) if reason.strip() else None

    @app.post("/api/v2/patient/{pid}/appointments", status_code=201)
    def book(pid: str, body: BookIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="")):
        pid = pid_of(pid)
        p = {
            "patient_id": pid,
            "slot_id": body.slot_id,
            "idempotency_key": key_of(idempotency_key),
            "consent": body.consent,
            "language": _lang(body.language),
            "share_reports": body.share_reports,
            "share_medicines": body.share_medicines,
        }
        if h.sched and h.sched.slot_is_busy(str(body.slot_id)):
            raise Problem(409, "slot_busy", "This time is no longer free. Please choose another time.")
        r = call(c, "appointment.book", "pt_book(%s, %s::jsonb, %s)", (env_for(c.p.email), json.dumps(p), reason_blob(pid, body.reason)))
        if h.sched:
            h.sched.booked(c, r)  # M10: calendar + Meet (flag), neutral email (sender); never fails the booking
        return r

    @app.post("/api/v2/patient/appointments/{aid}/cancel")
    def cancel(aid: str, c: Ctx = ctx_dep):
        r = call(c, "appointment.cancel", "pt_cancel(%s)", (_uuid(aid),))
        if h.sched:
            h.sched.cancelled(c, r if isinstance(r, dict) and r.get("id") else {"id": _uuid(aid)})
        return r

    @app.post("/api/v2/patient/appointments/{aid}/rebook", status_code=201)
    def rebook(aid: str, body: BookIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="")):
        aid = _uuid(aid)
        p = {
            "slot_id": body.slot_id,
            "idempotency_key": key_of(idempotency_key),
            "consent": body.consent,
            "language": _lang(body.language),
            "share_reports": body.share_reports,
            "share_medicines": body.share_medicines,
        }
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT patient_id::text FROM appointments WHERE id = %s", (aid,))
            row = cur.fetchone()
            blob = reason_blob(row["patient_id"], body.reason) if row else None
            if h.sched and h.sched.slot_is_busy(str(body.slot_id)):
                raise Problem(409, "slot_busy", "This time is no longer free. Please choose another time.")
            r = run(cur, c, "appointment.rebook", "pt_rebook(%s, %s, %s::jsonb, %s)", (env_for(c.p.email), aid, json.dumps(p), blob))
        if h.sched:
            h.sched.rebooked(c, aid, r)
        return r

    @app.post("/api/v2/patient/appointments/{aid}/reschedule")
    def reschedule(aid: str, body: BookIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="")):
        """Message a Doctor milestone (0062): move a confirmed future visit to another open time of the same doctor.
        pt_reschedule checks the rules and calls pt_rebook (cancel and book in one transaction; the key replays)."""
        aid = _uuid(aid)
        p = {
            "slot_id": body.slot_id,
            "idempotency_key": key_of(idempotency_key),
            "consent": body.consent,
            "language": _lang(body.language),
            "share_reports": body.share_reports,
            "share_medicines": body.share_medicines,
        }
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT patient_id::text FROM appointments WHERE id = %s", (aid,))
            row = cur.fetchone()
            blob = reason_blob(row["patient_id"], body.reason) if row else None
            if h.sched and h.sched.slot_is_busy(str(body.slot_id)):
                raise Problem(409, "slot_busy", "This time is no longer free. Please choose another time.")
            r = run(cur, c, "appointment.reschedule", "pt_reschedule(%s, %s, %s::jsonb, %s)", (env_for(c.p.email), aid, json.dumps(p), blob))
        if h.sched and not r.get("replayed"):
            h.sched.rebooked(c, aid, r)
        return r

    # ---------------- Ask MedBridge (privacy guard first) ----------------
    def ask_country(cur, choice: str | None = None) -> str | None:
        """The asker's confirmed country for emergency numbers: the one they confirmed on the Ask screen
        (M9 parity #26), else their own patient profile (in India or not), else a profile they look after
        (emergency.confirmed / country_for). Nothing confirmed and no profile: not known."""
        if choice:
            return emergency.confirmed(choice, None)
        cur.execute("SELECT pt_profiles() AS p")
        profs = cur.fetchone()["p"] or []
        mine = next((x for x in profs if not x.get("guardian")), profs[0] if profs else None)
        return emergency.country_for(mine["in_india"] if mine else None)

    @app.get("/api/v2/patient/emergency")
    def emergency_numbers(c: Ctx = ctx_dep, country: str = ""):
        with tx("mb_app", c.db()) as cur:
            got = ask_country(cur, country[:8] or None)
        return {"country": got, "numbers": emergency.numbers(got)}

    @app.post("/api/v2/patient/ask")
    def ask(body: AskIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="")):
        from ..safety import check as safety_check
        from .ask_library import followup_question

        lang = _lang(body.language)
        q = " ".join(body.question.split())
        earlier = [" ".join(x.split()) for x in body.history if x.strip()][-6:]
        base = {"language": lang, "language_note": None if lang == "en" else LANG_NOTE}
        sfy = safety_check(q)
        with tx("mb_app", c.db()) as cur:
            if sfy.emergency:
                country = ask_country(cur, body.country)
                h.audit(cur, c, "assistant.ask", "assistant", None, details={"kind": "emergency", "ai_used": False})
                return {
                    **base,
                    "kind": "emergency",
                    "private": False,
                    "ai_used": False,
                    "answer": emergency.emergency_text(country, lang),
                    "citations": [],
                    "emergency_country": country,
                }
            if sfy.scope is not None:
                h.audit(cur, c, "assistant.ask", "assistant", None, details={"kind": "out_of_scope", "ai_used": False})
                return {**base, "kind": "refusal", "private": False, "ai_used": False, "answer": SCOPE_TEXT[lang], "citations": []}
            if is_private(q) or any(is_private(x) for x in earlier):
                # The privacy guard: nothing about this question goes to any AI provider, and no ai_runs row exists.
                # An earlier question with the person's own details makes a follow-up private too (v1.1.1).
                h.audit(cur, c, "assistant.ask_private", "assistant", None, details={"kind": "private", "ai_used": False})
                return {**base, "kind": "private", "private": True, "ai_used": False, "answer": PRIVATE_TEXT[lang], "citations": []}
            # M9 parity #25: a follow-up ("what are its symptoms?") is answered together with the newest
            # earlier question that names a library topic; a question with its own topic stands alone.
            if pilot.ai_blocked(cur, c.p.user_id):
                # M15: a real (pilot) account: the Ask library is not available during the pilot; nothing is searched
                # or sent anywhere and no ai_runs row is written (emergency guidance above still answers)
                h.audit(cur, c, "assistant.ask", "assistant", None, details={"kind": "pilot_unavailable", "ai_used": False})
                return {**base, "kind": "pilot_unavailable", "private": False, "ai_used": False, "answer": pilot.AI_PILOT_TEXT[lang], "citations": []}
            follow = followup_question(q, earlier)
            if follow:
                q = follow
            # P5.C (SAAS_FLAG_CREDITS): a library answer costs credits from the live price list; everything above
            # (emergency guidance, out-of-scope and private answers, the pilot notice) never does. A failed or
            # uncovered answer is refunded automatically. Flag off: nothing is charged.
            cr = getattr(app.state, "credits", None)
            charge = None
            if cr is not None and cr.on:
                from .credits import NEVER_BLOCKED_NOTE, CreditsProblem

                try:
                    charge = cr.charge(c.db(), "ask_library", None, (idempotency_key or "").strip()[:100] or f"ask-{uuid.uuid4().hex}")
                except CreditsProblem as e:
                    h.audit(cur, c, "assistant.ask", "assistant", None, details={"kind": e.code, "ai_used": False})
                    return {**base, "kind": e.code, "private": False, "ai_used": False, "answer": CREDITS_TEXT[lang] + " " + NEVER_BLOCKED_NOTE[lang], "citations": []}
            try:
                res = clinical_ai.ask(q, patient_lang=lang, country=ask_country(cur, body.country))
            except Exception:
                if charge:
                    cr.refund(c.db(), charge, "failed")
                raise
            if charge and (res.get("route") == "fixed" or not res.get("covered")):
                cr.refund(c.db(), charge, "not_covered")
                charge = {**charge, "refunded": True}
            if res.get("route") == "fixed":  # fixed pregnancy guidance (v1.1.1 text): no AI and no search
                h.audit(cur, c, "assistant.ask", "assistant", None, details={"kind": "guidance", "ai_used": False})
                return {**base, "kind": "guidance", "private": False, "ai_used": False, "answer": res["answer"], "citations": res["citations"]}
            cur.execute(
                "INSERT INTO ai_runs (tenant_id, user_id, purpose, lane, provider, model, input_sha256, outcome, model_version) VALUES (ctx_tenant(), ctx_user(), 'ask', 'non_personal', %s, %s, %s, %s, %s)",
                (
                    res["retrieval"],
                    "topic-aliases" if res.get("route") == "topic" else "all-MiniLM-L6-v2+faiss" if res["retrieval"] == "faiss" else "bm25",
                    hashlib.sha256(q.encode()).digest(),
                    "ok" if res["covered"] else "refused",
                    "medlineplus-corpus-2026-12",
                ),
            )
            h.audit(
                cur,
                c,
                "assistant.ask",
                "assistant",
                None,
                details={"kind": "library", "covered": res["covered"], "citations": len(res["citations"]), "followup": follow is not None},
            )
        return {
            **base,
            "followup": follow is not None,
            "kind": "library" if res["covered"] else "not_covered",
            "private": False,
            "ai_used": True,
            "answer": res["answer"] if res["covered"] else NOT_COVERED_TEXT[lang],
            "citations": res["citations"],
            "retrieval": res["retrieval"],
            **({"credits": {"charged": 0 if charge.get("refunded") else charge.get("charged", 0), "refunded": bool(charge.get("refunded"))}} if charge else {}),
        }
