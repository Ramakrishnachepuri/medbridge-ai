"""Provider abstraction: Gemini -> Gemini fallback model -> Groq -> retrieval fallback, with mocked providers.
Requests carrying the user's report data go to Groq (no-retention) only."""

import json

from medbridge.hosted.providers import build_pool

from .helpers import FakeProvider, ProviderError, ProviderPool, client, settings

Q = {"question": "What is cholesterol?", "language": "en"}
CTX = {"results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100"}]}


def test_quota_on_primary_switches_to_next():
    g1 = FakeProvider("gemini", "m1", error=ProviderError("429", quota=True, status=429))
    g2 = FakeProvider("gemini", "m2")
    d = client(ProviderPool([g1, g2])).post("/api/v1/chat", json=Q).json()
    assert d["mode"] == "llm" and d["provider"] == "gemini:m2"
    assert len(g1.calls) == 1 and len(g2.calls) == 1


def test_both_gemini_fail_groq_answers():
    g1 = FakeProvider("gemini", "m1", error=ProviderError("429", quota=True, status=429))
    g2 = FakeProvider("gemini", "m2", error=ProviderError("500", status=500))
    groq = FakeProvider("groq", "openai/gpt-oss-120b", private_ok=True)
    d = client(ProviderPool([g1, g2, groq])).post("/api/v1/chat", json=Q).json()
    assert d["mode"] == "llm" and d["provider"].startswith("groq")


def test_all_fail_returns_labelled_fallback():
    ps = [FakeProvider("gemini", "m1", error=ProviderError("timeout")), FakeProvider("groq", "g", private_ok=True, error=ProviderError("429", quota=True, status=429))]
    d = client(ProviderPool(ps)).post("/api/v1/chat", json=Q).json()
    assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval"
    assert "not available" in d["notice"] and d["citations"]


def test_quota_cooldown_skips_provider_next_time():
    g1 = FakeProvider("gemini", "m1", error=ProviderError("429", quota=True, status=429))
    g2 = FakeProvider("gemini", "m2")
    c = client(ProviderPool([g1, g2], cooldown_s=300))
    c.post("/api/v1/chat", json=Q)
    c.post("/api/v1/chat", json={"question": "What is HDL?"})
    assert len(g1.calls) == 1 and len(g2.calls) == 2


def test_context_goes_to_groq_only():
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    d = client(ProviderPool([gem, groq])).post("/api/v1/chat", json={**Q, "question": "Is my LDL high?", "context": CTX}).json()
    assert gem.calls == [] and len(groq.calls) == 1
    assert d["provider"].startswith("groq")


def test_context_without_groq_never_uses_gemini():
    gem = FakeProvider("gemini", "m1")
    d = client(ProviderPool([gem])).post("/api/v1/chat", json={"question": "Is my LDL high?", "context": CTX}).json()
    assert gem.calls == []
    assert d["mode"] == "fallback" and "does not keep data" in d["notice"]
    assert "162" in d["sections"]["from_your_data"]


def test_translation_call_also_respects_private_lane():
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    client(ProviderPool([gem, groq])).post("/api/v1/chat", json={"question": "నా LDL ఎక్కువగా ఉందా?", "language": "te", "context": CTX})
    assert gem.calls == [] and len(groq.calls) == 2  # query rewrite + answer


def test_no_keys_means_no_providers():
    assert build_pool(settings()).providers == []


def test_build_pool_order_with_keys():
    s = settings(gemini_api_key="placeholder-not-a-key", groq_api_key="placeholder-not-a-key")
    names = [(p.name, p.model, p.private_ok) for p in build_pool(s).providers]
    assert "placeholder-not-a-key" not in repr(build_pool(s).status())
    assert names == [("gemini", "gemini-3.5-flash-lite", False), ("gemini", "gemini-3.1-flash-lite", False), ("groq", "openai/gpt-oss-120b", True)]


def test_unparseable_output_falls_back():
    fake = FakeProvider(reply=lambda s, m, j: "this is not json")
    d = client(ProviderPool([fake])).post("/api/v1/chat", json=Q).json()
    assert d["mode"] == "fallback" and "source check" in d["notice"]


def test_groq_http_error_is_quota(monkeypatch):
    import httpx

    from medbridge.hosted.providers import GroqProvider

    class R:
        status_code = 429

    monkeypatch.setattr(httpx, "post", lambda *a, **k: R())
    p = GroqProvider("k", "openai/gpt-oss-120b", settings())
    try:
        p.generate("s", [{"role": "user", "content": "q"}])
    except ProviderError as e:
        assert e.quota and e.status == 429
    else:
        raise AssertionError("expected ProviderError")


def test_groq_request_body(monkeypatch):
    import httpx

    from medbridge.hosted.providers import GroqProvider

    seen = {}

    class R:
        status_code = 200

        def json(self):
            return {"choices": [{"message": {"content": json.dumps({"general": "x"})}}]}

    def fake_post(url, headers, json, timeout):
        seen.update(url=url, body=json, auth=headers["Authorization"])
        return R()

    monkeypatch.setattr(httpx, "post", fake_post)
    out = GroqProvider("test-key", "openai/gpt-oss-120b", settings()).generate("sys", [{"role": "user", "content": "q"}])
    assert seen["url"].endswith("/chat/completions") and seen["body"]["model"] == "openai/gpt-oss-120b"
    assert seen["body"]["response_format"] == {"type": "json_object"} and seen["body"]["messages"][0]["role"] == "system"
    assert out.provider == "groq"
