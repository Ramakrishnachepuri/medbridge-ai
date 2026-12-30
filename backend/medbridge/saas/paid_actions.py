"""P5.C row 7.3: the credit hook for the AI actions that carry a price in the live price list (flag SAAS_FLAG_CREDITS,
off by default). Synthetic data only outside production.

Report analysis, prescription reading, medicine photo reading and voice answers are each one service entry point
here. The module that does the work (P5.1 reports, P5.Q prescriptions and medicine photos, the voice assistant) calls
its entry point with the work to run; the Ask library is hooked in patient.py the same way. On this branch none of
the four has a live patient route yet, so the entry points are the hook those routes call when they land.

Rules (the ledger rules themselves live in the database, cr_charge and cr_refund):
* credits off: the work runs and nothing is charged or written to the ledger;
* the price comes from the live price list (every price 0 in the pilot unless a second Platform Admin approves
  another), charged once per idempotency key through ``Credits.spend``;
* a failure in the work refunds the charge automatically (reason 'failed'); a result the module marks as not useful
  (nothing could be read) is refunded too (reason 'not_covered');
* never blocking: text that the safety check reads as an emergency runs free (emergency guidance never needs
  credits), and emergency guidance, safety information, records access and booking are not paid actions at all,
  so they never come through here;
* a refused charge (no credits, or a family member's monthly limit) raises ``CreditsProblem`` before any work runs:
  nothing is sent to any AI provider.
"""

from __future__ import annotations

import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from .credits import ESSENTIAL, Credits
from .db import DbContext

PAID = ("report_analysis", "prescription_read", "medicine_photo", "advanced_voice")


@dataclass
class Outcome:
    result: Any
    charged: int
    refunded: bool
    journal_id: str | None


def _is_emergency(text: str | None) -> bool:
    if not text or not text.strip():
        return False
    from ..safety import check as safety_check

    return bool(safety_check(text).emergency)


@dataclass
class PaidActions:
    credits: Credits | None

    def run(
        self,
        ctx: DbContext,
        action: str,
        patient_id: str | None,
        key: str | None,
        work: Callable[[], Any],
        *,
        text: str | None = None,
        useful: Callable[[Any], bool] | None = None,
    ) -> Outcome:
        if action in ESSENTIAL or action not in PAID:
            raise ValueError(f"{action} is not a paid AI action")
        cr = self.credits
        if cr is None or not cr.on or _is_emergency(text):
            return Outcome(result=work(), charged=0, refunded=False, journal_id=None)
        k = (key or "").strip()[:100] or f"{action}-{uuid.uuid4().hex}"
        with cr.spend(ctx, action, patient_id, k) as charge:
            result = work()
        charged = int((charge or {}).get("charged") or 0)
        jid = (charge or {}).get("journal_id")
        if charge and useful is not None and not useful(result):
            cr.refund(ctx, charge, "not_covered")
            return Outcome(result=result, charged=0, refunded=True, journal_id=str(jid) if jid else None)
        return Outcome(result=result, charged=charged, refunded=False, journal_id=str(jid) if jid else None)

    # The four service entry points (one per priced action in the pilot price list).
    def analyse_report(self, ctx: DbContext, patient_id: str, key: str | None, work: Callable[[], Any], **kw) -> Outcome:
        return self.run(ctx, "report_analysis", patient_id, key, work, **kw)

    def read_prescription(self, ctx: DbContext, patient_id: str, key: str | None, work: Callable[[], Any], **kw) -> Outcome:
        return self.run(ctx, "prescription_read", patient_id, key, work, **kw)

    def read_medicine_photo(self, ctx: DbContext, patient_id: str, key: str | None, work: Callable[[], Any], **kw) -> Outcome:
        return self.run(ctx, "medicine_photo", patient_id, key, work, **kw)

    def voice_answer(self, ctx: DbContext, patient_id: str | None, key: str | None, work: Callable[[], Any], **kw) -> Outcome:
        return self.run(ctx, "advanced_voice", patient_id, key, work, **kw)
