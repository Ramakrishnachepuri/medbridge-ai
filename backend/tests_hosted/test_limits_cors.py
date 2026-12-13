"""Rate limiting, daily budget, cache and CORS."""

from medbridge.hosted.limits import RateLimiter, TTLCache

from .helpers import FakeProvider, ProviderPool, client

Q = {"question": "What is cholesterol?"}


def test_per_ip_minute_limit_returns_429_with_retry_after():
    c = client(rate_per_min=3)
    codes = [c.post("/api/v1/chat", json=Q, headers={"X-Forwarded-For": "203.0.113.5"}).status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]
    r = c.post("/api/v1/chat", json=Q, headers={"X-Forwarded-For": "203.0.113.5"})
    assert r.json()["error"] == "rate_limited" and 1 <= r.json()["retry_after"] <= 61 and r.headers["Retry-After"]
    # another IP is not affected
    assert c.post("/api/v1/chat", json=Q, headers={"X-Forwarded-For": "198.51.100.7"}).status_code == 200


def test_default_limits_are_10_per_min_100_per_day():
    c = client(rate_per_min=10, rate_per_day=100)
    codes = [c.post("/api/v1/chat", json=Q, headers={"X-Forwarded-For": "192.0.2.1"}).status_code for _ in range(11)]
    assert codes.count(200) == 10 and codes[-1] == 429


def test_daily_limit_with_fake_clock():
    now = [0.0]
    day = ["2026-12-07"]
    rl = RateLimiter(per_min=10, per_day=100, clock=lambda: now[0], today=lambda: day[0])
    for _ in range(100):
        assert rl.check("ip") is None
        now[0] += 61 / 10  # stay under the minute limit
    wait = rl.check("ip")
    assert wait is not None and wait > 60
    day[0] = "2026-12-08"  # the per-IP day resets at midnight America/Los_Angeles
    now[0] += 61
    assert rl.check("ip") is None


def test_cache_hits_skip_provider():
    fake = FakeProvider()
    c = client(ProviderPool([fake]), cache_ttl_s=600)
    a = c.post("/api/v1/chat", json=Q).json()
    b = c.post("/api/v1/chat", json={"question": "  what is CHOLESTEROL "}).json()
    assert a == b and len(fake.calls) == 1


def test_cache_never_used_with_context_or_history():
    fake = FakeProvider("groq", "g", private_ok=True)
    c = client(ProviderPool([fake]), cache_ttl_s=600, mb_report_values_no_llm=False, mb_private_no_llm=False)  # LLM private lane opt-in
    body = {"question": "What is LDL?", "context": {"results": [{"test": "LDL", "value": 150, "range": "0-100"}]}}
    c.post("/api/v1/chat", json=body)
    c.post("/api/v1/chat", json=body)
    assert len(fake.calls) == 2


def test_ttl_cache_expiry():
    now = [0.0]
    cache = TTLCache(10, 2, clock=lambda: now[0])
    cache.put("a", {"x": 1})
    assert cache.get("a") == {"x": 1}
    now[0] = 11
    assert cache.get("a") is None


def _preflight(c, origin):
    return c.options("/api/v1/chat", headers={"Origin": origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"})


def test_cors_allows_pages_and_localhost_only():
    c = client()
    for ok in ("https://ramakrishnachepuri.github.io", "http://localhost:5173", "http://127.0.0.1:8080"):
        r = _preflight(c, ok)
        assert r.status_code == 200 and r.headers.get("access-control-allow-origin") == ok, ok
    for bad in ("https://evil.example.com", "https://ramakrishnachepuri.github.io.evil.com", "http://localhost.evil.com", "https://localhost:5173"):
        r = _preflight(c, bad)
        assert r.headers.get("access-control-allow-origin") is None, bad
    r = c.get("/api/v1/health", headers={"Origin": "https://evil.example.com"})
    assert "access-control-allow-origin" not in r.headers


def test_cloudflare_client_ip_beats_forgeable_x_forwarded_for():
    c = client(rate_per_min=2)
    hdr = lambda i: {"CF-Connecting-IP": "198.51.100.20", "X-Forwarded-For": f"10.0.0.{i}, 198.51.100.20, 104.22.17.40"}  # noqa: E731
    codes = [c.post("/api/v1/chat", json=Q, headers=hdr(i)).status_code for i in range(3)]
    assert codes == [200, 200, 429]  # a new forged XFF value per request does not reset the limit
    tci = [c.post("/api/v1/chat", json=Q, headers={"True-Client-IP": "198.51.100.21", "X-Forwarded-For": f"10.1.0.{i}"}).status_code for i in range(3)]
    assert tci == [200, 200, 429]


def test_cache_never_used_with_context_by_default():
    fake = FakeProvider("groq", "g", private_ok=True)
    c = client(ProviderPool([fake]), cache_ttl_s=600)
    body = {"question": "What is LDL?", "context": {"results": [{"test": "LDL", "value": 150, "range": "0-100"}]}}
    for _ in range(2):
        r = c.post("/api/v1/chat", json=body)
        assert r.status_code == 200 and "cache_hit" not in r.headers["server-timing"]
    assert fake.calls == []
