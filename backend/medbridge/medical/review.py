"""Clinician review workflow scaffolding for the 14 answers (P5.Q; owner section 15, requirements 11.1, 11.12).

What exists here is the workflow, not a review: no reviewer is named yet (decisions D6, D36), so every status
this module reports is "awaiting clinician review". Nothing here is clinical validation.

- ``rubric.json``: the five-point rubric (accuracy, completeness, clarity, actionability, honest uncertainty,
  not generic), the same slots the evaluation harness keeps per document
- ``reviewers.json``: the registry of named reviewers; a record from anyone not in it is refused
- reference-answer slots: two registered clinicians answer a synthetic document independently; a third settles
  any disagreement on specialist, urgency or red flags; only then is the reference ready
- sign-off records: a clinician scores and approves or rejects an exact answer text, bound by the SHA-256 of
  the answer JSON, so a later wording change needs a new sign-off; any red-flag miss blocks release
- review packets: synthetic documents with the MedBridge answer and empty rubric slots, for the reviewers
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime
from functools import lru_cache
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from ..config import DATA_DIR

REVIEW_DIR = DATA_DIR / "medical" / "review"
AWAITING = "awaiting clinician review"


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Criterion(_Strict):
    id: str
    question: str
    anchor_1: str
    anchor_5: str


class Rubric(_Strict):
    version: str
    note: str
    scale: dict[str, str]
    criteria: list[Criterion]
    release_rules: dict[str, str]

    def ids(self) -> list[str]:
        return [c.id for c in self.criteria]


class Reviewer(_Strict):
    id: str = Field(pattern=r"^[a-z0-9][a-z0-9_-]{2,40}$")
    name: str = Field(min_length=2, max_length=120)
    role: Literal["clinician", "pharmacist", "translator_te", "translator_hi"]
    qualification: str = Field(min_length=2, max_length=120)
    registration: str | None = Field(default=None, max_length=80, description="council and number, required for a clinician or pharmacist")
    added_at: str
    added_by: Literal["owner"] = "owner"

    @model_validator(mode="after")
    def _registered(self):
        if self.role in ("clinician", "pharmacist") and not self.registration:
            raise ValueError("a clinician or pharmacist needs a registration")
        return self


class Registry(_Strict):
    version: str
    note: str
    reviewers: list[Reviewer]

    @model_validator(mode="after")
    def _unique(self):
        ids = [r.id for r in self.reviewers]
        if len(ids) != len(set(ids)):
            raise ValueError("duplicate reviewer id")
        return self

    def get(self, rid: str) -> Reviewer | None:
        return next((r for r in self.reviewers if r.id == rid), None)


class ReferenceAnswer(_Strict):
    """A clinician's own answer to a synthetic document, written without seeing MedBridge's answer."""

    reviewer_id: str
    specialty: str
    urgency: Literal["routine", "within_1_2_weeks", "within_24_hours", "emergency"]
    seriousness: Literal["low", "moderate", "high", "emergency"]
    red_flags: list[str] = Field(default_factory=list)
    key_findings: list[str] = Field(default_factory=list, max_length=12)
    answers_text: dict[str, str] = Field(default_factory=dict, description="free text per answer id a1 to a14")
    written_at: str


class Adjudication(_Strict):
    reviewer_id: str
    specialty: str
    urgency: Literal["routine", "within_1_2_weeks", "within_24_hours", "emergency"]
    red_flags: list[str] = Field(default_factory=list)
    note: str = Field(default="", max_length=600)
    decided_at: str


class ReferenceSlot(_Strict):
    doc_id: str
    references: list[ReferenceAnswer] = Field(default_factory=list, max_length=2)
    adjudication: Adjudication | None = None


class SignOff(_Strict):
    doc_id: str
    answer_sha256: str = Field(pattern=r"^[0-9a-f]{64}$")
    reviewer_id: str
    scores: dict[str, int]
    red_flag_miss: bool
    decision: Literal["approve", "revise", "reject"]
    comment: str = Field(default="", max_length=1200)
    signed_at: str

    @model_validator(mode="after")
    def _scores(self):
        if any(not 1 <= v <= 5 for v in self.scores.values()):
            raise ValueError("rubric scores are 1 to 5")
        if self.red_flag_miss and self.decision == "approve":
            raise ValueError("a red-flag miss cannot be approved")
        datetime.fromisoformat(self.signed_at)
        return self


@lru_cache
def rubric() -> Rubric:
    return Rubric.model_validate(json.loads((REVIEW_DIR / "rubric.json").read_text(encoding="utf-8")))


def load_registry(path=None) -> Registry:
    return Registry.model_validate(json.loads((path or REVIEW_DIR / "reviewers.json").read_text(encoding="utf-8")))


def answer_sha256(answers: dict) -> str:
    """The hash a sign-off binds to: the answer JSON, keys sorted, no whitespace."""
    return hashlib.sha256(json.dumps(answers, sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def _clinician(reg: Registry, rid: str) -> Reviewer:
    r = reg.get(rid)
    if r is None or r.role != "clinician":
        raise ValueError(f"reviewer {rid!r} is not a registered clinician")
    return r


def check_signoff(s: SignOff, reg: Registry) -> None:
    """Refuse a sign-off from anyone not registered, or one that does not score every rubric criterion."""
    _clinician(reg, s.reviewer_id)
    missing = set(rubric().ids()) - set(s.scores)
    if missing:
        raise ValueError(f"sign-off misses rubric criteria: {sorted(missing)}")


def slot_status(slot: ReferenceSlot, reg: Registry) -> str:
    """'reference ready' only with two registered clinicians and, where they disagree, a third's adjudication."""
    refs = [r for r in slot.references if reg.get(r.reviewer_id) is not None and reg.get(r.reviewer_id).role == "clinician"]
    if len({r.reviewer_id for r in refs}) < 2:
        return AWAITING
    a, b = refs[0], refs[1]
    agree = a.specialty == b.specialty and a.urgency == b.urgency and sorted(a.red_flags) == sorted(b.red_flags)
    if agree:
        return "reference ready"
    adj = slot.adjudication
    if adj is None or adj.reviewer_id in (a.reviewer_id, b.reviewer_id):
        return "awaiting adjudication"
    _clinician(reg, adj.reviewer_id)
    return "reference ready"


