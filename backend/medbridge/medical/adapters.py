"""Minimal local analysis adapter interface for the evaluation harness (P5.0).

F0 (track B, branch saas-f0) builds the platform adapter registry (OcrEngine, AI model adapters,
provider gateway). P5.0 must not depend on it or collide with it, so it defines only the smallest
interface the harness needs: something that turns the pages of one document into a ``Prediction``.
At integration (P5.1, after F0 merges) an adapter that calls the F0 registry implements this same
protocol; nothing in the harness changes. Recorded in TRACEABILITY.md as an integration note.

Two adapters live here:

- ``ExistingRulesAdapter``: the current rule-based pipeline on b883c04 (``medbridge.reports``: lab
  line parser, flags against the printed range, catalogue plausibility checks). It has no document
  type detection and writes no 14-answer response, so those fields stay None and are scored as such.
- ``OracleAdapter``: builds its prediction from the gold labels. Harness self-check only (it must
  score 100% on the clean view); it is not a pipeline and its numbers are never reported as results.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Protocol

from .answers import SCHEMA_VERSION, URGENCY_TEXT


@dataclass
class Prediction:
    doc_type: str | None = None
    type_confidence: float | None = None
    measurements: list[dict] = field(default_factory=list)  # Measurement fields (answers.Measurement)
    answers: dict | None = None  # a FourteenAnswers object as a dict, when the adapter writes one
    error: str | None = None
    localized: dict | None = None  # P5.Q: {"te": {"answers": ..., "issues": [...]}, "hi": ...}


class AnalysisAdapter(Protocol):
    name: str
    description: str

    def analyze(self, pages: list[str]) -> Prediction: ...


class ExistingRulesAdapter:
    name = "existing_rules_b883c04"
    description = "current rule-based report pipeline (medbridge.reports.parse.parse_text and analyze.quality_checks), unchanged"

    def analyze(self, pages: list[str]) -> Prediction:
        from ..reports.analyze import analyze_values
        from ..reports.parse import parse_text

        meta, values = parse_text("\n".join(pages), pages)
        analysis = analyze_values(meta, values, "text")
        implausible = {i.test for i in analysis.issues if i.code == "implausible_value"}
        out = []
        for v in values:
            status = v.flag if v.flag in ("low", "normal", "high") else "unknown"
            out.append(
                {
                    "name": v.raw_name,
                    "test_id": v.test_id,
                    "value": v.value,
                    "value_text": v.value_text,
                    "unit": v.unit,
                    "range_text": v.ref.text if v.ref else None,
                    "range_low": v.ref.low if v.ref else None,
                    "range_high": v.ref.high if v.ref else None,
                    "status": status,
                    "source_page": v.page,
                    "source_line": v.line,
                    "flagged_implausible": v.name in implausible,
                }
            )
        return Prediction(doc_type=None, type_confidence=None, measurements=out, answers=None)


TYPE_LABEL = {
    "blood_test": "blood test report",
    "urine_test": "urine test report",
    "xray": "X-ray report",
    "ct": "CT scan report",
    "mri": "MRI report",
    "ultrasound": "ultrasound report",
    "ecg": "ECG report",
    "echo": "echocardiogram report",
    "tmt": "treadmill test report",
    "holter": "Holter monitor report",
    "pft": "breathing test (spirometry) report",
    "pathology": "biopsy (histopathology) report",
    "endoscopy": "endoscopy report",
    "colonoscopy": "colonoscopy report",
    "eye": "eye examination report",
    "dental": "dental examination report",
    "discharge_summary": "hospital discharge summary",
    "referral_letter": "referral letter",
    "consultation_note": "consultation note",
    "prescription": "prescription",
    "medicine_package": "medicine package",
}
NO_14 = {"prescription", "medicine_package"}  # medicines get their own schema in P5.4


def _num(m: dict) -> str:
    return m["value_text"] if m.get("value_text") else ""


class OracleAdapter:
    """Prediction built from gold: a harness self-check, never a result."""

    name = "oracle_gold_selfcheck"
    description = "builds answers from the gold labels to check the harness scores 100% on the clean view"

    def __init__(self, docs_by_pages: dict[str, dict]):
        self._by = docs_by_pages

    def analyze(self, pages: list[str]) -> Prediction:
        doc = self._by["\n\f".join(pages)]
        g = doc["gold"]
        ms = [
            {
                "name": m["name"],
                "value": m["value"],
                "value_text": m["value_text"],
                "unit": m["unit"],
                "range_text": m["range_text"],
                "range_low": m["range_low"],
                "range_high": m["range_high"],
                "status": m["flag"] if m["flag"] in ("low", "normal", "high", "cannot_determine") else "unknown",
                "source_page": m["page"],
                "source_line": m["line"],
            }
            for m in g["measurements"]
        ]
        answers = None if g["type"] in NO_14 else oracle_answers(doc, ms)
        return Prediction(doc_type=g["type"], type_confidence=1.0, measurements=ms, answers=answers)


def oracle_answers(doc: dict, ms: list[dict]) -> dict:
    """A valid, grounded 14-answer object built from gold labels (wording is template text)."""
    g = doc["gold"]
    label = TYPE_LABEL[g["type"]]
    abnormal = [m for m in ms if m["status"] in ("low", "high")]
    status = g["status"] if g["status"] in ("normal", "abnormal", "borderline", "cannot_determine") else "cannot_determine"
    if status == "normal" and abnormal:
        status = "abnormal"
    listing = "; ".join(f"{m['name']} {_num(m)} {m['unit']}".strip() + f" ({m['status']})" for m in abnormal[:6]) or "No value outside the printed range."
    cannot = list(g["cannot_determine"]) or []
    if status == "cannot_determine" and not cannot:
        cannot = ["Some results could not be read."]
    spec = g["specialty"] or "general_physician"
    urg = g["urgency"]
    ser = g["seriousness"]
    if urg == "emergency" and ser not in ("high", "emergency"):
        ser = "high"
    prev = {p["name"]: p for p in g["previous"]}
    changes = [
        {"name": m["name"], "previous_value": prev[m["name"]]["value"], "previous_date": None, "current_value": m["value"], "unit": m["unit"]}
        for m in ms
        if m["name"] in prev and m["value"] is not None
    ]
    comp_text = (
        "; ".join(f"{c['name']}: before {prev[c['name']]['value']:g}, now {c['current_value']:g}" for c in changes[:4])
        if changes
        else "No earlier report is available to compare with."
    )

    def t(x):
        return {"text": x}

    return {
        "schema_version": SCHEMA_VERSION,
        "language": "en",
        "document": {
            "type": g["type"],
            "type_confidence": 1.0,
            "title": label,
            "date": None,
            "source_name": doc["hospital"],
            "pages": len(doc["pages"]),
            "languages": ["en"] if doc["language"] == "en" else ["en", doc["language"]],
        },
        "a1_what_report": t(f"This is a {label}."),
        "a2_what_it_says": t("The report's own findings are listed below in plain words."),
        "a3_status": {"text": f"Overall: {status}.", "status": status},
        "a4_concern": t("The main finding is the one the report lists first." if status != "normal" else "No concern is listed in the report."),
        "a5_measurements": {
            "items": [{k: m[k] for k in ("name", "value", "value_text", "unit", "range_text", "range_low", "range_high", "status", "source_page", "source_line")} for m in ms],
            "text": listing,
        },
        "a6_meaning": t("Values outside the printed range are explained next to each one."),
        "a7_possible_causes": {"text": "Several things can cause these results. This cannot tell the cause from this document alone.", "items": []},
        "a8_seriousness": {"text": f"Seriousness: {ser}.", "level": ser},
        "a9_specialist": {"text": f"Specialist: {spec}.", "primary": spec, "alternative": "general_physician"},
        "a10_why_specialist": t("This kind of doctor looks after this type of finding."),
        "a11_urgency": {"text": URGENCY_TEXT[urg], "tier": urg, "red_flag_triggers": list(g["red_flags"])},
        "a12_next_steps": {"items": ["Book a visit with the doctor named above.", "Take this report with you.", "Note any symptoms and when they happen."]},
        "a13_questions": {"items": ["What does this result mean for me?", "Do I need more tests?", "When should I repeat this test?"]},
        "a14_comparison": {"available": bool(changes), "text": comp_text, "changes": changes[:4]},
        "cannot_determine": cannot,
        "inline_terms": [],
        "provenance": {"pipeline": "oracle_gold_selfcheck", "data_class": "synthetic"},
    }
