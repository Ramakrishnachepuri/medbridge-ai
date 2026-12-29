"""Accuracy track (saas-acc-triage): red-flag lexicon, checklist coverage, TE/HI negation. Synthetic text written for
these tests (not taken from any evaluation set). Rules await clinician review; TE/HI await native medical review."""

import json
import re
from pathlib import Path

import pytest

from medbridge.medical import guidance
from medbridge.medical.guidance import Context, recommend

ROOT = Path(__file__).resolve().parents[2]
BASE = json.loads((ROOT / "data/medical/symptom_rules.json").read_text(encoding="utf-8"))
LEX = json.loads((ROOT / "data/medical/redflag_lexicon.json").read_text(encoding="utf-8"))


def em(text, lang="en", **ctx):
    return recommend(text, Context(data_class="synthetic", **ctx), lang)["status"] == "emergency"


def test_lexicon_only_adds_every_reviewed_pattern_is_still_there():
    kb = guidance.kb()
    merged = {r["id"]: r["any"] for r in kb["red_flags"]}
    for rf in BASE["red_flags"]:
        assert merged[rf["id"]][: len(rf["any"])] == rf["any"], rf["id"]
    rules = {r["id"]: r for r in kb["rules"]}
    for r in BASE["rules"]:
        assert rules[r["id"]]["any"][: len(r["any"])] == r["any"] and rules[r["id"]]["urgency"] == r["urgency"], r["id"]
    assert {c["id"] for c in BASE["checklist"]} <= {c["id"] for c in kb["checklist"]}
    assert kb["checklist"][-1]["id"] == "pregnancy"
    assert set(LEX["red_flag_extra"]) <= set(merged) and set(LEX["rule_extra"]) <= set(rules)


def test_every_red_flag_category_has_a_checklist_item_in_three_languages():
    kb = guidance.kb()
    covered = {c["red_flag"] for c in kb["checklist"]}
    emergency = {r["id"] for r in kb["red_flags"] if r["tier"] == "emergency"}
    # rf_bp_crisis is a combination (a reading plus a symptom); its symptoms each have their own item
    assert emergency - covered <= {"rf_bp_crisis"}, emergency - covered
    for c in kb["checklist"]:
        assert all(c["text"].get(lg) for lg in ("en", "te", "hi")) and not re.search("[\u2013\u2014]", json.dumps(c, ensure_ascii=False))
        assert recommend("", Context(warning_signs=(c["id"],), pregnant=True), "te")["status"] == "emergency", c["id"]


@pytest.mark.parametrize(
    "cid,rid",
    [("back_bladder", "rf_cauda"), ("testicle", "rf_testis"), ("ectopic", "rf_ectopic"), ("sepsis", "rf_sepsis"), ("sugar", "rf_sugar_crisis"), ("head_injury", "rf_head_injury")],
)
def test_new_checklist_items_route_to_their_red_flag(cid, rid):
    c = recommend("my back hurts", Context(warning_signs=(cid,)), "en")
    assert c["status"] == "emergency" and rid in c["red_flags"]


@pytest.mark.parametrize(
    "text,lang,ctx",
    [
        ("Herniated disc for years; since this morning I have lost feeling in my saddle area", "en", {}),
        ("After lifting he says both legs went weak and numb and he cannot control his bladder", "en", {}),
        ("Woke at night with severe pain in his right testicle", "en", {"age_years": 14}),
        ("Missed my period and now there is stabbing pain low on the left and I feel dizzy", "en", {"age_years": 25}),
        ("Grandad has a chest infection, a fever and is now confused and drowsy", "en", {"age_years": 80}),
        ("Type 1 diabetic teenager vomiting since last night and very drowsy", "en", {}),
        ("బాబుకి వృషణంలో అకస్మాత్తుగా నొప్పి, వాపు", "te", {"age_years": 12}),
        ("नाना को तेज़ बुखार है और वो उलझन में बहकी बातें कर रहे हैं", "hi", {"age_years": 79}),
        ("kamar dard ke saath peshab control nahi ho raha", "hi", {}),
    ],
)
def test_new_and_widened_red_flags_from_words(text, lang, ctx):
    assert em(text, lang, **ctx), text


@pytest.mark.parametrize(
    "text,lang",
    [
        ("ఛాతీ నొప్పి లేదు, భోజనం తర్వాత కడుపులో మంట", "te"),
        ("సీటీ స్కాన్ కోసం వచ్చాను, ఊపిరి ఇబ్బంది ఏమీ లేదు", "te"),
        ("सीने में दर्द नहीं है, खाने के बाद खट्टी डकार", "hi"),
        ("seene me dard nahi hai, sirf gas", "hi"),
        ("chest noppi ledu, gas trouble", "te"),
        ("No chest pain, just acid after meals", "en"),
    ],
)
def test_negated_red_flag_in_te_hi_and_romanised_does_not_raise_emergency(text, lang):
    assert not em(text, lang), text


@pytest.mark.parametrize(
    "text,lang",
    [
        ("గాయం నుండి రక్తం ఆగడం లేదు", "te"),
        ("खून बंद नहीं हो रहा", "hi"),
        ("सांस नहीं आ रही", "hi"),
        ("ఊపిరి ఆడటం లేదు", "te"),
        ("सीने में दर्द नहीं, पर सांस फूल रही है", "hi"),
        ("सीने में दर्द है", "hi"),
        ("ఛాతీ నొప్పి ఉంది", "te"),
    ],
)
def test_negation_never_hides_a_stop_verb_a_built_in_negation_or_a_second_clause(text, lang):
    assert em(text, lang), text


def test_control_not_happening_is_not_a_negation():
    c = recommend("शुगर कंट्रोल नहीं हो रही", Context(), "hi")
    assert c["specialty"]["code"] == "endocrinology" and "sugar_high" in c["rule_ids"]
