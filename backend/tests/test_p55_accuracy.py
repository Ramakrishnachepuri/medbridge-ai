"""P5.5 accuracy fixes (synthetic text only): answer 14 never invents a change, and a lost digit on a poorly
read page is asked about instead of shown as clear. Rule checks, not clinical validation."""

from __future__ import annotations

import pytest

from medbridge.medical.extraction import extract, name_reads_cleanly
from medbridge.medical.history import history_match, mark_history_unsure
from medbridge.medical.pipeline import analyze_report

LAB = "Kovela Diagnostic Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nLaboratory Report\nReport Date: 17/05/2026\nTest | Result | Unit | Reference Range | Flag\n"
PREV_HEAD = "Laboratory Report\nTest   Result   Unit   Reference Range   Flag   Previous (14/05/2025)\n"
UNSURE_EN = "Earlier results are shown, but the changes cannot be reliably determined from this document; see what cannot be determined."
DAMAGED = "Sample rep0rted late\n"  # a word with a digit where a letter belongs: read damage on the page


@pytest.mark.parametrize("name", ["Hemoglobin", "Platelet Count", "25-OH Vitamin D", "Serum Creatinine", "HbA1c"])
def test_known_cleanly_read_names_are_comparable(name):
    assert name_reads_cleanly(name)


@pytest.mark.parametrize("name", ["Tota1 RBC", "Serum Creatnine", "Glycate Hemoglobin (HbA1c)", "", "Zorbium Index"])
def test_misread_or_unknown_names_are_never_compared(name):
    assert not name_reads_cleanly(name)


def test_a_cleanly_printed_earlier_result_is_still_compared():
    x = extract([PREV_HEAD + "Hemoglobin | 12.5 | g/dL | 13.0 - 17.0 | L | 13.2"], "blood_test")
    assert x.previous == {"Hemoglobin": {"value": 13.2, "value_text": "13.2", "date": "14/05/2025"}} and x.previous_unsure == []


@pytest.mark.parametrize(
    "row,name",
    [
        ("25-OH Vitamin D | 15.5 | ng/mL | 30.0 - 100.0 | L | 7O.0", "25-OH Vitamin D"),  # earlier number misread (O for 0)
        ("Serum Creatnine | 1.4 | mg/dL | 0.7 - 1.3 | H | 1.1", "Serum Creatnine"),  # test name misread
    ],
)
def test_an_unreliable_earlier_result_is_listed_not_compared(row, name):
    x = extract([PREV_HEAD + row], "blood_test")
    assert x.previous == {} and x.previous_unsure == [name]
    assert any(u.startswith(name + ": the change since the earlier result cannot be reliably determined") for u in x.unclear)
    (m,) = x.measurements
    assert m["value"] is not None  # the current value itself is still read; only the change is refused


def test_answer_14_says_cannot_be_determined_and_lists_no_change():
    a = analyze_report([LAB.replace("Flag\n", "Flag | Previous (14/05/2025)\n") + "25-OH Vitamin D | 15.5 | ng/mL | 30.0 - 100.0 | L | 7O.0"])
    assert a.issues == []
    c = a.answers["a14_comparison"]
    assert c == {"available": False, "text": UNSURE_EN, "changes": []}
    assert "70" not in c["text"] and "7O" not in c["text"]
    for lang in ("te", "hi"):
        loc = a.localized(lang)
        assert loc["a14_comparison"]["changes"] == [] and a.check(loc) == []


def test_history_is_not_compared_on_a_misread_name():
    hist = [{"name": "Serum Creatnine", "value": 1.1, "value_text": "1.1", "unit": "mg/dL", "date": "2026-01-02"}]
    b = analyze_report([LAB + "Serum Creatnine | 1.4 | mg/dL | 0.7 - 1.3 | H"], previous=hist)
    assert b.issues == [] and b.answers["a14_comparison"] == {"available": False, "text": UNSURE_EN, "changes": []}
    assert any(s.startswith("Serum Creatnine: the change since the earlier result cannot be reliably determined") for s in b.answers["cannot_determine"])


