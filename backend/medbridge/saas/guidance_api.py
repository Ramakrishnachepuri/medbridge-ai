"""P5.2 Which Doctor to Consult? routes (flag SAAS_FLAG_WHICH_DOCTOR, off by default; migration 0063).

    GET  /api/v2/patient/which-doctor/options    the warning-signs checklist and the choices, in the person's language
    POST /api/v2/patient/{pid}/symptoms          red flags and follow-up questions only; stateless, nothing stored
    POST /api/v2/patient/{pid}/which-doctor      the recommendation card, verified doctors for the specialty, the
                                                 emergency guidance first when a red flag is present; records codes
                                                 only in guidance_sessions (Idempotency-Key required)
    POST /api/v2/patient/{pid}/which-doctor/{sid}/outcome   booked or dismissed (a code; booked is final)

Walls: signed in, the platform tenant, a patient or family member (the patient workspace wall); the database checks
who the caller is to the person (``guidance_record``: can_write on records). Rules only (``medical.guidance``): no
model, and the person's words go to no provider, no log and no table; only codes are stored. While the rules await
clinician review the card is for synthetic accounts only: a real account gets the emergency check (never blocked)
and otherwise a plain "not available yet" answer. Emergency guidance is never blocked by anything here.
"""

from __future__ import annotations

import json
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime
from typing import Literal
from zoneinfo import ZoneInfo

import psycopg
from fastapi import Depends, FastAPI, Header
from pydantic import BaseModel, Field

from ..medical import guidance as G
from . import doc_analyses, emergency, replay
from .admin import PREFIX, _map
from .app import Ctx, Problem, _uuid
from .auth import PLATFORM_TENANT
from .clinical_gate import approved_on
from .db import DbContext, tx
from .flags import Flags
from .settings import SaasSettings

GPREFIX = {**PREFIX, "rate_limited": (429, "rate_limited")}
LANGS = ("en", "te", "hi")
NOT_YET = {
    "en": "Which Doctor is not available for your account yet: its rules are awaiting review by a clinician. If you feel unwell, please see a doctor.",
    "te": "మీ ఖాతాకు Which Doctor ఇంకా అందుబాటులో లేదు: దీని నియమాలు వైద్యుల సమీక్ష కోసం వేచి ఉన్నాయి. మీకు బాగోలేకపోతే దయచేసి డాక్టర్‌ను కలవండి.",
    "hi": "आपके खाते के लिए Which Doctor अभी उपलब्ध नहीं है: इसके नियम डॉक्टर की समीक्षा का इंतज़ार कर रहे हैं। तबीयत ठीक न लगे तो कृपया डॉक्टर को दिखाएँ।",
}
CHECKLIST_NEEDED = {
    "en": "Please answer the warning signs question first: tap any that apply, or None of these.",
    "te": "దయచేసి ముందుగా హెచ్చరిక లక్షణాల ప్రశ్నకు జవాబు ఇవ్వండి: వర్తించేవాటిని నొక్కండి, లేదా వీటిలో ఏదీ లేదు నొక్కండి.",
    "hi": "कृपया पहले चेतावनी संकेतों वाले सवाल का जवाब दें: जो लागू हो उसे दबाएँ, या इनमें से कुछ नहीं दबाएँ।",
}
DURATIONS = ("today", "days_1_3", "days_4_7", "weeks_1_2", "weeks_2_4", "months_1_3", "over_3_months")
History = Literal["diabetes", "hypertension", "heart_disease", "kidney_disease", "asthma_copd", "thyroid", "blood_thinner"]


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    context: Callable
    audit: Callable


class SymptomsIn(BaseModel):
    text: str = Field(default="", max_length=1000)
    language: str = Field(default="en", max_length=8)
    warning_signs: list[str] = Field(default_factory=list, max_length=32)
    pregnant: bool | None = None
    country: str | None = Field(default=None, max_length=8)


class OutcomeIn(BaseModel):
    outcome: Literal["booked", "dismissed"]


class WhichDoctorIn(SymptomsIn):
    no_warning_signs: bool = False
    duration: Literal["today", "days_1_3", "days_4_7", "weeks_1_2", "weeks_2_4", "months_1_3", "over_3_months"] | None = None
    severity: Literal["mild", "moderate", "severe"] | None = None
    history: list[History] = Field(default_factory=list, max_length=7)
    analysis_id: str | None = Field(default=None, max_length=40)
    source: Literal["text", "voice"] = "text"


def _lang(v: str) -> str:
    v = (v or "en").lower()[:2]
    return v if v in LANGS else "en"


def _age(dob) -> float | None:
    if not dob:
        return None
    d = dob if isinstance(dob, date) else date.fromisoformat(str(dob)[:10])
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()  # aware: the patient's day in India, not the server's zone
    return round((today - d).days / 365.25, 2)


