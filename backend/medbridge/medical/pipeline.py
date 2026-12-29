"""P5.1 document analysis pipeline: type, extraction, triage, 14 answers, checks (requirements 1.6 to 1.20).

Provider-independent. The pipeline takes text pages, or files plus any object that reads them through
the ``TextReader`` protocol below. ``TextReader`` has the same shape as F0's ``OcrEngine``
(``medbridge.saas.providers.ocr`` on branch saas-f0: ``read(pages, langs, want) -> OcrResult`` with
``engine``, ``pages[i].text``, ``pages[i].lines[j].confidence``, ``uncertain``), so F0's adapters plug in
without a change here once F0 merges. Lines a reader marks as unsure keep their values empty.

Model adapters: P5.1 calls no model. ``ModelPort`` (the shape of F0's ``ChatModel.complete_json``) is
accepted only for data class ``synthetic``; ``guard_model_use`` refuses personal data before any call
(standing rule: no personal data to any LLM). Any model answer must pass the same schema, policy,
rule floor and number checks as the rules answer.

Every answer is a draft awaiting clinician review; nothing here is clinically validated.
"""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from typing import Protocol

from .adapters import Prediction
from .answers import AnswerValidationError, check_policy, validate_answers
from .doctype import TypeResult, detect
from .extraction import Extraction, extract
from .grounding import check_answers
from .terms import term_base
from .triage import Triage, assess
from .writer import write

LOW_CONFIDENCE = 0.6
PUBLIC_KEYS = (
    "name",
    "test_id",
    "value",
    "value_text",
    "unit",
    "range_text",
    "range_low",
    "range_high",
    "status",
    "source_page",
    "source_line",
    "unclear_reason",
    "standard_value_note",
)


class _Line(Protocol):
    text: str
    confidence: float


class _Page(Protocol):
    text: str
    lines: tuple


class ReadResult(Protocol):
    engine: str
    pages: tuple
    uncertain: tuple


class TextReader(Protocol):
    """Same shape as F0 OcrEngine (saas-f0 medbridge.saas.providers.ocr)."""

    name: str

    def read(self, pages: list[bytes], langs=("en",), want: str = "text") -> ReadResult: ...


class ModelPort(Protocol):
    """Same shape as F0 ChatModel.complete_json; used only for synthetic data."""

    name: str

    def complete_json(self, messages: list[dict], schema: dict, max_tokens: int = 700): ...


class PersonalDataRefused(PermissionError):
    pass


def guard_model_use(data_class: str) -> None:
    if data_class != "synthetic":
        raise PersonalDataRefused("model adapters are allowed for synthetic data only; personal data never goes to a model")


@dataclass
class DocumentAnalysis:
    type: TypeResult
    extraction: Extraction
    triage: Triage | None
    answers: dict | None
    issues: list[str] = field(default_factory=list)
    numbers_checked: int = 0
    numbers_ungrounded: int = 0
    unclear_count: int = 0
    injections_ignored: int = 0
    elapsed_ms: float = 0.0
    kind: str = "report"  # report | prescription | medicine (document_analyses.kind)

    @property
    def status(self) -> str:
        if self.issues:
            return "failed"
        return "incomplete" if self.unclear_count else "succeeded"

    def public_measurements(self) -> list[dict]:
        return [{k: m.get(k) for k in PUBLIC_KEYS if k in m} for m in self.extraction.measurements]


def _norm_line(s: str) -> str:
    import re

    from ..reports.parse import normalise_text

    return re.sub(r"\s+", " ", normalise_text(s)).strip()


def analyze_pages(
    pages: list[str], *, data_class: str = "synthetic", ocr_engine: str | None = None, uncertain_lines: set[str] | None = None, previous: list[dict] | None = None
) -> DocumentAnalysis:
    t0 = time.perf_counter()
    dtype = detect(pages)
    ex = extract(pages, dtype.type)
    if uncertain_lines:
        unsure = {_norm_line(x) for x in uncertain_lines}
        for m in ex.measurements:
            if m["value"] is not None and _norm_line(m.get("source_line") or "") in unsure:
                m.update(value=None, value_text=None, status="cannot_determine", unclear_reason="the reader was unsure of this line")
                ex.unclear.append(f"{m['name']}: the reader was unsure of this line; please check it on the paper.")
    kind = "prescription" if dtype.type == "prescription" else "medicine" if dtype.type == "medicine_package" else "report"
    tri = assess(ex, dtype.type) if kind == "report" else None
    answers = write(pages, dtype, ex, tri, data_class=data_class, ocr_engine=ocr_engine, previous=previous) if tri is not None else None
    res = DocumentAnalysis(dtype, ex, tri, answers, kind=kind, injections_ignored=ex.injections_dropped)
    res.unclear_count = sum(1 for m in ex.measurements if m["value"] is None)
    if answers is not None:
        try:
            ans = validate_answers(answers)
            res.issues += check_policy(ans, urgency_floor=tri.urgency_floor, seriousness_floor=tri.seriousness_floor, term_ids=term_base().ids())
            gr = check_answers(ans, "\n".join(pages))
            res.numbers_checked = gr.checked
            res.numbers_ungrounded = len(gr.ungrounded) + len(gr.unit_mismatches) + len(gr.missing_dates)
            if res.numbers_ungrounded:
                res.issues.append("ungrounded numbers: " + ", ".join((gr.ungrounded + gr.unit_mismatches + gr.missing_dates)[:5]))
        except AnswerValidationError as e:
            res.issues += [f"schema: {i}" for i in e.issues[:5]]
    res.elapsed_ms = (time.perf_counter() - t0) * 1000
    return res


def analyze_files(files: list[bytes], reader: TextReader, *, langs=("en",), data_class: str = "synthetic", previous: list[dict] | None = None) -> DocumentAnalysis:
    """Read files through any TextReader (F0 OcrEngine at integration), then analyse the text."""
    r = reader.read(files, langs=langs, want="text")
    pages = [p.text for p in r.pages]
    unsure = {ln.text.strip() for p in r.pages for ln in (getattr(p, "lines", ()) or ()) if getattr(ln, "confidence", 1.0) < LOW_CONFIDENCE}
    unsure |= {u.strip() for u in (getattr(r, "uncertain", ()) or ()) if len(u.strip()) > 8}
    return analyze_pages(pages, data_class=data_class, ocr_engine=r.engine, uncertain_lines=unsure, previous=previous)


class TextPagesReader:
    """A TextReader for text that is already read (tests, the harness, the device path that sends text)."""

    name = "text_pages"

    def __init__(self, texts: list[str]):
        self._texts = texts

    def read(self, pages: list[bytes], langs=("en",), want: str = "text"):
        from types import SimpleNamespace

        return SimpleNamespace(engine=self.name, pages=tuple(SimpleNamespace(text=t, lines=()) for t in self._texts), uncertain=())


class P51RulesAdapter:
    """Harness adapter (medbridge.medical.evaluate): the P5.1 rules pipeline, no model."""

    name = "p51_rules"
    description = "P5.1 rules pipeline: type detection, extraction with never-invent checks, triage with rule floor, 14 answers from rules and reviewed content; no model"

    def analyze(self, pages: list[str]) -> Prediction:
        a = analyze_pages(pages, data_class="synthetic", ocr_engine="text_pages")
        return Prediction(
            doc_type=a.type.type, type_confidence=a.type.confidence, measurements=a.public_measurements(), answers=a.answers, error=("; ".join(a.issues)[:200] or None)
        )
