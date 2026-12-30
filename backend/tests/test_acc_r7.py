"""ACC round 7 report fixes (mechanisms found at the single held-out 9 scoring; fixed and measured on NEW dev10).

mg% (mg per 100 mL) is mg/dL, also printed "mg %"; a glucose name carries its timing anywhere in the name and is never
matched by spelling to a test of another timing. Synthetic lines only.
"""

import pytest

from medbridge.medical.extraction import measurements
from medbridge.medical.pipeline import analyze_report
from medbridge.reports.catalog import match_test, norm_unit

HEAD = "Sunrise Lab (synthetic)\nPatient Name : SYNTHETIC R7   Age/Sex : 48 Y / Male\n"


def _one(line):
    rows = measurements([HEAD + line])[0]
    assert len(rows) == 1, rows
    return rows[0]


@pytest.mark.parametrize("unit", ["mg%", "mg %", "mgs%", "MG%"])
def test_mg_percent_is_read_as_mg_per_dl(unit):
    m = _one(f"Serum Uric Acid             8.6       {unit}     3.0 - 7.0")
    assert m["value"] == 8.6 and m["status"] == "high"
    assert norm_unit(m["unit"]) == "mg/dl"


@pytest.mark.parametrize(
    "name,tid",
    [
        ("Blood Glucose (Random)", "glucose_random"),
        ("Blood Sugar - Random", "glucose_random"),
        ("Glucose, Random (Plasma)", "glucose_random"),
        ("Sugar (Random)", "glucose_random"),
        ("Blood Glucose (Fasting)", "glucose_fasting"),
        ("Blood Sugar - Fasting", "glucose_fasting"),
        ("Sugar (Fasting)", "glucose_fasting"),
        ("Blood Glucose (PP)", "glucose_pp"),
        ("Blood Sugar - Post Prandial", "glucose_pp"),
        ("Glucose, Post Prandial", "glucose_pp"),
    ],
)
def test_a_glucose_name_takes_the_timing_printed_in_it(name, tid):
    t = match_test(name)
    assert t is not None and t.id == tid


def test_a_glucose_name_without_a_timing_is_not_guessed_by_spelling():
    """Before, "Blood Glucose (Random)" lost its bracket and "blood glucose" was matched to the post-meal test."""
    assert match_test("Blood Glucose") is None
    assert match_test("Blood Glucose (Random) (Fasting)") is None  # two timings: not guessed


@pytest.mark.parametrize(
    "line",
    [
        "Blood Glucose (Random)      512       mg%     < 140",
        "Glucose, Random (Plasma) : 534 mg % (< 140)",
        "Blood Sugar - Fasting       454       mg %    70 - 100",
    ],
)
def test_a_critical_glucose_in_mg_percent_is_an_emergency(line):
    a = analyze_report([HEAD + line])
    assert a.triage.urgency == "emergency"


def test_mg_percent_does_not_change_a_normal_page():
    a = analyze_report([HEAD + "Blood Glucose (Fasting)     88        mg%     70 - 100\nS. Creatinine : 0.9 mg% (0.6 - 1.2)"])
    assert {m["status"] for m in a.extraction.measurements} == {"normal"}
    assert a.triage.urgency == "routine"


@pytest.mark.parametrize(
    "line",
    [
        "HbA1c (Glycated Haemoglobin)  #.9         %             Up to 5.7",
        "HbA1c                         #.9         %             4.0 - 5.7",
        "Thrombocyte Count             #.58        lakhs/cumm    1.50 - 4.10",
        "Glucose (Random)              4#2         mg/dL         < 140",
        "Haemoglobin                   ?.4         g/dL          12.0 - 15.0",
    ],
)
def test_a_smudged_value_is_asked_never_read_from_the_range(line):
    """Before, "HbA1c #.9 % Up to 5.7" was read as 5.7 (the range bound) and other smudged rows were dropped."""
    m = _one(line)
    assert m["value"] is None and m["status"] == "cannot_determine"


def test_a_hash_in_the_header_is_not_a_smudged_row():
    rows = measurements([HEAD + "Bill No : #4521   Sample # 12\nHbA1c (Glycated Haemoglobin)  6.9   %   Up to 5.7"])[0]
    assert [(r["value"], r["status"]) for r in rows] == [(6.9, "high")]
