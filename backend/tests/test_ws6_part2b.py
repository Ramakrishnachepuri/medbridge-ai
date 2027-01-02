"""WS6 part 2 (2027-01-02): the server port holds the same readings as the device on the NEW synthetic cases in
data/samples/docintel/ws6_part2b_cases.json (frontend ws6Part2b.test.ts): spirometry decimal, % change and FEV1/FVC
checks on rows read from a picture, and narrative sections read from a picture with a line the OCR was unsure of (a
low-confidence section is not used for any explanation)."""

import json
from pathlib import Path

import pytest

from medbridge.medical.docintel import explain, read_medical_document

CASES = json.loads((Path(__file__).resolve().parents[2] / "data/samples/docintel/ws6_part2b_cases.json").read_text(encoding="utf-8"))
ALL = {"SPIROMETRY": True, "ECG": True, "RADIOLOGY": True, "NARRATIVE": True}


@pytest.mark.parametrize("case", CASES["spirometry"], ids=lambda c: c["id"])
def test_spirometry(case):
    d = read_medical_document(case["text"], source=case["source"], ocr_confidence=85 if case["source"] == "ocr" else None)
    assert [[r["param"], r["status"], r.get("note")] for r in d["spirometry"]] == case["expect"]
    for r in d["spirometry"]:
        if r["status"] == "uncertain":
            assert r["values"] == {}


@pytest.mark.parametrize("case", CASES["narrative"], ids=lambda c: c["id"])
def test_narrative(case):
    d = read_medical_document(case["text"], source=case["source"], ocr_confidence=case["ocr"], uncertain_lines=case["uncertain"])
    assert {"type": d["type"], "sections": [[s["key"], s["confidence"]] for s in d["sections"]]} == case["expect"]


def test_low_confidence_section_not_explained():
    case = next(c for c in CASES["narrative"] if c["id"] == "rad-impression-unsure")
    d = read_medical_document(case["text"], source="ocr", ocr_confidence=88, uncertain_lines=case["uncertain"])
    e = explain(d, "en", ALL)
    assert "No acute intracranial abnormality" not in json.dumps((e.get("interpretive") or {}).get("quoted") or [])
