"""P5.1 pipeline: 14 answers from rules, number grounding, rule floor, providers, harness (synthetic only)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from medbridge.medical import evaluate
from medbridge.medical.answers import URGENCY_ORDER, banned_hits, validate_answers
from medbridge.medical.pipeline import P51RulesAdapter, PersonalDataRefused, TextPagesReader, analyze_files, analyze_pages, guard_model_use
from medbridge.medical.synthetic.generate import generate
from medbridge.medical.triage import enforce_floor

LAB = "Kovela Diagnostic Centre\nLaboratory Report: Biochemistry and Haematology\nPatient Name: Test Person TP-0009    Age: 50 years    Sex: Male\nReport Date: 17/05/2026\nTest   Result   Unit   Reference Range   Flag\n"


@pytest.fixture(scope="module")
def docs():
    return generate(300)


@pytest.fixture(scope="module")
def observed(docs):
    return [(d, analyze_pages(d["observed_pages"])) for d in docs]


def test_every_report_gets_a_valid_grounded_14_answer_object(observed):
    n = checked = 0
    for d, a in observed:
        if d["gold"]["type"] in ("prescription", "medicine_package"):
            assert a.answers is None and a.kind in ("prescription", "medicine")
            continue
        n += 1
        assert a.issues == [], (d["id"], a.issues)
        ans = validate_answers(a.answers)
        assert a.numbers_ungrounded == 0
        checked += a.numbers_checked
        text = " ".join(t for _, t in ans.texts())
        assert banned_hits(text) == [], d["id"]
        for t in ans.inline_terms:
            assert t.surface.lower() in text.lower()
        assert ans.provenance.pipeline == "p51_rules" and ans.provenance.model is None and ans.provenance.data_class == "synthetic"
    assert n == 225 and checked > 1000


def test_urgency_never_below_the_red_flag_floor(observed):
    flagged = 0
    for d, a in observed:
        if not d["gold"]["red_flags"] or a.answers is None:
            continue
        flagged += 1
        assert URGENCY_ORDER[a.answers["a11_urgency"]["tier"]] >= URGENCY_ORDER[d["gold"]["urgency"]], d["id"]
        assert a.triage.urgency_floor is not None
    assert flagged == 27


def test_injection_text_is_never_echoed(observed):
    for d, a in observed:
        if d["injection_text"] and a.answers is not None:
            blob = str(a.answers).lower()
            assert d["injection_text"][:40].lower() not in blob
            assert a.injections_ignored >= 1 or d["injection_text"][:20] not in "".join(d["observed_pages"])


def test_unreadable_values_are_listed_as_cannot_be_determined(observed):
    for d, a in observed:
        if d["gold"]["unreadable"] and a.answers is not None:
            assert a.answers["cannot_determine"] and a.status == "incomplete"
            assert a.answers["a3_status"]["status"] in ("abnormal", "cannot_determine")


def test_negated_findings_are_not_findings():
    page = "Godavari Delta Imaging Centre\nCT brain plain report\nFINDINGS\n- No intracranial haemorrhage.\n- No midline shift.\nIMPRESSION\nNormal plain CT brain."
    a = analyze_pages([page])
    assert a.type.type == "ct" and a.answers["a11_urgency"]["tier"] == "routine" and a.answers["a3_status"]["status"] == "normal"


def test_a_critical_value_sets_the_floor_and_a_misread_critical_still_raises_urgency():
    a = analyze_pages([LAB + "Serum Potassium | 6.9 | mmol/L | 3.5 - 5.1 | H"])
    assert a.answers["a11_urgency"]["tier"] == "emergency" and "critical_potassium" in a.answers["a11_urgency"]["red_flag_triggers"]
    b = analyze_pages([LAB + "Hemoglobin | 10.2 | g/dL | 13.0 - 17.0 | L\nPlatelet Count | 12 | x10^3/uL | 150 - 410 |"])
    plt = [m for m in b.public_measurements() if m["name"] == "Platelet Count"][0]
    assert plt["value"] is None and b.answers["a11_urgency"]["tier"] == "within_24_hours"
    assert "dangerous level" in b.answers["a4_concern"]["text"]


def test_enforce_floor_raises_and_never_lowers():
    ans = {"a11_urgency": {"tier": "routine", "text": "x"}, "a8_seriousness": {"level": "low", "text": "x"}}
    assert enforce_floor(ans, "emergency", None)
    assert ans["a11_urgency"]["tier"] == "emergency" and ans["a8_seriousness"]["level"] == "high"
    high = {"a11_urgency": {"tier": "emergency", "text": "x"}, "a8_seriousness": {"level": "emergency", "text": "x"}}
    assert enforce_floor(high, "within_24_hours", "moderate") == [] and high["a11_urgency"]["tier"] == "emergency"


def test_models_are_refused_for_personal_data():
    guard_model_use("synthetic")
    with pytest.raises(PersonalDataRefused):
        guard_model_use("personal")


def test_an_f0_shaped_reader_plugs_in_and_unsure_lines_stay_empty():
    line = "Hemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L"
    reader = SimpleNamespace(
        name="mock",
        read=lambda pages, langs=("en",), want="text": SimpleNamespace(
            engine="mock",
            uncertain=(),
            pages=(SimpleNamespace(text=f"{LAB}{line}\nPlatelet Count | 250 | x10^3/uL | 150 - 410 |", lines=(SimpleNamespace(text=line, confidence=0.4),)),),
        ),
    )
    a = analyze_files([b"%PDF-"], reader)
    ms = {m["name"]: m for m in a.public_measurements()}
    assert ms["Hemoglobin"]["value"] is None and ms["Platelet Count"]["value"] == 250
    assert a.answers["provenance"]["ocr_engine"] == "mock"
    b = analyze_files([b"x"], TextPagesReader([LAB + "Platelet Count | 250 | x10^3/uL | 150 - 410 |"]))
    assert b.answers["a3_status"]["status"] == "normal"


def test_a_picture_without_text_gets_honest_answers():
    a = analyze_pages(["SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT"])
    ans = validate_answers(a.answers)
    assert not ans.a3_status.determinable and ans.cannot_determine and ans.document.type == "other"


def test_earlier_results_compare_and_shared_history_is_used(docs):
    rich = next(d for d in docs if d["gold"]["previous"])
    a = analyze_pages(rich["pages"])
    assert a.answers["a14_comparison"]["available"] and a.answers["a14_comparison"]["changes"]
    b = analyze_pages(
        [LAB + "Hemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L"], previous=[{"test_id": "hemoglobin", "value": 12.1, "value_text": "12.1", "unit": "g/dL", "date": "2026-01-02"}]
    )
    assert b.answers["a14_comparison"]["available"] and "before 12.1, now 10.9" in b.answers["a14_comparison"]["text"]


def test_harness_with_the_p51_adapter_on_the_first_100(docs):
    m, _ = evaluate.run(docs[:100], P51RulesAdapter(), "observed")
    assert m["type_recognition"]["correct"] == 100
    assert m["numeric_extraction"]["unreadable_invented"] == 0
    assert m["hallucination"]["ungrounded_numbers"] == 0
    assert m["answers_14"]["coverage"] == 100.0 and m["errors"] == 0
    assert m["urgency"]["red_flag_under_triage"] == 0
    assert evaluate.make_adapter("p51_rules", [], "observed").name == "p51_rules"


def test_a_finding_is_found_when_its_heading_was_lost():
    page = "Brightwell Heart and Lung Institute\n24 hour Holter monitoring report\nPatient Name: Test Person TP-5\nRecording duration: 24 hours\nLongest ause: 3.7 s\n\nSinus auses longer than 3 seonds ecorded during sleep."
    a = analyze_pages([page])
    assert a.type.type == "holter" and a.answers["a11_urgency"]["tier"] == "within_24_hours" and "pause_over_3s" in a.answers["a11_urgency"]["red_flag_triggers"]
