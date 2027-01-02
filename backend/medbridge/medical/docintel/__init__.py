"""WS6 comprehensive medical document intelligence, server port (records library and document analysis path).

The same classifier, extractors and explanation layers as the device code (frontend/src/saas/docintel/medical), on the
same data files (data/medical/docintel). Pure functions, rules only, no model, nothing leaves the server.

    read_medical_document(text, source=..., ocr_confidence=..., uncertain_lines=..., handwritten=...) -> dict
    explain(doc, lang, approved) -> dict      factual layer and red-flag line always; interpretive layer only for an
                                              area in ``approved`` (CA-1: clinically approved, or a synthetic account)
"""

from __future__ import annotations

from dataclasses import asdict

from .classify import classify
from .common import Field, ctx_of, data, flat, norm_lines
from .extract import (
    DISCHARGE_SECTIONS,
    PATHOLOGY_SECTIONS,
    RADIOLOGY_SECTIONS,
    age_of,
    dates,
    extract_ecg,
    extract_package,
    extract_rx,
    extract_spirometry,
    generic_sections,
    grade_stage,
    modality_of,
    printed_interpretation,
    sections,
    sex_of,
)
from .interp_ecg import interpret_ecg
from .interp_narrative import interpret_narrative
from .interp_radiology import interpret_radiology
from .interp_spirometry import interpret_spirometry
from .redflags import emergency_message, red_flags_for

ENGINE = "ws6.docintel.v1"
HAND_OCR_BELOW = 55
AREA_OF = {
    "spirometry": "SPIROMETRY",
    "ecg": "ECG",
    "radiology": "RADIOLOGY",
    "discharge_summary": "NARRATIVE",
    "pathology": "NARRATIVE",
    "prescription": "MEDICINES",
    "medicine_package": "MEDICINES",
    "lab": "REPORTS",
}
INTERPRETIVE = ("SPIROMETRY", "ECG", "RADIOLOGY", "NARRATIVE")


class _Doc:
    """Internal holder; read_medical_document returns its dict form."""

    def __init__(self, guess):
        self.type = guess.type
        self.type_confidence = guess.confidence
        self.alternatives = guess.alternatives
        self.modality = None
        self.title = None
        self.fields: list[Field] = []
        self.spirometry = []
        self.sections = []
        self.items = []
        self.red_flags = {"matched": [], "lines": []}
        self.handwritten = False
        self.text_lines: list[str] = []


def _read(text: str, source: str | None, ocr_confidence: float | None, uncertain_lines, handwritten: bool | None) -> _Doc:
    lines = [x for x in norm_lines(text) if x]
    guess = classify(text)
    c = ctx_of(source, ocr_confidence, uncertain_lines)
    d = _Doc(guess)
    t = guess.type
    if t == "spirometry":
        d.spirometry, d.fields = extract_spirometry(lines, c)
        sx = sex_of(lines)
        if sx:
            d.fields.append(Field("sex", sx, None, None, "read", c.base, None))
    elif t == "ecg":
        d.fields, _ = extract_ecg(lines, c)
        sx, age = sex_of(lines), age_of(lines)
        d.fields.append(Field("sex", sx, None, None, "read" if sx else "missing", c.base if sx else 0.0, None))
        d.fields.append(Field("age", None if age is None else str(age), age, "years", "missing" if age is None else "read", 0.0 if age is None else c.base, None))
    elif t == "radiology":
        d.modality, d.title = modality_of(lines)
        d.sections, d.text_lines = sections(lines, RADIOLOGY_SECTIONS, c)
    elif t == "discharge_summary":
        d.sections, d.text_lines = sections(lines, DISCHARGE_SECTIONS, c)
        d.fields = dates(lines, c)
        meds = next((s for s in d.sections if s.key == "discharge_medications"), None)
        d.items = extract_rx(meds.text.split("\n"), c, False) if meds else []
    elif t == "pathology":
        d.sections, d.text_lines = sections(lines, PATHOLOGY_SECTIONS, c)
        d.fields = [grade_stage(lines, c)]
    elif t == "prescription":
        d.handwritten = bool(handwritten) or (source == "ocr" and isinstance(ocr_confidence, (int, float)) and ocr_confidence < HAND_OCR_BELOW)
        d.items = extract_rx(lines, c, d.handwritten)
        d.text_lines = [flat(x) for x in lines if not any(i.line.startswith(flat(x)) for i in d.items)]
    elif t == "medicine_package":
        d.fields = extract_package(lines, c)
    elif t == "lab":
        pass
    else:
        d.sections = generic_sections(lines, c)
        pi = printed_interpretation(lines, c)
        if pi.value:
            d.fields = [pi]
        d.text_lines = [flat(x) for x in lines]
    d.red_flags = red_flags_for(t, lines)
    return d


def _to_dict(d: _Doc) -> dict:
    return {
        "engine": ENGINE,
        "type": d.type,
        "typeConfidence": d.type_confidence,
        "alternatives": d.alternatives,
        "modality": d.modality,
        "title": d.title,
        "fields": [f.to_dict() for f in d.fields],
        "spirometry": [{k: v for k, v in asdict(r).items() if not (k in ("note", "printed") and v is None)} for r in d.spirometry],
        "sections": [asdict(s) for s in d.sections],
        "items": [asdict(i) for i in d.items],
        "redFlags": d.red_flags,
        "handwritten": d.handwritten,
        "textLines": d.text_lines[:400],
    }


def read_medical_document(text: str, source: str | None = "server", ocr_confidence: float | None = None, uncertain_lines=None, handwritten: bool | None = None) -> dict:
    return _to_dict(_read(text, source, ocr_confidence, uncertain_lines, handwritten))


