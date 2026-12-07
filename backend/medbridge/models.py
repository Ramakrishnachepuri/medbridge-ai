"""Pydantic models shared by the API, the agent and the tests."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field, field_validator, model_validator

Lang = Literal["en", "te", "hi"]
Flag = Literal["low", "normal", "high", "unknown"]


class RefRange(BaseModel):
    low: float | None = None
    high: float | None = None
    # "<" / ">" are strict, "<=" / ">=" inclusive. A two sided range "a - b" is inclusive.
    low_inclusive: bool = True
    high_inclusive: bool = True
    text: str

    @model_validator(mode="after")
    def _check(self) -> RefRange:
        if self.low is None and self.high is None:
            raise ValueError("a range needs at least one bound")
        if self.low is not None and self.high is not None and self.low >= self.high:
            raise ValueError(f"range low {self.low} is not below high {self.high}")
        return self


class LabValue(BaseModel):
    raw_name: str
    test_id: str | None = None
    name: str
    value: float
    value_text: str
    # "<" or ">" when the lab reported a censored value such as "<0.5"
    comparator: Literal["<", ">"] | None = None
    unit: str = ""
    ref: RefRange | None = None
    printed_flag: str | None = None
    flag: Flag = "unknown"
    line: str
    page: int = 1

    @field_validator("raw_name")
    @classmethod
    def _name_has_letters(cls, v: str) -> str:
        if not any(c.isalpha() for c in v):
            raise ValueError("test name must contain letters")
        return v.strip()


class QualityIssue(BaseModel):
    level: Literal["warning", "error"]
    code: str
    message: str
    test: str | None = None


class ReportMeta(BaseModel):
    patient: str | None = None
    report_date: str | None = None
    lab: str | None = None
    synthetic: bool = False


class Explanation(BaseModel):
    test: str
    flag: Flag
    text: str
    about: str | None = None
    source_url: str | None = None


class ReportAnalysis(BaseModel):
    meta: ReportMeta
    values: list[LabValue]
    issues: list[QualityIssue]
    explanations: list[Explanation] = Field(default_factory=list)
    method: Literal["pdf-text", "ocr", "text"]
    lang: Lang = "en"
    machine_translated: bool = False
    summary: dict[str, int] = Field(default_factory=dict)
    ocr_confidence: float | None = None


class Citation(BaseModel):
    n: int
    url: str
    title: str
    section: str | None = None
    excerpt: str


class Sentence(BaseModel):
    text: str
    citations: list[int] = Field(default_factory=list)
    supported: bool = True
    support_score: float | None = None


class AgentStep(BaseModel):
    node: str
    detail: str
    ms: int = 0


class AssistantAnswer(BaseModel):
    question: str
    lang: Lang = "en"
    kind: Literal["answer", "emergency", "refusal", "not_found"]
    answer: str
    sentences: list[Sentence] = Field(default_factory=list)
    citations: list[Citation] = Field(default_factory=list)
    removed: list[Sentence] = Field(default_factory=list)
    emergency: str | None = None
    safety_reason: str | None = None
    disclaimer: str
    machine_translated: bool = False
    provider: str
    model: str | None = None
    steps: list[AgentStep] = Field(default_factory=list)


class AskRequest(BaseModel):
    question: str = Field(min_length=2, max_length=1000)
    lang: Lang = "en"
    report_context: list[LabValue] | None = None


class MedicineQuery(BaseModel):
    names: list[str] = Field(min_length=1, max_length=6)
    lang: Lang = "en"

    @field_validator("names")
    @classmethod
    def _clean(cls, v: list[str]) -> list[str]:
        out = [n.strip().lower() for n in v if n and n.strip()]
        if not out:
            raise ValueError("give at least one medicine name")
        for n in out:
            if len(n) > 60 or not all(c.isalnum() or c in " -" for c in n):
                raise ValueError(f"unexpected characters in medicine name: {n!r}")
        return out
