"""Accuracy track, report side (synthetic text only): poor-photo plausibility asks, lost decimals in spirometry,
lost digits against an upper limit, damaged height lines, and the acc1 label view of the scorer. Rule checks,
not clinical validation; the bounds in data/medical/kv_plausible.json await clinician review."""

from __future__ import annotations

import pytest

from medbridge.medical import evaluate as E
from medbridge.medical.extraction import extract, kv_plausible
from medbridge.medical.pipeline import analyze_report
from medbridge.medical.synthetic.generate import generate

HEAD = "Kovela Heart Clinic\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\n"
LAB = "Kovela Diagnostic Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nLaboratory Report\nReport Date: 17/05/2026\nTest | Result | Unit | Reference Range | Flag\n"
DAMAGED = "Sample rep0rted late\n"
PFT = "Pulmonary function test (spirometry) report\nParameter   Pre BD   Predicted   LLN   % Pred   Post BD\n"


def _one(page: str, doc_type: str) -> dict:
    ms = extract([page], doc_type).measurements
    assert len(ms) == 1, ms
    return ms[0]


def test_bounds_file_is_marked_for_clinician_review():
    assert kv_plausible() and all(it["low"] < it["high"] for it in kv_plausible())


@pytest.mark.parametrize("line,cand", [("Heart rate: 7 bpm", 7.0), ("Heart rate: 720 bpm", 720.0), ("LVEF: 92 %", 92.0), ("SpO2: 9 %", 9.0)])
def test_an_impossible_value_without_a_range_is_asked_about_never_shown(line, cand):
    m = _one(HEAD + "Echocardiography report\n" + line, "echo")
    assert m["value"] is None and m["value_text"] is None and m["status"] == "cannot_determine" and m["_candidate"] == cand


@pytest.mark.parametrize("line,v", [("Heart rate: 72 bpm", 72.0), ("LVEF: 25 %", 25.0), ("SpO2: 97 %", 97.0)])
def test_a_possible_value_is_still_shown(line, v):
    m = _one(HEAD + "Echocardiography report\n" + line, "echo")
    assert m["value"] == v


def test_a_withheld_number_still_raises_urgency_it_is_never_lowered():
    # 2.5 s read as 25 s on a poor photo: outside what is possible, asked about, but still past the 3 s pause rule
    a = analyze_report([HEAD + "Holter monitoring report\nLongest pause: 35 s\n"])
    (item,) = [m for m in a.extraction.measurements if m["name"].lower().startswith("longest pause")]
    assert item["value"] is None and item["_candidate"] == 35.0
    assert any(t.id == "pause_over_3s" for t in a.triage.triggers)


def test_spirometry_value_with_fewer_decimals_than_its_row_is_asked_about():
    page = PFT + "FEV1 (L)   2.2   3.51   2.81   65   2.63\nFVC (L)   3.69   4.37   3.50   84   3.69"
    ms = {m["name"]: m for m in extract([page], "pft").measurements}
    assert ms["FEV1"]["value"] is None and ms["FEV1"]["status"] == "cannot_determine" and ms["FEV1"]["_candidate"] == 2.2
    assert ms["FVC"]["value"] == 3.69


def test_a_lost_digit_against_an_upper_limit_on_a_damaged_page_is_asked_about():
    m = _one(LAB + DAMAGED + "SGPT (ALT) | 2 | U/L | < 40 |", "blood_test")
    assert m["value"] is None and m["status"] == "cannot_determine" and m["_candidate"] == 2.0


def test_a_small_value_against_an_upper_limit_on_a_clean_page_is_shown():
    # the printed limit itself (40) is not a previous result with more digits
    m = _one(LAB + "SGPT (ALT) | 2 | U/L | < 40 |", "blood_test")
    assert m["value"] == 2.0


@pytest.mark.parametrize("line", ["Heigt: 15 cm", "Heght: 165 cm", "Weigt: 6 kg"])
def test_a_damaged_height_or_weight_line_is_not_read_as_a_result(line):
    assert extract([PFT + line], "pft").measurements == []


def test_v1_view_drops_added_labels_and_acc1_leaves_medicine_fields_to_the_medicine_scorer():
    g = {"measurements": [{"name": "A", "value": 1.0}, {"name": "Epi", "value": 2.0, "label_added": "acc1"}, {"name": "Dose", "value": 500.0, "scope": "medicine"}]}
    assert [m["name"] for m in E.gold_measurements(g, "v1")] == ["A", "Dose"]
    assert [m["name"] for m in E.gold_measurements(g, "acc1")] == ["A", "Epi"]


def test_best_pair_match_does_not_let_a_neighbour_line_steal_a_reading():
    gold = [
        {"name": "Minimum heart rate", "page": 1, "line": "Minimum heart rate: 48 bpm"},
        {"name": "Maximum heart rate", "page": 1, "line": "Maximum heart rate: 142 bpm"},
    ]
    pred = [{"name": "Maximum heart rate", "source_page": 1, "source_line": "Maximum heart rate: 142 bpm"}]
    best = E._match_best(gold, pred)
    assert best[0][1] is None and best[1][1] is pred[0]


def test_added_labels_are_only_values_already_printed_on_their_line():
    docs = generate(120)
    added = [(d, m) for d in docs for m in d["gold"]["measurements"] if m.get("label_added")]
    assert added
    for d, m in added:
        assert m["value_text"] in m["line"] and m["line"] in d["pages"][m["page"] - 1]
