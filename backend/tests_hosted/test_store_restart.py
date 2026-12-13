"""Durable counters (Upstash Redis REST, faked in-process): limits survive a restart, keys are
counters only (hashed IPs, TTLs to the end of their window), fail-open to conservative memory limits."""

import logging
import re
import time

from fastapi.testclient import TestClient

from medbridge.hosted.app import create_app
from medbridge.hosted.limits import Conservative, IpHasher, ProviderBudget, RateLimiter, day_ttl, minute_ttl
from medbridge.hosted.quota import seconds_to_pacific_midnight
from medbridge.hosted.store import MemoryStore, UpstashStore, _check_key, build_store

from .fake_upstash import FakeUpstash
from .helpers import FakeProvider, ProviderPool, settings

Q = {"question": "What is cholesterol?", "language": "en"}
IP = "203.0.113.77"
ALLOWED = re.compile(
    r"^(rl:ip:[0-9a-f]{32}:(m:\d+|d:\d{4}-\d{2}-\d{2})|quota:(gemini|groq):[A-Za-z0-9._/-]+:(m:\d+|d:\d{4}-\d{2}-\d{2}):(req|tok)|cooldown:(gemini|groq):[A-Za-z0-9._/-]+)$"
)


def upstash(fake: FakeUpstash, **kw) -> UpstashStore:
    return UpstashStore("https://example-fake.upstash.io", "fake-token-not-real", client=fake.client(), **kw)


def app_with(fake, pool=None, **kw):
    s = settings(ip_hash_secret="test-secret-1", memory_budget_factor=0.5, **kw)
    return TestClient(create_app(s, pool=pool if pool is not None else ProviderPool([]), store=upstash(fake)))


def test_ip_minute_limit_survives_restart():
    wall = [1_765_000_020.0]
    fake = FakeUpstash(lambda: wall[0])
    mk = lambda: RateLimiter(3, 100, store=upstash(fake), hasher=IpHasher("s"), wall=lambda: wall[0], today=lambda: "2026-12-07")  # noqa: E731
    a = mk()
    assert [a.check(IP) for _ in range(3)] == [None] * 3
    b = mk()  # a "restarted" server: empty memory, same Redis
    assert b.check(IP) is not None
    assert b.check("198.51.100.9") is None
    wall[0] += 60  # next minute bucket
    assert mk().check(IP) is None


def test_ip_day_limit_survives_restart():
    fake = FakeUpstash(time.time)
    a = app_with(fake, rate_per_min=1000, rate_per_day=4)
    for _ in range(4):
        assert a.post("/api/v1/chat", json=Q, headers={"X-Forwarded-For": IP}).status_code == 200
    b = app_with(fake, rate_per_min=1000, rate_per_day=4)
    r = b.post("/api/v1/chat", json=Q, headers={"X-Forwarded-For": IP})
    assert r.status_code == 429 and int(r.headers["Retry-After"]) > 60


def test_provider_day_budget_and_cooldown_survive_restart():
    fake = FakeUpstash(time.time)
    st = upstash(fake)
    b1 = ProviderBudget(rpd=2, store=st, key="gemini:gemini-3.5-flash-lite")
    assert b1.reserve(100) is not None and b1.reserve(100) is not None
    b1.block(3600, "quota_day")
    b2 = ProviderBudget(rpd=2, store=upstash(fake), key="gemini:gemini-3.5-flash-lite")  # after restart
    assert b2.reserve(100) is None
    assert b2.remaining()["requests_per_day_left"] == 0
    assert 3500 < b2.blocked_for() <= 3601


def test_pool_respects_restored_cooldown():
    fake = FakeUpstash(time.time)
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    ProviderBudget(rpm=10, store=upstash(fake), key="gemini:m1").block(600, "quota_minute")
    pool = ProviderPool([gem, groq], budgets={"gemini:m1": ProviderBudget(rpm=10, store=upstash(fake), key="gemini:m1")})
    assert pool.lane(False) == [groq]
    assert pool.status()[0]["cooling_down"] is True and pool.status()[0]["cooldown_until"]


