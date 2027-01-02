"""WS6 (owner 2027-01-01): inequality values, printed precision, never guessing and the urgency floor, on the server
readers. Same cases as frontend/src/demo/parseInequality.test.ts and saas/docintel/medical/ws6Owner.test.ts."""

from __future__ import annotations

from pathlib import Path

import pytest

from medbridge.medical.docintel import explain, interpretive, read_medical_document
from medbridge.reports.parse import compute_flag, parse_line, parse_range, parse_text, value_operator

DIR = Path(__file__).resolve().parents[2] / "data" / "samples" / "docintel"
ALL = {"SPIROMETRY": True, "ECG": True, "RADIOLOGY": True, "NARRATIVE": True}


def row(line: str):
    v = parse_line(line)
    return v and (v.name, v.value_text, v.value, v.comparator, v.flag)


@pytest.mark.parametrize(
    "line,want",
    [
        ("CRP <0.5 mg/L 0 - 1", ("<0.5", 0.5, "<", "normal")),
        ("Troponin I less than 1.0 ng/mL 0 - 1", ("less than 1.0", 1.0, "<", "normal")),
        ("eGFR > 60 mL/min/1.73m2 >60", (">60", 60.0, ">", "normal")),
        ("TSH <=5 uIU/mL 0.4 - 4.0", ("<=5", 5.0, "<", "unknown")),
        ("HbA1c >= 6.5 % 4.0 - 6.4", (">=6.5", 6.5, ">", "high")),
        ("Ferritin <5 ng/mL 10 - 20", ("<5", 5.0, "<", "low")),
        ("Ferritin <15 ng/mL 10 - 20", ("<15", 15.0, "<", "unknown")),
        ("CRP <0.5 mg/L 0.2 - 1", ("<0.5", 0.5, "<", "unknown")),
        ("Lipase >300 U/L 13 - 60", (">300", 300.0, ">", "high")),
        ("Lipase >30 U/L 13 - 60", (">30", 30.0, ">", "unknown")),
        ("Urea 2.0 mg/dL 1.5 - 3.0", ("2.0", 2.0, None, "normal")),
        ("Creatinine 1.10 mg/dL 0.7 - 1.3", ("1.10", 1.1, None, "normal")),
    ],
)
def test_inequality_rows(line, want):
    r = row(line)
    assert r is not None and r[1:] == want
    assert not any(w in r[0].lower() for w in ("less", "than", "<", ">"))


def test_printed_geq_and_words_never_bare_number():
    _, values = parse_text("Vitamin D ≥ 90 ng/mL 30 - 100\nTroponin I less than 1.0 ng/mL 0 - 1")
    assert [(v.name, v.value_text, v.comparator, v.flag) for v in values] == [
        ("Vitamin D (25-OH)", ">=90", ">", "unknown"),
        ("Troponin I", "less than 1.0", "<", "normal"),
    ]


def test_compute_flag_inclusive_operators():
    r = parse_range("0 - 1")
    assert compute_flag(1, r, "<") == "normal" and compute_flag(1, r, "<=") == "normal"
    assert compute_flag(10, parse_range("10 - 20"), "<") == "low"
    assert compute_flag(10, parse_range("10 - 20"), "<=") == "unknown"
    assert compute_flag(20, parse_range("10 - 20"), ">") == "high"
    assert compute_flag(20, parse_range("10 - 20"), ">=") == "unknown"
    assert compute_flag(60, parse_range(">60"), ">=") == "unknown"
    assert compute_flag(90, parse_range(">60"), ">=") == "normal"
    assert compute_flag(5, None, "<") == "unknown"


def test_value_operator():
    assert [value_operator(x) for x in ["<0.5", "> 60", "<=5", "≥ 90", "less than 1.0", "More than 5", "7.2"]] == ["<", ">", "<=", ">=", "<", ">", None]


def test_unreadable_value_never_filled_from_range():
    _, values = parse_text("Hemoglobin [illegible] g/dL 13.0 - 17.0\nGlucose 98 mg/dL 70 - 110")
    assert [v.name for v in values] == ["Glucose"]


PFT = """SPIROMETRY REPORT (synthetic)
Sex: Male   Age: 45
Parameter        Pre     Pred    %Pred   LLN
FVC (L)          3.90    4.30    91      3.50
FEV1 (L)         2.0     3.40    59      2.75
FEV1/FVC (%)     <70     79      -       70
PEF (L/s)        7.90    8.60    92      6.90
Reference: GLI-2012"""


