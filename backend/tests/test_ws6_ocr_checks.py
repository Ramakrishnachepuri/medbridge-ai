"""WS6 part 2: the Python OCR checks pass the same shared cases as the device (ocrChecks.test.ts)."""

import json
from pathlib import Path

import pytest

from medbridge.reports.ocr_checks import consistency_check, critical_level, critical_of, tolerant_line, unit_scale
from medbridge.reports.parse import parse_line

CASES = json.loads((Path(__file__).resolve().parents[2] / "data/samples/docintel/ocr_checks_cases.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("case", CASES["check"], ids=lambda c: c["id"])
def test_consistency(case):
    assert consistency_check(case["row"], case.get("reportDate")) == case["expect"]


@pytest.mark.parametrize("case", CASES["tolerant"], ids=lambda c: c["id"])
def test_tolerant(case):
    got = tolerant_line(case["line"])
    assert got == case["expect"]
    if case["test"]:
        lv = parse_line(got["line"])
        assert lv is not None and lv.test_id == case["test"]


@pytest.mark.parametrize("case", CASES["critical"], ids=lambda c: c["id"])
def test_critical(case):
    assert critical_of(case["row"], case.get("drafts", False)) == case["expect"]


@pytest.mark.parametrize("case", CASES["level"], ids=lambda c: c["id"])
def test_level(case):
    assert critical_level(case["rows"], case.get("drafts", False)) == case["expect"]


@pytest.mark.parametrize("case", CASES["scale"], ids=lambda c: c["id"])
def test_unit_scale(case):
    assert unit_scale(case["testId"], case["unit"]) == case["expect"]


def test_draft_thresholds_are_marked_for_review():
    """WS6 fix 5: every new critical threshold is a draft for clinician review, applied only when drafts is passed."""
    rules = json.loads((Path(__file__).resolve().parents[2] / "data/medical/report_rules.json").read_text(encoding="utf-8"))["critical"]
    drafts = [r for r in rules if r.get("draft")]
    assert {(r["test"], r["op"], r["value"]) for r in drafts} == {
        ("potassium", "<=", 2.5),
        ("glucose_unspecified", ">=", 400),
        ("glucose_unspecified", "<=", 50),
        ("glucose_random", "<=", 50),
        ("glucose_pp", "<=", 50),
    }
    assert all("DRAFT FOR CLINICIAN REVIEW" in r["review"] for r in drafts)


def test_red_flag_on_unrecognised_type():
    from medbridge.medical.docintel.redflags import red_flags_for

    hit = red_flags_for("other_medical", ["Findings: Disc extrusion at L1 compressing the spinal cord."])
    assert "compressing the spinal cord" in hit["matched"]
    assert red_flags_for("other_medical", ["No cord compression is seen."])["matched"] == []
    assert "cord compression" in red_flags_for("radiology", ["Impression: cord compression at T12-L1."])["matched"]
