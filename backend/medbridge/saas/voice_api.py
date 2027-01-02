"""P5.V Voice Health Assistant routes (flag SAAS_FLAG_VOICE_ASSISTANT, off by default; migration 0069).

    GET    /api/v2/patient/voice/options                 languages, speech set-up (browser, on-device only for real
                                                         accounts), slow-speech rate, the opening line
    POST   /api/v2/patient/{pid}/voice/turn              one spoken or tapped turn: red flags first, read-back, the
                                                         next question; stateless (the device holds the state)
    POST   /api/v2/patient/{pid}/voice/finish            records the voice session in guidance_sessions (kind voice,
                                                         codes only; Idempotency-Key) and returns the card and doctors
    POST   /api/v2/patient/{pid}/voice/{sid}/outcome     booked or dismissed (a code; booked is final)
    POST   /api/v2/patient/{pid}/voice/{sid}/summary     the consultation summary for the doctor, saved only with consent
                                                         (sealed with the field key into summary_enc)
    GET    /api/v2/patient/{pid}/voice/{sid}/summary     read it (whoever may read the person's records; audited)
    DELETE /api/v2/patient/{pid}/voice/{sid}/summary     delete it (whoever may write the person's records; audited)
    GET    /api/v2/doctor/patients/{pid}/voice-summaries        the doctor workspace: which consented summaries the
                                                                person has (dates and codes, never the text; audited)
    GET    /api/v2/doctor/patients/{pid}/voice-summaries/{sid}  the doctor reads one (guidance_voice_summary_get:
                                                                only with an active grant that covers reports; audited)

Walls: signed in, the platform tenant, a patient or family member (the two doctor routes: a doctor with MFA in
their own workspace); the database checks who the caller is to the person. Rules only (``medical.voice_dialogue`` over ``medical.guidance``): no model. No route takes audio: speech is
turned into words on the person's device, and for real accounts only by on-device recognition. The words of a turn
are used for that turn and dropped: never stored (except inside a consented, sealed summary), never logged, never
sent to a provider or model; audit rows hold codes only. As in P5.2, while the rules await clinician review the
suggestion is for synthetic accounts only; a real account gets the emergency check on every turn (never blocked)
and otherwise a plain "not available yet" answer.
"""

from __future__ import annotations

import base64
import json
import uuid
from typing import Literal

import psycopg
from fastapi import Depends, FastAPI, Header
from pydantic import BaseModel, Field

from ..medical import guidance as G
from ..medical import voice_dialogue as V
from . import emergency, fieldcrypt, replay, voice_providers
from .admin import _map
from .app import Ctx, Problem, _uuid
from .auth import PLATFORM_TENANT
from .clinical_gate import approved_on
from .db import tx
from .guidance_api import GPREFIX as GP
from .guidance_api import Helpers, _age, _lang, directory_doctors

COLUMN = "guidance_sessions.summary_enc"
SLOW_RATE = 0.75


class StateIn(BaseModel):
    utterances: list[str] = Field(default_factory=list, max_length=V.MAX_TURNS)
    confirmed: int = Field(default=0, ge=0, le=V.MAX_TURNS)
    topic: str | None = Field(default=None, max_length=20)
    warning_signs: list[str] = Field(default_factory=list, max_length=32)
    no_warning_signs: bool = False
    duration: str | None = Field(default=None, max_length=20)
    severity: str | None = Field(default=None, max_length=20)
    history: list[str] = Field(default_factory=list, max_length=7)
    history_done: bool = False
    pending: str | None = Field(default=None, max_length=20)
    turns: int = Field(default=0, ge=0, le=200)


class ChoiceIn(BaseModel):
    id: str = Field(max_length=20)
    values: list[str] = Field(default_factory=list, max_length=32)


class TurnIn(BaseModel):
    state: StateIn = Field(default_factory=StateIn)
    utterance: str = Field(default="", max_length=V.MAX_UTTERANCE)
    choice: ChoiceIn | None = None
    language: str = Field(default="en", max_length=8)
    country: str | None = Field(default=None, max_length=8)
    pregnant: bool | None = None


class FinishIn(BaseModel):
    state: StateIn
    language: str = Field(default="en", max_length=8)
    country: str | None = Field(default=None, max_length=8)
    pregnant: bool | None = None


class SummaryIn(BaseModel):
    consent: bool = False
    state: StateIn
    language: str = Field(default="en", max_length=8)


