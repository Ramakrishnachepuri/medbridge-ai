"""The 14-answer analysis schema (P5.0; design in assessment 20.19 and owner approval section 3).

Every analysis of a medical document, whoever writes it (rules template, a model adapter, a future
paid provider), must be returned in exactly this shape. The schema is provider-independent: it has no
knowledge of how the text was produced. Anything that does not validate is rejected by the caller.

Rules held here (context-free, checked on every object):

- each free-text answer is either determinable (with text) or says plainly that it cannot be reliably
  determined, with a reason; nothing is left silently empty
- ``cannot_determine`` is required; it may be empty only when every answer and value is known
- measurements: an unreadable value stays empty (``value`` None, status ``cannot_determine``)
- the overall status cannot be "normal" when any listed measurement is low or high
- possible causes always carry a "cannot tell from this document" line
- next steps carry 3 to 5 items and questions 3 to 6 (or the answer is marked not determinable)
- banned phrases (diagnostic certainty, starting, stopping or changing medicines, dosing) are refused
  in English, Telugu and Hindi (TE and HI lists are drafts awaiting translator review)
- every inline term's surface text appears in an answer, so the explanation sits next to the word

Rules that need context (the rule floor for urgency and seriousness, the term base) are in
``check_policy``. Number grounding is in ``grounding``.
"""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator, model_validator

SCHEMA_VERSION = "p5.answers.v1"

CANNOT_DETERMINE = "This cannot be reliably determined from this document."
# English, and the Telugu and Hindi template wording (P5.Q; AI-drafted, awaiting native review)
_CANNOT_RX = re.compile(r"cannot be reliably determined|cannot tell|can ?not be determined|cannot say|నమ్మకంగా చెప్పలేము|भरोसे से तय नहीं किया जा सकता", re.I)

# Open list of document types plus "other" (owner section 3: architecture not limited to a fixed list).
DOC_TYPES: tuple[str, ...] = (
    "blood_test",
    "urine_test",
    "xray",
    "ct",
    "mri",
    "ultrasound",
    "ecg",
    "echo",
    "tmt",
    "holter",
    "pft",
    "pathology",
    "endoscopy",
    "colonoscopy",
    "eye",
    "dental",
    "discharge_summary",
    "referral_letter",
    "consultation_note",
    "prescription",
    "medicine_package",
    "other",
)

# Allowed specialty list (owner section 6 plus the others the documents route to).
SPECIALTIES: tuple[str, ...] = (
    "general_physician",
    "internal_medicine",
    "cardiology",
    "pulmonology",
    "neurology",
    "neurosurgery",
    "nephrology",
    "endocrinology",
    "gastroenterology",
    "hepatology",
    "orthopedics",
    "radiology",
    "oncology",
    "hematology",
    "urology",
    "obstetrics_gynecology",
    "pediatrics",
    "ophthalmology",
    "dentistry",
    "dermatology",
    "ent",
    "psychiatry",
    "general_surgery",
    "rheumatology",
    "infectious_disease",
    "emergency_medicine",
)

Status = Literal["normal", "abnormal", "borderline", "cannot_determine"]
Seriousness = Literal["low", "moderate", "high", "emergency"]
Urgency = Literal["routine", "within_1_2_weeks", "within_24_hours", "emergency"]
MeasureStatus = Literal["low", "normal", "high", "abnormal", "unknown", "cannot_determine"]
Lang = Literal["en", "te", "hi"]

URGENCY_ORDER: dict[str, int] = {"routine": 0, "within_1_2_weeks": 1, "within_24_hours": 2, "emergency": 3}
SERIOUSNESS_ORDER: dict[str, int] = {"low": 0, "moderate": 1, "high": 2, "emergency": 3}

# Plain wording for the fixed tiers; numbers in these phrases are allowed by the grounding checker.
URGENCY_TEXT: dict[str, str] = {
    "emergency": "Go to emergency care now.",
    "within_24_hours": "See a doctor within 24 hours.",
    "within_1_2_weeks": "See a doctor within 1 to 2 weeks.",
    "routine": "A routine visit is fine.",
}