def test_history_on_a_clean_name_is_still_compared_and_mark_is_a_no_op():
    hist = [{"test_id": "hemoglobin", "name": "Hemoglobin", "value": 12.1, "value_text": "12.1", "unit": "g/dL", "date": "2026-01-02"}]
    x = extract([LAB + "Hemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L"], "blood_test")
    assert history_match(x.measurements[0], hist) is hist[0]
    mark_history_unsure(x, hist)
    assert x.previous_unsure == []
    b = analyze_report([LAB + "Hemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L"], previous=hist)
    assert b.answers["a14_comparison"]["available"] and b.answers["a14_comparison"]["changes"][0]["previous_value"] == 12.1


def test_history_match_needs_the_same_unit_and_a_value():
    hist = [{"name": "Hemoglobin", "value": 12.1, "unit": "mmol/L"}]
    assert history_match({"name": "Hemoglobin", "value": 10.9, "unit": "g/dL"}, hist) is None
    assert history_match({"name": "Hemoglobin", "value": None, "unit": "g/dL"}, hist) is None


def test_a_lost_digit_on_a_damaged_page_is_asked_about_not_shown_as_clear():
    x = extract([LAB + DAMAGED + "Platelet Count | 15 | x10^3/uL | 150 - 410 | L"], "blood_test")
    (m,) = x.measurements
    assert m["value"] is None and m["value_text"] is None and m["status"] == "cannot_determine" and m["_candidate"] == 15.0
    assert any(u.startswith("Platelet Count: a digit may be lost") for u in x.unclear)


def test_the_possible_critical_check_still_sees_the_withheld_number():
    a = analyze_report([LAB + DAMAGED + "Platelet Count | 15 | x10^3/uL | 150 - 410 | L"])
    assert a.issues == [] and a.triage.urgency == "within_24_hours"
    assert any(t.id == "possible_critical_platelets" for t in a.triage.triggers)
    (item,) = a.answers["a5_measurements"]["items"]
    assert item.get("value") is None and "Not read clearly and left empty" in a.answers["a5_measurements"]["text"]


@pytest.mark.parametrize(
    "page",
    [
        LAB + "Platelet Count | 15 | x10^3/uL | 150 - 410 | L",  # no read damage on the page: the value is shown
        LAB + DAMAGED + "Hemoglobin | 6.5 | g/dL | 12.0 - 17.0 | L",  # a decimal value is not a dropped digit
        LAB + DAMAGED + "Platelet Count | 140 | x10^3/uL | 150 - 410 | L",  # same number of digits as the range
    ],
)
def test_true_low_values_are_still_shown(page):
    (m,) = extract([page], "blood_test").measurements
    assert m["value"] is not None and m["status"] == "low"


@pytest.mark.parametrize(
    "row,name",
    [
        # WS4 4.6, the known wrong comparison (held-out SYN-0461, poor photo): the "<" of "< 100" was lost and the earlier
        # 146 was read as "l46". The change was drawn from the reference limit 100; now it is asked about instead.
        ("LDL Cholesterol              161 *  mg/dL         100    l46", "LDL Cholesterol"),
        ("Hemoglobin | 12.5 | g/dL | 13.0 - 17.0 | L | I3.2", "Hemoglobin"),
        ("Hemoglobin | 12.5 | g/dL | 13.0 - 17.0 | L | O9", "Hemoglobin"),
    ],
)
def test_ws4_earlier_result_with_a_letter_for_its_first_digit_is_never_compared(row, name):
    x = extract([PREV_HEAD + row], "blood_test")
    assert x.previous == {} and x.previous_unsure == [name]


def test_ws4_vitamin_b12_style_names_still_read_and_clean_previous_still_compared():
    x = extract([PREV_HEAD + "Vitamin B12 | 180 | pg/mL | 200 - 900 | L | 210"], "blood_test")
    assert x.previous == {"Vitamin B12": {"value": 210.0, "value_text": "210", "date": "14/05/2025"}}
