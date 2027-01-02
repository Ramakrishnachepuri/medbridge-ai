"""rc2 lab-code fix (2027-01-02): a lab's own test code beside the name ("HGB07 Hemoglobin", "[PT1187] Platelet Count",
"Serum Creatinine CRT-88") is dropped before the catalogue match on every route, so the reviewed critical floor applies
(held-out fj: Hb 4.2 g/dL with a leading code was silent on the clean PDF text route). Real names with digits are never
cut. Shared synthetic cases: data/samples/lab-codes.json (frontend/src/demo/labCodes.test.ts reads the same)."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from medbridge.medical.extraction import measurements
from medbridge.reports.analyze import analyze_text
from medbridge.reports.catalog import match_test, strip_lab_codes
from medbridge.reports.ocr_checks import critical_level, tolerant_line
from medbridge.reports.parse import parse_line

CASES = json.loads((Path(__file__).resolve().parents[2] / "data/samples/lab-codes.json").read_text(encoding="utf-8"))


def _row(v) -> dict:
    return {"testId": v.test_id, "name": v.name, "valueText": v.value_text, "value": v.value, "unit": v.unit}


@pytest.mark.parametrize(("name", "expected"), CASES["strip"])
def test_strip(name, expected):
    assert strip_lab_codes(name) == expected


@pytest.mark.parametrize(("name", "expected"), CASES["match"])
def test_match(name, expected):
    t = match_test(name)
    assert (t.id if t else None) == expected


@pytest.mark.parametrize(("line", "test_id", "level"), CASES["critical_lines"])
def test_clean_text_line_reaches_the_critical_floor(line, test_id, level):
    v = parse_line(line)
    assert v is not None and v.test_id == test_id
    assert critical_level([_row(v)]) == level


@pytest.mark.parametrize(("line", "test_id", "level"), CASES["critical_lines"])
def test_picture_route_reaches_the_same_test(line, test_id, level):
    # the picture route reads the line as printed first, then through tolerant_line; both must name the same test
    v = parse_line(line)
    t = tolerant_line(line)
    if t is not None:
        v2 = parse_line(t["line"])
        assert v2 is not None and v2.test_id == test_id
        assert t["lookalike"] is False
    assert v is not None and v.test_id == test_id


def test_pages_name_every_row():
    for page in CASES["pages"]:
        a = analyze_text(page)
        assert all(v.test_id for v in a.values), [v.raw_name for v in a.values if not v.test_id]
    hb = next(v for v in analyze_text(CASES["pages"][0]).values if v.test_id == "hemoglobin")
    assert (hb.value, hb.flag) == (5.9, "low")


def test_server_document_reader_names_coded_rows():
    # the server document reader (docintel measurements) reads the same page and names the coded rows
    rows, _, _ = measurements([CASES["pages"][0]])
    ids = {r.get("test_id") for r in rows}
    assert {"hemoglobin", "platelets", "sodium", "potassium", "creatinine"} <= ids, rows


@pytest.mark.parametrize("name", ["T3", "T4", "Total T3", "Free T4", "B12", "HbA1c", "25-OH Vitamin D", "CA 125", "CA125", "CD4", "CD4 Count", "CO2"])
def test_real_names_with_digits_are_kept(name):
    assert strip_lab_codes(name) == name
