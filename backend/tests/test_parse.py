import pytest

from medbridge.reports.parse import compute_flag, parse_line, parse_range


@pytest.mark.parametrize(
    "text,low,high,lo_inc,hi_inc",
    [
        ("12.0 - 15.5", 12.0, 15.5, True, True),
        ("(70-99)", 70, 99, True, True),
        ("30 to 100", 30, 100, True, True),
        ("< 200", None, 200, True, False),
        ("<= 40", None, 40, True, True),
        ("Up to 40", None, 40, True, True),
        ("> 40", 40, None, False, True),
        (">= 60", 60, None, True, True),
    ],
)
def test_parse_range(text, low, high, lo_inc, hi_inc):
    r = parse_range(text)
    assert (r.low, r.high, r.low_inclusive, r.high_inclusive) == (low, high, lo_inc, hi_inc)


@pytest.mark.parametrize("text", ["", "n/a", "15 - 12", "see note"])
def test_bad_ranges_are_rejected(text):
    assert parse_range(text) is None


def test_flags_use_only_the_reports_range():
    assert compute_flag(141, parse_range("< 130")) == "high"
    assert compute_flag(130, parse_range("< 130")) == "high"  # strict "<"
    assert compute_flag(129.9, parse_range("< 130")) == "normal"
    assert compute_flag(40, parse_range("> 40")) == "low"  # strict ">"
    assert compute_flag(40, parse_range(">= 40")) == "normal"
    assert compute_flag(12.0, parse_range("12.0 - 15.5")) == "normal"  # bounds inclusive
    assert compute_flag(11.9, parse_range("12.0 - 15.5")) == "low"
    assert compute_flag(15.6, parse_range("12.0 - 15.5")) == "high"
    assert compute_flag(5, None) == "unknown"


def test_censored_values():
    assert compute_flag(5, parse_range("15 - 150"), "<") == "low"
    assert compute_flag(0.5, parse_range("0 - 1"), "<") == "normal"
    assert compute_flag(0.5, parse_range("0.2 - 1"), "<") == "unknown"
    assert compute_flag(90, parse_range("> 60"), ">") == "normal"


@pytest.mark.parametrize(
    "line,name,value,unit,rng,flag",
    [
        ("Haemoglobin : 11.2 g/dl (12 - 15)", "Hemoglobin", 11.2, "g/dL", "12 - 15", "low"),
        ("Glucose, Fasting 126 mg/dL 70-100", "Fasting blood glucose", 126, "mg/dL", "70 - 100", "high"),
        ("Vitamin D (25-OH) 18.5 L ng/mL 30 to 100", "Vitamin D (25-OH)", 18.5, "ng/mL", "30 - 100", "low"),
        ("WBC Count 7.2 x10^3/uL 4.0 - 11.0", "White blood cell count", 7.2, "x10^3/uL", "4.0 - 11.0", "normal"),
        ("WBC Count 7.2 x1043/uL 4.0 - 11.0", "White blood cell count", 7.2, "x10^3/uL", "4.0 - 11.0", "normal"),  # OCR misread
        ("TSH 5.8 H mlU/L 0.4 - 4.0", "TSH", 5.8, "mIU/L", "0.4 - 4.0", "high"),  # OCR misread
        ("Platelets 2.1 lakh/cumm 1.5 - 4.1", "Platelet count", 2.1, "lakh/cumm", "1.5 - 4.1", "normal"),
        ("ALT (SGPT) 38 U/L 7-56", "ALT", 38, "U/L", "7 - 56", "normal"),
        ("INR 1.1 0.8 - 1.2", "INR", 1.1, "", "0.8 - 1.2", "normal"),
    ],
)
def test_parse_result_lines(line, name, value, unit, rng, flag):
    v = parse_line(line)
    assert v is not None
    assert (v.name, v.value, v.unit, v.ref.text, v.flag) == (name, value, unit, rng, flag)


@pytest.mark.parametrize("line", ["Age: 34 years", "Report Date: 2026-11-18", "Page 1 of 2", "Test Result Flag Unit Reference Range", "Sample ID: DEMO-1"])
def test_non_result_lines_are_ignored(line):
    assert parse_line(line) is None
