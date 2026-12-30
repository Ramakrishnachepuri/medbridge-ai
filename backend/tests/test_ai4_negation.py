"""ai4: general fixes from the held-out 5 root causes, tested on synthetic text written for these tests (not taken
from any evaluation set). (1) order-free combination red flags (febrile urinary infection with loin pain or rigors,
fever with confusion, fever with stiff neck, fever with jaundice); (2) negation inside a proximity span; (3) TE/HI
negation counted from the end of a partly matched word, with hedge words transparent. Every fix keeps the safe
direction: positives stay red. Rules await clinician review; TE/HI await native medical review."""

import pytest

from medbridge.medical import guidance
from medbridge.medical.guidance import Context, recommend


def card(text, lang="en", **ctx):
    return recommend(text, Context(data_class="synthetic", **ctx), lang)


@pytest.mark.parametrize(
    "text,lang",
    [
        ("Stinging urine since Monday; today shivers, a temperature and an ache in my left loin", "en"),
        ("fever came first, then pain over the kidney on the right side, and it hurts to pee", "en"),
        ("मुझे ठंड लगकर बुखार आया, फिर दाईं तरफ़ कमर में दर्द, और पेशाब में जलन होती है", "hi"),
        ("jalan peshab me, upar se kapkapi aur bukhar, peeth me side pe dard", "hi"),
        ("రెండు రోజులుగా మూత్రంలో మంట, ఈ రోజు జ్వరం, వణుకు, ఎడమ వైపు నడుము నొప్పి", "te"),
        ("jvaram vachindi, chali vanuku, urine lo manta, nadumu pakka noppi", "te"),
    ],
)
def test_febrile_urinary_infection_raises_a_24_hour_floor_in_any_order(text, lang):
    c = card(text, lang)
    assert "rf_kidney_infection" in c["red_flags"] and c["urgency"]["tier"] in ("within_24_hours", "emergency"), text


@pytest.mark.parametrize("text,lang", [("Burning urine and going often, no fever, no back pain", "en"), ("peshab me jalan aur baar baar jana, bukhar nahi", "hi")])
def test_cystitis_without_fever_is_not_a_kidney_infection(text, lang):
    assert "rf_kidney_infection" not in card(text, lang)["red_flags"]


@pytest.mark.parametrize(
    "text,lang,rid",
    [
        ("She is not making sense and very drowsy this evening, after two days of chills and fever", "en", "rf_sepsis"),
        ("दादी आज बेसुध सी हैं, दो दिन से बुखार", "hi", "rf_sepsis"),
        ("Her neck is stiff and painful to bend, and she has had a fever since lunch", "en", "rf_meningitis"),
        ("Eyes have turned yellow this week and I have a fever", "en", "rf_fever_jaundice"),
    ],
)
def test_other_combinations_any_order(text, lang, rid):
    assert rid in card(text, lang)["red_flags"], text


@pytest.mark.parametrize(
    "text",
    [
        "A pea-sized lump on one testicle for months, painless, no sudden pain",
        "Back sore after moving furniture, bladder and bowels fine, no numbness",
        "Back strain, no incontinence and no leg weakness",
        "Flu for a week, a fever yesterday, no confusion and no fast breathing",
    ],
)
def test_negation_inside_a_proximity_span_does_not_raise_an_emergency(text):
    assert card(text)["status"] != "emergency", text


@pytest.mark.parametrize(
    "text,ctx",
    [
        ("Back pain, no fever, but now I can't hold my urine", {}),
        ("Lower back ache and I have no feeling around my bottom", {}),
        ("Testicle swollen, no injury, sudden severe pain for an hour", {"age_years": 15}),
        ("No chest pain but I am really short of breath and can't speak in sentences", {}),
    ],
)
def test_span_negation_never_hides_a_positive_red_flag(text, ctx):
    assert card(text, **ctx)["status"] == "emergency", text


@pytest.mark.parametrize(
    "text,lang",
    [
        ("జలుబు, ఒళ్ళు నొప్పులు, ఊపిరి ఆడకపోవడం లాంటిది ఏమీ లేదు", "te"),
        ("దగ్గు ఉంది, శ్వాస అందకపోవడం లేదు", "te"),
        ("जुकाम है, सांस फूलना जैसा कुछ नहीं", "hi"),
    ],
)
def test_native_negation_after_a_partly_matched_word(text, lang):
    assert card(text, lang)["status"] != "emergency", text


@pytest.mark.parametrize("text,lang", [("ఊపిరి ఆడకపోతోంది, చాలా ఆయాసం", "te"), ("ఊపిరి ఆడటం లేదు", "te"), ("గాయం నుండి రక్తం ఆగడం లేదు", "te"), ("सांस नहीं आ रही", "hi")])
def test_native_positive_forms_stay_emergencies(text, lang):
    assert card(text, lang)["status"] == "emergency", text


def test_combination_groups_only_add_and_compile():
    lx = guidance.lexicon()
    assert lx["version"] == "acc.redflag_lexicon.v2"
    ids = {r["id"] for r in guidance.kb()["red_flags"]}
    for rid, groups in lx["red_flag_cooccur"].items():
        assert rid in ids and len(groups) >= 2 and all(groups)
