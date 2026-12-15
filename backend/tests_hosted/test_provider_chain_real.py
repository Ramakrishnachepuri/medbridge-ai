"""Controlled provider failures through the REAL hosted app: create_app() builds the pool from
settings (GeminiProvider x2 + GroqProvider, real budgets, cooldowns and the global cap). Only the
network edge is stubbed: the google-genai client's generate_content (raising the SDK's own
APIError with Google's error bodies, or a timeout) and httpx.post for Groq's OpenAI-compatible API.

Chain: GEMINI_MODEL -> GEMINI_FALLBACK_MODEL -> GROQ_MODEL -> MedlinePlus retrieval (cited).
Requests carrying report context never reach Gemini."""

import json
import time
from types import SimpleNamespace

import httpx
import pytest
from fastapi.testclient import TestClient

from medbridge.hosted import providers as prov
from medbridge.hosted.app import create_app

from .helpers import grounded_reply, settings

PRIMARY, FALLBACK, GROQ = "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "openai/gpt-oss-120b"
Q = {"question": "What is cholesterol?", "language": "en"}
CTX = {"results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100"}]}

LOCATION = {
    "error": {
        "code": 400,
        "message": "User location is not supported for the API use.",
        "status": "FAILED_PRECONDITION",
    }
}
RATE_429 = {
    "error": {
        "code": 429,
        "message": "You exceeded your current quota.",
        "status": "RESOURCE_EXHAUSTED",
        "details": [
            {"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{"quotaId": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}]},
            {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "40s"},
        ],
    }
}
UNAVAILABLE_503 = {"error": {"code": 503, "message": "The model is overloaded. Please try again later.", "status": "UNAVAILABLE"}}


class StubGemini:
    """Stands in for google.genai.Client: behaviour per model name ("ok", "location", "429", "503", "timeout")."""

    def __init__(self, behaviour: dict[str, str]):
        self.behaviour = behaviour
        self.calls: list[str] = []
        self.models = self

    def generate_content(self, model, contents, config):
        from google.genai import errors

        self.calls.append(model)
        how = self.behaviour.get(model, "ok")
        if how == "location":
            raise errors.APIError(400, LOCATION)
        if how == "429":
            raise errors.APIError(429, RATE_429)
        if how == "503":
            raise errors.APIError(503, UNAVAILABLE_503)
        if how == "timeout":
            raise httpx.ReadTimeout("timed out")
        text = contents[-1].parts[0].text
        json_mode = getattr(config, "response_mime_type", None) == "application/json"
        return SimpleNamespace(text=grounded_reply(None, [{"content": text}], json_mode), usage_metadata=SimpleNamespace(total_token_count=321))


class StubGroq:
    """Stands in for Groq's /chat/completions behind httpx.post."""

    def __init__(self, how="ok"):
        self.how = how
        self.calls: list[dict] = []

    def __call__(self, url, headers=None, json=None, timeout=None):
        assert url.endswith("/chat/completions")
        self.calls.append(json)
        req = httpx.Request("POST", url)
        if self.how == "503":
            return httpx.Response(503, json={"error": {"message": "unavailable"}}, request=req)
        if self.how == "429":
            return httpx.Response(429, json={"error": {"message": "Rate limit reached on requests per minute (RPM)"}}, headers={"retry-after": "7"}, request=req)
        msgs = json["messages"][1:]
        content = grounded_reply(None, msgs, "response_format" in json)
        return httpx.Response(200, json={"choices": [{"message": {"content": content}}], "usage": {"total_tokens": 222}}, request=req)


def hosted(monkeypatch, gemini: dict[str, str], groq="ok", **kw):
    stub = StubGemini(gemini)
    groq_stub = StubGroq(groq)
    monkeypatch.setattr(prov.GeminiProvider, "_c", lambda self: stub)
    monkeypatch.setattr(prov.httpx, "post", groq_stub)
    # These tests cover the legacy Gemini chain, which v1.1.1 only builds with MB_DISABLE_GEMINI=false.
    kw.setdefault("mb_disable_gemini", False)
    s = settings(gemini_api_key="fake-gemini-key-not-real", groq_api_key="fake-groq-key-not-real", gemini_model=PRIMARY, gemini_fallback_model=FALLBACK, groq_model=GROQ, **kw)
    app = create_app(s)
    return TestClient(app), app, stub, groq_stub


def rows(c) -> dict[str, dict]:
    return {b["model"]: b for b in c.get("/api/v1/health").json()["budgets"]}


def test_real_app_pool_order():
    app = create_app(settings(gemini_api_key="k", groq_api_key="k", gemini_model=PRIMARY, gemini_fallback_model=FALLBACK, groq_model=GROQ, mb_disable_gemini=False))
    pool = app.state.pool
    assert [(p.name, p.model, type(p).__name__) for p in pool.providers] == [
        ("gemini", PRIMARY, "GeminiProvider"),
        ("gemini", FALLBACK, "GeminiProvider"),
        ("groq", GROQ, "GroqProvider"),
    ]
    assert pool.global_cap is not None and pool.global_cap.cap == 250


def test_location_not_supported_on_both_gemini_models_goes_to_groq_and_cools_down(monkeypatch):
    c, _, gem, groq = hosted(monkeypatch, {PRIMARY: "location", FALLBACK: "location"})
    d = c.post("/api/v1/chat", json=Q).json()
    assert d["mode"] == "llm" and d["provider"] == f"groq:{GROQ}" and d["citations"]
    assert gem.calls == [PRIMARY, FALLBACK] and len(groq.calls) == 1
    r = rows(c)
    for m in (PRIMARY, FALLBACK):
        assert r[m]["last_error_class"] == "APIError 400 FAILED_PRECONDITION msg=location_not_supported", r[m]
        assert r[m]["cooling_down"] is True and r[m]["cooldown_reason"] == "error 400"
    assert r[GROQ]["last_ok_at"] and r[GROQ]["last_error_class"] is None
    # next question: both Gemini models are skipped for 10 minutes, Groq answers directly
    d2 = c.post("/api/v1/chat", json={"question": "What is HDL?"}).json()
    assert d2["provider"] == f"groq:{GROQ}" and gem.calls == [PRIMARY, FALLBACK] and len(groq.calls) == 2


def test_primary_429_falls_to_gemini_fallback_model_with_retry_delay_cooldown(monkeypatch):
    c, app, gem, groq = hosted(monkeypatch, {PRIMARY: "429"})
    d = c.post("/api/v1/chat", json=Q).json()
    assert d["mode"] == "llm" and d["provider"] == f"gemini:{FALLBACK}" and d["citations"]
    assert gem.calls == [PRIMARY, FALLBACK] and groq.calls == []
    r = rows(c)[PRIMARY]
    assert r["cooling_down"] and r["cooldown_reason"] == "quota_minute" and r["last_error_class"].startswith("APIError 429 RESOURCE_EXHAUSTED")
    assert 35 < app.state.pool.blocked_for(app.state.pool.providers[0]) <= 40.5  # Google's retryDelay
    c.post("/api/v1/chat", json={"question": "What is HDL?"})
    assert gem.calls == [PRIMARY, FALLBACK, FALLBACK]  # primary skipped while cooling down


def test_gemini_5xx_then_groq_and_retry_after_cooldown(monkeypatch):
    c, _, gem, groq = hosted(monkeypatch, {PRIMARY: "503", FALLBACK: "503"}, provider_cooldown_s=1)
    d = c.post("/api/v1/chat", json=Q).json()
    assert d["provider"] == f"groq:{GROQ}" and gem.calls == [PRIMARY, FALLBACK]
    assert rows(c)[PRIMARY]["last_error_class"] == "APIError 503 UNAVAILABLE msg=other" and rows(c)[PRIMARY]["cooldown_reason"] == "error 503"
    c.post("/api/v1/chat", json={"question": "What is HDL?"})
    assert gem.calls == [PRIMARY, FALLBACK]  # still cooling down
    time.sleep(1.2)
    gem.behaviour = {}
    d3 = c.post("/api/v1/chat", json={"question": "What is LDL cholesterol?"}).json()
    assert d3["provider"] == f"gemini:{PRIMARY}" and gem.calls[-1] == PRIMARY


def test_timeouts_everywhere_end_in_cited_medlineplus_fallback(monkeypatch):
    c, app, gem, groq = hosted(monkeypatch, {PRIMARY: "timeout", FALLBACK: "timeout"}, groq="503")
    r = c.post("/api/v1/chat", json=Q)
    assert r.status_code == 200
    d = r.json()
    assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval" and d["answer"].strip()
    assert d["citations"] and all(x["url"].startswith("https://medlineplus.gov/") for x in d["citations"])
    assert gem.calls == [PRIMARY, FALLBACK] and len(groq.calls) == 1
    rr = rows(c)
    assert rr[PRIMARY]["last_error_class"] == "ReadTimeout" and rr[PRIMARY]["cooldown_reason"] == "error ReadTimeout"
    assert rr[GROQ]["last_error_class"] == "http 503"
    h = c.get("/api/v1/health")
    assert "fake-gemini-key-not-real" not in h.text and "fake-groq-key-not-real" not in h.text
    assert app.state.pool.global_cap.status()["used_today"] == 3


def test_groq_429_after_gemini_failures_gives_resting_notice(monkeypatch):
    c, _, gem, groq = hosted(monkeypatch, {PRIMARY: "429", FALLBACK: "429"}, groq="429")
    d = c.post("/api/v1/chat", json=Q).json()
    assert d["mode"] == "fallback" and d["citations"] and "resting" in d["notice"]


@pytest.mark.parametrize("groq_how", ["ok", "503"])
def test_report_context_never_touches_gemini(monkeypatch, groq_how):
    # LLM private lane (MB_REPORT_VALUES_NO_LLM=false)
    c, _, gem, groq = hosted(monkeypatch, {}, groq=groq_how, mb_report_values_no_llm=False, mb_private_no_llm=False)
    d = c.post("/api/v1/chat", json={"question": "Is my LDL high?", "context": CTX}).json()
    assert gem.calls == [] and len(groq.calls) == 1
    if groq_how == "ok":
        assert d["provider"] == f"groq:{GROQ}"
    else:
        assert d["mode"] == "fallback" and d["citations"] and "162" in d["sections"]["from_your_data"]
    assert "162" in json.dumps(groq.calls[0]["messages"])  # the report data went to Groq only
    # a Hindi question with context: the query rewrite also goes to Groq, never Gemini
    c.post("/api/v1/chat", json={"question": "मेरा एलडीएल ज़्यादा है क्या?", "language": "hi", "context": CTX})
    assert gem.calls == []


def test_global_cap_in_the_real_app_stops_before_gemini_and_groq(monkeypatch):
    c, app, gem, groq = hosted(monkeypatch, {PRIMARY: "503"}, global_daily_llm_cap=2)
    assert c.post("/api/v1/chat", json=Q).json()["provider"] == f"gemini:{FALLBACK}"  # 2 calls used
    d = c.post("/api/v1/chat", json={"question": "What is HDL?"}).json()
    assert d["mode"] == "fallback" and d["citations"] and "resting" in d["notice"]
    assert gem.calls == [PRIMARY, FALLBACK] and groq.calls == []
    h = c.get("/api/v1/health").json()
    assert h["global_llm_cap"]["used_today"] == 2 and h["global_llm_cap"]["reached"] and h["llm_available"] is False


# ── v1.1.1 defaults with the real providers (HTTP stubbed) ───────────────


HEALTH_QS = [
    ("en", "What is HbA1c?"),
    ("en", "I have diabetes, can I eat mango?"),
    ("te", "నాకు షుగర్ ఉంది, ఏమి తినాలి?"),
    ("te", "థైరాయిడ్ లక్షణాలు ఏమిటి?"),
    ("hi", "मुझे बीपी है, क्या करूँ?"),
    ("hi", "कोलेस्ट्रॉल क्या है?"),
]


@pytest.mark.parametrize("groq_how", ["ok", "429", "503"])
def test_default_app_with_gemini_key_never_calls_gemini(monkeypatch, groq_how):
    c, app, gem, groq = hosted(monkeypatch, {}, groq=groq_how, mb_disable_gemini=True)
    assert [p.name for p in app.state.pool.providers] == ["groq"]
    for lang, q in HEALTH_QS:
        r = c.post("/api/v1/chat", json={"question": q, "language": lang})
        assert r.status_code == 200
        d = r.json()
        assert d["answer"].strip() and not (d["provider"] or "").startswith("gemini"), (q, d)
    assert gem.calls == []
    assert all(b["provider"] != "gemini" for b in c.get("/api/v1/health").json()["budgets"])


@pytest.mark.parametrize("groq_how", ["ok", "503"])
def test_default_report_values_reach_no_llm(monkeypatch, groq_how):
    c, _, gem, groq = hosted(monkeypatch, {}, groq=groq_how, mb_disable_gemini=True)
    for lang, q in (("en", "Is my LDL high?"), ("hi", "मेरा एलडीएल ज़्यादा है क्या?"), ("te", "నా LDL ఎక్కువగా ఉందా?")):
        d = c.post("/api/v1/chat", json={"question": q, "language": lang, "context": CTX}).json()
        assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval" and "162" in d["sections"]["from_your_data"]
    d = c.post("/api/v1/chat", json={"question": "My LDL is 162 mg/dL, is that high?"}).json()
    assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval"
    assert gem.calls == [] and groq.calls == []