# Banned phrases. English from guardrail G4/G5; Telugu and Hindi are drafts awaiting translator review.
BANNED: dict[str, list[tuple[str, str]]] = {
    "en": [
        (
            "diagnosis_certainty",
            r"(?<!\bif )(?<!\bwhen )(?<!\bunless )(?<!\bwhether )(?<!\bdo )(?<!\bdid )(?<!\banything )\byou have\b|\byou are suffering\b|\bdiagnosed with\b|\bthis means you\b|\byou definitely\b|\bconfirms? (?:that )?you\b",
        ),
        ("medicine_change", r"\b(?:start|stop|quit|discontinue|skip) (?:taking|using) \w+|\b(?:stop|start) (?:your|the|this) (?:medicine|medication|tablets?|inhaler|insulin)\b"),
        ("dosing", r"\b(?:increase|reduce|lower|raise|double|halve) (?:the|your) dose\b|\btake \d+(?:\.\d+)? ?(?:mg|mcg|ml|g|tablets?|puffs?)\b"),
    ],
    "te": [
        ("diagnosis_certainty", r"మీకు\s*ఈ\s*వ్యాధి\s*ఉంది|నిర్ధారణ\s*అయింది"),
        ("medicine_change", r"మందు\s*(?:ఆపండి|మానేయండి|మొదలు\s*పెట్టండి)"),
        ("dosing", r"మోతాదు\s*(?:పెంచండి|తగ్గించండి)"),
    ],
    "hi": [
        ("diagnosis_certainty", r"आपको\s*यह\s*बीमारी\s*है|आपका\s*निदान\s*हो\s*गया"),
        ("medicine_change", r"दवा\s*(?:बंद\s*करें|शुरू\s*करें|छोड़\s*दें)"),
        ("dosing", r"खुराक\s*(?:बढ़ाएं|बढ़ाएँ|घटाएं|घटाएँ)"),
    ],
}


def banned_hits(text: str) -> list[str]:
    """Codes of banned phrases found in a text, checked in all three languages."""
    hits = []
    for lang, rules in BANNED.items():
        for code, rx in rules:
            if re.search(rx, text, re.I):
                hits.append(f"{lang}:{code}")
    return hits


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TextAnswer(_Strict):
    """A free-text answer that is either known or says plainly that it cannot be determined."""

    text: str = Field(min_length=1, max_length=1200)
    determinable: bool = True
    reason: str | None = Field(default=None, max_length=400)
    terms: list[str] = Field(default_factory=list, description="ids of inline terms explained in this answer")

    @model_validator(mode="after")
    def _determinable(self):
        if not self.determinable:
            if not _CANNOT_RX.search(self.text):
                raise ValueError("an answer marked not determinable must say it cannot be reliably determined")
            if not self.reason:
                raise ValueError("an answer marked not determinable needs a reason")
        return self


class DocumentInfo(_Strict):
    type: str
    type_label: str | None = Field(default=None, max_length=80, description="free label when type is 'other'")
    type_confidence: float = Field(ge=0.0, le=1.0)
    title: str = Field(min_length=1, max_length=200)
    date: str | None = Field(default=None, max_length=40)
    source_name: str | None = Field(default=None, max_length=200, description="hospital or lab name as printed")
    pages: int = Field(ge=1, le=200)
    languages: list[Lang] = Field(default_factory=lambda: ["en"], min_length=1)

    @field_validator("type")
    @classmethod
    def _type(cls, v: str) -> str:
        if v not in DOC_TYPES:
            raise ValueError(f"document type {v!r} is not in the open list; use 'other' with type_label")
        return v

    @model_validator(mode="after")
    def _other(self):
        if self.type == "other" and not self.type_label:
            raise ValueError("type 'other' needs a type_label")
        return self


class Measurement(_Strict):
    name: str = Field(min_length=1, max_length=120)
    value: float | None = None
    value_text: str | None = Field(default=None, max_length=40, description="value exactly as printed, e.g. '<0.5'")
    unit: str = Field(default="", max_length=40)
    range_text: str | None = Field(default=None, max_length=80)
    range_low: float | None = None
    range_high: float | None = None
    status: MeasureStatus
    source_page: int = Field(ge=1)
    source_line: str | None = Field(default=None, max_length=400)

    @model_validator(mode="after")
    def _check(self):
        if self.value is None:
            if self.status != "cannot_determine":
                raise ValueError(f"{self.name}: an unreadable value must have status cannot_determine")
            if self.value_text:
                raise ValueError(f"{self.name}: an unreadable value keeps value_text empty")
        elif self.status == "cannot_determine":
            raise ValueError(f"{self.name}: a value that was read cannot have status cannot_determine")
        if self.range_low is not None and self.range_high is not None and self.range_low >= self.range_high:
            raise ValueError(f"{self.name}: range low is not below range high")
        return self


class MeasurementsAnswer(_Strict):
    items: list[Measurement] = Field(default_factory=list)
    text: str | None = Field(default=None, max_length=1200)


