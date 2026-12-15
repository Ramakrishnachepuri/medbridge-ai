"""Provider quota signals: Gemini RESOURCE_EXHAUSTED and Groq 429 / x-ratelimit-* headers, cooldowns
until the right reset, header sync, the translated "AI is resting" notice, never a 500, and the
per-provider diagnostics on /health (error class + time only)."""

import json
import time

import httpx
import pytest

from medbridge.hosted.limits import ProviderBudget
from medbridge.hosted.providers import GeminiProvider, GroqProvider, ProviderError, ProviderPool, gemini_error
from medbridge.hosted.quota import gemini_error_info, groq_rate_headers, parse_duration, seconds_to_pacific_midnight

from .helpers import FakeProvider, client, settings

Q = {"question": "What is cholesterol?", "language": "en"}

GEMINI_429_DAY = {
    "error": {
        "code": 429,
        "message": "You exceeded your current quota ... user text should never be copied",
        "status": "RESOURCE_EXHAUSTED",
        "details": [
            {
                "@type": "type.googleapis.com/google.rpc.QuotaFailure",
                "violations": [
                    {
                        "quotaMetric": "generativelanguage.googleapis.com/generate_content_free_tier_requests",
                        "quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier",
                        "quotaValue": "500",
                    }
                ],
            },
            {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "36s"},
        ],
    }
}
GEMINI_429_MIN = {
    "error": {
        "code": 429,
        "status": "RESOURCE_EXHAUSTED",
        "details": [
            {"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{"quotaId": "GenerateRequestsPerMinutePerProjectPerModel-FreeTier"}]},
            {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "17s"},
        ],
    }
}
GEMINI_400_KEY = {
    "error": {
        "code": 400,
        "message": "API key not valid. Please pass a valid API key.",
        "status": "INVALID_ARGUMENT",
        "details": [{"@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": "API_KEY_INVALID", "domain": "googleapis.com"}],
    }
}
GROQ_HEADERS = {
    "x-ratelimit-limit-requests": "1000",
    "x-ratelimit-remaining-requests": "940",
    "x-ratelimit-reset-requests": "1h26m24s",
    "x-ratelimit-limit-tokens": "8000",
    "x-ratelimit-remaining-tokens": "2500",
    "x-ratelimit-reset-tokens": "41.25s",
}


def api_error(code, body):
    from google.genai import errors

    return errors.APIError(code, body)


def test_parse_duration():
    assert parse_duration("2m59.56s") == pytest.approx(179.56)
    assert parse_duration("7.66s") == pytest.approx(7.66)
    assert parse_duration("120ms") == pytest.approx(0.12)
    assert parse_duration("1h2m") == 3720 and parse_duration("5") == 5 and parse_duration("soon") is None


def test_gemini_error_info_keeps_only_safe_fields():
    info = gemini_error_info(GEMINI_429_DAY)
    assert info["status"] == "RESOURCE_EXHAUSTED" and info["retry_after_s"] == 36
    assert info["quota_ids"] == ["GenerateRequestsPerDayPerProjectPerModel-FreeTier"]
    assert "user text" not in repr(info)


def test_gemini_day_quota_blocks_until_pacific_midnight():
    e = gemini_error("gemini-3.5-flash-lite", api_error(429, GEMINI_429_DAY))
    assert e.quota and e.scope == "day" and "RESOURCE_EXHAUSTED" in e.error_class and "user text" not in e.error_class
    g = FakeProvider("gemini", "m1", error=e)
    groq = FakeProvider("groq", "g", private_ok=True, reply=lambda *a: "{}")
    b = ProviderBudget(rpm=12, rpd=450, key=None)
    pool = ProviderPool([g, groq], budgets={"gemini:m1": b})
    r, _, _ = pool.generate("s", [{"role": "user", "content": "q"}], private=False)
    assert r.provider == "groq"
    wait = pool.blocked_for(g)
    assert abs(wait - seconds_to_pacific_midnight()) < 5
    st = pool.status()[0]
    assert st["cooldown_reason"] == "quota_day" and st["last_error_class"].startswith("APIError 429 RESOURCE_EXHAUSTED")


def test_gemini_minute_quota_uses_retry_delay():
    e = gemini_error("m", api_error(429, GEMINI_429_MIN))
    assert e.scope == "minute" and e.retry_after_s == 17
    g = FakeProvider("gemini", "m1", error=e)
    pool = ProviderPool([g, FakeProvider("groq", "g", private_ok=True)], budgets={"gemini:m1": ProviderBudget(rpm=12)})
    pool.generate("s", [{"role": "user", "content": "q"}], private=False)
    assert 15 < pool.blocked_for(g) <= 17.5
    assert pool.budgets["gemini:m1"].remaining()["requests_per_minute_left"] == 0


def test_gemini_invalid_key_is_diagnosed_and_skipped_for_a_while():
    e = gemini_error("m", api_error(400, GEMINI_400_KEY))
    assert not e.quota and e.error_class == "APIError 400 INVALID_ARGUMENT reason=API_KEY_INVALID"
    g = FakeProvider("gemini", "m1", error=e)
    pool = ProviderPool([g, FakeProvider("groq", "g", private_ok=True)])
    pool.generate("s", [{"role": "user", "content": "q"}], private=False)
    assert 290 < pool.blocked_for(g) <= 300
    assert "API key not valid" not in repr(pool.status())


def test_gemini_provider_maps_sdk_errors(monkeypatch):
    p = GeminiProvider("fake-key", "gemini-3.5-flash-lite", settings())

    class Models:
        def generate_content(self, **kw):
            raise api_error(429, GEMINI_429_DAY)

    class C:
        models = Models()

    monkeypatch.setattr(p, "_c", lambda: C())
    with pytest.raises(ProviderError) as ei:
        p.generate("sys", [{"role": "user", "content": "q"}])
    assert ei.value.quota and ei.value.scope == "day" and ei.value.status == 429


def test_gemini_empty_text_reports_finish_reason(monkeypatch):
    from google.genai import types

    p = GeminiProvider("fake-key", "gemini-3.5-flash-lite", settings())
    resp = types.GenerateContentResponse(candidates=[types.Candidate(finish_reason=types.FinishReason.MAX_TOKENS, content=types.Content(role="model", parts=[]))])

    class Models:
        def generate_content(self, **kw):
            return resp

    class C:
        models = Models()

    monkeypatch.setattr(p, "_c", lambda: C())
    with pytest.raises(ProviderError) as ei:
        p.generate("sys", [{"role": "user", "content": "q"}])
    assert ei.value.error_class == "empty_text finish=MAX_TOKENS"


def test_gemini_bad_local_config_is_a_config_error_not_a_crash(monkeypatch):
    from google.genai import types

    def bad(**kw):
        raise ValueError("invalid config")

    monkeypatch.setattr(types, "GenerateContentConfig", bad)
    p = GeminiProvider("fake-key", "m", settings())
    monkeypatch.setattr(p, "_c", lambda: (_ for _ in ()).throw(AssertionError("must not call the API")))
    with pytest.raises(ProviderError) as ei:
        p.generate("sys", [{"role": "user", "content": "q"}])
    assert ei.value.error_class.startswith("config")


class R:
    def __init__(self, status, body, headers):
        self.status_code, self._b, self.headers = status, body, httpx.Headers(headers)

    def json(self):
        return self._b


def test_groq_429_day_limit(monkeypatch):
    body = {
        "error": {
            "message": "Rate limit reached for model `openai/gpt-oss-120b` in organization `org_x` on requests per day (RPD): Limit 1000, Used 1000",
            "type": "requests",
            "code": "rate_limit_exceeded",
        }
    }
    monkeypatch.setattr(httpx, "post", lambda *a, **k: R(429, body, {**GROQ_HEADERS, "x-ratelimit-remaining-requests": "0", "retry-after": "5184"}))
    p = GroqProvider("k", "openai/gpt-oss-120b", settings())
    with pytest.raises(ProviderError) as ei:
        p.generate("s", [{"role": "user", "content": "q"}])
    e = ei.value
    assert e.quota and e.scope == "day" and e.retry_after_s == 5184 and e.error_class == "http 429 limit=RPD"
    pool = ProviderPool([FakeProvider("groq", "g", private_ok=True, error=e)], budgets={"groq:g": ProviderBudget(rpd=900)})
    pool.generate("s", [{"role": "user", "content": "q"}], private=True)
    assert 5180 < pool.blocked_for(pool.providers[0]) <= 5184.5
    assert pool.budgets["groq:g"].remaining()["requests_per_day_left"] == 0  # synced: provider says 1000 used


def test_groq_429_minute_limit(monkeypatch):
    body = {"error": {"message": "Rate limit reached ... on tokens per minute (TPM): Limit 8000", "code": "rate_limit_exceeded"}}
    monkeypatch.setattr(httpx, "post", lambda *a, **k: R(429, body, {**GROQ_HEADERS, "retry-after": "7"}))
    with pytest.raises(ProviderError) as ei:
        GroqProvider("k", "openai/gpt-oss-120b", settings()).generate("s", [{"role": "user", "content": "q"}])
    assert ei.value.scope == "minute" and ei.value.retry_after_s == 7


def test_groq_success_headers_sync_counters(monkeypatch):
    ok = {"choices": [{"message": {"content": json.dumps({"general": "x"})}}], "usage": {"total_tokens": 900}}
    monkeypatch.setattr(httpx, "post", lambda *a, **k: R(200, ok, GROQ_HEADERS))
    p = GroqProvider("k", "openai/gpt-oss-120b", settings())
    b = ProviderBudget(rpm=25, rpd=900, tpm=7000, tpd=180000)
    pool = ProviderPool([p], budgets={"groq:openai/gpt-oss-120b": b})
    r, _, _ = pool.generate("s", [{"role": "user", "content": "q"}], private=True)
    assert r.rate["remaining_requests_day"] == 940
    rem = b.remaining()
    assert rem["requests_per_day_left"] == 900 - 60  # provider says 60 used today
    assert rem["tokens_per_minute_left"] == 7000 - 5500  # provider says 5,500 used this minute
    st = pool.status()[0]
    assert st["provider_reported"]["remaining_requests_day"] == 940


def test_groq_headers_parse():
    h = groq_rate_headers(GROQ_HEADERS)
    assert h["reset_requests_s"] == 5184 and h["reset_tokens_s"] == pytest.approx(41.25)


@pytest.mark.parametrize("lang,marker", [("en", "AI is resting"), ("te", "విశ్రాంతి"), ("hi", "आराम")])
def test_both_providers_429_give_resting_notice(lang, marker):
    g = FakeProvider("gemini", "m1", error=gemini_error("m1", api_error(429, GEMINI_429_DAY)))
    q = FakeProvider(
        "groq", "g", private_ok=True, error=ProviderError("groq g error 429", quota=True, status=429, error_class="http 429 limit=RPM", scope="minute", retry_after_s=3)
    )
    c = client(ProviderPool([g, q]))
    r = c.post("/api/v1/chat", json={**Q, "language": lang})
    assert r.status_code == 200
    d = r.json()
    assert d["mode"] == "fallback" and marker in d["notice"] and d["provider"] == "medlineplus-retrieval" and d["citations"]
    # a second question while both cool down: no provider call, same notice
    n = len(g.calls) + len(q.calls)
    d2 = c.post("/api/v1/chat", json={"question": "What is HDL?", "language": lang}).json()
    assert len(g.calls) + len(q.calls) == n and marker in d2["notice"]


def test_report_context_quota_gives_resting_notice_and_never_gemini():
    g = FakeProvider("gemini", "m1")
    q = FakeProvider("groq", "g", private_ok=True, error=ProviderError("429", quota=True, status=429, scope="minute"))
    d = (
        client(ProviderPool([g, q]), mb_report_values_no_llm=False, mb_private_no_llm=False)  # LLM private lane opt-in
        .post("/api/v1/chat", json={"question": "Is my LDL high?", "context": {"results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100"}]}})
        .json()
    )
    assert g.calls == [] and d["mode"] == "fallback" and "resting" in d["notice"] and "162" in d["sections"]["from_your_data"]


