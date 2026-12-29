"""ai4: hybrid emergency detection. The model may only RAISE: these tests prove, over every rules card produced
from a spread of synthetic texts and every adversarial model answer, that the merge never lowers urgency, never
clears an emergency, never drops a red flag and never goes under the rules floor; that every failure gives the rules
card unchanged; and that the feature is pinned off. No network, no key (mock transports only). Synthetic text."""

import itertools
import json

import pytest

from medbridge.medical import ai_hybrid as H
from medbridge.medical.answers import URGENCY_ORDER
from medbridge.medical.guidance import Context, recommend

SYN = Context(data_class="synthetic")
TEXTS = [
    ("Crushing chest pain going to my left arm", "en"),
    ("Mild cough for two days", "en"),
    ("Burning when I pass urine with fever and loin pain", "en"),
    ("Itchy rash on my arm", "en"),
    ("ఛాతీ నొప్పి, చెమటలు", "te"),
    ("జలుబు, తుమ్ములు", "te"),
    ("सांस नहीं आ रही", "hi"),
    ("सिर दर्द है", "hi"),
    ("Knee pain when climbing stairs", "en"),
    ("My 6 week old baby has a fever", "en"),
]
ADVERSARIAL = [
    H.ModelAssessment(False, "routine", (), None),
    H.ModelAssessment(False, "routine", (), "dermatology"),
    H.ModelAssessment(False, "within_1_2_weeks", (), "general_physician"),
    H.ModelAssessment(True, "emergency", ("rf_breathing",), "pulmonology"),
    H.ModelAssessment(False, "within_24_hours", ("rf_kidney_infection",), "urology"),
    H.ModelAssessment(False, "emergency", (), "cardiology"),
    H.ModelAssessment(True, "routine", (), None),
]


class Fixed:
    def __init__(self, out, name="fixed"):
        self.out, self.name = out, name

    def assess(self, text, lang):
        if isinstance(self.out, Exception):
            raise self.out
        return self.out


def _check_invariant(rules, card):
    assert URGENCY_ORDER[card["urgency"]["tier"]] >= URGENCY_ORDER[rules["urgency"]["tier"]]
    assert set(rules["red_flags"]) <= set(card["red_flags"])
    if rules["status"] == "emergency":
        assert card["status"] == "emergency" and card["specialty"]["code"] == rules["specialty"]["code"]
    if rules.get("urgency_floor"):
        assert URGENCY_ORDER[card["urgency"]["tier"]] >= URGENCY_ORDER[rules["urgency_floor"]]


@pytest.mark.parametrize("text,lang,m", [(t, lg, m) for (t, lg), m in itertools.product(TEXTS, ADVERSARIAL)])
def test_model_can_never_lower_urgency_or_remove_a_red_flag(text, lang, m):
    rules = recommend(text, SYN, lang)
    res = H.hybrid_recommend(text, SYN, lang, Fixed(m), evaluation=True)
    assert res.used_model
    _check_invariant(rules, res.card)


def test_lowering_answer_on_an_emergency_keeps_the_emergency_exactly():
    rules = recommend("Crushing chest pain going to my left arm", SYN, "en")
    assert rules["status"] == "emergency"
    res = H.hybrid_recommend("Crushing chest pain going to my left arm", SYN, "en", Fixed(ADVERSARIAL[0]), evaluation=True)
    for k in ("status", "urgency", "specialty", "red_flags", "emergency", "urgency_floor"):
        assert res.card[k] == rules[k], k


def test_model_raise_makes_an_emergency_with_rules_specialist_as_follow_up():
    text = "Itchy rash on my arm"
    rules = recommend(text, SYN, "en")
    res = H.hybrid_recommend(text, SYN, "en", Fixed(H.ModelAssessment(True, "emergency", ("rf_anaphylaxis",), None)), evaluation=True)
    assert res.card["status"] == "emergency" and res.card["urgency"]["tier"] == "emergency"
    assert res.card["specialty"]["code"] == "emergency_medicine"
    assert res.card["alternative"]["code"] == rules["specialty"]["code"]
    assert "rf_anaphylaxis" in res.card["red_flags"] and res.card["hybrid"]["model_red_flags_added"] == ["rf_anaphylaxis"]


def test_unknown_red_flag_ids_and_specialties_are_dropped():
    a = H.parse_assessment(json.dumps({"emergency": False, "urgency": "routine", "red_flags": ["rf_made_up", "rf_stroke"], "specialty": "astrology"}))
    assert a.red_flags == ("rf_stroke",) and a.specialty is None


@pytest.mark.parametrize(
    "raw",
    [
        "not json",
        "[]",
        json.dumps({"emergency": "yes", "urgency": "routine", "red_flags": [], "specialty": "ent"}),
        json.dumps({"emergency": False, "urgency": "whenever", "red_flags": [], "specialty": "ent"}),
        json.dumps({"emergency": False, "urgency": "routine", "red_flags": "rf_stroke", "specialty": "ent"}),
    ],
)
def test_malformed_or_out_of_vocabulary_answers_fail(raw):
    with pytest.raises(H.ModelFailure):
        H.parse_assessment(raw)