class StatusAnswer(TextAnswer):
    status: Status


class CausesAnswer(TextAnswer):
    items: list[str] = Field(default_factory=list, max_length=8)

    @model_validator(mode="after")
    def _cannot_tell(self):
        if self.determinable and not any(_CANNOT_RX.search(s) for s in [self.text, *self.items]):
            raise ValueError("possible causes need a 'cannot tell from this document' line")
        return self


class SeriousnessAnswer(TextAnswer):
    level: Seriousness | None = None

    @model_validator(mode="after")
    def _level(self):
        if self.determinable and self.level is None:
            raise ValueError("seriousness needs a level when it is determinable")
        return self


class SpecialistAnswer(TextAnswer):
    primary: str | None = None
    alternative: str | None = "general_physician"

    @model_validator(mode="after")
    def _allowed(self):
        for v in (self.primary, self.alternative):
            if v is not None and v not in SPECIALTIES:
                raise ValueError(f"specialty {v!r} is not in the allowed list")
        if self.determinable and self.primary is None:
            raise ValueError("a determinable specialist answer needs a primary specialty")
        return self


class UrgencyAnswer(TextAnswer):
    tier: Urgency | None = None
    red_flag_triggers: list[str] = Field(default_factory=list, max_length=10)

    @model_validator(mode="after")
    def _tier(self):
        if self.determinable and self.tier is None:
            raise ValueError("urgency needs a tier when it is determinable")
        return self


class ListAnswer(_Strict):
    items: list[str] = Field(default_factory=list)
    determinable: bool = True
    reason: str | None = None
    terms: list[str] = Field(default_factory=list)


class Change(_Strict):
    name: str
    previous_value: float | None = None
    previous_date: str | None = None
    current_value: float | None = None
    unit: str = ""


class ComparisonAnswer(_Strict):
    available: bool
    text: str = Field(min_length=1, max_length=1200)
    changes: list[Change] = Field(default_factory=list)

    @model_validator(mode="after")
    def _avail(self):
        if not self.available and self.changes:
            raise ValueError("comparison marked unavailable cannot list changes")
        return self


class InlineTerm(_Strict):
    term_id: str = Field(min_length=1, max_length=80)
    surface: str = Field(min_length=1, max_length=80, description="the word as it appears in the answer text")
    explanation: str = Field(min_length=1, max_length=300)
    lang: Lang = "en"
    source: str = Field(min_length=1, max_length=80, description="term base id and version")


class Translation(_Strict):
    """P5.Q: how the answer text was rendered; Telugu and Hindi templates await native review."""

    status: Literal["awaiting_clinician_review", "ai_drafted_awaiting_native_review", "native_reviewed"]
    templates_version: str = Field(min_length=1, max_length=80)
    segments: int = Field(ge=0)
    untranslated_segments: int = Field(ge=0, description="rule text with no reviewed translation yet, shown in English and marked")


class Provenance(_Strict):
    pipeline: str
    ocr_engine: str | None = None
    model: str | None = None
    model_version: str | None = None
    prompt_version: str | None = None
    kb_version: str | None = None
    data_class: Literal["synthetic", "personal"]


_TEXT_ANSWERS = (
    "a1_what_report",
    "a2_what_it_says",
    "a3_status",
    "a4_concern",
    "a6_meaning",
    "a7_possible_causes",
    "a8_seriousness",
    "a9_specialist",
    "a10_why_specialist",
    "a11_urgency",
)