def test_spirometry_cells_as_printed():
    d = read_medical_document(PFT, source="pdf-text")
    rows = {r["param"]: r for r in d["spirometry"]}
    fvc = rows["fvc"]
    assert fvc["status"] == "read" and fvc["printed"]["pre"] == "3.90" and fvc["values"]["pre"] == 3.9
    ratio = rows["fev1_fvc"]
    if ratio["status"] == "read":
        assert ratio["printed"]["pre"] == "<70" and "pre" not in ratio["values"]
    else:
        assert ratio["values"] == {}
    if rows["fev1"]["status"] == "read":
        assert rows["fev1"]["printed"]["pre"] == "2.0"


def test_spirometry_unsure_line_keeps_no_numbers():
    line = "FEV1 (L)         2.0     3.40    59      2.75"
    d = read_medical_document(PFT, source="ocr", ocr_confidence=80, uncertain_lines=[line])
    fev1 = next(r for r in d["spirometry"] if r["param"] == "fev1")
    assert fev1["status"] == "uncertain" and fev1["values"] == {} and "printed" not in fev1


def test_ecg_stemi_is_emergency_never_one_to_two_weeks():
    d = read_medical_document((DIR / "ecg-ge-03.txt").read_text(encoding="utf-8"), source="pdf-text")
    assert d["redFlags"]["matched"]
    for lang in ("en", "te", "hi"):
        e = explain(d, lang, ALL)
        assert e["emergency"] is not None
        assert e["interpretive"]["outcome"]["urgency"] == "emergency"
    i = interpretive(d, "en")
    assert "emergency" in i["urgency"].lower()
    assert "one to two weeks" not in f"{i['urgency']} {i['next']}" and "routine" not in i["urgency"].lower()


@pytest.mark.parametrize("name", ["PFT", "dis-in-01.txt", "path-in-01.txt", "rad-xr-01.txt", "rad-xr-02.txt"])
def test_red_flag_sets_emergency(name):
    d = read_medical_document(PFT if name == "PFT" else (DIR / name).read_text(encoding="utf-8"), source="pdf-text")
    if not d["redFlags"]["matched"]:
        assert interpretive(d, "en")["outcome"]["urgency"] != "emergency"
        d = {**d, "redFlags": {"matched": ["test red flag"], "lines": ["test red flag"]}}
    for lang in ("en", "te", "hi"):
        i = interpretive(d, lang)
        assert i["outcome"]["urgency"] == "emergency" and i["next"] and i["urgency"]
    en = interpretive(d, "en")
    assert "one to two weeks" not in f"{en['urgency']} {en['next']}"


# DRAFT candidate red-flag phrases (clinician review), same cases as ws6Owner.test.ts
def test_spirometry_printed_severe_obstruction_is_flagged():
    d = read_medical_document(PFT + "\nInterpretation: Severe obstruction.", source="pdf-text")
    assert "severe obstruction" in d["redFlags"]["matched"]
    assert interpretive(d, "en")["outcome"]["urgency"] == "emergency"
    assert read_medical_document(PFT, source="pdf-text")["redFlags"]["matched"] == []
    assert read_medical_document(PFT + "\nInterpretation: No severe obstruction.", source="pdf-text")["redFlags"]["matched"] == []


def test_discharge_against_medical_advice_flagged_treated_mi_not():
    base = (DIR / "dis-in-01.txt").read_text(encoding="utf-8")
    assert read_medical_document(base, source="pdf-text")["redFlags"]["matched"] == []
    d = read_medical_document(base.replace("Condition at Discharge: Stable, ambulant.", "Condition at Discharge: Discharged against medical advice (DAMA)."), source="pdf-text")
    assert "discharged against medical advice" in d["redFlags"]["matched"]
    assert interpretive(d, "en")["outcome"]["urgency"] == "emergency"


def test_pathology_urgently_communicated_flagged_samples_not():
    for f in ("path-in-01.txt", "path-us-01.txt"):
        assert read_medical_document((DIR / f).read_text(encoding="utf-8"), source="pdf-text")["redFlags"]["matched"] == []
    base = (DIR / "path-in-01.txt").read_text(encoding="utf-8")
    assert read_medical_document(base + "\nNon-urgent review suggested.", source="pdf-text")["redFlags"]["matched"] == []
    d = read_medical_document(base + "\nCritical result telephoned to Dr. J. Example at 14:10.", source="pdf-text")
    assert {"critical result", "telephoned to"} <= set(d["redFlags"]["matched"])
    assert interpretive(d, "en")["outcome"]["urgency"] == "emergency"