def test_unexpected_provider_exception_is_not_a_500():
    g = FakeProvider("gemini", "m1", error=KeyError("boom"))
    r = client(ProviderPool([g])).post("/api/v1/chat", json=Q)
    assert r.status_code == 200 and r.json()["mode"] == "fallback"


def test_pipeline_crash_is_not_a_500(monkeypatch):
    from medbridge.hosted import chat

    def boom(*a, **k):
        raise RuntimeError("bug")

    monkeypatch.setattr(chat.safety, "looks_like_injection", boom)
    r = client(ProviderPool([FakeProvider()])).post("/api/v1/chat", json=Q)
    assert r.status_code == 200 and r.json()["mode"] == "fallback" and r.json()["citations"]


def test_health_shows_error_class_and_time_never_content():
    g = FakeProvider("gemini", "m1", error=gemini_error("m1", api_error(400, GEMINI_400_KEY)))
    q = FakeProvider("groq", "g", private_ok=True)
    c = client(ProviderPool([g, q]))
    c.post("/api/v1/chat", json={"question": "What is cholesterol? secret-marker-77"})
    h = c.get("/api/v1/health")
    rows = {b["provider"]: b for b in h.json()["budgets"]}
    assert rows["gemini"]["last_error_class"] == "APIError 400 INVALID_ARGUMENT reason=API_KEY_INVALID" and rows["gemini"]["last_error_at"]
    assert rows["groq"]["last_ok_at"] and rows["groq"]["last_error_class"] is None
    assert "secret-marker" not in h.text and "API key not valid" not in h.text