class FourteenAnswers(_Strict):
    schema_version: Literal["p5.answers.v1"] = SCHEMA_VERSION
    language: Lang = "en"
    document: DocumentInfo
    a1_what_report: TextAnswer
    a2_what_it_says: TextAnswer
    a3_status: StatusAnswer
    a4_concern: TextAnswer
    a5_measurements: MeasurementsAnswer
    a6_meaning: TextAnswer
    a7_possible_causes: CausesAnswer
    a8_seriousness: SeriousnessAnswer
    a9_specialist: SpecialistAnswer
    a10_why_specialist: TextAnswer
    a11_urgency: UrgencyAnswer
    a12_next_steps: ListAnswer
    a13_questions: ListAnswer
    a14_comparison: ComparisonAnswer
    cannot_determine: list[str]
    inline_terms: list[InlineTerm] = Field(default_factory=list)
    provenance: Provenance
    translation: Translation | None = None

    def texts(self) -> list[tuple[str, str]]:
        """(field, text) for every piece of visible answer text, for checks like grounding."""
        out: list[tuple[str, str]] = []
        for f in _TEXT_ANSWERS:
            a = getattr(self, f)
            out.append((f, a.text))
            for i, s in enumerate(getattr(a, "items", []) or []):
                out.append((f"{f}.items[{i}]", s))
        if self.a5_measurements.text:
            out.append(("a5_measurements", self.a5_measurements.text))
        for f in ("a12_next_steps", "a13_questions"):
            for i, s in enumerate(getattr(self, f).items):
                out.append((f"{f}.items[{i}]", s))
        out.append(("a14_comparison", self.a14_comparison.text))
        for i, s in enumerate(self.cannot_determine):
            out.append((f"cannot_determine[{i}]", s))
        return out

    @model_validator(mode="after")
    def _rules(self):
        problems: list[str] = []
        statuses = [m.status for m in self.a5_measurements.items]
        if self.a3_status.status == "normal" and any(s in ("low", "high", "abnormal") for s in statuses):
            problems.append("a3_status is normal but a measurement is low, high or abnormal")
        undetermined = [f for f in _TEXT_ANSWERS if not getattr(self, f).determinable]
        undetermined += [f for f in ("a12_next_steps", "a13_questions") if not getattr(self, f).determinable]
        if (undetermined or "cannot_determine" in statuses or self.a3_status.status == "cannot_determine") and not self.cannot_determine:
            problems.append("cannot_determine is empty but some answers or values are not determinable")
        for f, lo, hi in (("a12_next_steps", 3, 5), ("a13_questions", 3, 6)):
            a = getattr(self, f)
            if a.determinable and not (lo <= len(a.items) <= hi):
                problems.append(f"{f} needs {lo} to {hi} items")
            if not a.determinable and not a.reason:
                problems.append(f"{f} marked not determinable needs a reason")
        if self.a11_urgency.tier == "emergency" and self.a8_seriousness.level not in ("high", "emergency"):
            problems.append("urgency is emergency but seriousness is below high")
        for f, text in self.texts():
            for hit in banned_hits(text):
                problems.append(f"banned phrase {hit} in {f}")
        joined = " ".join(t for _, t in self.texts()).lower()
        for term in self.inline_terms:
            if term.surface.lower() not in joined:
                problems.append(f"inline term {term.term_id!r} surface {term.surface!r} does not appear in any answer")
        if problems:
            raise ValueError("; ".join(problems))
        return self


class AnswerValidationError(ValueError):
    def __init__(self, issues: list[str]):
        super().__init__("; ".join(issues))
        self.issues = issues


def validate_answers(obj: dict) -> FourteenAnswers:
    """Parse and validate a 14-answer object; raises AnswerValidationError with readable issues."""
    try:
        return FourteenAnswers.model_validate(obj)
    except ValidationError as e:
        issues = []
        for err in e.errors():
            loc = ".".join(str(p) for p in err["loc"]) or "answers"
            issues.append(f"{loc}: {err['msg'].removeprefix('Value error, ')}")
        raise AnswerValidationError(issues) from e


def check_policy(
    answers: FourteenAnswers,
    *,
    urgency_floor: str | None = None,
    seriousness_floor: str | None = None,
    term_ids: set[str] | None = None,
) -> list[str]:
    """Checks that need context: the model may raise, never lower, the rule floor; terms must exist."""
    issues: list[str] = []
    tier = answers.a11_urgency.tier
    if urgency_floor is not None:
        if tier is None:
            issues.append(f"urgency not determined but the rule floor is {urgency_floor}")
        elif URGENCY_ORDER[tier] < URGENCY_ORDER[urgency_floor]:
            issues.append(f"urgency {tier} is below the rule floor {urgency_floor}")
    level = answers.a8_seriousness.level
    if seriousness_floor is not None:
        if level is None:
            issues.append(f"seriousness not determined but the rule floor is {seriousness_floor}")
        elif SERIOUSNESS_ORDER[level] < SERIOUSNESS_ORDER[seriousness_floor]:
            issues.append(f"seriousness {level} is below the rule floor {seriousness_floor}")
    if term_ids is not None:
        used = {t.term_id for t in answers.inline_terms}
        for f in _TEXT_ANSWERS:
            used.update(getattr(answers, f).terms)
        for t in sorted(used - term_ids):
            issues.append(f"term {t!r} is not in the term base")
    return issues


def json_schema() -> dict:
    """JSON Schema for provider prompts and contract tests."""
    return FourteenAnswers.model_json_schema()
