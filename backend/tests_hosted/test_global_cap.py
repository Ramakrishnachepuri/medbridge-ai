"""GLOBAL_DAILY_LLM_CAP: one count of LLM calls per Pacific-time day across every provider.

Checked before each provider call; when reached no provider is called and the answer comes from
MedlinePlus retrieval with citations (the same path as provider budgets running out). Stored in the
same counter store as the other budgets and halved with them in conservative mode."""

import time

from fastapi.testclient import TestClient

from medbridge.hosted.app import create_app
from medbridge.hosted.limits import Conservative, GlobalLLMCap, day_ttl
from medbridge.hosted.providers import build_pool
from medbridge.hosted.store import UpstashStore

from .fake_upstash import FakeUpstash
from .helpers import FakeProvider, ProviderError, ProviderPool, client, settings

Q = {"question": "What is cholesterol?", "language": "en"}
CTX = {"results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100"}]}


class Day:
    def __init__(self, day="2026-12-09"):
        self.day = day

    def __call__(self):
        return self.day


def upstash(fake: FakeUpstash) -> UpstashStore:
    return UpstashStore("https://example-fake.upstash.io", "fake-token-not-real", client=fake.client())


def pool_with_cap(providers, cap, **kw):
    return ProviderPool(providers, global_cap=GlobalLLMCap(cap, **kw))


def test_setting_default_and_env(monkeypatch):
    from medbridge.hosted.settings import HostedSettings

    assert settings().global_daily_llm_cap == 250
    monkeypatch.setenv("GLOBAL_DAILY_LLM_CAP", "40")
    assert HostedSettings().global_daily_llm_cap == 40
    pool = build_pool(settings(gemini_api_key="placeholder", groq_api_key="placeholder", global_daily_llm_cap=40, mb_disable_gemini=False))
    assert pool.global_cap is not None and pool.global_cap.cap == 40


def test_cap_reached_no_provider_called_and_answer_is_cited():
    g = FakeProvider("gemini", "m1")
    q = FakeProvider("groq", "g", private_ok=True)
    c = client(pool_with_cap([g, q], 2))
    assert c.post("/api/v1/chat", json=Q).json()["mode"] == "llm"
    assert c.post("/api/v1/chat", json={"question": "What is HDL?", "language": "en"}).json()["mode"] == "llm"
    assert len(g.calls) == 2 and q.calls == []
    for body in (
        {"question": "What is LDL cholesterol?", "language": "en"},
        {"question": "What is hemoglobin?", "language": "hi"},  # Hindi: the query rewrite is skipped too
        {"question": "Is my LDL high?", "context": CTX},  # report context (Groq lane)
    ):
        r = c.post("/api/v1/chat", json=body)
        assert r.status_code == 200
        d = r.json()
        assert d["mode"] == "fallback" and d["answer"].strip(), d
        assert d["provider"] == "medlineplus-retrieval" and d["citations"], d
        assert all(x["url"].startswith("https://medlineplus.gov/") for x in d["citations"])
    assert len(g.calls) == 2 and q.calls == []  # nothing was sent to any provider after the cap
    assert "resting" in c.post("/api/v1/chat", json={"question": "What is a lipid panel?"}).json()["notice"]
    h = c.get("/api/v1/health").json()
    assert h["llm_available"] is False
    cap = h["global_llm_cap"]
    assert cap["enforced"] and cap["reached"] and cap["used_today"] == 2 and cap["left_today"] == 0 and cap["cap_today"] == 2


def test_counter_counts_every_real_call_including_groq_fallback():
    g1 = FakeProvider("gemini", "m1", error=ProviderError("429", quota=True, status=429))
    g2 = FakeProvider("gemini", "m2", error=ProviderError("gemini m2 error 503", status=503, error_class="APIError 503 UNAVAILABLE"))
    q = FakeProvider("groq", "g", private_ok=True)
    pool = pool_with_cap([g1, g2, q], 100)
    d = client(pool).post("/api/v1/chat", json=Q).json()
    assert d["provider"] == "groq:g"
    assert (len(g1.calls), len(g2.calls), len(q.calls)) == (1, 1, 1)
    assert pool.global_cap.status()["used_today"] == 3  # both failed Gemini calls and the Groq call


def test_cap_stops_mid_chain_without_calling_the_next_provider():
    g1 = FakeProvider("gemini", "m1", error=ProviderError("429", quota=True, status=429))
    g2 = FakeProvider("gemini", "m2")
    pool = pool_with_cap([g1, g2], 1)
    d = client(pool).post("/api/v1/chat", json=Q).json()
    assert len(g1.calls) == 1 and g2.calls == []
    assert d["mode"] == "fallback" and d["citations"] and "resting" in d["notice"]


