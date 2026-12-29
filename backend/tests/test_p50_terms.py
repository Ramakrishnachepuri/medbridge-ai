"""P5.0: term base schema and the first 100 English terms (drafts awaiting clinician review)."""

import json

import pytest
from pydantic import ValidationError

from medbridge.medical.terms import TERMS_PATH, TermBase, load_term_base, term_base


def test_first_100_terms_load_and_are_unique():
    tb = term_base()
    assert len(tb.terms) == 100
    assert len(tb.ids()) == 100


def test_every_term_is_a_draft_awaiting_clinician_review():
    tb = term_base()
    assert all(t.review.status == "awaiting_clinician_review" and t.review.reviewer is None for t in tb.terms)
    assert "awaiting review by a named clinician" in tb.note and "nothing here is clinically validated" in tb.note


def test_plain_words_are_short():
    for t in term_base().terms:
        assert len(t.en.plain.split()) <= 40, t.id
        assert "\u2013" not in t.en.plain and "\u2014" not in t.en.plain


def test_reviewed_term_needs_reviewer_and_date():
    raw = json.loads(TERMS_PATH.read_text(encoding="utf-8"))
    raw["terms"][0]["review"] = {"status": "clinician_reviewed", "reviewer": None, "reviewed_at": None}
    with pytest.raises(ValidationError, match="needs a reviewer"):
        TermBase.model_validate(raw)


def test_duplicate_surface_is_rejected(tmp_path):
    raw = json.loads(TERMS_PATH.read_text(encoding="utf-8"))
    raw["terms"][1]["aliases"].append("Hb")
    p = tmp_path / "t.json"
    p.write_text(json.dumps(raw), encoding="utf-8")
    with pytest.raises(ValidationError, match="used by both"):
        load_term_base(p)


def test_find_terms_inline_in_answer_text():
    found = dict(term_base().find("Your HbA1c and FBS are high. LDL cholesterol 160. ECG shows NSR. Take BD as written. FEV1/FVC 0.64 and FEV1 2.31."))
    assert found == {
        "hba1c": "HbA1c",
        "fasting_glucose": "FBS",
        "ldl": "LDL cholesterol",
        "ecg": "ECG",
        "sinus_rhythm": "NSR",
        "bd_frequency": "BD",
        "fev1_fvc": "FEV1/FVC",
        "fev1": "FEV1",
    }


def test_abbreviations_match_case_sensitively():
    assert term_base().find("an ecg was done") == []
    assert term_base().find("an ECG was done") == [("ecg", "ECG")]
    assert dict(term_base().find("the od reading")) == {}  # "OD" (once a day) is not matched in lower case


def test_optional_te_hi_entries_validate():
    raw = json.loads(TERMS_PATH.read_text(encoding="utf-8"))
    raw["terms"][0]["te"] = {"term": "హిమోగ్లోబిన్", "plain": "ఎర్ర రక్త కణాలలో ఆక్సిజన్ తీసుకెళ్లే ప్రోటీన్.", "review": "awaiting_translator_review"}
    assert TermBase.model_validate(raw).terms[0].te.review == "awaiting_translator_review"
