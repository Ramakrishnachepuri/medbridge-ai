"""WS4 4.6 follow-up (synthetic text written for these tests, not taken from any held-out document): the causes
behind the fresh held-out set's wrong-values-shown-as-clear and red-flag under-triage. Rule checks, not
clinical validation."""

from __future__ import annotations

import pytest

from medbridge.medical.extraction import extract
from medbridge.medical.pipeline import analyze_report

PREV_HEAD = "Laboratory Report\nTest   Result   Unit   Reference Range   Flag   Previous (02/03/2025)\n"
LAB = (
    "Nallamala Diagnostics\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nLaboratory Report\nReport Date: 09/04/2026\nTest | Result | Unit | Reference Range | Flag\n"
)


def _one(rows: str, head: str = PREV_HEAD):
    x = extract([head + rows], "blood_test")
    assert len(x.measurements) == 1, x.measurements
    return x.measurements[0]


# cause 1: a lost digit with only an upper limit printed, whose earlier result has as many digits
@pytest.mark.parametrize("row", ["Triglycerides | 17 | mg/dL | < 150 |  | 96", "Triglycerides              16    mg/dL        < 150    84"])
def test_lost_digit_under_an_upper_limit_with_a_same_length_earlier_result_is_asked(row):
    m = _one(row)
    assert m["value"] is None and m["status"] == "cannot_determine" and "digit may be lost" in m["unclear_reason"]


def test_a_low_value_under_an_upper_limit_is_still_clear_when_not_a_fifth_of_it():
    m = _one("Triglycerides | 45 | mg/dL | < 150 |  | 96")
    assert m["value"] == 45.0 and m["status"] == "normal"


# cause 2: a lost digit under the range's low end, decimals included, shown by the earlier result on the same row
def test_decimal_value_far_under_the_range_with_an_earlier_result_inside_it_is_asked():
    m = _one("Vitamin B12 | 21.5 | pg/mL | 200 - 900 | L | 415.0")
    assert m["value"] is None and "earlier result on this row" in m["unclear_reason"]


@pytest.mark.parametrize("row", ["Hemoglobin | 9.4 | g/dL | 13.0 - 17.0 | L | 13.6", "Vitamin B12 | 150 | pg/mL | 200 - 900 | L | 415"])
def test_a_true_fall_of_less_than_five_times_stays_clear(row):
    m = _one(row)
    assert m["value"] is not None and m["status"] == "low"


def test_a_value_at_a_critical_level_is_never_held_back_by_the_earlier_result():
    # asking would lower a critical value to a request to check the paper
    m = _one("Platelet Count | 16 | x10^3/uL | 150 - 450 | L | 231")
    assert m["value"] == 16.0 and m["status"] == "low"


# cause 3: a unit printed without its slash is damage on the row
def test_a_small_value_on_a_row_whose_unit_lost_its_slash_is_asked():
    m = _one("ALT (SGPT) | 3 | UL | < 40 |", LAB)
    assert m["value"] is None and m["status"] == "cannot_determine"


def test_the_same_row_with_its_unit_printed_whole_stays_as_read():
    m = _one("ALT (SGPT) | 31 | UL | < 40 |", LAB)
    assert m["value"] == 31.0


# cause 4: a test name whose first letter was read as a digit
def test_a_name_with_a_digit_for_its_first_letter_still_names_its_test():
    m = _one("5erum Potassium | 4.4 | mmol/L | 3.5 - 5.1 |", LAB)
    assert m["test_id"] == "potassium"


def test_a_possible_critical_value_on_a_damaged_row_with_such_a_name_raises_urgency():
    a = analyze_report([LAB + "5odium (Na+ | 116 | mmol/L | 135 - 145 | L\nPotassium | 4.2 | mmol/L | 3.5 - 5.1 |\n"])
    assert a.triage.urgency in ("within_24_hours", "emergency")
    assert any(t.source == "possible_critical" for t in a.triage.triggers)


# cause 5: a red-flag finding on a document whose type could not be read from a damaged title
SCAN = "Godavari Imaging Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nXq thoracic scn repo\nPatient Name: Test Person TP-ZZ01\n\nFindings\n- {finding}\nConclusion\n{finding}\n\nReported by: Dr. Synthetic Rao\n"


def test_a_red_flag_finding_on_an_unrecognised_document_still_raises_urgency():
    a = analyze_report([SCAN.format(finding="Posterior disc extrusion at T7-T8 compressing the spinal cord.")])
    assert a.type.type == "other"
    assert a.triage.urgency == "emergency" and "cord_compression" in a.triage.red_flags


def test_a_negated_red_flag_or_an_ordinary_finding_on_an_unrecognised_document_is_not_raised():
    for f in ("No cord compression is seen.", "Mild disc bulge at T7-T8."):
        a = analyze_report([SCAN.format(finding=f)])
        assert a.type.type == "other" and a.triage.urgency != "emergency" and not a.triage.red_flags


# the adapter error: a unitless count equal to the day of the report date was taken as a value restated in answer 1
HOLTER = (
    "Kaveri Heart Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nHolter monitor report\n"
    "Patient Name: Test Person TP-HQ21    Age: 58 years    Sex: Male\nReport Date: 2026-09-21    Sample ID: SYN-900021\n\n"
    "Recording duration: 24 hours\nMinimum heart rate: 52 bpm\nAverage heart rate: 71 bpm\nMaximum heart rate: 131 bpm\n"
    "Supraventricular ectopic beats (SVE): 21\n\nConclusion\nSinus rhythm throughout. No pauses recorded.\n\nReported by: Dr. Synthetic Iyer\n"
)


def test_a_count_equal_to_the_report_dates_day_is_not_a_restated_value():
    from medbridge.medical.quality import repeated_values

    a = analyze_report([HOLTER])
    assert a.answers is not None and repeated_values(a.answers) == []
    assert not any("value repeated" in i for i in a.issues)


def test_a_value_with_its_unit_restated_outside_answer_5_is_still_found():
    from medbridge.medical.quality import repeated_values

    a = analyze_report([HOLTER])
    b = {**a.answers, "a1_what_report": {**a.answers["a1_what_report"], "text": a.answers["a1_what_report"]["text"] + " The top rate was 131 bpm."}}
    assert repeated_values(b) == ["a1_what_report:131 bpm"]
