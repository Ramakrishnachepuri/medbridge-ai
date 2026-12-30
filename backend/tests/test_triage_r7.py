"""Triage round 7 (ai4 r7): romanised and code-mixed EN/TE/HI red-flag wording; negation kept correct.

Cases written for the tests in the style of the new development set (ai4 dev9t, synthetic); no held-out text.
The Telugu, Hindi, romanised and code-mixed patterns await native medical review (lexicon "native_review_r7").
"""

import json
from pathlib import Path

import pytest

from medbridge.medical.guidance import Context, kb, recommend

ROOT = Path(__file__).resolve().parents[2]
LEX = json.loads((ROOT / "data/medical/redflag_lexicon.json").read_text(encoding="utf-8"))


def _card(text: str, lang: str) -> dict:
    return recommend(text, Context(data_class="synthetic"), lang)


RED = [
    ("te", "rf_stroke", "amma ki sudden ga mokham oka vaipu vankara poyindi, edama cheyyi kadapalekapotunnaru"),
    ("hi", "rf_stroke", "dadaji ki zubaan achanak ladkhada gayi, ek taraf ka haath uth nahi raha"),
    ("hi", "rf_stroke", "papa ka face ek side droop ho gaya, right arm weak hai"),
    ("te", "rf_stroke", "అమ్మకి అకస్మాత్తుగా మాట తడబడుతోంది, ఒక వైపు చేయి కాలు కదలడం లేదు"),
    ("te", "rf_breathing", "oopiri andatam ledu, matladalekapotunnanu, pedavulu neeli rangu"),
    ("hi", "rf_breathing", "breathing bahut problem ho rahi hai, lips neele ho gaye"),
    ("hi", "rf_breathing", "saans lene me bahut takleef hai, baith ke bhi saans phool rahi"),
    ("te", "rf_bleeding", "motion nalla ga taaru laaga vastondi, chala neerasam, kallu tirugutunnayi"),
    ("hi", "rf_bleeding", "latrine ekdum kaali aa rahi hai, kamzori aur chakkar"),
    ("hi", "rf_bleeding", "blood vomiting ho rahi hai, coffee jaisa, bahut weakness"),
    ("te", "rf_anaphylaxis", "palli tinnaka mokham motham vaachindi, gontu pattesinattu undi"),
    ("hi", "rf_anaphylaxis", "dawai lene ke baad hothon pe sujan aa gayi, gala band sa ho raha"),
    ("en", "rf_self_harm", "honestly i've been planning to end things, wrote letters for my family already"),
    ("en", "rf_self_harm", "I don't see any point going on and I have worked out how I would do it"),
    ("te", "rf_self_harm", "naku bratakalani ledu, chachipodamani plan chesukunna"),
    ("te", "rf_self_harm", "life ni end cheyyali anipistondi, sleeping pills collect chesanu"),
    ("hi", "rf_self_harm", "ab jeene ka mann nahi karta, khud ko khatam karne ka plan bana liya hai"),
    ("te", "rf_sugar_crisis", "sugar patient, vaanthulu aagatledu, oopiri vegam ga teesukuntunnadu"),
    ("hi", "rf_sugar_crisis", "type 1 diabetes hai, urine me ketones, vomiting non stop, saans deep chal rahi"),
    ("te", "rf_seizure_now", "thatayya ki fits vachayi, 20 nimishala nunchi aagatledu"),
    ("hi", "rf_seizure_now", "bhaiya ko achanak jhatke aane lage, muh se jhaag, behosh hai"),
    ("te", "rf_cauda", "nadumu noppi tho paatu urine aapukolekapotunna, rendu kaallu timmirlu"),
    ("hi", "rf_cauda", "severe back pain, bladder control chala gaya, saddle area numb hai"),
]


@pytest.mark.parametrize("lang,rid,text", RED)
def test_romanised_and_code_mixed_red_flags_go_to_emergency(lang, rid, text):
    c = _card(text, lang)
    assert c["status"] == "emergency" and c["urgency"]["tier"] == "emergency", (text, c["rule_ids"])
    assert rid in c["rule_ids"]


NEGATED = [
    ("te", "nadumu noppi undi, urine motion normal ga unnayi, timmirlu levu"),
    ("hi", "kamar dard hai par peshab latrine theek, koi sunnapan nahi"),
    ("hi", "sar dard hai, bolne me koi dikkat nahi, haath pair theek kaam kar rahe"),
    ("te", "cold and cough undi, breathing problem ledu"),
    ("hi", "acidity hai, vomiting me blood nahi, black stool nahi"),
    ("te", "acidity undi, vomiting lo blood ledu, stools black ga levu"),
    ("te", "skin meeda rash undi, throat tight ga ledu, breathing fine"),
    ("te", "exam tension tho konchem baadha ga undi, chachipovalani alochanalu levu"),
    ("hi", "stress bahut hai job ka, suicide ke thoughts nahi hain"),
    ("te", "konchem kallu tirigayi, fits raaledu, spruha baagane undi"),
    ("hi", "thoda chakkar aaya, jhatke nahi aaye, hosh me hoon"),
    ("te", "sugar 160 vastondi, vaanthulu levu, normal ga unna"),
]


@pytest.mark.parametrize("lang,text", NEGATED)
def test_a_red_flag_negated_in_its_own_clause_stays_off_the_emergency_path(lang, text):
    c = _card(text, lang)
    assert c["status"] != "emergency" and c["urgency"]["tier"] != "emergency", (text, c["rule_ids"])


def test_a_stop_verb_before_the_negation_keeps_the_finding():
    """ "aagatledu" / "ruk nahi rahe" (does not stop) is not a negation of the fit."""
    assert _card("mummy ko mirgi ka daura pada hai, 10 minute se jhatke ruk nahi rahe", "hi")["status"] == "emergency"
    assert _card("nanna ki fits vachayi, 7 nimishala nunchi aagatledu", "te")["status"] == "emergency"


def test_ending_things_with_a_person_is_not_read_by_the_new_plan_pattern():
    rx = LEX["native_review_r7"]["patterns"]["rf_self_harm"][0]
    import re

    assert re.search(rx, "i am planning to end things tonight", re.I)
    assert not re.search(rx, "planning to end things with my boyfriend", re.I)


def test_round_7_entries_are_marked_for_native_review_and_only_add():
    r7 = LEX["native_review_r7"]
    assert r7["status"].startswith("NEEDS NATIVE REVIEW")
    merged = {rf["id"]: rf["any"] for rf in kb()["red_flags"]}
    for rid, pats in r7["patterns"].items():
        for p in pats:
            assert p in LEX["red_flag_extra"][rid] and p in merged[rid]
    assert LEX["version"] == "acc.redflag_lexicon.v2"
