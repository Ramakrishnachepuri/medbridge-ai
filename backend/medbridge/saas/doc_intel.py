"""wire-docs: document intelligence on stored records (D40: the P5.1, P5.4, P5.Q and P5.5 modules wired into live routes
at integration). Synthetic data only outside production; every route is behind a flag that is off by default and
pinned off in render.production.yaml.

SAAS_FLAG_DOCUMENT_ANALYSIS (and SAAS_FLAG_RECORDS_LIBRARY, where the files are kept):

    POST /api/v2/documents/{id}/analyses        read one stored record: its type found automatically from its own words
                                                (1.20, open profile list, 1.13), whether it is a written report or a
                                                picture that is never interpreted (1.14), every value with the page and
                                                line it was read from (4.3), the parts that could not be read (3.3),
                                                abbreviations explained and a note that charts are never interpreted
                                                (1.19), a comparison with the person's earlier stored results (4.6) and
                                                the 14 answers (synthetic accounts; drafts awaiting clinician review).
                                                A prescription or a medicine photo goes to the medicine read (1.11).
                                                Body: the pages as read on the device (the OCR slot's default adapter,
                                                tesseract_device, runs on the phone) and the lines the reader was unsure
                                                of; with no pages the server reads the file through the OCR slot when its
                                                adapter can (pdf_text), and answers read_on_device or reader_off when it
                                                cannot (a paid adapter stays a disabled stub). Idempotency-Key.
    GET  /api/v2/analyses/{id}?lang=en|te|hi    one stored analysis (sealed result opened for the reader; audited)
    POST /api/v2/analyses/{id}/confirm          the person checked the values against the paper

SAAS_FLAG_MEDICINE_READS (and the records library):

    POST /api/v2/documents/{id}/medicine-reads  read the medicines on a prescription (printed or handwritten) or a medicine
                                                photo (strip, box, label); unclear names and doses are never guessed and
                                                lines the reader was unsure of are marked for checking (3.3, 3.4)
    GET  /api/v2/medicine-reads/{id}            one medicine read, with the link to its original document (3.8)
    POST /api/v2/medicine-reads/{id}/confirm    add the ticked and checked items to My medicines, with reminders (3.9)

Either flag:

    GET  /api/v2/documents/{id}/reads           the stored analyses and medicine reads of one record, newest first (11.2)

Rules: the access checks and audit rows are the database's (doc_analysis_*, pt_medicine_from_read, rec_doc_get,
pt_records). Credits (7.3, SAAS_FLAG_CREDITS) go through the P5.C hooks (``app.state.paid_actions``): charged once per
Idempotency-Key, refunded automatically on a failure or when nothing could be read, and never charged (and never
refused) when the reading shows an emergency. Per-feature limits per person and hour (10.8) through the F0 RateLimiter
(SAAS_ANALYSIS_PER_HOUR, SAAS_MEDICINE_READS_PER_HOUR). No text, value or medicine name is ever logged or put in an
audit row. Rules only: no model, nothing leaves the server.
"""

from __future__ import annotations

import os
from collections.abc import Callable
from dataclasses import dataclass

import psycopg
from fastapi import Depends, FastAPI, Header
from pydantic import BaseModel, Field

from ..medical import docintel
from ..medical import medicine_info as mi
from ..medical import medicines as meds
from ..medical.doctype import detect
from ..medical.history import history_match
from ..medical.pipeline import analyze_report
from ..medical.terms import term_base
from . import analysis_history, doc_analyses, medicine_reads, providers, replay
from .auth import PLATFORM_TENANT
from .clinical_gate import approved_on
from .db import tx
from .flags import Flags
from .providers import blob_store
from .providers.base import NotActivated, ProviderError, RunsOnDevice
from .settings import SaasSettings

MAX_PAGES = 50
MAX_PAGE_CHARS = 20_000
LANGS = ("en", "te", "hi")
LOW_CONFIDENCE = 0.6
CODES = {
    "not_found": (404, "not_found"),
    "forbidden": (403, "forbidden"),
    "refused": (409, "refused"),
    "already_finished": (409, "already_finished"),
}
# 1.19: shown with every report reading that has a chart or graph, and in the screen's notes. TE and HI need native review.
CHART_NOTE = {
    "en": "Charts and graphs are never interpreted. Only the printed numbers and the written conclusion are used.",
    "te": "చార్టులు, గ్రాఫ్‌లను ఎప్పుడూ వివరించము. ముద్రించిన సంఖ్యలు, రాసిన ముగింపు మాత్రమే వాడతాము.",
    "hi": "चार्ट और ग्राफ़ कभी नहीं पढ़े जाते। केवल छपे हुए अंक और लिखा हुआ निष्कर्ष उपयोग होते हैं।",
}
NOT_INTERPRETED = "not_a_written_report"


