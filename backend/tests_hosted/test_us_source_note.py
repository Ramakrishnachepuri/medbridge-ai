"""v1.1.1: MedlinePlus is a US site. When a quoted source says "call 911" and the person's confirmed
country is not the US (or is unknown), the quoted text stays as it is and a short note goes under it."""

import json
import re

import pytest

from medbridge.config import DATA_DIR
from medbridge.hosted import emergency

from .helpers import FakeProvider, ProviderPool, client

DIGITS = re.compile(r"[0-9\u0966-\u096F\u0C66-\u0C6F]")
COMMON = json.loads((DATA_DIR / "emergency.json").read_text())["common"]
SCRIPT = {"te": re.compile(r"[\u0C00-\u0C7F]"), "hi": re.compile(r"[\u0900-\u097F]")}
STROKE = {"en": "What is a stroke?", "te": "స్ట్రోక్ అంటే ఏమిటి?", "hi": "स्ट्रोक क्या है?"}
NOTE_LOCAL = {"IN": "112", "GB": "999", "AU": "000", "AE": "999", "SG": "995", "CA": "911"}


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_note_text_unknown_country_has_no_number(lang):
    note = emergency.us_source_note("Call 911 right away.", None, lang)
    assert note == COMMON["us_source"][lang] and not DIGITS.search(note)
    if lang in SCRIPT:
        assert SCRIPT[lang].search(note)
    assert "—" not in note


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
@pytest.mark.parametrize("country", sorted(NOTE_LOCAL))
def test_note_text_known_country_names_its_number(country, lang):
    note = emergency.us_source_note("If you think so, call 911 right away.", country, lang)
    assert note and NOTE_LOCAL[country] in note
    if country == "IN":
        assert "108" in note and "911" not in note
    assert note.startswith(COMMON["us_source_known"][lang].split("{n}")[0])


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_no_note_for_the_us_or_without_911(lang):
    assert emergency.us_source_note("Call 911 right away.", "US", lang) is None
    for text in ("", None, "Call your doctor.", "Code 9110 or 19112.", "HbA1c 8.2"):
        assert emergency.us_source_note(text, "IN", lang) is None
        assert emergency.us_source_note(text, None, lang) is None


def chat(body, pool=None, **kw):
    return client(pool or ProviderPool([]), **kw).post("/api/v1/chat", json=body)


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
@pytest.mark.parametrize("country", ["IN", "GB", None, "XX"])
def test_fallback_answer_quotes_source_unchanged_and_adds_note(lang, country):
    body = {"question": STROKE[lang], "language": lang}
    if country:
        body["country"] = country
    d = chat(body).json()
    assert d["mode"] == "fallback" and d["citations"], d
    general = d["sections"]["general"]
    assert "911" in general  # the quoted source is not changed
    known = emergency.normalize_country(country)
    note = emergency.us_source_note("911", known, lang)
    assert general.rstrip().endswith(note), general[-300:]
    # the note comes after the quoted text, never in place of it
    assert general.index("911") < general.rindex(note)
    if known is None:
        assert not DIGITS.search(note)
    if lang in SCRIPT:
        assert SCRIPT[lang].search(note)


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_fallback_answer_for_the_us_has_no_note(lang):
    d = chat({"question": STROKE[lang], "language": lang, "country": "US"}).json()
    general = d["sections"]["general"]
    assert "911" in general
    for v in (COMMON["us_source"], COMMON["us_source_known"]):
        assert v[lang].split("{n}")[0][:20] not in general


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_quoted_text_is_identical_with_and_without_the_note(lang):
    us = chat({"question": STROKE[lang], "language": lang, "country": "US"}).json()["sections"]["general"]
    ind = chat({"question": STROKE[lang], "language": lang, "country": "IN"}).json()["sections"]["general"]
    note = emergency.us_source_note("911", "IN", lang)

    # same answer apart from the urgent-topic note's numbers at the start and the note at the end
    def strip_topic(g, c):
        return g[len(emergency.topic_note(c, lang)) :].strip() if g.startswith(emergency.topic_note(c, lang)) else g.strip()

    assert strip_topic(ind, "IN").removesuffix(note).rstrip() == strip_topic(us, "US")


def _quote_911(system, messages, json_mode=True):
    if not json_mode:
        return "stroke"
    content = messages[-1]["content"]
    for m in re.finditer(r"\[(\d+)\][^\n]*\n(.+?)(?=\n\n\[\d+\]|\n\nSOURCES|\n\n<|$)", content, re.S):
        for s in re.split(r"(?<=[.!?])\s+", m.group(2).replace("\n", " ")):
            if "911" in s:
                return json.dumps({"general": f"{s.strip()} [{m.group(1)}]", "from_your_data": None, "needs_clarification": False})
    return json.dumps({"general": "NOT_FOUND", "from_your_data": None, "needs_clarification": False})


@pytest.mark.parametrize("country", ["IN", None, "US"])
def test_ai_answer_that_quotes_911_gets_the_note_unless_us(country):
    pool = ProviderPool([FakeProvider("groq", "g", private_ok=True, reply=_quote_911)])
    body = {"question": "What are the symptoms of a stroke?", "language": "en"}
    if country:
        body["country"] = country
    d = chat(body, pool=pool).json()
    assert d["mode"] == "llm", d
    general = d["sections"]["general"]
    assert "call 911" in general.lower()
    note = emergency.us_source_note("911", country, "en")
    if country == "US":
        assert "This source is from the US" not in general
    else:
        assert general.rstrip().endswith(note)


def test_answers_quoting_911_are_never_cached():
    c = client(ProviderPool([]), cache_ttl_s=600)
    a = c.post("/api/v1/chat", json={"question": STROKE["en"], "country": "IN"}).json()
    b = c.post("/api/v1/chat", json={"question": STROKE["en"], "country": "US"})
    assert "112" in a["sections"]["general"] and "This source is from the US" not in b.json()["sections"]["general"]
    assert "cache_hit" not in b.headers["server-timing"]
    assert len(c.app.state.cache._d) == 0