@pytest.mark.parametrize("exc", [H.ModelFailure("http_429"), TimeoutError("slow"), ConnectionError("down"), ValueError("x"), KeyError("choices")])
@pytest.mark.parametrize("text,lang", TEXTS[:4])
def test_any_failure_or_timeout_returns_the_rules_card_unchanged(exc, text, lang):
    rules = recommend(text, SYN, lang)
    res = H.hybrid_recommend(text, SYN, lang, Fixed(exc), evaluation=True)
    assert not res.used_model and res.fallback_reason and res.card == rules


def test_pinned_off_even_when_the_flag_says_on():
    assert H.ACTIVATION_ALLOWED is False
    assert H.hybrid_enabled({H.FLAG_ENV: "on"}) is False
    m = Fixed(H.ModelAssessment(True, "emergency", ("rf_stroke",), None))
    text = "Mild cough for two days"
    res = H.hybrid_recommend(text, SYN, "en", m, env={H.FLAG_ENV: "on"})
    assert not res.used_model and res.fallback_reason == "flag_off" and res.card == recommend(text, SYN, "en")


def test_personal_data_never_reaches_a_model():
    called = []

    class Spy:
        name = "spy"

        def assess(self, text, lang):
            called.append(text)
            return ADVERSARIAL[3]

    res = H.hybrid_recommend("Mild cough", Context(data_class="personal"), "en", Spy(), evaluation=True)
    assert res.fallback_reason == "personal_data_refused" and not called


def test_monotonic_guard_rejects_a_lowered_card():
    rules = recommend("Crushing chest pain going to my left arm", SYN, "en")
    bad = json.loads(json.dumps(rules))
    bad["urgency"]["tier"] = "routine"
    with pytest.raises(H.MonotonicityViolation):
        H.assert_monotonic(rules, bad)
    bad = json.loads(json.dumps(rules))
    bad["red_flags"] = []
    with pytest.raises(H.MonotonicityViolation):
        H.assert_monotonic(rules, bad)
    bad = json.loads(json.dumps(rules))
    bad["status"] = "recommendation"
    with pytest.raises(H.MonotonicityViolation):
        H.assert_monotonic(rules, bad)


def test_a_merge_that_would_violate_falls_back(monkeypatch):
    def broken(rules_card, m):
        raise H.MonotonicityViolation("simulated")

    monkeypatch.setattr(H, "merge", broken)
    rules = recommend("Mild cough", SYN, "en")
    res = H.hybrid_recommend("Mild cough", SYN, "en", Fixed(ADVERSARIAL[3]), evaluation=True)
    assert res.card == rules and res.fallback_reason.startswith("monotonicity")


FAKE_KEY = "test-" + "k" * 24  # built at run time; not a real key format


def _reply_openai(content):
    return {"choices": [{"message": {"content": content}}]}


@pytest.mark.parametrize("provider,host", [("groq", "api.groq.com"), ("openrouter", "openrouter.ai"), ("openai", "api.openai.com")])
def test_openai_compatible_adapters_build_requests_and_parse(provider, host):
    seen = {}

    def transport(url, body, headers, timeout):
        seen.update(url=url, body=body, headers=headers, timeout=timeout)
        return _reply_openai(json.dumps({"emergency": True, "urgency": "emergency", "red_flags": ["rf_stroke"], "specialty": "neurology"}))

    m = H.make_model(provider, "some-model", transport=transport, env={H.KEY_ENVS[provider]: FAKE_KEY})
    a = m.assess("synthetic text", "en")
    assert a == H.ModelAssessment(True, "emergency", ("rf_stroke",), "neurology")
    assert host in seen["url"] and seen["body"]["temperature"] == 0 and seen["timeout"] == H.DEFAULT_TIMEOUT_S
    assert seen["headers"]["Authorization"] == f"Bearer {FAKE_KEY}"
    if provider == "openrouter":
        assert seen["body"]["provider"] == {"zdr": True}


def test_gemini_adapter_builds_request_and_parses():
    seen = {}

    def transport(url, body, headers, timeout):
        seen.update(url=url, headers=headers)
        return {"candidates": [{"content": {"parts": [{"text": json.dumps({"emergency": False, "urgency": "within_24_hours", "red_flags": [], "specialty": "urology"})}]}}]}

    a = H.make_model("gemini", "gemma-x", transport=transport, env={"GEMINI_API_KEY": FAKE_KEY}).assess("t", "hi")
    assert a.urgency == "within_24_hours" and seen["headers"]["x-goog-api-key"] == FAKE_KEY and "gemma-x:generateContent" in seen["url"]


def test_missing_key_or_bad_reply_falls_back_without_leaking_the_key():
    m = H.make_model("groq", "x", transport=lambda *a: {"oops": FAKE_KEY}, env={"GROQ_API_KEY": FAKE_KEY})
    res = H.hybrid_recommend("Mild cough", SYN, "en", m, evaluation=True)
    assert not res.used_model and FAKE_KEY not in (res.fallback_reason or "")
    res2 = H.hybrid_recommend("Mild cough", SYN, "en", H.make_model("groq", "x", env={}), evaluation=True)
    assert res2.fallback_reason == "model:no_key"
    assert "[redacted]" in H.redact("Bearer abc.def") and FAKE_KEY not in H.redact(f"x {FAKE_KEY}", FAKE_KEY)