def test_keys_are_counters_only_with_hashed_ip_and_window_ttls():
    fake = FakeUpstash(time.time)
    gem = FakeProvider("gemini", "gemini-3.5-flash-lite")
    groq = FakeProvider("groq", "openai/gpt-oss-120b", private_ok=True)
    st = upstash(fake)
    pool = ProviderPool(
        [gem, groq],
        budgets={
            "gemini:gemini-3.5-flash-lite": ProviderBudget(rpm=12, rpd=450, tpm=200000, store=st, key="gemini:gemini-3.5-flash-lite"),
            "groq:openai/gpt-oss-120b": ProviderBudget(rpm=25, rpd=900, tpm=7000, tpd=180000, store=st, key="groq:openai/gpt-oss-120b"),
        },
    )
    c = TestClient(create_app(settings(ip_hash_secret="test-secret-1"), pool=pool, store=st))
    secret_question = "What is cholesterol? zebra-marker-123"
    c.post("/api/v1/chat", json={"question": secret_question}, headers={"X-Forwarded-For": IP})
    c.post(
        "/api/v1/chat",
        json={"question": "Is my LDL high?", "context": {"profile": {"age": 50}, "results": [{"test": "LDL", "value": 157.3, "range": "0-100"}]}},
        headers={"X-Forwarded-For": IP},
    )
    dump = repr(fake.commands)
    assert fake.data and all(ALLOWED.match(k) for k in fake.data), list(fake.data)
    # The lab value is a decimal on purpose: every number the store sees is an integer (a counter step
    # or a TTL such as the seconds left in the day, e.g. 33150), so "157.3" can never appear by chance.
    assert IP not in dump and "zebra" not in dump and "LDL" not in dump and "157.3" not in dump
    assert all(isinstance(v, int) for v in fake.data.values())
    now = time.time()
    for k in fake.data:  # every key has a TTL that ends with its window (+ small margin)
        assert k in fake.ttl_set, k
        ttl = fake.ttl_set[k]
        if ":m:" in k:
            assert 10 <= ttl <= 70, (k, ttl)
        elif ":d:" in k:
            assert abs(ttl - (seconds_to_pacific_midnight(now) + 300)) <= 5, (k, ttl)
    assert all(a == "Bearer fake-token-not-real" for a in fake.auth)


def test_ttl_helpers():
    w = 1_765_000_000.0  # any wall time
    assert minute_ttl(w) == int(60 - w % 60) + 10 and 10 < minute_ttl(w) <= 70
    assert day_ttl(w) == int(seconds_to_pacific_midnight(w)) + 300


def test_pacific_midnight_handles_dst():
    # 2026-03-08 is the US spring-forward day: midnight to midnight is 23 hours there.
    from datetime import datetime

    from medbridge.hosted.quota import PACIFIC

    t = datetime(2026, 3, 8, 0, 30, tzinfo=PACIFIC).timestamp()
    assert abs(seconds_to_pacific_midnight(t) - (23 * 3600 - 1800)) < 2


def test_store_rejects_anything_but_counter_keys():
    for bad in ("question:what is", "rl:ip:203.0.113.5:m:1", "profile:1", "quota:gemini:m1:answer", "rl:ip:" + "g" * 32 + ":m:1"):
        try:
            _check_key(bad)
        except ValueError:
            continue
        raise AssertionError(bad)
    _check_key("rl:ip:" + "a" * 32 + ":m:29416666")
    _check_key("quota:groq:openai/gpt-oss-120b:d:2026-12-07:req")


def test_ip_hmac_uses_secret_and_never_raw_ip(caplog):
    h1, h2 = IpHasher("secret-a"), IpHasher("secret-b")
    assert h1(IP) != h2(IP) and len(h1(IP)) == 32 and IP not in h1(IP)
    assert h1(IP) == IpHasher("secret-a")(IP)  # stable across restarts with the same secret
    with caplog.at_level(logging.WARNING):
        h3 = IpHasher("")
    assert h3.ephemeral and "IP_HASH_SECRET" in caplog.text and h3(IP) != h1(IP)
    assert "secret-a" not in caplog.text


def test_upstash_down_fails_open_with_conservative_limits():
    fake = FakeUpstash(time.time)
    fake.fail = "timeout"
    c = app_with(fake, rate_per_min=4)
    codes = [c.post("/api/v1/chat", json=Q, headers={"X-Forwarded-For": IP}).status_code for _ in range(3)]
    assert codes == [200, 200, 429]  # 50% of 4 per minute while Redis is unreachable
    h = c.get("/api/v1/health").json()
    assert h["counters"]["store"] == "upstash" and h["counters"]["degraded"] is True
    assert h["counters"]["last_error_class"] == "ReadTimeout" and h["conservative_limits"] is True
    assert "fake-token" not in repr(h) and "example-fake" not in repr(h)


def test_upstash_http_500_degrades_then_recovers():
    now = [1_765_000_000.0]
    fake = FakeUpstash(lambda: now[0])
    st = UpstashStore("https://x.upstash.io", "tok", retry_s=30, client=fake.client(), clock=lambda: now[0])
    fake.fail = "500"
    assert st.incr_many([("rl:ip:" + "a" * 32 + ":m:1", 1, 60)]) is None
    assert st.status()["degraded"] is True and st.status()["last_error_class"] == "http 500"
    fake.fail = None
    assert st.incr_many([("rl:ip:" + "a" * 32 + ":m:1", 1, 60)]) is None  # still in the retry window
    now[0] += 31
    assert st.incr_many([("rl:ip:" + "a" * 32 + ":m:1", 1, 60)]) == [1]
    assert st.status()["degraded"] is False


