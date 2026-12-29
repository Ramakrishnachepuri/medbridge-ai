"""P5.Q answer quality layer (requirements 4.1, 4.2, 4.3, 4.4, 4.6, 4.7, 11.12; synthetic data only).

Proves on the first 300 synthetic documents and on targeted cases: every P5.Q answer passes the schema, the
policy and rule floor, number grounding, and the P5.Q hard checks (no generic filler, no value repeated outside
answers 5 and 14, answers consistent with each other) in English, Telugu and Hindi; wording names the result it
is about and the first step says who and when; terms are explained inline; Telugu and Hindi come from the
template file flagged for native review, with untranslated rule text marked and counted; banned phrases are
refused in all three languages; answer 14 compares with results printed on the report or with earlier results
from authorized history, grounded against that history; the P5.1 path is unchanged. These are rule and label
agreement checks, not clinical validation.
"""

from __future__ import annotations

import copy
import json
import re

import pytest

from medbridge.medical import evaluate
from medbridge.medical.answers import AnswerValidationError, validate_answers
from medbridge.medical.history import previous_from_records
from medbridge.medical.pipeline import P5QRulesAdapter, analyze_pages, analyze_report
from medbridge.medical.quality import (
    consistency_issues,
    explanation_metrics,
    generic_hits,
    quality_issues,
    repeated_values,
    templates,
)
from medbridge.medical.synthetic.generate import generate
from medbridge.medical.terms import term_base

LAB = "Kovela Diagnostic Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nLaboratory Report\nReport Date: 17/05/2026\nTest | Result | Unit | Reference Range | Flag\n"
HB_LOW = LAB + "Hemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L\nPlatelet Count | 250 | x10^3/uL | 150 - 410 |"
HIST = [{"test_id": "hemoglobin", "name": "Hemoglobin", "value": 12.1, "value_text": "12.1", "unit": "g/dL", "date": "2026-01-02"}]


@pytest.fixture(scope="module")
def docs():
    return generate(300)


@pytest.fixture(scope="module")
def analysed(docs):
    return [(d, analyze_report(d["observed_pages"])) for d in docs]


def test_every_answer_passes_all_checks_in_three_languages(analysed):
    n = 0
    for d, a in analysed:
        if a.answers is None:
            assert d["gold"]["type"] in ("prescription", "medicine_package")
            continue
        n += 1
        assert a.issues == [], (d["id"], a.issues)
        ans = validate_answers(a.answers)
        assert ans.provenance.pipeline == "p5q_rules" and ans.provenance.model is None
        assert ans.translation.status == "awaiting_clinician_review" and ans.translation.untranslated_segments == 0
        for lang in ("te", "hi"):
            la = a.localized(lang)
            assert a.check(la) == [], (d["id"], lang, a.check(la))
            lv = validate_answers(la)
            assert lv.language == lang and lv.translation.status == "ai_drafted_awaiting_native_review"
            assert lv.a11_urgency.tier == ans.a11_urgency.tier and lv.a9_specialist.primary == ans.a9_specialist.primary
            assert lv.a5_measurements.items == ans.a5_measurements.items
    assert n == 225


def test_wording_is_specific_and_does_not_repeat_values():
    a = analyze_report([HB_LOW])
    x = a.answers
    assert a.issues == [] and repeated_values(x) == []
    for f in ("a3_status", "a4_concern", "a6_meaning", "a10_why_specialist"):
        assert "Hemoglobin" in x[f]["text"], f
        assert "10.9" not in x[f]["text"], f
    assert "10.9 g/dL" in x["a5_measurements"]["text"]
    assert any("Hemoglobin" in s for s in x["a12_next_steps"]["items"][1:])
    assert any("Hemoglobin" in q for q in x["a13_questions"]["items"])
    first = x["a12_next_steps"]["items"][0]
    assert "general physician" in first and "1 to 2 weeks" in first
    m = explanation_metrics(x)
    assert m["specific"] == m["specific_of"] == 6 and m["actionable"] is True and m["generic_hits"] == 0


def test_the_p51_wording_repeated_values_and_the_metric_sees_it():
    old = analyze_pages([HB_LOW]).answers
    assert old["provenance"]["pipeline"] == "p51_rules"
    assert repeated_values(old) == ["a4_concern:10.9 g/dL"]


def test_generic_phrases_repeated_values_and_inconsistency_are_refused():
    x = analyze_report([HB_LOW]).answers
    bad = copy.deepcopy(x)
    bad["a6_meaning"]["text"] += " Please consult a healthcare professional for more details."
    bad["a4_concern"]["text"] = "Main concern: Hemoglobin is 10.9 g/dL."
    bad["a11_urgency"]["tier"] = "routine"
    issues = quality_issues(bad)
    assert any(i.startswith("generic phrase en:consult a healthcare professional") for i in issues)
    assert "value repeated outside answers 5 and 14: a4_concern:10.9 g/dL" in issues
    assert "consistency: urgency routine but a step gives a shorter time" in issues
    assert generic_hits("मुझे विभिन्न कारण पता हैं") == ["hi:विभिन्न कारण"]


