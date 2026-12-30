"""P5.1: persistence of document analyses (migration 0061 ``document_analyses``, linked to ``documents``).

The API seals the 14-answer result with the field key (``fieldcrypt``, column ``document_analyses.result_enc``,
bound to the patient) before it reaches the database; the row keeps only the analysis's state, versions,
type, unclear count and urgency. Every call runs as ``mb_app`` under RLS through the definer functions of
0061, which check ``can_write`` / ``can_read`` on the document's patient and write the audit rows.

HTTP routes (``POST /documents/{id}/analyses``, ``GET /analyses/{id}``, ``POST /analyses/{id}/confirm``) need
the document's content, which P5.L's storage provides; they are wired at P5.L integration. This module is
the storage layer they call.
"""

from __future__ import annotations

import base64
import json
import uuid

from . import fieldcrypt
from .db import DbContext, tx
from .settings import get_saas_settings

COLUMN = "document_analyses.result_enc"


def _call(ctx: DbContext, sql: str, params: tuple):
    with tx("mb_app", ctx) as cur:
        cur.execute(f"SELECT {sql} AS r", params)
        row = cur.fetchone()
        return row["r"] if isinstance(row, dict) else row[0]


def start(ctx: DbContext, document_id: str, kind: str, idempotency_key: str, data_class: str = "personal") -> dict:
    return _call(ctx, "mb.doc_analysis_start(%s, %s, %s, %s, %s)", (str(uuid.uuid4()), document_id, kind, idempotency_key, data_class))


def meta_of(analysis) -> dict:
    """The columns kept for a ``medical.pipeline.DocumentAnalysis`` (no text, no image)."""
    prov = (analysis.answers or {}).get("provenance", {})
    return {
        "doc_type": analysis.type.type,
        "type_confidence": round(float(analysis.type.confidence), 3),
        "page_count": max(1, len(analysis.extraction.pages)),
        "engines": [e for e in [prov.get("ocr_engine")] if e],
        "pipeline_version": prov.get("pipeline", "p51_rules"),
        "provider": None,
        "model": prov.get("model"),
        "prompt_version": prov.get("prompt_version"),
        "kb_version": prov.get("kb_version"),
        "unclear_count": analysis.unclear_count,
        "urgency": ((analysis.answers or {}).get("a11_urgency") or {}).get("tier"),
    }


def finish(ctx: DbContext, started: dict, analysis) -> dict:
    """Store a finished analysis: the result sealed for the patient; a failed one keeps only its code."""
    status = analysis.status
    body = None
    if status != "failed":
        result = {"answers": analysis.answers, "measurements": analysis.public_measurements(), "kind": analysis.kind}
        body = fieldcrypt.seal(get_saas_settings(), COLUMN, started["patient_id"], json.dumps(result, ensure_ascii=False))
    failure = None if status != "failed" else "checks_failed"
    return _call(ctx, "mb.doc_analysis_finish(%s, %s, %s, %s::jsonb, %s)", (started["id"], status, failure, json.dumps(meta_of(analysis)), body))


def finish_result(ctx: DbContext, started: dict, status: str, meta: dict, result: dict | None, failure: str | None = None) -> dict:
    """Store a finished analysis with a result the caller built (wire-docs routes: answers in three languages, values
    with their source, comparison); the result is sealed for the patient, a failed one keeps only its code."""
    body = None
    if status != "failed" and result is not None:
        body = fieldcrypt.seal(get_saas_settings(), COLUMN, started["patient_id"], json.dumps(result, ensure_ascii=False, default=str))
    return _call(ctx, "mb.doc_analysis_finish(%s, %s, %s, %s::jsonb, %s)", (started["id"], status, failure if status == "failed" else None, json.dumps(meta), body))


def get(ctx: DbContext, analysis_id: str) -> dict:
    row = dict(_call(ctx, "mb.doc_analysis_get(%s)", (analysis_id,)))
    blob = row.pop("result", None)
    if blob is not None:
        row["result"] = json.loads(fieldcrypt.open_(get_saas_settings(), COLUMN, row["patient_id"], base64.b64decode(blob)))
    return row


def list_for_document(ctx: DbContext, document_id: str) -> list[dict]:
    return list(_call(ctx, "mb.doc_analyses_for_document(%s)", (document_id,)))


def confirm(ctx: DbContext, analysis_id: str) -> dict:
    return _call(ctx, "mb.doc_analysis_confirm(%s)", (analysis_id,))