def test_timeout_default_is_300ms():
    s = settings(upstash_redis_rest_url="https://x.upstash.io", upstash_redis_rest_token="t")
    st = build_store(s)
    assert isinstance(st, UpstashStore) and st._timeout == 0.3
    assert isinstance(build_store(settings()), MemoryStore)
    assert isinstance(build_store(settings(upstash_redis_rest_url="http://insecure", upstash_redis_rest_token="t")), MemoryStore)


def test_daily_command_budget_guard():
    fake = FakeUpstash(time.time)
    st = upstash(fake, daily_command_budget=2)
    k = "rl:ip:" + "b" * 32 + ":m:1"
    assert st.incr_many([(k, 1, 60)]) == [1]  # INCRBY + EXPIRE = 2 commands
    assert st.incr_many([(k, 1, 60)]) is None  # would pass 2 commands today -> memory
    assert st.status()["last_error_class"] == "daily_command_budget"


def test_memory_store_means_conservative_limits_by_default():
    s = settings(memory_budget_factor=0.5, rate_per_min=4)
    c = TestClient(create_app(s, pool=ProviderPool([])))
    codes = [c.post("/api/v1/chat", json=Q, headers={"X-Forwarded-For": IP}).status_code for _ in range(3)]
    assert codes == [200, 200, 429]
    h = c.get("/api/v1/health").json()
    assert h["counters"]["store"] == "memory" and h["counters"]["durable"] is False and h["counters"]["degraded"] is True
    assert h["conservative_limits"] is True and "50%" in h["counters_note"]


def test_conservative_budgets_halve_daily_provider_limits_only():
    class Down:
        def status(self):
            return {"durable": True, "degraded": True}

    b = ProviderBudget(rpm=12, rpd=450, tpm=200000, conservative=Conservative(Down(), 0.5))
    r = b.remaining()
    assert (r["requests_per_minute_left"], r["requests_per_day_left"], r["tokens_per_minute_left"]) == (12, 225, 200000)
    g = ProviderBudget(rpm=25, rpd=900, tpm=7000, tpd=180000, conservative=Conservative(Down(), 0.5)).remaining()
    assert (g["requests_per_day_left"], g["tokens_per_day_left"], g["tokens_per_minute_left"]) == (450, 90000, 7000)


def test_healthy_upstash_uses_full_limits():
    fake = FakeUpstash(time.time)
    c = app_with(fake, rate_per_min=1000, rate_per_day=4)
    codes = [c.post("/api/v1/chat", json=Q, headers={"X-Forwarded-For": IP}).status_code for _ in range(5)]
    assert codes == [200, 200, 200, 200, 429]  # full limit (4), not 50%
    h = c.get("/api/v1/health").json()
    assert h["counters"]["store"] == "upstash" and h["counters"]["degraded"] is False and h["conservative_limits"] is False
    assert "survive restarts" in h["counters_note"]


def test_rate_limiter_hydrates_once_per_ip():
    fake = FakeUpstash(time.time)
    st = upstash(fake)
    rl = RateLimiter(10, 100, store=st, hasher=IpHasher("s"))
    rl.check(IP)
    rl.check(IP)
    assert sum(1 for c in fake.commands if c[0] == "MGET") == 1


def test_ip_hash_secret_sources():
    from medbridge.hosted.app import ip_hash_secret

    assert ip_hash_secret(settings(ip_hash_secret="abc")) == ("abc", "env")
    sec, src = ip_hash_secret(settings(upstash_redis_rest_token="tok-1"))
    assert src == "derived" and sec and "tok-1" not in sec and sec == ip_hash_secret(settings(upstash_redis_rest_token="tok-1"))[0]
    assert ip_hash_secret(settings()) == ("", "ephemeral")


def test_render_yaml_declares_counter_env_vars():
    import pathlib

    import yaml

    y = yaml.safe_load((pathlib.Path(__file__).resolve().parents[2] / "render.yaml").read_text())
    env = {e["key"]: e for e in y["services"][0]["envVars"]}
    assert env["IP_HASH_SECRET"].get("generateValue") is True
    assert env["UPSTASH_REDIS_REST_URL"].get("sync") is False and env["UPSTASH_REDIS_REST_TOKEN"].get("sync") is False
    assert "value" not in env["UPSTASH_REDIS_REST_TOKEN"]