def test_consistency_rules_between_answers():
    x = analyze_report([LAB + "Serum Potassium | 6.9 | mmol/L | 3.5 - 5.1 | H"]).answers
    assert x["a11_urgency"]["tier"] == "emergency" and consistency_issues(x) == []
    cases = {
        "seriousness emergency but urgency is not emergency": lambda y: y["a11_urgency"].update(tier="within_24_hours"),
        "urgency emergency but no step sends the person to emergency care": lambda y: y["a12_next_steps"].update(items=["Rest.", "Drink water.", "Wait."]),
        "status normal but urgency or seriousness raised": lambda y: y["a3_status"].update(status="normal"),
        "why-specialist answer does not name the suggested specialist": lambda y: y["a10_why_specialist"].update(text="A doctor can help."),
    }
    for want, mutate in cases.items():
        y = copy.deepcopy(x)
        mutate(y)
        assert want in consistency_issues(y), want
    z = copy.deepcopy(x)
    z["a14_comparison"] = {"available": True, "text": "x", "changes": [{"name": "Serum Potassium", "previous_value": 5.0, "current_value": 7.0, "unit": "mmol/L"}]}
    assert "comparison current value for Serum Potassium differs from answer 5" in consistency_issues(z)


def test_banned_phrases_are_refused_in_english_telugu_and_hindi():
    a = analyze_report([HB_LOW])
    for lang, phrase in (("en", "Stop taking metformin."), ("te", "మందు ఆపండి"), ("hi", "खुराक बढ़ाएं")):
        y = a.localized(lang)
        y["a6_meaning"]["text"] += " " + phrase
        with pytest.raises(AnswerValidationError, match="banned phrase"):
            validate_answers(y)


def test_telugu_and_hindi_come_from_the_flagged_templates_and_mark_english_rule_text():
    a = analyze_report([HB_LOW])
    te, hi = a.localized("te"), a.localized("hi")
    assert te["a11_urgency"]["text"] == templates()["t"]["a11.within_1_2_weeks"]["te"]
    assert hi["a3_status"]["text"].startswith("असामान्य")
    assert re.search(r"[\u0C00-\u0C7F]", te["a12_next_steps"]["items"][0]) and re.search(r"[\u0900-\u097F]", hi["a13_questions"]["items"][2])
    assert te["translation"]["untranslated_segments"] >= 1
    assert any(s.startswith(templates()["raw_prefix"]["te"]) for s in te["a7_possible_causes"]["items"])
    assert templates()["review"] == {"en": "awaiting_clinician_review", "te": "ai_drafted_awaiting_native_review", "hi": "ai_drafted_awaiting_native_review"}


def test_template_file_is_complete_and_has_no_dashes():
    t = templates()
    raw = json.dumps(t, ensure_ascii=False)
    assert not re.search("[\u2013\u2014]", raw)
    for group in ("t", "dir", "dir_short", "range_word", "trend", "doc_label", "spec", "why"):
        for k, v in t[group].items():
            assert set(v) == {"en", "te", "hi"}, (group, k)
            ph = [set(re.findall(r"\{(\w+)\}", v[lang])) for lang in ("en", "te", "hi")]
            assert ph[0] == ph[1] == ph[2], (group, k)
    from medbridge.medical.answers import SPECIALTIES

    assert set(t["spec"]) == set(SPECIALTIES) and set(t["why"]) == set(SPECIALTIES)


def test_terms_are_explained_inline_where_they_appear():
    a = analyze_report([LAB + "HbA1c | 7.9 | % | 4.0 - 5.6 | H\nSerum Creatinine | 1.0 | mg/dL | 0.7 - 1.3 |"])
    x = a.answers
    ids = {t["term_id"] for t in x["inline_terms"]}
    assert "hba1c" in ids
    m = explanation_metrics(x)
    assert m["terms_explained"] == m["terms_found"] > 0
    te = a.localized("te")
    t = next(t for t in te["inline_terms"] if t["term_id"] == "hba1c")
    assert t["lang"] == "en" and t["explanation"] == term_base().get("hba1c").en.plain  # no reviewed Telugu entry yet


