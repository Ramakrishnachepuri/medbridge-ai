"""v1.1.1: fever in pregnancy (and other pregnancy questions the pages here do not cover) gets short
fixed safety guidance based on an NHS page, never "not in my sources", with the country's emergency
line from data/emergency.json (unknown country = no phone number). No model is asked for it."""

import json
import re

import pytest

from medbridge.hosted import pregnancy
from medbridge.hosted.lang import NOTICES

from .helpers import FakeProvider, ProviderPool, client

FEVER = [
    ("en", "I am pregnant and have a fever, what should I do?"),
    ("en", "Is fever in pregnancy dangerous?"),
    ("en", "I'm 20 weeks pregnant with a high temperature"),
    ("te", "నేను గర్భవతిని, జ్వరం వచ్చింది. ఏమి చేయాలి?"),
    ("te", "గర్భిణీకి జ్వరం వస్తే ప్రమాదమా?"),
    ("hi", "मैं गर्भवती हूँ और मुझे बुखार है"),
    ("hi", "गर्भावस्था में बुखार खतरनाक है?"),
    ("hi", "pregnant hoon aur bukhar hai, kya karu?"),  # Hinglish
    ("te", "nenu pregnant, jwaram undi"),  # Tenglish
    ("en", "garbhavati ko bukhar ho to kya kare?"),  # Hinglish, English screen
]
MIDWIFE = {"en": "doctor or midwife", "te": "మిడ్‌వైఫ్", "hi": "मिडवाइफ़"}
NOT_IN_SOURCES = ("not in my sources", "could not answer", "దొరకలేదు", "नहीं मिली")


@pytest.mark.parametrize(("lang", "q"), FEVER)
@pytest.mark.parametrize(("country", "nums"), [("IN", ["112", "108"]), ("US", ["911"]), ("GB", ["999"]), (None, [])])
def test_pregnancy_fever_gets_fixed_guidance_without_any_model(lang, q, country, nums):
    gem, groq = FakeProvider("gemini", "m1"), FakeProvider("groq", "g", private_ok=True)
    r = client(ProviderPool([gem, groq]), mb_disable_gemini=False, mb_private_no_llm=False).post("/api/v1/chat", json={"question": q, "language": lang, "country": country})
    assert r.status_code == 200
    d = r.json()
    assert gem.calls == [] and groq.calls == []  # fixed text: no model, even with the private flag off
    assert d["mode"] == "fallback" and d["provider"] == "fixed-guidance" and not d["emergency"]
    assert MIDWIFE[lang] in d["answer"]
    assert not any(x in d["answer"] for x in NOT_IN_SOURCES)
    assert [c["url"] for c in d["citations"]] == [pregnancy.SOURCE_URL, pregnancy.FEVER_URL]
    assert NOTICES["pregnancy_fixed"][lang] in d["notice"]
    if nums:
        assert all(n in d["answer"] for n in nums)
    else:
        assert not re.search(r"[0-9०-९౦-౯]", d["answer"])  # unknown country: no phone number, no digits at all
    assert "\u2014" not in d["answer"] and "\u2013" not in d["answer"]


def test_pregnancy_fever_is_never_cached_so_the_country_is_not_kept():
    c = client(ProviderPool([]), cache_ttl_s=600)
    q = "Is fever in pregnancy dangerous?"
    a = c.post("/api/v1/chat", json={"question": q, "country": "IN"})
    b = c.post("/api/v1/chat", json={"question": q, "country": "US"})
    assert "cache_hit" not in b.headers["server-timing"]
    assert "112" in a.json()["answer"] and "911" in b.json()["answer"] and "112" not in b.json()["answer"]


def _not_found(system, messages, json_mode=True):
    if not json_mode:
        return "yoga in pregnancy"
    return json.dumps({"general": "NOT_FOUND", "from_your_data": None, "needs_clarification": False})


@pytest.mark.parametrize(
    ("lang", "q", "private"),
    [
        ("en", "Can pregnant women do yoga?", False),
        ("en", "What is morning sickness in pregnancy?", False),
        ("en", "I am pregnant, can I do yoga?", True),
        ("te", "గర్భధారణలో యోగా చేయవచ్చా?", False),
        ("te", "nenu pregnant, yoga cheyyocha?", True),
        ("hi", "गर्भावस्था में योग कर सकते हैं?", False),
        ("hi", "main pregnant hoon, yoga kar sakti hoon?", True),
    ],
)
@pytest.mark.parametrize("country", ["IN", None])
def test_unsupported_pregnancy_question_gets_doctor_or_midwife_text(lang, q, private, country):
    groq = FakeProvider("groq", "g", private_ok=True, reply=_not_found)
    d = client(ProviderPool([groq])).post("/api/v1/chat", json={"question": q, "language": lang, "country": country}).json()
    assert not any(x in d["answer"] for x in NOT_IN_SOURCES)
    assert MIDWIFE[lang] in d["answer"] and d["provider"] == "fixed-guidance" and d["mode"] == "fallback"
    assert d["citations"] == [{"title": pregnancy.SOURCE_TITLE, "url": pregnancy.SOURCE_URL}]
    if private:
        assert groq.calls == []
    if country == "IN":
        assert "112" in d["answer"]
    else:
        assert not re.search(r"[0-9०-९౦-౯]", d["answer"])


def test_detection():
    for s in ("pregnant with fever", "fever during pregnancy", "गर्भवती बुखार", "గర్భిణీ జ్వరం", "garbhvati bukhar", "pregnant jwaram"):
        assert pregnancy.is_pregnancy_fever(s), s
    for s in ("I have a fever", "What is pregnancy?", "गर्भनिरोधक गोली और बुखार", "What is HbA1c?", ""):
        assert not pregnancy.is_pregnancy_fever(s), s
    assert pregnancy.mentions_pregnancy("Can pregnant women take paracetamol?")
    assert not pregnancy.mentions_pregnancy("contraceptive pills")


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_fixed_texts_have_no_thresholds_no_em_dashes_and_no_digits(lang):
    for text in (pregnancy._FEVER_TEXT[lang], pregnancy._GENERAL_TEXT[lang], NOTICES["pregnancy_fixed"][lang]):
        assert not re.search(r"[0-9०-९౦-౯]", text)  # no temperature threshold, dose or number
        assert "\u2014" not in text and "\u2013" not in text
        for word in ("compliant", "HIPAA", "certified", "guarantee"):
            assert word.lower() not in text.lower()


def test_sources_are_nhs_pages():
    assert pregnancy.SOURCE_URL.startswith("https://www.nhs.uk/pregnancy/") and pregnancy.FEVER_URL.startswith("https://www.nhs.uk/")
