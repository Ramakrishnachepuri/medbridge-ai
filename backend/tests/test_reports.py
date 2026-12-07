import json

import pytest

from medbridge.config import DATA_DIR
from medbridge.reports.analyze import analyze_bytes, analyze_text
from medbridge.reports.extract import ExtractionError, extract
from medbridge.reports.parse import parse_range

FAMILY = json.loads((DATA_DIR / "samples" / "family.json").read_text())


def _expected(member, report):
    return [(n, float(v), u, parse_range(r).text) for n, v, u, r in report["panels"]]


def _got(analysis):
    return [(v.raw_name, v.value, v.unit, v.ref.text if v.ref else None) for v in analysis.values]


@pytest.mark.parametrize("member", FAMILY["members"], ids=lambda m: m["id"])
def test_every_sample_pdf_extracts_exactly(member, reports_dir):
    for report in member["reports"]:
        a = analyze_bytes((reports_dir / f"{member['id']}-{report['date']}.pdf").read_bytes())
        assert a.method == "pdf-text"
        assert _got(a) == _expected(member, report)
        assert a.meta.patient == member["name"]
        assert a.meta.report_date == report["date"]
        assert a.meta.synthetic is True
        assert a.issues == []


@pytest.mark.ocr
@pytest.mark.parametrize("member", FAMILY["members"], ids=lambda m: m["id"])
def test_sample_png_extracts_exactly_with_ocr(member, reports_dir):
    report = member["reports"][-1]
    a = analyze_bytes((reports_dir / f"{member['id']}-{report['date']}.png").read_bytes())
    assert a.method == "ocr"
    assert a.ocr_confidence and a.ocr_confidence > 70
    assert _got(a) == _expected(member, report)


@pytest.mark.ocr
def test_scanned_pdf_falls_back_to_ocr(reports_dir):
    a = analyze_bytes((reports_dir / "venkat-2026-11-18-scanned.pdf").read_bytes())
    assert a.method == "ocr"
    assert len(a.values) == 11
    assert {v.name: v.flag for v in a.values}["Potassium"] == "high"


def test_quality_checks_catch_planted_errors(reports_dir):
    a = analyze_bytes((reports_dir / "quality-issues-sample.pdf").read_bytes())
    codes = {(i.code, i.test) for i in a.issues}
    assert ("implausible_value", "Hemoglobin") in codes
    assert ("flag_mismatch", "Fasting blood glucose") in codes
    assert ("missing_range", "TSH") in codes
    assert ("duplicate", "HbA1c") in codes
    assert ("unknown_test", "Lipoprotein (a)") in codes
    # SI unit is a known unit, so no implausible error for creatinine 88 umol/L
    assert not any(c == "implausible_value" and t == "Creatinine" for c, t in codes)
    ferritin = next(v for v in a.values if v.name == "Ferritin")
    assert (ferritin.comparator, ferritin.flag) == ("<", "low")


def test_explanations_in_three_languages(reports_dir):
    data = (reports_dir / "arjun-2025-12-10.pdf").read_bytes()
    for lang, marker in (("en", "above the range"), ("te", "ఎక్కువ"), ("hi", "ज़्यादा")):
        a = analyze_bytes(data, lang=lang)
        ldl = next(e for e in a.explanations if e.test == "LDL cholesterol")
        assert ldl.flag == "high"
        assert marker in ldl.text
        assert "141" in ldl.text and "< 130" in ldl.text
        assert a.machine_translated is (lang != "en")
        assert ldl.source_url == "https://medlineplus.gov/lab-tests/cholesterol-levels/"


@pytest.mark.parametrize(
    "data,msg",
    [
        (b"", "empty"),
        (b"hello this is not a report", "PDF, PNG or JPEG"),
        (b"%PDF-1.4 broken", "could not be opened"),
        (b"\x89PNG\r\n\x1a\n" + b"0" * 50, "could not be opened"),
    ],
)
def test_bad_files_give_clear_errors(data, msg):
    with pytest.raises(ExtractionError, match=msg):
        extract(data)


def test_size_limit():
    with pytest.raises(ExtractionError, match="larger than 1 MB"):
        extract(b"%PDF-" + b"0" * (1024 * 1024 + 10), max_mb=1)


def test_non_report_text_reports_no_values():
    a = analyze_text("Dear patient, your appointment is on Monday at 10.")
    assert a.values == []
    assert a.issues[0].code == "no_values"