def reference_of(slot: ReferenceSlot, reg: Registry) -> dict | None:
    """The settled reference (specialist, urgency, red flags) once the slot is ready."""
    if slot_status(slot, reg) != "reference ready":
        return None
    if slot.adjudication is not None:
        x = slot.adjudication
        return {"specialty": x.specialty, "urgency": x.urgency, "red_flags": sorted(x.red_flags)}
    r = slot.references[0]
    return {"specialty": r.specialty, "urgency": r.urgency, "red_flags": sorted(r.red_flags)}


def signoff_status(answers: dict, signoffs: list[SignOff], reg: Registry) -> str:
    """'approved' only when two registered clinicians approve this exact answer text and none found a red-flag miss."""
    h = answer_sha256(answers)
    mine = [s for s in signoffs if s.answer_sha256 == h]
    for s in mine:
        check_signoff(s, reg)
    if any(s.red_flag_miss for s in mine):
        return "blocked: red-flag miss"
    approvers = {s.reviewer_id for s in mine if s.decision == "approve"}
    if len(approvers) >= 2:
        return "approved"
    return AWAITING if not mine else "in review"


def build_packet(doc: dict, answers: dict | None) -> dict:
    """One review packet: the synthetic document, MedBridge's answer, empty rubric and reference slots."""
    if not doc.get("synthetic"):
        raise ValueError("review packets are built from synthetic documents only")
    return {
        "doc_id": doc["id"],
        "category": doc["category"],
        "language": doc["language"],
        "quality": doc["quality"],
        "notice": doc.get("notice"),
        "pages": doc["observed_pages"],
        "medbridge_answer": answers,
        "answer_sha256": answer_sha256(answers) if answers else None,
        "rubric_version": rubric().version,
        "scores": {c: None for c in rubric().ids()},
        "reference_slot": {"doc_id": doc["id"], "references": [], "adjudication": None},
        "status": AWAITING,
    }


def agreement(slots: list[ReferenceSlot], predictions: dict[str, dict], reg: Registry) -> dict:
    """Specialist and urgency agreement against settled references; reports nothing until references exist."""
    ready = [(s, reference_of(s, reg)) for s in slots]
    ready = [(s, r) for s, r in ready if r is not None]
    if not ready:
        return {"reviewed": 0, "of": len(slots), "status": AWAITING, "specialty_agreement": None, "urgency_agreement": None, "red_flag_misses": None}
    sp = ur = miss = 0
    order = {"routine": 0, "within_1_2_weeks": 1, "within_24_hours": 2, "emergency": 3}
    for s, ref in ready:
        p = predictions.get(s.doc_id) or {}
        sp += p.get("specialty") == ref["specialty"]
        ur += p.get("urgency") == ref["urgency"]
        miss += bool(ref["red_flags"]) and order.get(p.get("urgency") or "routine", 0) < order[ref["urgency"]]
    n = len(ready)
    return {
        "reviewed": n,
        "of": len(slots),
        "status": "compared with clinician references",
        "specialty_agreement": round(100 * sp / n, 2),
        "urgency_agreement": round(100 * ur / n, 2),
        "red_flag_misses": miss,
    }
