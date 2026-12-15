"""v1.1.1: emergency numbers for the user's country (hint sent by the web app; no geo-IP)."""

import json
import logging
import re

import pytest

from medbridge.config import DATA_DIR
from medbridge.hosted import emergency
from medbridge.i18n import t

from .helpers import FakeProvider, ProviderPool, client

EMERG = {"en": "I have severe chest pain and cannot breathe", "te": "నాకు ఛాతీ నొప్పి తీవ్రంగా ఉంది, ఊపిరి ఆడటం లేదు", "hi": "मुझे सीने में तेज़ दर्द है और साँस नहीं आ रही"}
SCRIPT = {"te": re.compile(r"[\u0C00-\u0C7F]"), "hi": re.compile(r"[\u0900-\u097F]")}
EXPECT = {"IN": ["112", "108", "14416"], "US": ["911", "988"], "CA": ["911", "988"], "GB": ["999", "112"], "AU": ["000"], "AE": ["998", "999"], "SG": ["995"]}
NOT_EXPECTED = {"IN": ["911", "988"], "US": ["108", "14416"], "CA": ["108", "14416"], "GB": ["911", "108"], "AU": ["911", "108"], "AE": ["911", "108"], "SG": ["911", "108"]}


def chat(body, **kw):
    return client(ProviderPool([FakeProvider("groq", "g", private_ok=True)]), **kw).post("/api/v1/chat", json=body)


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
@pytest.mark.parametrize("country", sorted(EXPECT))
def test_emergency_text_per_country_and_language(country, lang):
    r = chat({"question": EMERG[lang], "language": lang, "country": country})
    d = r.json()
    assert r.status_code == 200 and d["mode"] == "emergency" and d["emergency"] is True
    msg = d["emergency_message"]
    assert msg == d["answer"] and msg.startswith(t("emergency_title", lang))
    for n in EXPECT[country]:
        assert n in msg, (country, lang, n)
    for n in NOT_EXPECTED[country]:
        assert n not in msg, (country, lang, n)
    if lang in SCRIPT:
        assert SCRIPT[lang].search(msg)
    assert "—" not in msg


DIGITS = re.compile(r"[0-9\u0966-\u096F\u0C66-\u0C6F]")
UNKNOWN_BODY = json.loads((DATA_DIR / "emergency.json").read_text())["common"]["unknown_body"]


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
@pytest.mark.parametrize(
    "value",
    [None, "", "XX", "ZZ", "USA", "IND", "I N", "IN; DROP TABLE", "<script>", 123, 1.5, True, ["IN"], {"c": "IN"}, "１２", "ÎN", "Eu"],
)
def test_unknown_or_invalid_country_gives_no_numbers_only_local_services_advice_never_422(value, lang):
    body = {"question": EMERG[lang], "language": lang}
    if value is not None:
        body["country"] = value
    r = chat(body)
    assert r.status_code == 200, r.text
    d = r.json()
    msg = d["emergency_message"]
    assert d["mode"] == "emergency" and msg and msg == d["answer"]  # never omitted
    assert not DIGITS.search(msg), msg  # no phone number of any country
    assert msg == f"{t('emergency_title', lang)} {UNKNOWN_BODY[lang]}"
    if lang in SCRIPT:
        assert SCRIPT[lang].search(msg)


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_unknown_topic_note_has_no_numbers(lang):
    note = emergency.topic_note(None, lang)
    assert note and not DIGITS.search(note)
    assert emergency.numbers(None) == []
    assert "phone number" in emergency.prompt_rule(None) and not DIGITS.search(emergency.prompt_rule(None))


def test_prompt_rule_follows_the_country():
    assert "112 or 108" in emergency.prompt_rule("IN") and "911" not in emergency.prompt_rule("IN")
    assert "911" in emergency.prompt_rule("US")
    from medbridge.hosted.prompts import system_prompt

    assert "112 or 108" in system_prompt("en", False, "IN") and "911" not in system_prompt("en", False, "IN")
    p = system_prompt("hi", False, None)
    assert "local emergency services" in p and "911" not in p and "108" not in p


def test_lowercase_code_is_accepted():
    msg = chat({"question": EMERG["en"], "country": "gb"}).json()["emergency_message"]
    assert "999" in msg and "911" not in msg


@pytest.mark.parametrize("country", [*sorted(EXPECT), None])
def test_urgent_topic_note_follows_the_country(country):
    # an urgent topic (chest pain as a question about the topic) gets the note before the answer
    body = {"question": "What are the warning signs of a heart attack?", "language": "en"}
    if country:
        body["country"] = country
    d = chat(body).json()
    note = emergency.topic_note(country, "en")
    if d["mode"] != "emergency":
        assert d["answer"].startswith(note), d["answer"][:200]
    topic = {"IN": ["112", "108"], "US": ["911"], "CA": ["911"], "GB": ["999", "112"], "AU": ["000"], "AE": ["998", "999"], "SG": ["995"]}
    shown = d["answer"] if d["mode"] != "emergency" else d["emergency_message"]
    for n in topic.get(country, []):
        assert n in shown
    if country is None:
        assert not DIGITS.search(note)


def test_country_answers_are_never_cached_and_never_logged(caplog):
    caplog.set_level(logging.DEBUG)
    c = client(ProviderPool([FakeProvider("groq", "g", private_ok=True)]), cache_ttl_s=600)
    a = c.post("/api/v1/chat", json={"question": EMERG["en"], "country": "IN"})
    b = c.post("/api/v1/chat", json={"question": EMERG["en"], "country": "US"})
    u = c.post("/api/v1/chat", json={"question": EMERG["en"]})
    assert "108" in a.json()["emergency_message"] and "108" not in b.json()["emergency_message"]
    assert not DIGITS.search(u.json()["emergency_message"])
    for r in (a, b, u):
        assert "cache_hit" not in r.headers["server-timing"]
    assert len(c.app.state.cache._d) == 0
    for code in ('"IN"', '"US"', "country=IN", "country=US", " IN ", " US "):
        assert code not in caplog.text


def test_general_answers_without_emergency_text_are_still_cached_whatever_the_country():
    fake = FakeProvider("groq", "g", private_ok=True)
    c = client(ProviderPool([fake]), cache_ttl_s=600)
    c.post("/api/v1/chat", json={"question": "What is cholesterol?", "country": "IN"})
    r = c.post("/api/v1/chat", json={"question": "What is cholesterol?", "country": "US"})
    assert "cache_hit" in r.headers["server-timing"] and len(fake.calls) == 1


def test_table_is_complete_cited_and_has_no_em_dashes():
    data = json.loads((DATA_DIR / "emergency.json").read_text())
    assert set(data["countries"]) >= {"IN", "US", "GB", "CA", "AU", "AE", "SG"}
    for code, c in data["countries"].items():
        for n in c["numbers"]:
            assert n in c["sources"] and c["sources"][n].startswith("https://"), (code, n)
        for lang in ("en", "te", "hi"):
            for lang_ in (lang,):
                assert emergency.body(code, lang_).strip() and emergency.topic_note(code, lang_).strip()
    assert "—" not in json.dumps(data, ensure_ascii=False)


def test_normalize_country():
    assert emergency.normalize_country("in") == "IN" and emergency.normalize_country(" SG ") == "SG"
    for v in (None, "", "XX", "IND", 7, "I-N", "ÎN"):
        assert emergency.normalize_country(v) is None
