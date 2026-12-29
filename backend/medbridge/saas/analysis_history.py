"""P5.Q: earlier results for answer 14 through the authorized records interface (no new table, no new grant).

``previous_results`` calls ``mb.pt_records`` as ``mb_app`` under RLS, the same definer function the records
screen uses (``GET /api/v2/patient/{pid}/records``). It checks that the reader is the person or a family member
with access (``pt_need``) and returns reports only with the ``reports`` scope (``pt_can``); it writes the
``records.read`` (or ``family.records.read``) audit row. A reader without access gets the function's own error;
a reader without the reports scope gets no history, and the comparison says nothing was found.
"""

from __future__ import annotations

from ..medical.history import previous_from_records
from .db import DbContext, tx


def previous_results(ctx: DbContext, patient_id: str, *, before: str | None = None, exclude_report_id: str | None = None) -> list[dict]:
    with tx("mb_app", ctx) as cur:
        cur.execute("SELECT mb.pt_records(%s) AS r", (patient_id,))
        row = cur.fetchone()
        records = row["r"] if isinstance(row, dict) else row[0]
    return previous_from_records(records, before=before, exclude_report_id=exclude_report_id)