def test_gemini_primary_for_general_groq_only_for_report_context():
    g = FakeProvider("gemini", "gemini-3.5-flash-lite")
    q = FakeProvider("groq", "openai/gpt-oss-120b", private_ok=True)
    # legacy lanes (a pool given directly; production builds no Gemini provider by default) with the
    # LLM private lane opted in (MB_REPORT_VALUES_NO_LLM=false)
    c = client(ProviderPool([g, q]), mb_report_values_no_llm=False, mb_private_no_llm=False)
    assert c.post("/api/v1/chat", json=Q).json()["provider"] == "gemini:gemini-3.5-flash-lite"
    d = c.post("/api/v1/chat", json={"question": "Is my LDL high?", "context": {"results": [{"test": "LDL", "value": 150, "range": "0-100"}]}}).json()
    assert d["provider"].startswith("groq:") and len(g.calls) == 1


def test_timestamps_are_utc_iso():
    pool = ProviderPool([FakeProvider("gemini", "m", error=ProviderError("x", status=500))], wall=lambda: 1_765_000_000.0)
    pool.generate("s", [{"role": "user", "content": "q"}], private=False)
    assert pool.status()[0]["last_error_at"].endswith("+00:00")
    assert time.time() > 0


def test_gemini_failed_precondition_gets_a_safe_tag_and_long_skip():
    body = {"error": {"code": 400, "message": "User location is not supported for the API use.", "status": "FAILED_PRECONDITION"}}
    e = gemini_error("m", api_error(400, body))
    assert e.error_class == "APIError 400 FAILED_PRECONDITION msg=location_not_supported"
    g = FakeProvider("gemini", "m1", error=e)
    pool = ProviderPool([g, FakeProvider("groq", "g", private_ok=True, reply=lambda *a: "{}")])
    pool.generate("s", [{"role": "user", "content": "q"}], private=False)
    assert 590 < pool.blocked_for(g) <= 600
    other = gemini_error("m", api_error(400, {"error": {"code": 400, "message": "Something about the user's question text", "status": "INVALID_ARGUMENT"}}))
    assert other.error_class == "APIError 400 INVALID_ARGUMENT msg=other" and "question" not in other.error_class
