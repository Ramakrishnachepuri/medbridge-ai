"""Reader fixes found while wiring document intelligence (saas-wire-docs, synthetic dev lines only).

1. "Total WBC Count" was matched by spelling to "total rbc count", so a white cell count was read as red cells and its
   status came from the wrong test. A close spelling match now never swaps a letter inside a short word (an
   abbreviation such as WBC/RBC, HDL/LDL, ALT/AST), and "total wbc count" / "total wbc" are catalog names for the WBC.
2. "Random Blood Glucose 540 mg/dL" was rated routine on the wire-docs base (7e61937); round 7 (1e84511) reads it as the
   random glucose and fires the emergency rule. Pinned here so it can not come back.
"""

import pytest

from medbridge.medical.extraction import measurements
from medbridge.medical.pipeline import analyze_report
from medbridge.reports.catalog import match_test

HEAD = "Sunrise Lab (synthetic)\nPatient Name : SYNTHETIC RF   Age/Sex : 48 Y / Male\nCOMPLETE BLOOD COUNT\n"


def _one(line):
    rows = measurements([HEAD + line])[0]
    assert len(rows) == 1, rows
    return rows[0]


@pytest.mark.parametrize("name", ["Total WBC Count", "TOTAL WBC COUNT", "Total WBC", "Total WBC Count (TLC)", "WBC Count"])
def test_a_white_cell_name_is_the_wbc_never_the_rbc(name):
    t = match_test(name)
    assert t is not None and t.id == "wbc"


def test_total_wbc_count_row_is_read_as_wbc_with_its_status():
    m = _one("Total WBC Count            2100      cells/cumm    4000 - 11000")
    assert m["test_id"] == "wbc" and m["value"] == 2100 and m["status"] == "low"


@pytest.mark.parametrize(
    "name,tid",
    [("Total RBC Count", "rbc"), ("RBC Count", "rbc"), ("HDL Cholestrol", "hdl"), ("LDL Cholestrol", "ldl")],
)
def test_neighbouring_abbreviations_keep_their_own_test(name, tid):
    t = match_test(name)
    assert t is not None and t.id == tid


@pytest.mark.parametrize("name,tid", [("Haemoglobn", "hemoglobin"), ("Platelet Cont", "platelets"), ("Serum Creatinne", "creatinine")])
def test_spelling_tolerance_on_long_words_and_dropped_letters_is_kept(name, tid):
    t = match_test(name)
    assert t is not None and t.id == tid


@pytest.mark.parametrize("probe,alias", [("total xbc count", "total rbc count"), ("hdl cholesterol", "ldl cholesterol"), ("t3 total", "t4 total")])
def test_a_close_match_that_swaps_a_letter_in_a_short_word_is_refused(probe, alias):
    from medbridge.reports.catalog import _short_token_changed

    assert _short_token_changed(probe, alias)


def test_random_blood_glucose_540_is_an_emergency():
    r = analyze_report([HEAD + "BIOCHEMISTRY\nRandom Blood Glucose       540       mg/dL         70 - 140\n"])
    g = [m for m in r.extraction.measurements if m["name"] == "Random Blood Glucose"]
    assert g and g[0]["test_id"] == "glucose_random" and g[0]["status"] == "high"
    assert r.triage.urgency == "emergency"
    assert "critical_glucose" in r.triage.red_flags
