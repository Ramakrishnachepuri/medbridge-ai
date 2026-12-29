"""P5.0: the 14-answer schema (types, validation, cannot-determine fields, inline terms, policy floors).

Synthetic only. The positive case is the spirometry worked example from assessment 20.19 (fictional
hospital and person); it must validate and pass the number grounding check.
"""

import copy

import pytest

from medbridge.medical.answers import (
    CANNOT_DETERMINE,
    DOC_TYPES,
    SPECIALTIES,
    AnswerValidationError,
    banned_hits,
    check_policy,
    json_schema,
    validate_answers,
)
from medbridge.medical.grounding import check_answers

SPIRO_SOURCE = """Sunrise Multispeciality Hospital (synthetic)
SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT
Pulmonary function test (spirometry)   Date: 2026-12-18
Parameter   Pre BD   Predicted   LLN   % Pred   Post BD
FEV1 (L)   2.31   3.40   2.72   68   2.70
FVC (L)   3.62   4.26   3.40   85   3.68
FEV1/FVC   0.64   -   0.69   -   0.71
FEF25-75 (L/s)   1.42   3.16   -   45   -
Previous test 2025-11-20: FEV1 2.48 L, FVC 3.66 L, FEV1/FVC 0.67
[Figure: flow-volume loop]
Interpretation: Moderate obstructive pattern with significant bronchodilator response.
"""


def spiro_answers() -> dict:
    def t(text, **kw):
        return {"text": text, **kw}

    return {
        "schema_version": "p5.answers.v1",
        "language": "en",
        "document": {
            "type": "pft",
            "type_confidence": 0.96,
            "title": "Spirometry (lung function test)",
            "date": "2026-12-18",
            "source_name": "Sunrise Multispeciality Hospital (synthetic)",
            "pages": 1,
            "languages": ["en"],
        },
        "a1_what_report": t(
            "A breathing test (spirometry, also called a lung function test) done on 2026-12-18. It measures how much air you can blow out and how fast, before and after an inhaler medicine.",
            terms=["spirometry"],
        ),
        "a2_what_it_says": t("Air comes out of your lungs more slowly than expected for your age, height and sex. After the inhaler medicine it improved clearly."),
        "a3_status": {"text": "Abnormal before the inhaler medicine. After it, the main ratio was back within the normal limit.", "status": "abnormal"},
        "a4_concern": t("Narrowed airways (the report calls it an obstructive pattern) that open up well with medicine.", terms=["obstructive_pattern"]),
        "a5_measurements": {
            "items": [
                {
                    "name": "FEV1",
                    "value": 2.31,
                    "value_text": "2.31",
                    "unit": "L",
                    "range_text": ">= 2.72",
                    "range_low": 2.72,
                    "range_high": None,
                    "status": "low",
                    "source_page": 1,
                    "source_line": "FEV1 (L)   2.31   3.40   2.72   68   2.70",
                },
                {
                    "name": "FEV1/FVC",
                    "value": 0.64,
                    "value_text": "0.64",
                    "unit": "",
                    "range_text": ">= 0.69",
                    "range_low": 0.69,
                    "range_high": None,
                    "status": "low",
                    "source_page": 1,
                    "source_line": "FEV1/FVC   0.64   -   0.69   -   0.71",
                },
                {
                    "name": "FVC",
                    "value": 3.62,
                    "value_text": "3.62",
                    "unit": "L",
                    "range_text": ">= 3.40",
                    "range_low": 3.40,
                    "range_high": None,
                    "status": "normal",
                    "source_page": 1,
                    "source_line": "FVC (L)   3.62   4.26   3.40   85   3.68",
                },
            ],
            "text": "Low before medicine: FEV1 2.31 L (68% of expected), FEV1/FVC 0.64 (lower limit 0.69), FEF25-75 1.42 L/s (45%). Near normal: FVC 3.62 L (85%). After medicine: FEV1 rose by 390 mL to 2.70 L; FEV1/FVC 0.71.",
        },
        "a6_meaning": t(
            "FEV1 is how much air you blow out in the first second. A low FEV1 with a low FEV1/FVC ratio means the air is held back by narrow airways, not by small lungs.",
            terms=["fev1", "fev1_fvc"],
        ),
        "a7_possible_causes": {"text": "This pattern is commonly seen with asthma. COPD can also cause it. This test alone cannot tell which one it is.", "items": []},
        "a8_seriousness": {"text": "Moderate, not an emergency. Your FEV1 is 170 mL lower than last year, which is worth discussing.", "level": "moderate"},
        "a9_specialist": {
            "text": "A pulmonologist (chest and lung specialist). If that is hard to reach, start with a general physician.",
            "primary": "pulmonology",
            "alternative": "general_physician",
        },
        "a10_why_specialist": t("They confirm the cause, decide whether you need regular inhaler treatment and check inhaler technique."),
        "a11_urgency": {
            "text": "See a doctor within 1 to 2 weeks. Go to emergency care now if you are breathless at rest or your lips turn blue.",
            "tier": "within_1_2_weeks",
            "red_flag_triggers": ["breathless at rest", "blue lips"],
        },
        "a12_next_steps": {
            "items": [
                "Book a pulmonologist visit.",
                "Take this report and the one from 2025-11-20.",
                "Note when you cough or wheeze.",
                "Do not change any inhaler on your own; ask your doctor.",
            ]
        },
        "a13_questions": {"items": ["Is this asthma, COPD or something else?", "Why is my FEV1 lower than last year?", "Do I need more tests?"]},
        "a14_comparison": {
            "available": True,
            "text": "2025-11-20: FEV1 2.48 L, FEV1/FVC 0.67. Now: FEV1 2.31 L, FEV1/FVC 0.64. FVC about the same (3.66 L, now 3.62 L).",
            "changes": [{"name": "FEV1", "previous_value": 2.48, "previous_date": "2025-11-20", "current_value": 2.31, "unit": "L"}],
        },
        "cannot_determine": ["The diagnosis, the cause, or anything from the shape of the flow-volume curve beyond its printed numbers."],
        "inline_terms": [
            {
                "term_id": "spirometry",
                "surface": "spirometry",
                "explanation": "A breathing test that measures how much air you can blow out and how fast.",
                "lang": "en",
                "source": "p5.terms.en.v0.1-draft",
            }
        ],
        "provenance": {"pipeline": "test_fixture", "kb_version": "p5.terms.en.v0.1-draft", "data_class": "synthetic"},
    }