def directory_doctors(env: str, code: str, lang: str) -> tuple[list[dict], bool]:
    """Verified doctors whose specialty counts as ``code`` (falls back to general physicians), the person's language
    first. Shared by Which Doctor and the P5.V voice assistant."""
    with tx("mb_app", DbContext()) as cur:
        cur.execute("SELECT pt_directory(%s, NULL, NULL) AS r", (env,))
        items = cur.fetchone()["r"] or []

    def match(c: str) -> list[dict]:
        want = {x.lower() for x in G.directory_labels(c)}
        return [d for d in items if want & {str(x).lower() for x in d.get("specialties") or []}]

    found, fallback = match(code), False
    if not found and code != "general_physician":
        found, fallback = match("general_physician"), True
    found.sort(key=lambda d: (lang not in (d.get("languages") or []), d.get("next_slot") is None, str(d.get("next_slot") or ""), d.get("display_name", "")))
    keep = ("id", "display_name", "specialties", "languages", "cities", "organisation", "next_slot", "synthetic", "label", "modes")
    return [{k: d.get(k) for k in keep} | {"bookable": True} for d in found[:5]], fallback


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the Which Doctor routes
    if not h.flags.which_doctor:
        return  # flag off: the routes answer 404 and the web app hides the module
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
            head, _, rest = msg.partition(": ")
            if head in GPREFIX:
                st, code = GPREFIX[head]
                text = rest[:1].upper() + rest[1:] + ("" if rest.endswith(".") else ".")
            else:
                st, code, text = _map(msg)
            h.audit(cur, c, action, "patient", None, outcome="denied", details={"reason": code, "status": st})
            raise Problem(st, code, text) from e
        except (psycopg.errors.InsufficientPrivilege, psycopg.errors.DataError, psycopg.errors.IntegrityError) as e:
            h.audit(cur, c, action, "patient", None, outcome="denied", details={"reason": "invalid"})
            raise Problem(409, "invalid", "That request is not allowed.") from e

    def person(cur, pid: str) -> dict | None:
        """Age, sex and the confirmed-country flag of the person, if the caller may see them (RLS)."""
        cur.execute("SELECT id::text, dob, sex FROM patients WHERE id = %s", (pid,))
        row = cur.fetchone()
        if not row:
            return None
        cur.execute("SELECT pt_profiles() AS p")
        prof = next((x for x in (cur.fetchone()["p"] or []) if x.get("id") == pid), None)
        return {"age": _age(row["dob"]), "sex": row["sex"], "in_india": (prof or {}).get("in_india")}

    def medicines(cur, c: Ctx, pid: str) -> tuple[str, ...]:
        """Medicine names read under RLS for local context codes only (never stored, logged or sent anywhere)."""
        try:
            with cur.connection.transaction():
                cur.execute("SELECT pt_records(%s) AS r", (pid,))
                rec = cur.fetchone()["r"] or {}
        except psycopg.Error:
            return ()
        return tuple(str(m.get("name_as_written") or "") for m in (rec.get("medicines") or [])[:50])

    def synthetic_account(cur, c: Ctx) -> bool:
        cur.execute("SELECT is_synthetic FROM users WHERE id = %s", (c.p.user_id,))
        r = cur.fetchone()
        return bool(r and r["is_synthetic"])

    def doctors_for(code: str, lang: str) -> tuple[list[dict], bool]:
        return directory_doctors(S.env, code, lang)

    def emergency_block(cur, choice: str | None, who: dict | None, lang: str) -> dict:
        country = emergency.confirmed(choice, None) if choice else emergency.country_for((who or {}).get("in_india"))
        return {"text": emergency.emergency_text(country, lang), "numbers": emergency.numbers(country), "country": country}

    @app.get("/api/v2/patient/which-doctor/options")
    def options(language: str = "en", c: Ctx = ctx_dep):
        lang = _lang(language)
        kb = G.kb()
        return {
            "enabled": True,
            "schema": G.SCHEMA,
            "kb_version": G.kb_version(),
            "review_status": G.REVIEW_STATUS,
            "language": lang,
            "checklist": G.checklist(lang, pregnant=True),
            "history": [{"id": k, "text": G._t(v, lang)} for k, v in kb["history"].items()],
            "durations": list(DURATIONS),
            "severities": ["mild", "moderate", "severe"],
            "max_text": G.MAX_TEXT,
            "translation_note": G._t(kb["text"]["translation_note"], lang) or None,
        }

    @app.post("/api/v2/patient/{pid}/symptoms")
    def symptoms(pid: str, body: SymptomsIn, c: Ctx = ctx_dep):
        """Red flags first and the follow-up questions; nothing is stored (one audit row with codes)."""
        pid = _uuid(pid)
        lang = _lang(body.language)
        with tx("mb_app", c.db()) as cur:
            who = person(cur, pid)
            if who is None:
                raise Problem(404, "not_found", "No such person.")
            ctx = G.Context(age_years=who["age"], sex=who["sex"], pregnant=body.pregnant, warning_signs=tuple(body.warning_signs[:32]))
            card = G.recommend(body.text, ctx, lang)
            em = card["status"] == "emergency"
            h.audit(
                cur, c, "guidance.symptoms", "patient", None, patient_id=pid, details={"status": card["status"], "red_flags": card["red_flags"], "input_flags": card["input_notes"]}
            )
            return {
                "status": card["status"],
                "emergency": emergency_block(cur, body.country, who, lang) | {"warning_signs": card["emergency"]["warning_signs"]} if em else None,
                "red_flags": card["red_flags"],
                "urgency_floor": card["urgency_floor"],
                "follow_up": card["follow_up"],
                "matched": card["matched"],
                "input_notes": card["input_notes"],
                "language": lang,
            }

    @app.post("/api/v2/patient/{pid}/which-doctor")
    def which_doctor(pid: str, body: WhichDoctorIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="")):
        pid = _uuid(pid)
        if not idempotency_key or not 8 <= len(idempotency_key.strip()) <= 80:
            raise Problem(400, "idempotency_key_required", "This request needs an Idempotency-Key header.")
        k = replay.key_of(c.p.user_id, f"which_doctor:{pid}", body.model_dump(mode="json"), idempotency_key)
        return replay.once(k, lambda: _which_doctor(pid, body, c, idempotency_key.strip()))

    @app.post("/api/v2/patient/{pid}/which-doctor/{sid}/outcome")
    def outcome(pid: str, sid: str, body: OutcomeIn, c: Ctx = ctx_dep):
        pid, sid = _uuid(pid), _uuid(sid)
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "guidance.outcome", "guidance_outcome(%s, %s, %s)", (sid, pid, body.outcome))

    def _which_doctor(pid: str, body: WhichDoctorIn, c: Ctx, idem: str) -> dict:
        lang = _lang(body.language)
        with tx("mb_app", c.db()) as cur:
            who = person(cur, pid)
            if who is None:
                raise Problem(404, "not_found", "No such person.")
            synth = synthetic_account(cur, c)
            report = None
            if body.analysis_id:
                try:
                    stored = doc_analyses.get(c.db(), _uuid(body.analysis_id))
                except psycopg.Error as e:
                    raise Problem(404, "not_found", "No such analysis.") from e
                if stored.get("patient_id") != pid or not (stored.get("result") or {}).get("answers"):
                    raise Problem(404, "not_found", "No such analysis.")
                report = G.evidence_from_answers(stored["result"]["answers"])
            ctx = G.Context(
                age_years=who["age"],
                sex=who["sex"],
                pregnant=body.pregnant,
                history=tuple(body.history),
                medicines=medicines(cur, c, pid),
                duration=body.duration,
                severity=body.severity,
                data_class="synthetic" if synth else "personal",
                warning_signs=tuple(body.warning_signs[:32]),
            )
            card = G.recommend(body.text, ctx, lang, report=report)
            em = card["status"] == "emergency"
            if not em and not (body.warning_signs or body.no_warning_signs):
                raise Problem(422, "checklist_required", CHECKLIST_NEEDED[lang])
            # CA-1: a real account gets the card once WHICH_DOCTOR is clinically approved (the emergency check always)
            if not (synth or approved_on(app, "WHICH_DOCTOR")) and not em:
                h.audit(cur, c, "guidance.which_doctor", "patient", None, patient_id=pid, outcome="denied", details={"reason": "awaiting_clinician_review"})
                raise Problem(403, "awaiting_clinician_review", NOT_YET[lang])
            meta = {k: card[k] for k in ("status", "gp_first", "urgency_floor", "red_flags", "rule_ids", "kb_version")}
            meta |= {
                "specialty": card["specialty"]["code"],
                "alternative": (card["alternative"] or {}).get("code"),
                "urgency": card["urgency"]["tier"],
                "input_flags": card["input_notes"],
            }
            source = "report" if report is not None and not body.text.strip() else ("checklist" if not body.text.strip() else body.source)
            sid = str(uuid.uuid4())
            rec = run(
                cur,
                c,
                "guidance.which_doctor",
                "guidance_record(%s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)",
                (sid, pid, "which_doctor", source, lang, json.dumps(meta), idem, "synthetic" if synth else "personal", _uuid(body.analysis_id) if body.analysis_id else None),
            )
            em_block = emergency_block(cur, body.country, who, lang) if em else None
        doctors, fallback = doctors_for(card["book_specialty"], lang)
        public = {k: v for k, v in card.items() if k not in ("duration_days",)}
        return public | {
            "session_id": rec["id"],
            "emergency_guidance": em_block,
            "doctors": doctors,
            "doctors_fallback": fallback,
            "synthetic_only": S.env != "prod",
        }
