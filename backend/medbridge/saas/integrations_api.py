"""M6 integration routes. Every route reads through the caller's RLS context (mb_app + SET LOCAL),
uses the adapter the environment selects (medbridge.saas.integrations) and fails closed with 503
``adapter_unavailable`` when no adapter may run here (L5).

    GET  /api/v2/integrations                      what each integration runs on here (names only)
    GET  /api/v2/me/notifications                  my in-app notices and emails kept in the outbox
    POST /api/v2/me/notifications/{id}/read        mark one as read
    GET  /api/v2/appointments/{id}/calendar.ics    calendar file for an appointment I may see
    GET  /api/v2/prescriptions/{id}/pdf            server-side PDF of a signed prescription I may see
    GET  /api/v2/patients/{id}/fhir                FHIR R4 Bundle of my own record (patient-initiated)
    POST /api/v2/fhir/import-check                 checks a FHIR R4 Bundle; writes nothing
    GET  /api/v2/health-info?q=                    MedlinePlus health topics
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime

from fastapi import Depends, FastAPI, Query, Request
from fastapi.responses import Response

from . import fieldcrypt, integrations, providers
from .adapters import AdapterConfigError, AdapterRefused
from .app import Ctx, Problem, _uuid
from .db import tx
from .integrations import ai as ai_cfg
from .integrations.calendar import CalendarEvent
from .integrations.fhir import FHIR_JSON, ExportRecords
from .integrations.pdf import PdfDoc
from .settings import SaasSettings

MAX_IMPORT_BYTES = 1_000_000


def _no_fresh_check(c, action: str) -> None:
    """Fail closed when no step-up check was wired in: the sensitive action is refused."""
    from .auth import AuthError

    raise AuthError("step_up_required", 403, "Please confirm it is you again first.")


@dataclass(frozen=True)
class Helpers:
    s: SaasSettings
    context: Callable
    require_mfa: Callable
    audit: Callable
    patient_or_404: Callable
    fresh: Callable = _no_fresh_check  # M10 step-up (app.fresh_identity): exporting the whole record needs a fresh identity check (default refuses: fail closed)


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the integration routes
    S = h.s
    ctx_dep = Depends(h.context)
    try:
        ai_cfg.validate_startup(S.env)  # fail closed at start-up: Gemini, Groq outside dev/demo, simulation outside demo/test
    except AdapterConfigError as e:
        raise RuntimeError(f"AI provider configuration refused: {e}") from e
    try:
        providers.validate_startup(S.env)  # F0 registry v2: unknown, stub, mock in prod, changed prod default
    except AdapterConfigError as e:
        raise RuntimeError(f"Provider configuration refused: {e}") from e
    _cache: dict[str, object] = {}

    def adapter(kind: str):
        if kind not in _cache:
            try:
                _cache[kind] = integrations.make(kind, S.env)
            except AdapterConfigError as e:
                raise Problem(503, "adapter_unavailable", f"{integrations.KINDS[kind].purpose.capitalize()} is not set up on this server.") from e
        return _cache[kind]

    app.state.integration_adapter = adapter

    @app.get("/api/v2/integrations")
    def integration_status(c: Ctx = ctx_dep):
        h.require_mfa(c)
        return {"env": S.env, "integrations": integrations.status(S.env), "ai": ai_cfg.describe(S.env), "providers": providers.status(S.env)}

    # ---------------- notifications (outbox) ----------------
    @app.get("/api/v2/me/notifications")
    def my_notifications(c: Ctx = ctx_dep, limit: int = Query(default=50, ge=1, le=200)):
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT pt_reminders_fire() AS n")  # M9 restore: due in-app medicine reminders first
            cur.execute(
                "SELECT id, channel, template, subject, body, status, created_at, read_at FROM notification_outbox ORDER BY created_at DESC, id LIMIT %s",
                (limit,),
            )
            items = cur.fetchall()
            return {"items": items, "unread": sum(1 for i in items if i["status"] != "read")}

    @app.post("/api/v2/me/notifications/{nid}/read")
    def mark_read(nid: str, c: Ctx = ctx_dep):
        nid = _uuid(nid)
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT ntf_mark_read(%s) AS ok", (nid,))
            if not cur.fetchone()["ok"]:
                raise Problem(404, "not_found")
            return {"ok": True}

    # ---------------- calendar (.ics) ----------------
    @app.get("/api/v2/appointments/{aid}/calendar.ics")
    def appointment_ics(aid: str, c: Ctx = ctx_dep):
        aid = _uuid(aid)
        h.require_mfa(c)
        cal = adapter("calendar")
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT int_appointment_calendar(%s) AS a", (aid,))
            a = cur.fetchone()["a"]
            if not a:
                h.audit(cur, c, "appointment.calendar", "appointment", aid, None, outcome="denied")
                raise Problem(404, "not_found")
            if a["status"] not in ("pending_payment", "confirmed", "checked_in", "in_progress"):
                raise Problem(409, "not_upcoming", "This appointment is not upcoming, so there is nothing to add to a calendar.")
            where = "Video consultation in the MedBridge app" if a["mode"] in ("video", "audio", "text") else ", ".join(x for x in (a["clinic_name"], a["clinic_city"]) if x)
            ev = CalendarEvent(
                uid=f"{aid}@medbridge.rsprsai.com",
                start=datetime.fromisoformat(a["starts_at"]),
                end=datetime.fromisoformat(a["ends_at"]),
                summary="MedBridge appointment",
                location=where,
                description="Open MedBridge for the details of this appointment.",
            )
            try:
                body = cal.event_ics(ev)
            except AdapterRefused as e:
                raise Problem(409, "calendar_refused", str(e)) from e
            h.audit(cur, c, "appointment.calendar", "appointment", aid, str(a["patient_id"]), details={"adapter": cal.name})
        return Response(
            body, media_type="text/calendar; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="medbridge-{aid[:8]}.ics"', "Cache-Control": "no-store"}
        )

    # ---------------- prescription PDF ----------------
    @app.get("/api/v2/prescriptions/{rid}/pdf")
    def rx_pdf(rid: str, c: Ctx = ctx_dep):
        from .clinical import ITEM_SQL, RX_SQL, _rx, rx_label

        rid = _uuid(rid)
        h.require_mfa(c)
        pdf = adapter("pdf")
        with tx("mb_app", c.db()) as cur:
            cur.execute(RX_SQL + " WHERE r.id = %s", (rid,))
            r = cur.fetchone()
            if not r:
                h.audit(cur, c, "rx.pdf", "prescription", rid, None, outcome="denied")
                raise Problem(404, "not_found")
            _rx(r, S)
            if r["status"] not in ("signed", "issued", "revoked"):
                raise Problem(409, "not_signed", "Only a signed prescription has a PDF.")
            cur.execute(ITEM_SQL, ([r["id"]],))
            items = cur.fetchall()
            cur.execute("SELECT display_name_enc FROM patients WHERE id = %s", (r["patient_id"],))
            prow = cur.fetchone()
            pname = fieldcrypt.open_lenient(S, "patients.display_name_enc", str(r["patient_id"]), prow["display_name_enc"], "patient")[0] if prow else ""
            lines: list[tuple[str, str]] = [
                ("body", f"Doctor: {r['doctor_name']} ({r['council']} {r['registration_number']})"),
                ("body", f"Patient: {pname or 'shown in the MedBridge app'}"),
                ("body", f"Signed: {r['signed_at'].astimezone(UTC).strftime('%d %b %Y %H:%M UTC') if r['signed_at'] else '-'}"),
                ("h2", "Diagnosis"),
                ("body", r.get("diagnosis") or "-"),
                ("h2", "Medicines"),
            ]
            for i, it in enumerate(items, 1):
                med = " ".join(x for x in (it["name_as_written"], it["strength"]) if x)
                how = ", ".join(x for x in (it["dose_text"], it["frequency_text"], f"for {it['duration_days']} days" if it["duration_days"] else None) if x)
                lines.append(("body", f"{i}. {med}: {how}"))
                if it["instructions"]:
                    lines.append(("small", f"   {it['instructions']}"))
            lines += [("h2", "Advice"), ("body", r.get("advice") or "-"), ("small", rx_label(r))]
            if r["is_simulated"]:
                mark = "DEMO ONLY - SIMULATED"
            elif r["status"] == "revoked":
                mark = "REVOKED"
            else:
                mark = "" if S.env == "prod" else "DEMO - NOT VALID"
            try:
                body = pdf.render(PdfDoc(title="Prescription", lines=lines, watermark=mark, footer=f"MedBridge prescription {str(rid)[:8]}"))
            except AdapterRefused as e:
                raise Problem(409, "pdf_refused", str(e)) from e
            sha = hashlib.sha256(body).hexdigest()
            h.audit(
                cur, c, "rx.pdf", "prescription", rid, str(r["patient_id"]), details={"adapter": pdf.name, "sha256": sha, "bytes": len(body), "simulated": bool(r["is_simulated"])}
            )
        return Response(
            body,
            media_type="application/pdf",
            headers={"Content-Disposition": f'attachment; filename="prescription-{str(rid)[:8]}.pdf"', "Cache-Control": "no-store", "X-MB-SHA256": sha},
        )

    # ---------------- FHIR ----------------
    @app.get("/api/v2/patients/{pid}/fhir")
    def fhir_export(pid: str, c: Ctx = ctx_dep):
        from .clinical import ITEM_SQL, NOTE_SQL, PROBLEM_SQL, RX_SQL, VITAL_SQL, _note, _rx

        pid = _uuid(pid)
        h.require_mfa(c)
        h.fresh(c, "fhir.export")  # M10 step-up: export
        fx = adapter("fhir")
        with tx("mb_app", c.db()) as cur:
            h.patient_or_404(cur, c, pid)
            cur.execute("SELECT is_owner(%s) AS own", (pid,))
            if not cur.fetchone()["own"]:
                h.audit(cur, c, "fhir.export", "patient", pid, pid, outcome="denied")
                raise Problem(403, "no_access", "Only the patient (or their guardian) can export the whole record.")
            cur.execute("SELECT id, display_name_enc, dob, sex, language::text AS language, is_synthetic FROM patients WHERE id = %s", (pid,))
            p = cur.fetchone()
            p["name"] = fieldcrypt.open_lenient(S, "patients.display_name_enc", pid, p.pop("display_name_enc"), "patient")[0]
            cur.execute("SELECT id, purpose::text AS purpose, given_at, expires_at, withdrawn_at FROM consents WHERE patient_id = %s ORDER BY given_at", (pid,))
            consents = cur.fetchall()
            cur.execute("SELECT id, report_date, lab_name FROM reports WHERE patient_id = %s ORDER BY report_date", (pid,))
            reports = cur.fetchall()
            for rep in reports:
                cur.execute(
                    "SELECT id, name, value, value_text, comparator, unit, ref_low, ref_high, ref_text, unreadable, flag, provenance::text AS provenance FROM report_values WHERE report_id = %s ORDER BY created_at, id",
                    (rep["id"],),
                )
                rep["values"] = cur.fetchall()
            cur.execute(RX_SQL + " WHERE r.patient_id = %s ORDER BY r.created_at", (pid,))
            rxs = [_rx(x, S) for x in cur.fetchall()]
            if rxs:
                cur.execute(ITEM_SQL, ([x["id"] for x in rxs],))
                items = cur.fetchall()
                for x in rxs:
                    x["items"] = [i for i in items if i["prescription_id"] == x["id"]]
            cur.execute(PROBLEM_SQL, (pid,))
            problems = cur.fetchall()
            cur.execute(VITAL_SQL, (pid,))
            vitals = cur.fetchall()
            cur.execute(
                "SELECT id, name_as_written, strength, schedule_text, times_local::text[] AS times_local, start_on, end_on, notes, source, provenance::text AS provenance, created_at"
                " FROM patient_medications WHERE patient_id = %s ORDER BY created_at, id",
                (pid,),
            )
            medicines = cur.fetchall()
            cur.execute("SELECT pt_appointments(%s) AS a", (pid,))  # the same rules as the Visits screen (slots live in the clinic's tenant)
            appointments = sorted(cur.fetchone()["a"] or [], key=lambda a: str(a.get("starts_at") or ""))
            cur.execute("SELECT id, kind, title, due_on, status, created_at FROM care_plan_items WHERE patient_id = %s ORDER BY due_on NULLS LAST, created_at", (pid,))
            care_plan = cur.fetchall()
            cur.execute(NOTE_SQL + " WHERE n.patient_id = %s AND n.status IN ('signed','amended') ORDER BY n.signed_at", (pid,))
            notes = [_note(x, S) for x in cur.fetchall()]
            bundle = fx.export(
                ExportRecords(
                    patient=p,
                    consents=consents,
                    reports=reports,
                    prescriptions=rxs,
                    problems=problems,
                    vitals=vitals,
                    medicines=medicines,
                    appointments=appointments,
                    care_plan=care_plan,
                    notes=notes,
                ),
                generated_at=datetime.now(UTC).isoformat(timespec="seconds"),
            )
            counts: dict[str, int] = {}
            for e in bundle.get("entry", []):
                t = e["resource"]["resourceType"]
                counts[t] = counts.get(t, 0) + 1
            h.audit(cur, c, "fhir.export", "patient", pid, pid, details={"adapter": fx.name, "counts": counts, "excluded": bundle.get("total_excluded")})
        return Response(json.dumps(bundle, default=str, ensure_ascii=False), media_type=FHIR_JSON, headers={"Cache-Control": "no-store"})

    @app.post("/api/v2/fhir/import-check")
    async def fhir_import_check(request: Request, c: Ctx = ctx_dep):
        h.require_mfa(c)
        fx = adapter("fhir")
        raw = await request.body()
        if len(raw) > MAX_IMPORT_BYTES:
            raise Problem(413, "too_large", "A Bundle can be at most 1 MB here.")
        try:
            bundle = json.loads(raw or b"null")
        except (json.JSONDecodeError, UnicodeDecodeError) as e:
            raise Problem(422, "not_json", "The body is not JSON.") from e
        try:
            res = fx.import_check(bundle)
        except AdapterRefused as e:
            return Response(json.dumps({"ok": False, "reason": str(e), "writes": 0}), status_code=422, media_type="application/json")
        with tx("mb_app", c.db()) as cur:
            h.audit(cur, c, "fhir.import_check", "fhir_bundle", None, details={"adapter": fx.name, "counts": res["counts"]})
        return res

    # ---------------- health information ----------------
    @app.get("/api/v2/health-info")
    def health_info(
        c: Ctx = ctx_dep, q: str = Query(min_length=2, max_length=80), lang: str = Query(default="en", pattern="^(en|te|hi|es)$"), limit: int = Query(default=5, ge=1, le=10)
    ):
        hi = adapter("health_info")
        try:
            return hi.search(q, lang=lang, limit=limit)
        except AdapterRefused as e:
            reason = str(e)
            if reason == "query_not_allowed":
                raise Problem(422, "query_not_allowed", "Search with words only (letters, spaces and hyphens), no numbers or personal details.") from e
            raise Problem(503, "health_info_unavailable", "Health information is not available right now.") from e