FACT_KEYS = {
    "spirometry": ["fvc", "fev1", "fev1_fvc", "pef", "fef2575", "pred", "pct_pred", "lln", "zscore", "pre_post", "quality_grade", "reference_equation", "printed_interpretation"],
    "ecg": ["hr", "rhythm", "pr", "qrs", "qt", "qtc", "axis", "printed_interpretation"],
    "radiology": ["clinical_history", "technique", "comparison", "findings", "impression", "recommendation"],
    "discharge_summary": ["admission_discharge_dates", "diagnoses", "procedures", "discharge_medications", "follow_up"],
    "pathology": ["specimen", "gross", "microscopy", "pathology_diagnosis", "grade_stage"],
    "prescription": ["rx_medicine", "rx_frequency"],
    "medicine_package": ["package"],
    "other_medical": ["section"],
}


def _t(x: dict | None, lang: str) -> str:
    return (x.get(lang) or x.get("en") or "") if x else ""


def _fact_keys(doc: dict) -> list[str]:
    have = {f["key"] for f in doc["fields"] if f["status"] != "missing"} | {s["key"] for s in doc["sections"]} | {r["param"] for r in doc["spirometry"]}
    vals = [r["values"] for r in doc["spirometry"]]
    for col, key in (("pred", "pred"), ("pctPred", "pct_pred"), ("lln", "lln"), ("z", "zscore"), ("post", "pre_post")):
        if any(col in v for v in vals):
            have.add(key)
    if any(f["key"] in ("admission_date", "discharge_date") for f in doc["fields"]):
        have.add("admission_discharge_dates")
    if doc["items"]:
        have |= {"rx_medicine", "rx_frequency"}
    if doc["type"] == "medicine_package":
        have.add("package")
    if doc["type"] == "other_medical":
        have.add("section")
    return [k for k in FACT_KEYS.get(doc["type"], []) if k in have]


def interpretive(doc: dict, lang: str) -> dict:
    """The interpretive layer itself (served only for an approved area)."""
    from .common import Field as F
    from .common import Section, SpiroRow

    fields = [F(**{k: v for k, v in f.items()}) for f in doc["fields"]]
    # a section read with low confidence (Check on paper) is not used for any explanation (SECTION_SURE_FROM 0.5)
    secs = [Section(**s) for s in doc["sections"] if s["confidence"] >= 0.5]
    t = doc["type"]
    if t == "spirometry":
        rows = [SpiroRow(**r) for r in doc["spirometry"]]
        r = interpret_spirometry(rows, fields, bool(doc["redFlags"]["matched"]))
        T = data("interp_spirometry")["text"]
        u = r["urgency"]
        return {
            "lines": [_t(T.get(k), lang) for k in r["keys"] if T.get(k)],
            "quoted": [],
            "specialist": None if r["pattern"] == "normal" else _t(T["specialist"], lang),
            "next": _t(T[f"next_{u}"], lang),
            "urgency": _t(T[f"urgency_{u}"], lang),
            "outcome": r,
        }
    if t == "ecg":
        sex = next((f.value for f in fields if f.key == "sex"), None)
        age = next((f.num for f in fields if f.key == "age"), None)
        r = interpret_ecg(fields, sex, age, bool(doc["redFlags"]["matched"]))
        T = data("interp_ecg")["text"]
        lines = [_t(T.get(k), lang) for k in r["keys"] if T.get(k)]
        if any(f.key == "printed_interpretation" and "unconfirmed" in (f.value or "").lower() for f in fields):
            lines.append(_t(T["machine_note"], lang))
        u = r["urgency"]
        return {
            "lines": lines,
            "quoted": [],
            "specialist": _t(T["specialist"], lang) if r["flags"] else None,
            "next": _t(T[f"next_{u}"], lang),
            "urgency": _t(T[f"urgency_{u}"], lang),
            "outcome": r,
        }
    if t == "radiology":
        r = interpret_radiology(secs, doc["title"], bool(doc["redFlags"]["matched"]))
        T = data("interp_radiology")["text"]
        return {
            "lines": [_t(T.get(k), lang) for k in r["keys"] if T.get(k)],
            "quoted": r["impression"],
            "specialist": None if r["normal"] else _t(T.get(f"specialist_{r['specialist']}") or T["specialist_general"], lang),
            "next": _t(T["next_emergency" if r["urgency"] == "emergency" else "next_routine" if r["urgency"] == "routine" else "next_soon"], lang),
            "urgency": _t(T[f"urgency_{r['urgency']}"], lang),
            "outcome": r,
        }
    r = interpret_narrative(t, secs, bool(doc["redFlags"]["matched"]))
    T = data("interp_narrative")["text"]
    return {
        "lines": [_t(T.get(k), lang) for k in r["keys"] if T.get(k)],
        "quoted": r["quoted"],
        "specialist": None,
        "next": _t(T["next_emergency"], lang) if r["urgency"] == "emergency" else None,
        "urgency": _t(T[f"urgency_{r['urgency']}"], lang),
        "outcome": r,
    }


def explain(doc: dict, lang: str, approved: dict[str, bool]) -> dict:
    facts = data("facts")["facts"]
    area = AREA_OF.get(doc["type"])
    out = {
        "area": area,
        "facts": [{"key": k, "text": _t(facts.get(k), lang)} for k in _fact_keys(doc)],
        "emergency": {"message": emergency_message(lang), "matched": doc["redFlags"]["matched"]} if doc["redFlags"]["matched"] else None,
        "interpretive": None,
        "awaitingReview": False,
        "review_status": data("facts")["review_status"],
    }
    if area not in INTERPRETIVE:
        return out
    if not approved.get(area):
        out["awaitingReview"] = True
        return out
    out["interpretive"] = interpretive(doc, lang)
    return out
