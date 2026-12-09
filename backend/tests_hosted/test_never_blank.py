"""The API never returns a blank answer, in English, Telugu or Hindi.

* The model says NOT_FOUND, or returns an empty/whitespace answer, for a question whose topic was
  matched: the topic's MedlinePlus summary in the chosen language, cited (live BUG-1, 2026-12-09).
* Every provider fails: the MedlinePlus summary in the chosen language when a topic matched.
* Nothing at all works: a translated "could not answer right now" message that makes no medical claim.
* Such answers are never cached when they carry no citation.
"""

import json
import re

import pytest

from medbridge.hosted.app import _cacheable
from medbridge.hosted.lang import notice
from medbridge.hosted.schemas import ChatResponse, Citation, Sections

from .helpers import FakeProvider, ProviderError, ProviderPool, client

SCRIPT = {"en": re.compile(r"^[^\u0900-\u097F\u0C00-\u0C7F]+$"), "te": re.compile(r"[\u0C00-\u0C7F]"), "hi": re.compile(r"[\u0900-\u097F]")}
QUESTIONS = {"en": "What is HbA1c?", "te": "HbA1c అంటే ఏమిటి?", "hi": "HbA1c क्या होता है?"}
A1C_URL = "https://medlineplus.gov/lab-tests/hemoglobin-a1c-hba1c-test/"
LANGS = ["en", "te", "hi"]


def model(general):
    def reply(system, messages, json_mode):
        if not json_mode:
            return "what is hemoglobin a1c test"
        return json.dumps({"general": general, "from_your_data": None, "needs_clarification": False})

    return reply


def _assert_summary(d, lang):
    assert d["answer"].strip(), "blank answer"
    assert d["sections"]["general"].strip()
    assert SCRIPT[lang].search(d["answer"]), d["answer"]
    assert d["citations"] and d["citations"][0]["url"] == A1C_URL
    assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval"
    assert d["language"] == lang


@pytest.mark.parametrize("lang", LANGS)
@pytest.mark.parametrize("general", ["NOT_FOUND", "", "   ", "\n", "[1]", "NOT_FOUND: no passage covers this"])
def test_not_found_or_empty_model_answer_gives_summary_in_language(lang, general):
    fake = FakeProvider(reply=model(general))
    d = client(ProviderPool([fake])).post("/api/v1/chat", json={"question": QUESTIONS[lang], "language": lang}).json()
    _assert_summary(d, lang)
    assert notice("model_not_found_summary", lang) in d["notice"]


@pytest.mark.parametrize("lang", LANGS)
def test_all_providers_fail_gives_summary_in_language(lang):
    pool = ProviderPool(
        [
            FakeProvider("gemini", "m1", error=ProviderError("400 location_not_supported", status=400)),
            FakeProvider("gemini", "m2", error=ProviderError("500", status=500)),
            FakeProvider("groq", "g", private_ok=True, error=ProviderError("timeout")),
        ]
    )
    d = client(pool).post("/api/v1/chat", json={"question": QUESTIONS[lang], "language": lang}).json()
    _assert_summary(d, lang)
    assert d["notice"].strip()


@pytest.mark.parametrize("lang", LANGS)
def test_all_providers_fail_with_report_context_is_not_blank(lang):
    pool = ProviderPool([FakeProvider("groq", "g", private_ok=True, error=ProviderError("500", status=500))])
    body = {"question": QUESTIONS[lang], "language": lang, "context": {"results": [{"test": "HbA1c", "value": 7.2, "unit": "%", "range": "4.0-5.6"}]}}
    d = client(pool).post("/api/v1/chat", json=body).json()
    assert d["answer"].strip() and SCRIPT[lang].search(d["answer"]) and d["citations"]


def _broken_rag():
    raise RuntimeError("index unavailable")


@pytest.mark.parametrize("lang", LANGS)
def test_nothing_works_gives_translated_could_not_answer(lang):
    from fastapi.testclient import TestClient

    from medbridge.hosted.app import create_app

    from .helpers import settings

    c = TestClient(create_app(settings(), pool=ProviderPool([]), rag_factory=_broken_rag))
    d = c.post("/api/v1/chat", json={"question": QUESTIONS[lang], "language": lang}).json()
    assert d["answer"] == notice("could_not_answer", lang)
    assert d["citations"] == [] and SCRIPT[lang].search(d["answer"])
    assert "medlineplus.gov" in d["answer"]  # points to trusted pages; makes no medical claim
    assert d["mode"] == "fallback"


@pytest.mark.parametrize("lang", LANGS)
def test_could_not_answer_texts_exist_and_differ_by_language(lang):
    text = notice("could_not_answer", lang)
    assert text.strip() and SCRIPT[lang].search(text)


def test_finish_guard_replaces_a_blank_answer():
    from medbridge.hosted.chat import ChatService

    svc = ChatService(ProviderPool([]), _broken_rag)
    for lang in LANGS:
        r = svc._finish(lang, "  ", [Citation(title="x", url=A1C_URL)], None, "llm", "p", "n", False)
        assert r.answer == notice("could_not_answer", lang) and r.citations == []


def _resp(mode, answer="Some text [1]", cites=True):
    return ChatResponse(answer=answer, sections=Sections(general=answer), citations=[Citation(title="t", url=A1C_URL)] if cites else [], language="en", mode=mode)


def test_cache_rules():
    pool_with_ai = ProviderPool([FakeProvider()])
    assert _cacheable(_resp("llm"), pool_with_ai)
    assert not _cacheable(_resp("llm", cites=False), pool_with_ai)  # NOT_FOUND / "not in my sources"
    assert not _cacheable(_resp("llm", answer="   "), pool_with_ai)
    assert not _cacheable(_resp("fallback"), pool_with_ai)  # AI could recover on the next request
    assert _cacheable(_resp("fallback"), ProviderPool([]))
    assert not _cacheable(_resp("fallback", cites=False), ProviderPool([]))
    assert _cacheable(_resp("emergency", cites=False), pool_with_ai)
    assert _cacheable(_resp("refusal", cites=False), pool_with_ai)


def test_not_found_answer_is_not_cached():
    fake = FakeProvider(reply=model("NOT_FOUND"))
    c = client(ProviderPool([fake]), cache_ttl_s=600)
    for _ in range(2):
        c.post("/api/v1/chat", json={"question": QUESTIONS["te"], "language": "te"})
    assert sum(1 for call in fake.calls if call["json_mode"]) == 2  # asked the model again, not served from cache
