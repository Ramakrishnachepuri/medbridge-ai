"""P5.4: medicine reads of a stored prescription or medicine document, and confirming items into medicines.

A medicine read is a ``document_analyses`` row (0061) of kind ``prescription`` or ``medicine``; the read result
(``medbridge.medical.medicines.MedicineRead``) is sealed with the field key before it reaches the database
(``fieldcrypt``, column ``document_analyses.result_enc``, bound to the patient), exactly like a report analysis.
Confirming items calls ``mb.pt_medicine_from_read`` (0067), which adds each item through the existing
``pt_medicine_save`` (same checks, audit and reminders code) and links it to the document. Reminders are then
turned on with the existing ``pt_reminder_set``.

Input is text from the OCR interface (F0 ``OcrEngine`` shape): printed text read on the phone, or a handwriting
reader adapter (off unless configured; paid providers are off). SAAS_FLAG_MEDICINE_READS (off by default,
pinned off in production) refuses every read while off. HTTP routes (``POST /documents/{id}/medicine-reads``,
``POST /medicine-reads/{id}/confirm``) need the document content from P5.L storage and are wired at P5.L
integration; this module is the layer they call.
"""

from __future__ import annotations

import base64
import json
import uuid

from ..medical import medicines as meds
from . import fieldcrypt
from .db import DbContext, tx
from .settings import get_saas_settings

COLUMN = "document_analyses.result_enc"
KINDS = {"prescription": "prescription", "pharmacy_label": "medicine", "package": "medicine"}


class MedicineReadsOff(PermissionError):
    """SAAS_FLAG_MEDICINE_READS is off."""


def _call(ctx: DbContext, sql: str, params: tuple):
    with tx("mb_app", ctx) as cur:
        cur.execute(f"SELECT {sql} AS r", params)
        row = cur.fetchone()
        return row["r"] if isinstance(row, dict) else row[0]


def read_and_store(
    ctx: DbContext,
    document_id: str,
    pages: list[str],
    idempotency_key: str,
    *,
    enabled: bool,
    data_class: str = "personal",
    handwritten: bool | None = None,
    sources: list | None = None,
    uncertain_lines: set[str] | None = None,
) -> dict:
    """Read the medicines on a document's text and store the sealed result. Refused while the flag is off.

    ``uncertain_lines``: lines the text reader (device OCR) was unsure of. Every field read from such a line is
    marked uncertain (never guessed), so the person must check it before it can be added (wire-docs, 3.4)."""
    if not enabled:
        raise MedicineReadsOff("medicine reads are off")
    read = meds.read_medicines(pages, data_class=data_class, handwritten=handwritten, sources=sources)
    mark_unsure(read, uncertain_lines)
    kind = KINDS.get(read.kind, "medicine")
    started = _call(ctx, "mb.doc_analysis_start(%s, %s, %s, %s, %s)", (str(uuid.uuid4()), document_id, kind, idempotency_key, data_class))
    if started.get("status") not in ("queued", "running"):
        return started  # a retried start with the same key returns the finished row
    status = "failed" if read.refused else ("incomplete" if read.uncertain_count or read.warnings else "succeeded")
    meta = {
        "doc_type": "prescription" if read.kind == "prescription" else "medicine_package",
        "type_confidence": 1.0 if read.items else 0.0,
        "page_count": max(1, min(200, len(pages))),
        "engines": ["handwriting_reader" if read.handwritten else "text_reader"],
        "pipeline_version": read.version,
        "provider": None,
        "model": None,
        "prompt_version": None,
        "kb_version": ",".join(sorted({s for it in read.items for s in ((it.info or {}).get("sources") or [])}))[:200] or None,
        "unclear_count": read.uncertain_count,
        "urgency": None,
    }
    body = None
    if status != "failed":
        body = fieldcrypt.seal(get_saas_settings(), COLUMN, started["patient_id"], json.dumps({"kind": "medicine_read", "read": read.to_dict()}, ensure_ascii=False, default=str))
    failure = read.refused if status == "failed" else None
    done = _call(ctx, "mb.doc_analysis_finish(%s, %s, %s, %s::jsonb, %s)", (started["id"], status, failure, json.dumps(meta), body))
    return {**done, "id": started["id"], "patient_id": started["patient_id"]}


def _norm(s: str) -> str:
    return " ".join((s or "").split()).lower()


def mark_unsure(read, uncertain_lines: set[str] | None) -> int:
    """Fields read from a line the reader was unsure of become uncertain (value kept only as read, never confirmed)."""
    unsure = {_norm(x) for x in (uncertain_lines or ()) if _norm(x)}
    n = 0
    if not unsure:
        return 0
    for it in read.items:
        if _norm(it.source_line) not in unsure:
            continue
        for f in it.fields.values():
            if f.status == "read":
                f.status, f.reason = "uncertain", "the reader was unsure of this line; please check it on the paper"
                n += 1
    return n


def get(ctx: DbContext, analysis_id: str) -> dict:
    row = dict(_call(ctx, "mb.doc_analysis_get(%s)", (analysis_id,)))
    blob = row.pop("result", None)
    if blob is not None:
        row["result"] = json.loads(fieldcrypt.open_(get_saas_settings(), COLUMN, row["patient_id"], base64.b64decode(blob)))
    return row


def confirm(ctx: DbContext, analysis_id: str, answers: list[dict], *, enabled: bool) -> dict:
    """Add the items the person ticked and checked. Each answer: {"index", "ticked", "name", ..., "confirmed_fields"}.
    Items not ticked are left out. Refused items raise ``medicines.ConfirmRefused`` before anything is written."""
    if not enabled:
        raise MedicineReadsOff("medicine reads are off")
    row = get(ctx, analysis_id)
    items = ((row.get("result") or {}).get("read") or {}).get("items") or []
    payloads = []
    for a in answers:
        if not a.get("ticked"):
            continue
        i = a.get("index")
        if not isinstance(i, int) or not 0 <= i < len(items):
            raise meds.ConfirmRefused("unknown item")
        payloads.append(meds.confirm_item(items[i], a))
    if not payloads:
        raise meds.ConfirmRefused("tick at least one medicine to add it")
    added = []
    with tx("mb_app", ctx) as cur:
        for p in payloads:
            cur.execute("SELECT mb.pt_medicine_from_read(%s, %s::jsonb) AS r", (analysis_id, json.dumps(p)))
            r = cur.fetchone()
            added.append(r["r"] if isinstance(r, dict) else r[0])
    if not row.get("confirmed_at"):
        _call(ctx, "mb.doc_analysis_confirm(%s)", (analysis_id,))
    return {"added": added, "count": len(added)}
