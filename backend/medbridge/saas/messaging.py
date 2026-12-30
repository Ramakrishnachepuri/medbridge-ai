"""Message a Doctor (Track B; flag SAAS_FLAG_MESSAGING, off by default; migration 0062). Synthetic data only outside
production. Every messaging route answers 404 while the flag is off.

    GET    /api/v2/messaging/doctors                 verified doctors who take messages (?specialty=&language=)
    POST   /api/v2/threads                           open (or reuse) the conversation of a person with one doctor
    GET    /api/v2/threads?patient_id=               the person's conversations; without patient_id, a doctor's
                                                     inbox in this clinic with unread counts and their settings
    GET    /api/v2/threads/{id}                      one conversation: messages, shared files, the person's basic
                                                     profile (doctor) or the visits with this doctor (person)
    POST   /api/v2/threads/{id}/messages             send (Idempotency-Key); files from the library can be shared
                                                     with the doctor (owner, consent, confirm it is you)
    POST   /api/v2/threads/{id}/read                 mark the conversation read for the caller's side
    POST   /api/v2/threads/{id}/report               report, optionally block (either side)
    PATCH  /api/v2/doctor/messaging-settings         the doctor takes messages or not, and their usual reply time
    POST   /api/v2/patient/appointments/{aid}/reschedule   (patient.py; not behind this flag: booking)

Rules (the database functions msg_* hold the access rules and write the audit rows):
* message text is plain text, at most 2,000 characters, sealed with the field key (messages.body_enc, bound to
  "<patient id>/<thread id>") before the database sees it; it is never logged, never put in an audit row, never sent
  to any AI and never put in a notice or an email;
* the person's text is checked by the red-flag rules first: a hit answers 409 emergency_check with the emergency
  numbers and words, and the person can still send (emergency_ack);
* notices: in-app for the other side, and (SAAS_FLAG_MESSAGING_EMAIL) one email copy with fixed neutral words, at
  most one per conversation and side an hour, delivered through the F0 email adapter when it is configured;
* paid messaging hook: ``entitlement`` decides the price and whether the person may start a conversation. In the pilot
  the price is 0 and it never blocks; SAAS_MESSAGING_PRICE_CENTS other than 0 needs paid activation (start-up
  refuses it);
* doctor replies are labelled "Doctor reply" in the apps; AI never writes in a thread.
"""

from __future__ import annotations

import base64
import json
import logging
import re
import unicodedata
import uuid
from collections.abc import Callable
from dataclasses import dataclass

import psycopg
from fastapi import BackgroundTasks, Depends, FastAPI, Header
from pydantic import BaseModel, Field

from . import emergency, fieldcrypt, replay
from .auth import PLATFORM_TENANT
from .db import tx
from .flags import Flags
from .mailer import EmailUnavailable, render
from .settings import SaasSettings

_log = logging.getLogger("medbridge.saas.messaging")

MAX_CHARS = 2000
REASONS = ("abuse", "spam", "not_medical", "other")
CODES = {
    "not_found": (404, "not_found"),
    "forbidden": (403, "forbidden"),
    "rate_limited": (429, "rate_limited"),
    "blocked": (409, "conversation_blocked"),
    "refused": (409, "refused"),
}
# In-app notice words (fixed; never a name, a medicine, a value or message text)
IN_APP = {
    "en": ("New message", "You have a new message on MedBridge."),
    "te": ("కొత్త సందేశం", "మీకు MedBridge లో కొత్త సందేశం వచ్చింది."),
    "hi": ("नया संदेश", "आपके लिए MedBridge पर एक नया संदेश है।"),
}
EMAIL_TEMPLATES = {"en": "message_new", "te": "message_new_te", "hi": "message_new_hi"}
_CTRL = re.compile(r"[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]")


def clean_text(raw: str) -> str:
    """Plain text only: Unicode NFC, no control or direction-override characters (prompt-injection and spoofing
    safe rendering), Windows line ends folded, at most 3 blank lines in a row. Markup stays as typed text."""
    t = unicodedata.normalize("NFC", raw or "").replace("\r\n", "\n").replace("\r", "\n")
    t = _CTRL.sub("", t)
    t = re.sub(r"\n{4,}", "\n\n\n", t)
    return t.strip()


@dataclass(frozen=True)
class Entitlement:
    """The paid-messaging hook. Pilot: free and never blocking (D41)."""

    price_cents: int = 0
    allowed: bool = True
    reason: str = "pilot_free"


def entitlement(flags: Flags, pid: str) -> Entitlement:  # noqa: ARG001 - pid is for the paid plans (P5.C)
    if flags.messaging_price_cents == 0:
        return Entitlement()
    # Unreachable while start-up refuses a price (check_startup); kept so P5.C replaces only this function.
    return Entitlement(price_cents=flags.messaging_price_cents, allowed=True, reason="paid")