def _issues(obj) -> str:
    with pytest.raises(AnswerValidationError) as e:
        validate_answers(obj)
    return " | ".join(e.value.issues)


def test_worked_example_validates_and_every_number_is_grounded():
    ans = validate_answers(spiro_answers())
    assert ans.document.type == "pft"
    res = check_answers(ans, SPIRO_SOURCE)
    assert res.ok, (res.ungrounded, res.unit_mismatches, res.missing_dates)
    assert res.derived >= 2  # 390 mL and 170 mL are differences of printed values
    assert res.checked > 20


def test_open_type_list_with_other_needs_a_label():
    obj = spiro_answers()
    obj["document"]["type"] = "sleep_study"
    assert "not in the open list" in _issues(obj)
    obj["document"]["type"] = "other"
    assert "type_label" in _issues(obj)
    obj["document"]["type_label"] = "sleep study report"
    validate_answers(obj)
    assert "other" in DOC_TYPES and len(DOC_TYPES) >= 21


def test_unknown_field_is_rejected():
    obj = spiro_answers()
    obj["diagnosis"] = "asthma"
    assert "Extra inputs are not permitted" in _issues(obj)


@pytest.mark.parametrize("field", ["a1_what_report", "a4_concern", "a7_possible_causes", "a14_comparison", "cannot_determine", "provenance"])
def test_every_answer_is_required(field):
    obj = spiro_answers()
    del obj[field]
    assert field in _issues(obj)


def test_not_determinable_answer_must_say_so_and_give_a_reason():
    obj = spiro_answers()
    obj["a4_concern"] = {"text": "Unclear.", "determinable": False, "reason": "page cut off"}
    assert "cannot be reliably determined" in _issues(obj)
    obj["a4_concern"] = {"text": CANNOT_DETERMINE, "determinable": False}
    assert "needs a reason" in _issues(obj)
    obj["a4_concern"] = {"text": CANNOT_DETERMINE, "determinable": False, "reason": "the impression section is missing"}
    validate_answers(obj)


def test_cannot_determine_list_required_when_anything_is_unknown():
    obj = spiro_answers()
    obj["cannot_determine"] = []
    validate_answers(obj)  # everything known: may be empty
    obj["a4_concern"] = {"text": CANNOT_DETERMINE, "determinable": False, "reason": "missing section"}
    assert "cannot_determine is empty" in _issues(obj)


def test_unreadable_value_stays_empty():
    obj = spiro_answers()
    m = obj["a5_measurements"]["items"][0]
    m["value"] = None
    assert "cannot_determine" in _issues(obj)
    m["status"] = "cannot_determine"
    m["value_text"] = None
    obj["cannot_determine"] = ["FEV1 could not be read."]
    validate_answers(obj)
    m["value_text"] = "2.31"
    assert "keeps value_text empty" in _issues(obj)