def test_translation_rewrite_counts_as_a_call():
    g = FakeProvider("gemini", "m1")
    pool = pool_with_cap([g], 100)
    client(pool).post("/api/v1/chat", json={"question": "कोलेस्ट्रॉल क्या है?", "language": "hi"})
    assert len(g.calls) == 2 and pool.global_cap.status()["used_today"] == 2


def test_resets_on_a_new_pacific_day():
    day = Day("2026-12-09")
    g = FakeProvider("gemini", "m1")
    pool = pool_with_cap([g], 1, today=day)
    c = client(pool)
    c.post("/api/v1/chat", json=Q)
    assert c.post("/api/v1/chat", json={"question": "What is HDL?"}).json()["mode"] == "fallback" and len(g.calls) == 1
    day.day = "2026-12-10"
    assert pool.global_cap.status()["used_today"] == 0 and pool.global_cap.status()["day"] == "2026-12-10"
    assert c.post("/api/v1/chat", json={"question": "What is LDL cholesterol?"}).json()["mode"] == "llm" and len(g.calls) == 2


def test_default_day_is_pacific():
    from medbridge.hosted.limits import pacific_today

    # 2026-12-10 07:30 UTC is still 2026-12-09 in Los Angeles (23:30 PST)
    wall = 1796887800.0
    cap = GlobalLLMCap(5, wall=lambda: wall)
    assert pacific_today(wall) == "2026-12-09" and cap.status()["day"] == "2026-12-09"


def test_halved_in_conservative_mode_like_other_daily_budgets():
    from medbridge.hosted.store import MemoryStore

    cap = GlobalLLMCap(250, conservative=Conservative(MemoryStore(), 0.5))
    assert cap.limit() == 125 and cap.status()["reduced_for_memory_counters"] is True
    assert GlobalLLMCap(250, conservative=Conservative(MemoryStore(), 1.0)).limit() == 250
    # the hosted app with memory counters and the Render default factor
    h = TestClient(create_app(settings(memory_budget_factor=0.5))).get("/api/v1/health").json()
    assert h["conservative_limits"] is True and h["global_llm_cap"]["configured_cap"] == 250 and h["global_llm_cap"]["cap_today"] == 125


def test_zero_means_no_cap_but_calls_are_still_counted():
    g = FakeProvider("gemini", "m1")
    pool = pool_with_cap([g], 0)
    c = client(pool)
    for i in range(3):
        assert c.post("/api/v1/chat", json={"question": f"What is cholesterol {i}?"}).json()["mode"] == "llm"
    st = pool.global_cap.status()
    assert st["enforced"] is False and st["cap_today"] is None and st["used_today"] == 3 and st["reached"] is False


def test_upstash_path_counts_survive_restart_with_day_ttl():
    fake = FakeUpstash(time.time)
    day = Day("2026-12-09")
    a = GlobalLLMCap(3, store=upstash(fake), today=day)
    assert a.acquire() and a.acquire()
    assert fake.data == {"quota:all:llm:d:2026-12-09:req": 2}
    assert abs(fake.ttl_set["quota:all:llm:d:2026-12-09:req"] - day_ttl(time.time())) <= 5
    b = GlobalLLMCap(3, store=upstash(fake), today=day)  # a restarted server, same Redis
    assert b.status()["used_today"] == 2
    assert b.acquire() and not b.acquire() and b.exhausted()
    assert fake.data["quota:all:llm:d:2026-12-09:req"] == 3  # a refused call is not counted
    day.day = "2026-12-10"
    assert not b.exhausted() and b.acquire() and fake.data["quota:all:llm:d:2026-12-10:req"] == 1


def test_upstash_path_through_the_app_never_stores_content():
    fake = FakeUpstash(time.time)
    st = upstash(fake)
    g = FakeProvider("gemini", "m1")
    pool = ProviderPool([g], global_cap=GlobalLLMCap(1, store=st))
    c = TestClient(create_app(settings(ip_hash_secret="test-secret-1"), pool=pool, store=st))
    assert c.post("/api/v1/chat", json={"question": "What is cholesterol? zebra-marker-9"}).json()["mode"] == "llm"
    d = c.post("/api/v1/chat", json={"question": "What is HDL?"}).json()
    assert d["mode"] == "fallback" and d["citations"] and len(g.calls) == 1
    cap_keys = [k for k in fake.data if k.startswith("quota:all:llm:d:")]
    assert len(cap_keys) == 1 and fake.data[cap_keys[0]] == 1
    assert "zebra" not in repr(fake.commands)
    h = c.get("/api/v1/health")
    assert h.json()["global_llm_cap"]["reached"] is True and "fake-token-not-real" not in h.text and "example-fake" not in h.text


def test_upstash_unreachable_fails_open_to_memory_count():
    fake = FakeUpstash(time.time)
    fake.fail = "timeout"
    cap = GlobalLLMCap(2, store=upstash(fake))
    assert cap.acquire() and cap.acquire() and not cap.acquire()