def check_startup(flags: Flags) -> None:
    if flags.messaging_price_cents != 0:
        raise RuntimeError("Provider configuration refused: paid messaging (SAAS_MESSAGING_PRICE_CENTS) needs paid activation; the pilot is free (D41)")


def notice_words(flags: Flags, env: str, base: str, side_to: str) -> dict:
    """Fixed words for the in-app notice and the email copy, per language. The email link opens the app (no ids)."""
    link = f"{base or 'https://medbridge.invalid'}/{'doctor' if side_to == 'doctor' else 'patient'}.html"
    mail: dict = {"on": bool(flags.messaging_email), "synthetic_only": env != "prod"}
    for lang, tpl in EMAIL_TEMPLATES.items():
        s, b = render(tpl, {"link": link})
        mail[lang] = [s, b]
    return {"in_app": {k: list(v) for k, v in IN_APP.items()}, "email": mail, "link": link}


class ThreadIn(BaseModel):
    patient_id: str = Field(max_length=40)
    doctor_id: str = Field(max_length=40)


class MessageIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_CHARS * 2)
    document_ids: list[str] = Field(default_factory=list, max_length=10)
    share_days: int = Field(default=30, ge=1, le=30)
    consent: bool = False
    emergency_ack: bool = False
    language: str = Field(default="en", max_length=2)


class ReportIn(BaseModel):
    reason: str = Field(max_length=20)
    block: bool = False


class SettingsIn(BaseModel):
    accepts_messages: bool | None = None
    reply_days: int | None = Field(default=None, ge=1, le=14)
    clear_reply_days: bool = False


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    context: Callable
    audit: Callable
    require_mfa: Callable
    fresh: Callable
    mailer: object | None = None
    env_for: Callable | None = None  # booking environment of an account (verification sessions)