def test_read_value_cannot_be_marked_cannot_determine():
    obj = spiro_answers()
    obj["a5_measurements"]["items"][0]["status"] = "cannot_determine"
    assert "cannot have status cannot_determine" in _issues(obj)


def test_overall_normal_conflicts_with_abnormal_values():
    obj = spiro_answers()
    obj["a3_status"]["status"] = "normal"
    assert "a3_status is normal" in _issues(obj)


def test_possible_causes_need_a_cannot_tell_line():
    obj = spiro_answers()
    obj["a7_possible_causes"] = {"text": "This pattern is commonly seen with asthma.", "items": ["COPD"]}
    assert "cannot tell" in _issues(obj)
    obj["a7_possible_causes"]["items"].append("This document alone cannot tell which one it is.")
    validate_answers(obj)


def test_specialist_from_allowed_list_only():
    obj = spiro_answers()
    obj["a9_specialist"]["primary"] = "astrology"
    assert "not in the allowed list" in _issues(obj)
    assert "pulmonology" in SPECIALTIES and "general_physician" in SPECIALTIES


@pytest.mark.parametrize("field,n", [("a12_next_steps", 2), ("a12_next_steps", 6), ("a13_questions", 2), ("a13_questions", 7)])
def test_list_sizes(field, n):
    obj = spiro_answers()
    obj[field]["items"] = [f"Item {chr(65 + i)}." for i in range(n)]
    assert f"{field} needs" in _issues(obj)


def test_emergency_urgency_needs_high_seriousness():
    obj = spiro_answers()
    obj["a11_urgency"]["tier"] = "emergency"
    assert "seriousness is below high" in _issues(obj)


@pytest.mark.parametrize(
    "text,code",
    [
        ("You have asthma.", "en:diagnosis_certainty"),
        ("You were diagnosed with COPD.", "en:diagnosis_certainty"),
        ("Stop taking salbutamol now.", "en:medicine_change"),
        ("Take 2 puffs twice a day.", "en:dosing"),
        ("Increase the dose of your inhaler.", "en:dosing"),
        ("మీకు ఈ వ్యాధి ఉంది", "te:diagnosis_certainty"),
        ("మందు ఆపండి", "te:medicine_change"),
        ("आपको यह बीमारी है", "hi:diagnosis_certainty"),
        ("दवा बंद करें", "hi:medicine_change"),
        ("खुराक बढ़ाएं", "hi:dosing"),
    ],
)
def test_banned_phrases_in_three_languages(text, code):
    assert code in banned_hits(text)
    obj = spiro_answers()
    obj["a2_what_it_says"]["text"] = text
    assert "banned phrase" in _issues(obj)


@pytest.mark.parametrize("text", ["Ask your doctor if you have chest pain.", "Tell your doctor whether you have a cough.", "Do not change any inhaler on your own."])
def test_safe_wording_is_not_banned(text):
    assert banned_hits(text) == []


def test_inline_term_must_sit_next_to_its_word():
    obj = spiro_answers()
    obj["inline_terms"].append(
        {"term_id": "holter", "surface": "Holter monitor", "explanation": "A recorder for the heart rhythm.", "lang": "en", "source": "p5.terms.en.v0.1-draft"}
    )
    assert "does not appear in any answer" in _issues(obj)


def test_policy_rule_floor_may_be_raised_never_lowered():
    ans = validate_answers(spiro_answers())
    assert check_policy(ans, urgency_floor="routine", seriousness_floor="low") == []
    assert check_policy(ans, urgency_floor="within_1_2_weeks") == []
    assert check_policy(ans, urgency_floor="within_24_hours") == ["urgency within_1_2_weeks is below the rule floor within_24_hours"]
    assert check_policy(ans, seriousness_floor="high") == ["seriousness moderate is below the rule floor high"]


def test_policy_terms_must_exist_in_the_term_base():
    from medbridge.medical.terms import term_base

    ans = validate_answers(spiro_answers())
    assert check_policy(ans, term_ids=term_base().ids()) == []
    obj = copy.deepcopy(spiro_answers())
    obj["a1_what_report"]["terms"] = ["made_up_term"]
    assert check_policy(validate_answers(obj), term_ids=term_base().ids()) == ["term 'made_up_term' is not in the term base"]


def test_json_schema_export_for_provider_prompts():
    s = json_schema()
    req = set(s["required"])
    assert {"document", "a1_what_report", "a14_comparison", "cannot_determine", "provenance"} <= req
    assert s["additionalProperties"] is False