def test_comparison_from_the_report_and_from_authorized_history(docs):
    rich = next(d for d in docs if d["gold"]["previous"])
    a = analyze_report(rich["pages"])
    assert a.issues == [] and a.answers["a14_comparison"]["available"]
    assert a.answers["a14_comparison"]["text"].startswith("Compared with the earlier result printed on this report")
    b = analyze_report([HB_LOW], previous=HIST)
    assert b.issues == [] and b.numbers_ungrounded == 0
    t = b.answers["a14_comparison"]["text"]
    assert t.startswith("Compared with your earlier report in your records (2026-01-02)")
    assert "Hemoglobin was 12.1 g/dL and is now 10.9 g/dL: lower than before, now outside the range" in t
    assert b.answers["a14_comparison"]["changes"] == [{"name": "Hemoglobin", "previous_value": 12.1, "previous_date": "2026-01-02", "current_value": 10.9, "unit": "g/dL"}]
    assert any("earlier report" in s and "Hemoglobin" in s for s in b.answers["a12_next_steps"]["items"])
    assert b.check(b.localized("hi")) == []
    c = analyze_report([HB_LOW], previous=[{**HIST[0], "unit": "mmol/L"}])
    assert not c.answers["a14_comparison"]["available"] and "same unit" in c.answers["a14_comparison"]["text"]
    d = analyze_report([HB_LOW])
    assert not d.answers["a14_comparison"]["available"] and "nothing to compare" in d.answers["a14_comparison"]["text"]


def test_history_numbers_are_grounded_only_against_the_history_given():
    a = analyze_report([HB_LOW], previous=HIST)
    forged = copy.deepcopy(a.answers)
    forged["a14_comparison"]["text"] = forged["a14_comparison"]["text"].replace("12.1", "13.4")
    assert any("ungrounded numbers" in i for i in a.check(forged))


def test_previous_from_records_uses_only_clear_confirmed_earlier_values():
    records = {
        "reports": [
            {
                "id": "r3",
                "report_date": "2026-06-01",
                "label": "device_ocr_confirmed",
                "values": [{"test_id": "hemoglobin", "name": "Hemoglobin", "value": 9.0, "value_text": "9.0", "unit": "g/dL"}],
            },
            {
                "id": "r2",
                "report_date": "2026-03-01",
                "label": "patient_entered",
                "values": [
                    {"test_id": "hemoglobin", "name": "Hemoglobin", "value": 11.5, "value_text": "11.5", "unit": "g/dL"},
                    {"test_id": "tsh", "name": "TSH", "value": None, "value_text": "", "unit": "uIU/mL", "unreadable": True},
                    {"test_id": "crp", "name": "CRP", "value": 0.5, "value_text": "<0.5", "comparator": "<", "unit": "mg/L"},
                ],
            },
            {
                "id": "r1",
                "report_date": "2026-01-02",
                "label": "device_ocr_confirmed",
                "values": [{"test_id": "hemoglobin", "name": "Hemoglobin", "value": 12.1, "value_text": "12.1", "unit": "g/dL"}],
            },
            {"id": "r0", "report_date": "2025-12-01", "label": "sample_data", "values": [{"test_id": "ldl", "name": "LDL", "value": 99, "value_text": "99", "unit": "mg/dL"}]},
        ]
    }
    prev = previous_from_records(records, before="2026-05-17")
    assert prev == [{"test_id": "hemoglobin", "name": "Hemoglobin", "value": 11.5, "value_text": "11.5", "unit": "g/dL", "date": "2026-03-01", "source": "records:patient_entered"}]
    assert previous_from_records({"reports": None}) == [] and previous_from_records(None) == []


def test_a_picture_without_text_is_honest_in_every_language():
    a = analyze_report(["SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT"])
    assert a.issues == []
    for lang in ("en", "te", "hi"):
        x = a.localized(lang)
        assert a.check(x) == []
        assert not x["a3_status"]["determinable"] and x["cannot_determine"] and x["a12_next_steps"]["items"] == []


def test_personal_data_path_calls_no_model():
    a = analyze_report([HB_LOW], data_class="personal")
    assert a.answers["provenance"]["data_class"] == "personal" and a.answers["provenance"]["model"] is None and a.issues == []


def test_harness_metrics_before_and_after_on_the_first_100(docs):
    before, _ = evaluate.run(docs[:100], evaluate.make_adapter("p51_rules", [], "observed"), "observed")
    after, _ = evaluate.run(docs[:100], P5QRulesAdapter(), "observed")
    eq = after["explanation_quality"]
    assert eq["generic_phrase_hits"] == 0 and eq["repeated_values"] == 0 and eq["consistency_issues"] == 0
    assert before["explanation_quality"]["repeated_values"] > 0
    assert eq["specificity"] > before["explanation_quality"]["specificity"]
    assert after["hallucination"]["ungrounded_numbers"] == 0 and after["errors"] == 0 and after["urgency"]["red_flag_under_triage"] == 0
    assert after["urgency"]["exact"] == before["urgency"]["exact"] and after["specialist"]["primary_agreement"] == before["specialist"]["primary_agreement"]
    for lang in ("te", "hi"):
        ml = after["multilingual"][lang]
        assert ml["produced"] == ml["schema_valid"] == after["answers_14"]["produced"] and ml["docs_with_issues"] == 0 and ml["banned_phrase_hits"] == 0
    assert after["explanation_quality"]["rubric"] == "awaiting clinician review" and after["clinician_reference"]["reviewed"] == 0
    assert evaluate.make_adapter("p5q_rules", [], "observed").name == "p5q_rules"
