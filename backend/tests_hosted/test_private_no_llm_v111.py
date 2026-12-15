"""v1.1.1 safeguard: no personal health information reaches any AI model (MB_PRIVATE_NO_LLM, default on).

Every question the privacy classifier marks private (first-person health statement, report values,
personal identifier, report context, in the question or a user turn) is answered from MedlinePlus
retrieval without any model call: no Groq, no Gemini, not even the Telugu/Hindi query rewrite.
General questions without personal details may still use Groq.
"""

import logging

import pytest

from medbridge.hosted.lang import NOTICES
from medbridge.hosted.privacy import has_identifier
from medbridge.hosted.settings import HostedSettings

from .helpers import FakeProvider, ProviderPool, client

PRIVATE = [
    # English
    ("en", "I have diabetes, what should I eat?"),
    ("en", "I'm taking metformin, is that a problem for my kidneys?"),
    ("en", "My BP is high, what does that mean?"),
    ("en", "Is my LDL of 162 high?"),
    ("en", "We are worried about our cholesterol"),
    # personal identifiers without a first-person word
    ("en", "Contact ravi@example.org: what is HbA1c?"),
    ("en", "Patient ID UHID 445566, what is creatinine?"),
    ("en", "Call 9876543210 about the thyroid test"),
    # Telugu script
    ("te", "నాకు షుగర్ ఉంది, ఏమి తినాలి?"),
    ("te", "నా బీపీ ఎక్కువగా ఉంది, అంటే ఏమిటి?"),
    ("te", "నేను థైరాయిడ్ మందు వాడుతున్నాను"),
    # Hindi script
    ("hi", "मुझे बीपी है, क्या करूँ?"),
    ("hi", "मेरा शुगर ज़्यादा है, इसका क्या मतलब है?"),
    ("hi", "मैं डायबिटीज़ की दवा लेता हूँ"),
    # Hinglish (romanised Hindi), asked with the Hindi and the English screen
    ("hi", "mujhe sugar hai kya khana chahiye?"),
    ("en", "mera cholesterol zyada hai kya karu?"),
    ("hi", "main diabetes ki patient hoon, kya khaun?"),  # Hinglish "main ... hoon" without mujhe/mera
    # Tenglish (romanised Telugu), asked with the Telugu and the English screen
    ("te", "naaku thyroid undi, emi tinali?"),
    ("en", "nenu BP tablet vaadutunnanu, emi tinali?"),
]

NO_AI = {"en": "without any AI model", "te": "ఏ AI మోడల్ లేకుండానే", "hi": "बिना किसी AI मॉडल"}


def _providers():
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    return gem, groq


def _timing(r) -> str:
    return r.headers["server-timing"]


@pytest.mark.parametrize(("lang", "q"), PRIVATE)
def test_private_question_makes_zero_model_calls_and_says_so(lang, q):
    gem, groq = _providers()
    # Gemini is enabled on purpose here: even then no model of any kind is asked.
    c = client(ProviderPool([gem, groq]), mb_disable_gemini=False, cache_ttl_s=600)
    r1 = c.post("/api/v1/chat", json={"question": q, "language": lang})
    r2 = c.post("/api/v1/chat", json={"question": q, "language": lang})
    assert r1.status_code == r2.status_code == 200
    assert gem.calls == [] and groq.calls == []  # zero model calls, rewrite included
    d = r1.json()
    assert d["mode"] == "fallback" and d["answer"].strip()
    assert d["provider"] in ("medlineplus-retrieval", "fixed-guidance", None)
    assert 'llm_calls;desc="0"' in _timing(r1) and 'private;desc="1"' in _timing(r1)
    assert "cache_hit" not in _timing(r2)  # private answers are never cached
    # the user-facing notice says the answer came from trusted pages without any AI model
    assert NO_AI[lang] in d["notice"] and "MedlinePlus" in d["notice"]