class ReadIn(BaseModel):
    pages: list[str] = Field(default_factory=list, max_length=MAX_PAGES)
    uncertain: list[str] = Field(default_factory=list, max_length=500)
    engine: str = Field(default="tesseract_device", max_length=40, pattern=r"^[a-z0-9_]{2,40}$")
    language: str = Field(default="en", max_length=8)
    handwritten: bool | None = None


class ConfirmIn(BaseModel):
    answers: list[dict] = Field(default_factory=list, max_length=60)


@dataclass
class Helpers:
    s: SaasSettings
    flags: Flags
    context: Callable
    audit: Callable


def _lang(v: str | None) -> str:
    v = (v or "en").strip().lower()[:2]
    return v if v in LANGS else "en"


def abbreviations(text: str, limit: int = 20) -> list[dict]:
    """Abbreviations and terms printed on the document, with their reviewed meaning in en, te and hi (1.19)."""
    tb = term_base()
    out, seen = [], set()
    for tid, surface in tb.find(text or ""):
        t = tb.get(tid)
        if t is None or tid in seen:
            continue
        is_abbrev = t.category == "abbreviation" or (len(surface) <= 6 and surface.upper() == surface)
        if not is_abbrev:
            continue
        seen.add(tid)
        mean = {"en": t.en.plain, **{lg: getattr(t, lg).plain for lg in ("te", "hi") if getattr(t, lg) is not None}}
        out.append({"surface": surface, "term": t.en.term, "meaning": mean, "review": t.review.status})
        if len(out) >= limit:
            break
    return out


def comparison(measurements: list[dict], previous: list[dict], unsure_names: list[str]) -> list[dict]:
    """4.6: a change is shown only between two values that were both read, for the same test and the same unit, and
    never for a value whose name does not read cleanly. Nothing is invented: no earlier value, no change."""
    out = []
    for m in measurements:
        if m.get("value") is None or m.get("name") in unsure_names:
            continue
        p = history_match(m, previous)
        if p is None:
            continue
        a, b = float(m["value"]), float(p["value"])
        out.append(
            {
                "name": m.get("name"),
                "unit": m.get("unit") or "",
                "now": m.get("value_text") or f"{a:g}",
                "before": p.get("value_text") or f"{b:g}",
                "before_date": p.get("date"),
                "change": "higher" if a > b else "lower" if a < b else "same",
                "source_page": m.get("source_page"),
                "source_line": m.get("source_line"),
            }
        )
    return out


def public_report(row: dict, lang: str, synthetic: bool, approved: dict | None = None) -> dict:
    """What the screen shows of a stored report analysis. Real accounts get the facts (type, values with their source,
    unclear parts, comparison, urgency) and not the explanations, which await clinician review."""
    res = row.get("result") or {}
    answers = (res.get("answers") or {}).get(lang) or (res.get("answers") or {}).get("en")
    out = {k: v for k, v in row.items() if k != "result"}
    out.update(
        kind="report",
        type=res.get("type"),
        measurements=res.get("measurements") or [],
        unclear=res.get("unclear") or [],
        uncertain_lines=res.get("uncertain_lines") or [],
        figures=res.get("figures") or [],
        chart_note=CHART_NOTE[lang],
        abbreviations=res.get("abbreviations") or [],
        comparison=res.get("comparison") or [],
        compared_with=res.get("compared_with", 0),
        numbers=res.get("numbers"),
        answers=answers if synthetic else None,
        answers_note=None if synthetic else "awaiting_clinician_review",
        review_status="draft_awaiting_clinician_review",
    )
    # WS6: the structured reading (spirometry, ECG, radiology, discharge, pathology, other) with its factual layer and
    # red-flag line for everyone, and the interpretive layer only for an area approved for this account (CA-1)
    di = res.get("docintel")
    if di:
        out["docintel"] = di
        out["docintel_explain"] = docintel.explain(di, lang, approved or {})
    return out


