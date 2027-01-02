"""WS6 part 2: the Python OCR checks pass the same shared cases as the device (ocrChecks.test.ts)."""

import json
from pathlib import Path

import pytest

from medbridge.reports.ocr_checks import consistency_check, critical_level, critical_of, tolerant_line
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
    assert critical_of(case["row"]) == case["expect"]


@pytest.mark.parametrize("case", CASES["level"], ids=lambda c: c["id"])
def test_level(case):
    assert critical_level(case["rows"]) == case["expect"]