def _uid(v: str, what: str = "conversation") -> str:
    from .app import Problem

    try:
        return str(uuid.UUID(str(v)))
    except (ValueError, TypeError) as e:
        raise Problem(404, "not_found", f"That {what} was not found.") from e


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the messaging routes
    from .app import Ctx, Problem

    S, F = h.s, h.flags
    if F.messaging:
        check_startup(F)

    def when(deco):
        return deco if F.messaging else (lambda fn: fn)

    def any_wall(c: Ctx = Depends(h.context)) -> Ctx:
        h.require_mfa(c)
        return c

    def patient_wall(c: Ctx = Depends(h.context)) -> Ctx:
        if c.tenant_id != PLATFORM_TENANT or not {"patient", "family_member"} & set(c.roles):
            raise Problem(403, "no_workspace_access", "You have no access to this workspace.")
        return c

    def doctor_wall(c: Ctx = Depends(h.context)) -> Ctx:
        h.require_mfa(c)
        if "doctor" not in c.roles:
            raise Problem(403, "forbidden", "Doctors only.")
        return c

    aw, pw, dw = Depends(any_wall), Depends(patient_wall), Depends(doctor_wall)

    def env_of(c: Ctx) -> str:
        return h.env_for(c.p.email) if h.env_for else S.env

    def limits() -> dict:
        return {"patient_per_day": F.messaging_per_day, "doctor_per_day": F.messaging_doctor_per_day, "threads_per_day": F.messaging_threads_per_day}

    def run(cur, c: Ctx, action: str, sql: str, params: tuple, entity: str = "message_thread", eid: str | None = None, pid: str | None = None):
        try:
            with cur.connection.transaction():
                cur.execute(f"SELECT {sql} AS r", params)
                return cur.fetchone()["r"]
        except psycopg.errors.RaiseException as e:
            msg = str(e.diag.message_primary or "refused")
            head, _, rest = msg.partition(": ")
            st, code = CODES.get(head, (409, "refused"))
            text = (rest[:1].upper() + rest[1:] + ("" if rest.endswith(".") else ".")) if rest else "That did not work."
            h.audit(cur, c, action, entity, eid, pid, outcome="denied", details={"reason": code, "status": st})
            raise Problem(st, code, text) from e
        except psycopg.errors.InsufficientPrivilege as e:
            h.audit(cur, c, action, entity, eid, pid, outcome="denied", details={"reason": "privilege"})
            raise Problem(403, "forbidden", "You do not have access to this.") from e
        except (psycopg.errors.DataError, psycopg.errors.IntegrityError) as e:
            h.audit(cur, c, action, entity, eid, pid, outcome="denied", details={"reason": "invalid"})
            raise Problem(409, "invalid", "That change is not allowed.") from e

    def opened(column: str, binding: str, b64: str | None) -> str:
        if not b64:
            return ""
        try:
            return fieldcrypt.open_(S, column, binding, base64.b64decode(b64))
        except Exception:  # noqa: BLE001 - unreadable text is shown as empty, never half-read, never logged
            return ""

    def thread_out(t: dict) -> dict:
        out = dict(t)
        person = out.get("person")
        if isinstance(person, dict):
            pid = person["patient_id"]
            out["person"] = {k: v for k, v in person.items() if k != "name_enc"} | {"name": opened("patients.display_name_enc", pid, person.get("name_enc"))}
        if "messages" in out:
            b = f"{t['patient_id']}/{t['id']}"
            out["messages"] = [
                {k: v for k, v in m.items() if k != "body_enc"}
                | {"text": opened("messages.body_enc", b, m.get("body_enc")), "label": "doctor_reply" if m["sender_role"] == "doctor" else m["sender_role"]}
                for m in out["messages"]
            ]
        if "documents" in out:
            out["documents"] = [
                {k: v for k, v in d.items() if k != "title_enc"} | {"title": opened("documents.title_enc", f"{t['patient_id']}/{d['id']}", d.get("title_enc"))}
                for d in out["documents"]
            ]
        return out

    # ---------------- doctors who take messages ----------------
    @when(app.get("/api/v2/messaging/doctors"))
    def doctors(c: Ctx = pw, specialty: str = "", language: str = ""):
        with tx("mb_app", c.db()) as cur:
            items = run(cur, c, "messaging.doctors", "mb.msg_doctors(%s, %s, %s)", (env_of(c), specialty[:60] or None, language[:2] or None), "doctor")
        e = entitlement(F, "")
        return {"items": items, "price_cents": e.price_cents, "free": e.price_cents == 0, "synthetic_only": S.env != "prod"}

    # ---------------- conversations ----------------
    @when(app.post("/api/v2/threads", status_code=201))
    def open_thread(body: ThreadIn, c: Ctx = pw):
        pid, did = _uid(body.patient_id, "person"), _uid(body.doctor_id, "doctor")
        e = entitlement(F, pid)
        if not e.allowed:  # never in the pilot
            raise Problem(402, "messaging_not_included", "Messaging a doctor is not part of your plan.")
        with tx("mb_app", c.db()) as cur:
            return run(
                cur, c, "messaging.thread.open", "mb.msg_thread_open(%s, %s, %s, %s, %s::jsonb)", (pid, did, env_of(c), e.price_cents, json.dumps(limits())), "patient", pid, pid
            )

    @when(app.get("/api/v2/threads"))
    def threads(c: Ctx = aw, patient_id: str = ""):
        if patient_id:
            if c.tenant_id != PLATFORM_TENANT:
                raise Problem(403, "no_workspace_access", "You have no access to this workspace.")
            pid = _uid(patient_id, "person")
            with tx("mb_app", c.db()) as cur:
                items = run(cur, c, "messaging.thread.list", "mb.msg_threads(%s)", (pid,), "patient", pid, pid)
            return {"items": [thread_out(t) for t in items], "unread": sum(int(t["unread"]) for t in items)}
        if "doctor" not in c.roles:
            raise Problem(403, "forbidden", "Doctors only.")
        with tx("mb_app", c.db()) as cur:
            items = run(cur, c, "messaging.inbox.list", "mb.msg_threads(NULL)", (), "doctor")
            settings = run(cur, c, "messaging.settings.read", "mb.msg_settings_get()", (), "doctor")
        return {"items": [thread_out(t) for t in items], "unread": sum(int(t["unread"]) for t in items), "settings": settings}

    @when(app.get("/api/v2/threads/{tid}"))
    def thread(tid: str, c: Ctx = aw):
        tid = _uid(tid)
        with tx("mb_app", c.db()) as cur:
            out = thread_out(run(cur, c, "messaging.thread.read", "mb.msg_thread_get(%s)", (tid,), "message_thread", tid))
        if not h.flags.records_library:
            # files are shared from the P5.L library; while it is off the web app must not ask for it (a 404 there is
            # a console error), so the conversation offers no sharing
            out["can_share"] = False
        return out

    def thread_meta(c: Ctx, tid: str) -> dict:
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "messaging.message.send", "mb.msg_thread_side(%s)", (tid,), "message_thread", tid)

    def emergency_check(c: Ctx, text: str, lang: str, tid: str) -> None:
        from ..safety import check as safety_check

        r = safety_check(text)
        if not r.emergency:
            return
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT pt_profiles() AS p")
            profs = cur.fetchone()["p"] or []
            mine = next((x for x in profs if not x.get("guardian")), profs[0] if profs else None)
            country = emergency.country_for(mine["in_india"] if mine else None)
            h.audit(cur, c, "messaging.emergency_shown", "message_thread", tid, None, details={"reason": r.emergency_reason})
        p = Problem(409, "emergency_check", emergency.emergency_text(country, lang))
        p.extra = {"numbers": emergency.numbers(country), "country": country, "can_send": True}  # type: ignore[attr-defined]
        raise p

    @when(app.post("/api/v2/threads/{tid}/messages", status_code=201))
    def send(tid: str, body: MessageIn, background: BackgroundTasks, c: Ctx = aw, idempotency_key: str = Header(default="")):
        tid = _uid(tid)
        text = clean_text(body.text)
        if not text:
            raise Problem(422, "empty_message", "Please write a message.")
        if len(text) > MAX_CHARS:
            raise Problem(422, "message_too_long", f"Please keep a message under {MAX_CHARS} characters.")
        lang = body.language if body.language in ("en", "te", "hi") else "en"
        meta = thread_meta(c, tid)
        pid, side = meta["patient_id"], meta["side"]
        docs = sorted({_uid(x, "file") for x in body.document_ids})
        if docs:
            if not h.flags.records_library:
                raise Problem(409, "sharing_off", "Sharing files is not available yet.")
            if not body.consent:
                raise Problem(403, "consent_required", "Please read and accept the sharing notice first.")
            h.fresh(c, "messaging.share")  # sharing medical files: confirm it is you
        if side != "doctor" and not body.emergency_ack:
            emergency_check(c, text, lang, tid)
        key = replay.key_of(c.p.user_id, f"messaging.send:{tid}", {"text": text, "docs": docs, "days": body.share_days}, idempotency_key, body_dedupe=False)
        words = notice_words(F, S.env, F.app_base_url, "patient" if side == "doctor" else "doctor")
        sealed = fieldcrypt.seal(S, "messages.body_enc", f"{pid}/{tid}", text)

        def go() -> dict:
            with tx("mb_app", c.db()) as cur:
                r = run(
                    cur,
                    c,
                    "messaging.message.send",
                    "mb.msg_send(%s, %s, %s::uuid[], %s, %s, %s::jsonb, %s::jsonb)",
                    (tid, sealed, docs or None, body.share_days, lang, json.dumps(limits()), json.dumps({"in_app": words["in_app"], "email": words["email"]})),
                    "message_thread",
                    tid,
                    pid,
                )
            mail = r.pop("email", None)
            if mail and h.mailer is not None and getattr(h.mailer, "enabled", False):
                background.add_task(deliver, mail, words["link"], c)
            r["text"] = text
            r["label"] = "doctor_reply" if r["sender_role"] == "doctor" else r["sender_role"]
            r["email_queued"] = bool(mail)
            return r

        return replay.once(key, go)

    def deliver(mail: dict, link: str, c: Ctx) -> str:
        """The email copy through the F0 email adapter (Mailer: budgets, synthetic-only outside prod). Fixed words."""
        status = "sent"
        try:
            h.mailer.send(mail["to"], EMAIL_TEMPLATES.get(mail["lang"], "message_new"), {"link": link}, "notice")  # type: ignore[union-attr]
        except EmailUnavailable as e:
            status = "email_busy" if e.code == "email_busy" else "not_sent"
        except Exception as e:  # noqa: BLE001
            _log.warning("message email send failed: %s", e.__class__.__name__)  # never the address
            status = "not_sent"
        try:
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, "messaging.email", "notification", mail["outbox_id"], None, outcome="success" if status == "sent" else "error", details={"status": status})
        except Exception as e:  # noqa: BLE001
            _log.warning("message email audit failed: %s", e.__class__.__name__)
        return status

    @when(app.post("/api/v2/threads/{tid}/read"))
    def mark_read(tid: str, c: Ctx = aw):
        tid = _uid(tid)
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "messaging.thread.mark_read", "mb.msg_mark_read(%s)", (tid,), "message_thread", tid)

    @when(app.post("/api/v2/threads/{tid}/report"))
    def report(tid: str, body: ReportIn, c: Ctx = aw):
        tid = _uid(tid)
        if body.reason not in REASONS:
            raise Problem(422, "invalid", "Please choose a reason.")
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "messaging.thread.report", "mb.msg_report(%s, %s, %s)", (tid, body.reason, body.block), "message_thread", tid)

    # ---------------- the doctor's setting ----------------
    @when(app.patch("/api/v2/doctor/messaging-settings"))
    def settings(body: SettingsIn, c: Ctx = dw):
        p: dict = {}
        if body.accepts_messages is not None:
            p["accepts_messages"] = body.accepts_messages
        if body.reply_days is not None:
            p["reply_days"] = body.reply_days
        elif body.clear_reply_days:
            p["reply_days"] = None
        with tx("mb_app", c.db()) as cur:
            return run(cur, c, "messaging.settings.update", "mb.msg_settings_set(%s::jsonb)", (json.dumps(p),), "doctor")