def register(app: FastAPI, h: Helpers) -> None:  # noqa: C901 - one place for the document intelligence routes
    from .app import Ctx, Problem, _uuid

    S, F = h.s, h.flags
    analysis_on = F.document_analysis and F.records_library
    reads_on = F.medicine_reads and F.records_library
    if not (analysis_on or reads_on):
        return  # both off: every route answers 404

    def wall(c: Ctx = Depends(h.context)) -> Ctx:
        if c.tenant_id != PLATFORM_TENANT or not {"patient", "family_member"} & set(c.roles):
            raise Problem(403, "no_workspace_access", "You have no access to this workspace.")
        return c

    pw = Depends(wall)

    def problem_of(e: psycopg.errors.RaiseException) -> Problem:
        msg = str(e.diag.message_primary or "refused")
        head, _, rest = msg.partition(": ")
        st, code = CODES.get(head, (409, "refused"))
        text = (rest[:1].upper() + rest[1:] + ("" if rest.endswith(".") else ".")) if rest else "That did not work."
        return Problem(st, code, text)

    def db(fn: Callable, *a, **k):
        try:
            return fn(*a, **k)
        except psycopg.errors.RaiseException as e:
            raise problem_of(e) from e
        except psycopg.errors.InsufficientPrivilege as e:
            raise Problem(403, "forbidden", "You do not have access to this.") from e
        except (psycopg.errors.DataError, psycopg.errors.IntegrityError) as e:
            raise Problem(409, "invalid", "That request is not allowed.") from e

    def synthetic_account(c: Ctx) -> bool:
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT is_synthetic FROM users WHERE id = %s", (c.p.user_id,))
            r = cur.fetchone()
            return bool(r and r["is_synthetic"])

    def tester_made_profile(c: Ctx, pid: str) -> bool:
        """Named testers (0071): True only inside the tester app (every request there has passed tester_access) for a
        profile marked tester_made (created while its owner or guardian was an open named tester: made-up data)."""
        if not getattr(app.state, "tester_mode", False):
            return False
        with tx("mb_app", c.db()) as cur:
            cur.execute("SELECT tester_made FROM patients WHERE id = %s", (pid,))
            r = cur.fetchone()
            return bool(r and r["tester_made"])

    def document(c: Ctx, did: str) -> dict:
        """The record's details through rec_doc_get (the library's own access check and audit row)."""

        def go():
            with tx("mb_app", c.db()) as cur:
                cur.execute("SELECT mb.rec_doc_get(%s) AS r", (did,))
                return cur.fetchone()["r"]

        d = db(go)
        if d.get("via") == "grant" or d.get("deleted_at") or d.get("scan_status") != "clean":
            raise Problem(404, "not_found", "That file was not found.")
        return d

    def limited(c: Ctx, feature: str, per_hour: int) -> None:
        """10.8: per-feature limit per person and hour (a refused hit is not counted)."""
        lim = providers.make("cache_rate_limit", S.env)
        if not lim.hit(f"{feature}:{c.p.user_id}", per_hour, 3600):
            with tx("mb_app", c.db()) as cur:
                h.audit(cur, c, f"{feature}.limit", "patient", None, outcome="denied", details={"reason": "rate_limited", "per_hour": per_hour})
            p = Problem(429, "rate_limited", "You have read many documents in the last hour. Please try again later. Emergency guidance never waits.")
            p.extra = {"per_hour": per_hour}  # type: ignore[attr-defined]
            raise p

    def pages_of(c: Ctx, did: str, body: ReadIn) -> tuple[list[str], set[str], str]:
        """The text to read: the pages the device read, or the OCR slot on the server when its adapter can."""
        pages = [p[:MAX_PAGE_CHARS] for p in body.pages if isinstance(p, str)]
        unsure = {u.strip()[:400] for u in body.uncertain if isinstance(u, str) and u.strip()}
        if any(p.strip() for p in pages):
            return pages, unsure, body.engine
        name = providers.resolve("ocr", S.env)
        reader = providers.make("ocr", S.env)

        def raw() -> tuple[bytes, str]:
            with tx("mb_app", c.db()) as cur:
                cur.execute("SELECT mb.rec_doc_open(%s, 'view') AS r", (did,))
                r = cur.fetchone()["r"]
                st = providers.make("document_storage", S.env, connect=lambda: _Null(cur))
                return st.get(r["blob_ref"], r["patient_id"]), r["mime"]

        try:
            data, _mime = db(raw)
        except (blob_store.BlobRefused, blob_store.BlobIntegrityError, ValueError) as e:
            raise Problem(409, "unreadable", "This file cannot be opened.") from e
        try:
            res = reader.read([data], langs=("en",), want="layout")
        except RunsOnDevice as e:
            p = Problem(409, "read_on_device", "Please read this file on your device first.")
            p.extra = {"adapter": name}  # type: ignore[attr-defined]
            raise p from e
        except NotActivated as e:
            raise Problem(409, "reader_off", "This reader is not turned on.") from e
        except ProviderError as e:
            raise Problem(409, "unreadable", "This file cannot be read here.") from e
        texts = [pg.text for pg in res.pages]
        if not any(t.strip() for t in texts):
            raise Problem(409, "read_on_device", "Please read this file on your device first.")
        unsure |= {ln.text.strip() for pg in res.pages for ln in pg.lines if ln.confidence < LOW_CONFIDENCE}
        unsure |= {u.strip() for u in res.uncertain if len(u.strip()) > 8}
        return texts, unsure, res.engine

    def credits_problem(e) -> Problem:
        from .credits import ESSENTIAL, NEVER_BLOCKED_NOTE

        p = Problem(e.status, e.code, e.message)
        p.extra = {"never_blocked": list(ESSENTIAL), "note": NEVER_BLOCKED_NOTE["en"]}  # type: ignore[attr-defined]
        return p

    def charged(action: str, c: Ctx, pid: str, key: str, work: Callable, useful: Callable, free: bool):
        """7.3: the P5.C hook; an emergency reading is never charged and never refused."""
        from .credits import CreditsProblem

        pa = getattr(app.state, "paid_actions", None)
        if pa is None or free:
            return work(), None
        try:
            out = pa.run(c.db(), action, pid, key, work, useful=useful)
        except CreditsProblem as e:
            raise credits_problem(e) from e
        if pa.credits is None or not pa.credits.on:
            return out.result, None
        return out.result, {"charged": out.charged, "refunded": out.refunded}

    # ---------------- medicine reads ----------------
    def medicine_view(c: Ctx, aid: str) -> dict:
        row = db(medicine_reads.get, c.db(), aid)
        if row.get("kind") not in ("prescription", "medicine"):
            raise Problem(404, "not_found", "That reading was not found.")
        res = row.pop("result", None) or {}
        row["read"] = res.get("read")
        # CA-1 (the missing real-account check): medicine information (uses, side effects, interactions) reaches a real
        # account only once MEDICINES is approved by the pharmacist (pack P1); the names and doses as printed always do
        if row["read"] and not (synthetic_account(c) or approved_on(app, "MEDICINES")):
            rd = dict(row["read"])
            rd["items"] = [{k: v for k, v in (it or {}).items() if k != "info"} for it in rd.get("items") or []]
            rd.pop("interactions", None)
            row["read"] = rd
            row["info_note"] = "awaiting_pharmacist_review"
        row["original"] = {"document_id": row.get("document_id"), "content": f"/api/v2/documents/{row.get('document_id')}/content"}
        return row

    def medicine_read(c: Ctx, did: str, doc: dict, pages: list[str], unsure: set[str], body: ReadIn, idem: str) -> dict:
        hand = body.handwritten
        if hand is None:
            hand = doc.get("source_kind") == "prescription_handwritten" or doc.get("folder_key") == "handwritten_prescriptions" or None
        synth = synthetic_account(c)
        dc = "synthetic" if synth else "personal"
        kind = meds._kind([ln for p in pages for ln in p.split("\n")])[0]
        action = "prescription_read" if kind == "prescription" else "medicine_photo"
        limited(c, "medicine_read", F.medicine_reads_per_hour)

        # Named testers: a tester's made-up profile may use the built-in synthetic medicine reference (local data, no
        # network, no model). The data class stays personal, so every model and external AI path stays closed.
        srcs = mi.sources_for("synthetic") if not synth and tester_made_profile(c, str(doc["patient_id"])) else None

        def work():
            return medicine_reads.read_and_store(c.db(), did, pages, idem, enabled=True, data_class=dc, handwritten=hand, uncertain_lines=unsure, sources=srcs)

        stored, credit = db(charged, action, c, str(doc["patient_id"]), f"mr-{idem}"[:100], work, lambda r: r.get("status") != "failed", False)
        out = medicine_view(c, stored["id"])
        out["routed"] = "medicine_read"
        if credit is not None:
            out["credits"] = credit
        return out

    if reads_on:

        @app.post("/api/v2/documents/{doc_id}/medicine-reads", status_code=201)
        def read_medicines(doc_id: str, body: ReadIn, c: Ctx = pw, idempotency_key: str = Header(default="")):
            did = _uuid(doc_id)
            idem = (idempotency_key or "").strip()
            if not 8 <= len(idem) <= 80:
                raise Problem(400, "idempotency_key_required", "This request needs an Idempotency-Key header.")
            k = replay.key_of(c.p.user_id, f"medicine_read:{did}", body.model_dump(mode="json"), idem)

            def go():
                doc = document(c, did)
                hand = (
                    body.handwritten
                    if body.handwritten is not None
                    else doc.get("source_kind") == "prescription_handwritten" or doc.get("folder_key") == "handwritten_prescriptions"
                )
                if hand and not any(p.strip() for p in body.pages):
                    # 11.2: a handwriting reader is needed for a handwritten page with no device text (none is on)
                    try:
                        meds.handwriting_reader(os.environ.get("SAAS_HANDWRITING_ADAPTER"), "synthetic" if synthetic_account(c) else "personal")
                    except meds.HandwritingNotAvailable as e:
                        raise Problem(
                            409, "handwriting_off", "Handwriting cannot be read here yet. Your prescription is kept in its folder, and you can add the medicines yourself."
                        ) from e
                pages, unsure, _engine = pages_of(c, did, body)
                return medicine_read(c, did, doc, pages, unsure, body, idem)

            return replay.once(k, go)

        @app.get("/api/v2/medicine-reads/{aid}")
        def get_medicine_read(aid: str, c: Ctx = pw):
            return medicine_view(c, _uuid(aid))

        @app.post("/api/v2/medicine-reads/{aid}/confirm")
        def confirm_medicine_read(aid: str, body: ConfirmIn, c: Ctx = pw):
            a = _uuid(aid)
            try:
                return db(medicine_reads.confirm, c.db(), a, body.answers, enabled=True)
            except meds.ConfirmRefused as e:
                raise Problem(422, "check_first", str(e)[:1].upper() + str(e)[1:] + ".") from e

    # ---------------- report analysis ----------------
    def report_view(c: Ctx, aid: str, lang: str) -> dict:
        row = db(doc_analyses.get, c.db(), aid)
        if row.get("kind") != "report":
            if reads_on:
                return medicine_view(c, aid)
            raise Problem(404, "not_found", "That reading was not found.")
        # CA-1: the 14 answers for a real account once REPORTS is clinically approved
        synth = synthetic_account(c)
        ca = getattr(app.state, "clinical_approvals", None)
        approved = ca.for_account(synth) if ca is not None else {a: synth for a in ("SPIROMETRY", "ECG", "RADIOLOGY", "NARRATIVE")}
        return public_report(row, lang, synth or approved_on(app, "REPORTS"), approved)

    if analysis_on:

        @app.post("/api/v2/documents/{doc_id}/analyses", status_code=201)
        def analyse(doc_id: str, body: ReadIn, c: Ctx = pw, idempotency_key: str = Header(default="")):
            did = _uuid(doc_id)
            idem = (idempotency_key or "").strip()
            if not 8 <= len(idem) <= 80:
                raise Problem(400, "idempotency_key_required", "This request needs an Idempotency-Key header.")
            lang = _lang(body.language)
            k = replay.key_of(c.p.user_id, f"analysis:{did}", body.model_dump(mode="json"), idem)
            return replay.once(k, lambda: _analyse(c, did, body, lang, idem))

        def _analyse(c: Ctx, did: str, body: ReadIn, lang: str, idem: str) -> dict:
            doc = document(c, did)
            pages, unsure, engine = pages_of(c, did, body)
            dtype = detect(pages)  # 1.20: no manual category
            if dtype.type in ("prescription", "medicine_package"):
                if not reads_on:
                    raise Problem(409, "medicine_reads_off", "This looks like a prescription or a medicine. Reading medicines is not turned on.")
                return medicine_read(c, did, doc, pages, unsure, body, idem)
            limited(c, "analysis", F.analysis_per_hour)
            synth = synthetic_account(c)
            dc = "synthetic" if synth else "personal"
            pid = str(doc["patient_id"])
            try:
                previous = analysis_history.previous_results(c.db(), pid, before=doc.get("doc_date"))
            except (psycopg.errors.RaiseException, psycopg.errors.InsufficientPrivilege):
                previous = []
            type_out = {
                "type": dtype.type,
                "label": dtype.label,
                "confidence": dtype.confidence,
                "profile": dtype.profile,
                "written_report": dtype.written_report,
                "alternatives": [a for a, _s in dtype.alternatives[:3]],
                # 1.13: unusual types get an open profile or a free label; a model for them needs paid activation (off)
                "model_for_unusual_types": "needs_paid_activation",
            }
            meta = {
                "doc_type": dtype.profile if dtype.profile and dtype.type == "other" else dtype.type,
                "type_confidence": round(float(dtype.confidence), 3),
                "page_count": max(1, min(200, len(pages))),
                "engines": [engine],
                "pipeline_version": "p5q_rules",
                "provider": None,
                "model": None,
                "prompt_version": None,
                "kb_version": None,
                "unclear_count": 0,
                "urgency": None,
            }
            if not dtype.written_report:
                # 1.14: a picture (photo, scan film) is kept in the library and never interpreted
                def work_img():
                    started = doc_analyses.start(c.db(), did, "report", idem, dc)
                    if started.get("status") not in ("queued", "running"):
                        return started
                    return {**doc_analyses.finish_result(c.db(), started, "failed", meta | {"doc_type": "other"}, None, NOT_INTERPRETED), "id": started["id"]}

                stored, credit = db(charged, "report_analysis", c, pid, f"da-{idem}"[:100], work_img, lambda r: False, False)
                out = {
                    "id": stored["id"],
                    "document_id": did,
                    "kind": "report",
                    "status": "failed",
                    "failure_code": NOT_INTERPRETED,
                    "type": type_out,
                    "chart_note": CHART_NOTE[lang],
                }
                if credit is not None:
                    out["credits"] = credit
                return out
            a = analyze_report(pages, language="en", previous=previous, data_class=dc, ocr_engine=engine, uncertain_lines=unsure or None)
            tier = ((a.answers or {}).get("a11_urgency") or {}).get("tier")
            ms = a.public_measurements()
            result = {
                "kind": "report",
                "type": type_out,
                "answers": {"en": a.answers, **{lg: a.localized(lg) for lg in ("te", "hi")}},
                "measurements": ms,
                "unclear": list(a.extraction.unclear),
                "uncertain_lines": sorted(unsure)[:100],
                "figures": list(a.extraction.figures),
                "abbreviations": abbreviations(a.source_text),
                "comparison": comparison(a.extraction.measurements, previous, list(a.extraction.previous_unsure)),
                "compared_with": len(previous),
                "numbers": {"checked": a.numbers_checked, "ungrounded": a.numbers_ungrounded},
                # WS6: the structured reading of the same text (rules only, same engine as the device)
                "docintel": docintel.read_medical_document("\n".join(pages), source="server" if engine != "tesseract_device" else "ocr", uncertain_lines=unsure or None),
            }
            status = a.status
            meta.update(unclear_count=a.unclear_count, urgency=tier, kb_version=((a.answers or {}).get("provenance") or {}).get("kb_version"))

            def work():
                started = doc_analyses.start(c.db(), did, "report", idem, dc)
                if started.get("status") not in ("queued", "running"):
                    return started
                done = doc_analyses.finish_result(c.db(), started, status, meta, result if status != "failed" else None, "checks_failed")
                return {**done, "id": started["id"]}

            stored, credit = db(charged, "report_analysis", c, pid, f"da-{idem}"[:100], work, lambda r: r.get("status") != "failed", tier == "emergency")
            out = report_view(c, stored["id"], lang)
            if credit is not None:
                out["credits"] = credit
            return out

        @app.get("/api/v2/analyses/{aid}")
        def get_analysis(aid: str, lang: str = "en", c: Ctx = pw):
            return report_view(c, _uuid(aid), _lang(lang))

        @app.post("/api/v2/analyses/{aid}/confirm")
        def confirm_analysis(aid: str, c: Ctx = pw):
            return db(doc_analyses.confirm, c.db(), _uuid(aid))

    @app.get("/api/v2/documents/{doc_id}/reads")
    def reads(doc_id: str, c: Ctx = pw):
        did = _uuid(doc_id)
        items = db(doc_analyses.list_for_document, c.db(), did)
        allowed = ({"report"} if analysis_on else set()) | ({"prescription", "medicine"} if reads_on else set())
        return {"items": [x for x in items if x.get("kind") in allowed]}


class _Null:
    """A context manager that hands back the caller's cursor (the blob store reads inside the caller's transaction)."""

    def __init__(self, cur):
        self.cur = cur

    def __enter__(self):
        return self.cur

    def __exit__(self, *a):
        return False