@pytest.mark.parametrize(("lang", "q"), PRIVATE)
def test_private_question_with_history_and_context_variants_stay_model_free(lang, q):
    gem, groq = _providers()
    c = client(ProviderPool([gem, groq]), mb_disable_gemini=False)
    # the private statement only in an earlier user turn, a neutral new question
    body = {"question": "What is HbA1c?", "language": lang, "history": [{"role": "user", "content": q}, {"role": "assistant", "content": "MedlinePlus says more."}]}
    assert c.post("/api/v1/chat", json=body).status_code == 200
    assert gem.calls == [] and groq.calls == []


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_report_context_makes_zero_model_calls(lang):
    gem, groq = _providers()
    ctx = {"results": [{"test": "LDL", "value": 162, "unit": "mg/dL", "range": "0-99"}]}
    d = client(ProviderPool([gem, groq]), mb_disable_gemini=False).post("/api/v1/chat", json={"question": "What is LDL?", "language": lang, "context": ctx}).json()
    assert gem.calls == [] and groq.calls == [] and d["mode"] == "fallback"


@pytest.mark.parametrize(("lang", "q"), [("en", "What is HbA1c?"), ("te", "HbA1c అంటే ఏమిటి?"), ("hi", "HbA1c क्या है?"), ("hi", "HbA1c kya hota hai?"), ("te", "HbA1c ante enti?")])
def test_general_question_may_still_use_groq(lang, q):
    groq = FakeProvider("groq", "g", private_ok=True)
    r = client(ProviderPool([groq])).post("/api/v1/chat", json={"question": q, "language": lang})
    assert r.status_code == 200 and groq.calls  # not private: Groq is allowed
    assert 'private;desc="0"' in _timing(r)


def test_private_answer_logs_only_a_reason_code(caplog):
    caplog.set_level(logging.DEBUG)
    gem, groq = _providers()
    q = "I have zebrapox and my email is ravi@example.org, what should I eat?"
    r = client(ProviderPool([gem, groq])).post("/api/v1/chat", json={"question": q, "language": "en"})
    assert r.status_code == 200 and groq.calls == []
    assert "reason=private_no_llm" in caplog.text and "private=1" in caplog.text
    for secret in ("zebrapox", "ravi@example.org", "what should I eat"):
        assert secret not in caplog.text and secret not in _timing(r)


def test_report_values_log_their_own_reason_code(caplog):
    caplog.set_level(logging.INFO)
    groq = FakeProvider("groq", "g", private_ok=True)
    client(ProviderPool([groq])).post("/api/v1/chat", json={"question": "Is my LDL of 162 high?", "language": "en"})
    assert groq.calls == [] and "reason=report_values_no_llm" in caplog.text


def test_opt_out_flag_restores_the_groq_only_private_lane():
    gem, groq = _providers()
    d = client(ProviderPool([gem, groq]), mb_private_no_llm=False).post("/api/v1/chat", json={"question": "I have diabetes, what is HbA1c?", "language": "en"}).json()
    assert gem.calls == [] and groq.calls and d["mode"] in ("llm", "fallback")


def test_setting_defaults_on_and_reads_env(monkeypatch):
    assert HostedSettings(_env_file=None).mb_private_no_llm is True
    monkeypatch.setenv("MB_PRIVATE_NO_LLM", "false")
    assert HostedSettings(_env_file=None).mb_private_no_llm is False


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_private_notice_copy_in_every_language(lang):
    text = NOTICES["private_no_llm"][lang]
    assert NO_AI[lang] in text and "MedlinePlus" in text and "Groq" not in text and "Gemini" not in text
    assert "\u2014" not in text and "\u2013" not in text


def test_has_identifier():
    for s in ("mail a@b.org", "UHID 12345", "call 9876543210", "my name is Ravi", "ID 1234 5678 9012"):
        assert has_identifier(s), s
    for s in ("What is HbA1c?", "LDL 162 mg/dL", "range 70-100", ""):
        assert not has_identifier(s), s


def test_render_yaml_sets_the_flag():
    from pathlib import Path

    text = (Path(__file__).resolve().parents[2] / "render.yaml").read_text(encoding="utf-8")
    assert "MB_PRIVATE_NO_LLM" in text and 'value: "true"' in text.split("MB_PRIVATE_NO_LLM", 1)[1][:60]