class OutcomeIn(BaseModel):
    outcome: Literal["booked", "dismissed"]


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the voice routes
    if not h.flags.voice_assistant:
        return  # flag off: every route answers 404 and the web app hides the module and the voice hook
    S = h.s
    speech = voice_providers.load(S.env)  # refuses a disabled paid adapter or a mock in prod (start-up check)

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
            if head in GP:
                st, code = GP[head]
                text = rest[:1].upper() + rest[1:] + ("" if rest.endswith(".") else ".")
            else:
                st, code, text = _map(msg)
            h.audit(cur, c, action, "patient", None, outcome="denied", details={"reason": code, "status": st})
            raise Problem(st, code, text) from e
        except (psycopg.errors.InsufficientPrivilege, psycopg.errors.DataError, psycopg.errors.IntegrityError) as e:
            h.audit(cur, c, action, "patient", None, outcome="denied", details={"reason": "invalid"})
            raise Problem(409, "invalid", "That request is not allowed.") from e

    def person(cur, pid: str) -> dict | None:
        cur.execute("SELECT id::text, dob, sex FROM patients WHERE id = %s", (pid,))
        row = cur.fetchone()
        if not row:
            return None
        cur.execute("SELECT pt_profiles() AS p")
        prof = next((x for x in (cur.fetchone()["p"] or []) if x.get("id") == pid), None)
        return {"age": _age(row["dob"]), "sex": row["sex"], "in_india": (prof or {}).get("in_india")}

    def synthetic_account(cur, c: Ctx) -> bool:
        cur.execute("SELECT is_synthetic FROM users WHERE id = %s", (c.p.user_id,))
        r = cur.fetchone()
        return bool(r and r["is_synthetic"])

    def emergency_block(choice: str | None, who: dict | None, lang: str) -> dict:
        country = emergency.confirmed(choice, None) if choice else emergency.country_for((who or {}).get("in_india"))
        return {"text": emergency.emergency_text(country, lang), "numbers": emergency.numbers(country), "country": country}

    def base_ctx(who: dict, pregnant: bool | None, synth: bool) -> G.Context:
        return G.Context(age_years=who["age"], sex=who["sex"], pregnant=pregnant, data_class="synthetic" if synth else "personal")

    def do_turn(cur, c: Ctx, pid: str, state: StateIn, utterance: str, choice: ChoiceIn | None, lang: str, country: str | None, pregnant: bool | None):
        who = person(cur, pid)
        if who is None:
            raise Problem(404, "not_found", "No such person.")
        synth = synthetic_account(cur, c)
        r = V.turn(
            state.model_dump(), utterance, lang, base_ctx(who, pregnant, synth), choice=choice.model_dump() if choice else None, synthetic=synth or approved_on(app, "VOICE")
        )
        if r["status"] == "emergency":
            em = emergency_block(country, who, lang)
            r["emergency"] = em | {"warning_signs": r.get("warning_signs") or []}
            r["say"] = em["text"]
        else:
            r["emergency"] = None
        return r, synth, who

    def over_limit(c: Ctx) -> bool:
        """10.8 (wire-docs): turns and finishes per person and hour; a refused hit is not counted."""
        from . import providers

        return not providers.make("cache_rate_limit", S.env).hit(f"voice:{c.p.user_id}", h.flags.voice_turns_per_hour, 3600)

    def limit_problem(cur, c: Ctx, pid: str) -> Problem:
        h.audit(cur, c, "guidance.voice_limit", "patient", None, patient_id=pid, outcome="denied", details={"reason": "rate_limited"})
        p = Problem(429, "rate_limited", "You have used the voice assistant a lot in the last hour. Please try again later. Emergency guidance never waits.")
        p.extra = {"per_hour": h.flags.voice_turns_per_hour}  # type: ignore[attr-defined]
        return p

    @app.get("/api/v2/patient/voice/options")
    def options(language: str = "en", c: Ctx = ctx_dep):
        lang = _lang(language)
        with tx("mb_app", c.db()) as cur:
            synth = synthetic_account(cur, c)
        return {
            "enabled": True,
            "schema": V.SCHEMA,
            "language": lang,
            "languages": list(G.LANGS),
            "speech": speech.public(),
            "synthetic_account": synth,
            "on_device_only": not synth,  # real accounts: on-device recognition and voices only, else typing
            "slow_rate": SLOW_RATE,
            "hello": V._t(V.SAY["hello"], lang),
            "max_utterance": V.MAX_UTTERANCE,
            "kb_version": G.kb_version(),
            "review_status": G.REVIEW_STATUS,
        }

    @app.post("/api/v2/patient/{pid}/voice/turn")
    def voice_turn(pid: str, body: TurnIn, c: Ctx = ctx_dep):
        pid = _uuid(pid)
        lang = _lang(body.language)
        limited = over_limit(c)
        with tx("mb_app", c.db()) as cur:
            r, _synth, _who = do_turn(cur, c, pid, body.state, body.utterance, body.choice, lang, body.country, body.pregnant)
            if limited and r["status"] != "emergency":
                raise limit_problem(cur, c, pid)  # an emergency is always answered, also past the limit
            h.audit(
                cur,
                c,
                "guidance.voice_turn",
                "patient",
                None,
                patient_id=pid,
                details={"status": r["status"], "step": r["step"], "red_flags": r["red_flags"], "input_flags": r["input_notes"]},
            )
        return r

    @app.post("/api/v2/patient/{pid}/voice/finish")
    def voice_finish(pid: str, body: FinishIn, c: Ctx = ctx_dep, idempotency_key: str = Header(default="")):
        pid = _uuid(pid)
        if not idempotency_key or not 8 <= len(idempotency_key.strip()) <= 80:
            raise Problem(400, "idempotency_key_required", "This request needs an Idempotency-Key header.")
        k = replay.key_of(c.p.user_id, f"voice_finish:{pid}", body.model_dump(mode="json"), idempotency_key)
        return replay.once(k, lambda: _paid_finish(pid, body, c, idempotency_key.strip()))

    def _paid_finish(pid: str, body: FinishIn, c: Ctx, idem: str) -> dict:
        """7.3 (wire-docs): a finished voice session is the advanced voice action of the price list (SAAS_FLAG_CREDITS).
        Charged once per Idempotency-Key, refunded automatically when the finish fails; an emergency is never charged and
        never refused (decided before any charge), and turns stay free."""
        from .credits import ESSENTIAL, NEVER_BLOCKED_NOTE, CreditsProblem

        lang = _lang(body.language)
        with tx("mb_app", c.db()) as cur:
            r, _synth, _who = do_turn(cur, c, pid, body.state, "", None, lang, body.country, body.pregnant)
            limited = over_limit(c)
            if limited and r["status"] != "emergency":
                raise limit_problem(cur, c, pid)
        pa = getattr(app.state, "paid_actions", None)
        if pa is None or pa.credits is None or not pa.credits.on or r["status"] != "recommendation":
            return _finish(pid, body, c, idem)
        try:
            out = pa.voice_answer(c.db(), pid, f"vf-{idem}"[:100], lambda: _finish(pid, body, c, idem))
        except CreditsProblem as e:
            p = Problem(e.status, e.code, e.message)
            p.extra = {"never_blocked": list(ESSENTIAL), "note": NEVER_BLOCKED_NOTE["en"]}  # type: ignore[attr-defined]
            raise p from e
        return out.result | {"credits": {"charged": out.charged, "refunded": out.refunded}}

    def _finish(pid: str, body: FinishIn, c: Ctx, idem: str) -> dict:
        lang = _lang(body.language)
        with tx("mb_app", c.db()) as cur:
            r, synth, who = do_turn(cur, c, pid, body.state, "", None, lang, body.country, body.pregnant)
            if r["status"] == "awaiting_clinician_review":
                h.audit(cur, c, "guidance.voice_finish", "patient", None, patient_id=pid, outcome="denied", details={"reason": "awaiting_clinician_review"})
                raise Problem(403, "awaiting_clinician_review", r["say"])
            if r["status"] not in ("recommendation", "emergency"):
                raise Problem(422, "not_finished", "Please answer the questions first.")
            ctx = V.context_of(V.State.of(body.state.model_dump()), base_ctx(who, body.pregnant, synth))
            card = G.recommend(V.State.of(body.state.model_dump()).text(), ctx, lang)
            meta = {k: card[k] for k in ("status", "gp_first", "urgency_floor", "red_flags", "rule_ids", "kb_version")}
            meta |= {
                "specialty": card["specialty"]["code"],
                "alternative": (card["alternative"] or {}).get("code"),
                "urgency": card["urgency"]["tier"],
                "input_flags": card["input_notes"],
            }
            sid = str(uuid.uuid4())
            rec = run(
                cur,
                c,
                "guidance.voice_finish",
                "guidance_record(%s, %s, %s, %s, %s, %s::jsonb, %s, %s, %s)",
                (sid, pid, "voice", "voice", lang, json.dumps(meta), idem, "synthetic" if synth else "personal", None),
            )
        em = card["status"] == "emergency"
        shown = synth or approved_on(app, "VOICE")  # CA-1: the full card for a real account once VOICE is approved
        doctors, fallback = directory_doctors(S.env, card["book_specialty"], lang) if (shown or em) else ([], False)
        public = (
            {k: v for k, v in card.items() if k not in ("duration_days",)}
            if shown
            else {"status": card["status"], "red_flags": card["red_flags"], "urgency_floor": card["urgency_floor"]}
        )
        return public | {
            "session_id": rec["id"],
            "emergency_guidance": r["emergency"],
            "say": r["say"],
            "doctors": doctors,
            "doctors_fallback": fallback,
            "synthetic_only": S.env != "prod",
        }

    @app.post("/api/v2/patient/{pid}/voice/{sid}/outcome")
    def voice_outcome(pid: str, sid: str, body: OutcomeIn, c: Ctx = ctx_dep):
        pid, sid = _uuid(pid), _uuid(sid)
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "guidance.outcome", "guidance_outcome(%s, %s, %s)", (sid, pid, body.outcome))

    @app.post("/api/v2/patient/{pid}/voice/{sid}/summary")
    def save_summary(pid: str, sid: str, body: SummaryIn, c: Ctx = ctx_dep):
        pid, sid = _uuid(pid), _uuid(sid)
        lang = _lang(body.language)
        if not body.consent:
            raise Problem(422, "consent_required", "The summary is saved only with your consent.")
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT kind, status, specialty, urgency, red_flags FROM guidance_sessions WHERE id = %s AND patient_id = %s", (sid, pid))
            row = cur.fetchone()
            if not row or row["kind"] != "voice":
                h.audit(cur, c, "guidance.voice_summary.save", "patient", None, patient_id=pid, outcome="denied", details={"reason": "not_found"})
                raise Problem(404, "not_found", "No such voice session.")
            text = V.summary_text(V.State.of(body.state.model_dump()), dict(row), lang)
            blob = fieldcrypt.seal(S, COLUMN, pid, text)
            out = run(cur, c, "guidance.voice_summary.save", "guidance_voice_summary_set(%s, %s, %s, %s)", (sid, pid, blob, True))
        return out | {"text": text}

    @app.get("/api/v2/patient/{pid}/voice/{sid}/summary")
    def read_summary(pid: str, sid: str, c: Ctx = ctx_dep):
        pid, sid = _uuid(pid), _uuid(sid)
        with tx("mb_app", c.db()) as cur:
            r = run(cur, c, "guidance.voice_summary.read", "guidance_voice_summary_get(%s, %s)", (sid, pid))
        text = fieldcrypt.open_(S, COLUMN, pid, base64.b64decode(r.pop("summary_enc")))
        return r | {"text": text}

    @app.delete("/api/v2/patient/{pid}/voice/{sid}/summary")
    def delete_summary(pid: str, sid: str, c: Ctx = ctx_dep):
        pid, sid = _uuid(pid), _uuid(sid)
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "guidance.voice_summary.delete", "guidance_voice_summary_clear(%s, %s)", (sid, pid))

    # 6.9: the doctor workspace view of a consented summary. Read only, through the same database function as the
    # person (can_read 'reports', which for a doctor means an active, consented grant in the doctor's workspace),
    # so a doctor without that grant gets the same "not found" as a stranger. The list carries no text.
    def doctor_wall(c: Ctx = Depends(h.context)) -> Ctx:
        if c.mfa_required and c.p.aal != "aal2":  # the same two-step rule as every doctor route (app.require_mfa)
            raise Problem(403, "mfa_required", "Please finish two-step sign-in first.")
        if "doctor" not in c.roles:
            raise Problem(403, "forbidden", "Only doctors can do this.")
        return c

    doctor_dep = Depends(doctor_wall)

    @app.get("/api/v2/doctor/patients/{pid}/voice-summaries")
    def doctor_summaries(pid: str, c: Ctx = doctor_dep):
        pid = _uuid(pid)
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT can_read(%s, 'reports') AS ok", (pid,))
            if not cur.fetchone()["ok"]:
                h.audit(cur, c, "guidance.voice_summary.list", "patient", None, patient_id=pid, outcome="denied", details={"reason": "not_found"})
                raise Problem(404, "not_found", "No such person.")
            cur.execute(
                "SELECT id, created_at, language, specialty, urgency, summary_consent_at FROM guidance_sessions"
                " WHERE patient_id = %s AND kind = 'voice' AND summary_enc IS NOT NULL ORDER BY created_at DESC LIMIT 20",
                (pid,),
            )
            items = cur.fetchall()
            h.audit(cur, c, "guidance.voice_summary.list", "patient", None, patient_id=pid, details={"count": len(items)})
        return {"items": items}

    @app.get("/api/v2/doctor/patients/{pid}/voice-summaries/{sid}")
    def doctor_summary(pid: str, sid: str, c: Ctx = doctor_dep):
        pid, sid = _uuid(pid), _uuid(sid)
        with tx("mb_app", c.db()) as cur:
            r = run(cur, c, "guidance.voice_summary.read", "guidance_voice_summary_get(%s, %s)", (sid, pid))
        text = fieldcrypt.open_(S, COLUMN, pid, base64.b64decode(r.pop("summary_enc")))
        return r | {"text": text}
