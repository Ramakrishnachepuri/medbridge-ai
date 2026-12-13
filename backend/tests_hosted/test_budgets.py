"""Free-tier budgets per provider: RPM / RPD / TPM / TPD, Pacific-day reset, routing when a budget
runs out, and the translated notice when every provider is out of budget."""

import json

from medbridge.hosted import limits
from medbridge.hosted.limits import ProviderBudget
from medbridge.hosted.providers import ProviderPool, build_pool, estimate_tokens

from .helpers import FakeProvider, ProviderError, client, settings

Q = {"question": "What is cholesterol?", "language": "en"}


class Clock:
    def __init__(self):
        self.t = 0.0
        self.day = "2026-12-07"

    def __call__(self):
        return self.t


def test_defaults_match_free_tier_headroom():
    s = settings()
    assert (s.gemini_rpm_budget, s.gemini_rpd_budget, s.gemini_tpm_budget) == (12, 450, 200000)
    assert (s.groq_rpm_budget, s.groq_rpd_budget, s.groq_tpm_budget, s.groq_tpd_budget) == (8, 90, 7000, 180000)
    pool = build_pool(settings(gemini_api_key="placeholder", groq_api_key="placeholder", mb_disable_gemini=False))
    b = pool.budgets
    assert (b["gemini:gemini-3.5-flash-lite"].rpm, b["gemini:gemini-3.5-flash-lite"].rpd, b["gemini:gemini-3.5-flash-lite"].tpm) == (12, 450, 200000)
    assert (b["groq:openai/gpt-oss-120b"].rpm, b["groq:openai/gpt-oss-120b"].rpd, b["groq:openai/gpt-oss-120b"].tpm, b["groq:openai/gpt-oss-120b"].tpd) == (8, 90, 7000, 180000)


def test_env_overrides(monkeypatch):
    from medbridge.hosted.settings import HostedSettings

    monkeypatch.setenv("GEMINI_RPM_BUDGET", "3")
    monkeypatch.setenv("GROQ_TPD_BUDGET", "1000")
    s = HostedSettings()
    assert s.gemini_rpm_budget == 3 and s.groq_tpd_budget == 1000


def test_rpm_window():
    c = Clock()
    b = ProviderBudget(rpm=12, clock=c, today=lambda: c.day)
    assert all(b.reserve(10) is not None for _ in range(12))
    assert b.reserve(10) is None
    c.t = 61
    assert b.reserve(10) is not None


def test_rpd_resets_at_pacific_midnight():
    c = Clock()
    b = ProviderBudget(rpd=450, clock=c, today=lambda: c.day)
    for _ in range(450):
        assert b.reserve(1) is not None
        c.t += 10
    assert b.reserve(1) is None and b.remaining()["requests_per_day_left"] == 0
    c.day = "2026-12-08"
    assert b.reserve(1) is not None and b.remaining()["requests_per_day_left"] == 449


def test_daily_reset_uses_los_angeles_time():
    assert limits._PACIFIC.key == "America/Los_Angeles"


def test_tpm_and_tpd():
    c = Clock()
    b = ProviderBudget(tpm=7000, tpd=180000, clock=c, today=lambda: c.day)
    assert b.reserve(6000) is not None and b.reserve(1500) is None  # would pass 7,000 in the minute
    c.t = 61
    for _ in range(29):
        assert b.reserve(6000) is not None
        c.t += 61
    assert b.reserve(6000) is None  # 30 x 6,000 = 180,000 used for the day


def test_settle_uses_reported_tokens():
    c = Clock()
    b = ProviderBudget(tpm=7000, clock=c, today=lambda: c.day)
    b.reserve(5000)
    b.settle(5000, 1200)
    assert b.remaining()["tokens_per_minute_left"] == 5800


def test_exhausted_gemini_routes_to_groq():
    c = Clock()
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    pool = ProviderPool([gem, groq], budgets={"gemini:m1": ProviderBudget(rpm=1, clock=c, today=lambda: c.day)})
    cl = client(pool)
    assert cl.post("/api/v1/chat", json=Q).json()["provider"] == "gemini:m1"
    d = cl.post("/api/v1/chat", json={"question": "What is HDL?"}).json()
    assert d["provider"] == "groq:g" and len(gem.calls) == 1


def test_query_rewrite_counts_against_gemini_budget():
    c = Clock()
    gem = FakeProvider("gemini", "m1")
    # a Telugu screen needs a Telugu answer (an English one is now replaced by the offline Telugu summary)
    telugu = json.dumps({"general": "కొలెస్ట్రాల్ అనేది రక్తంలో ఉండే ఒక మైనం లాంటి పదార్థం. [1]", "from_your_data": None, "needs_clarification": False})
    groq = FakeProvider("groq", "g", private_ok=True, reply=lambda s, m, j: telugu if j else "what is cholesterol")
    pool = ProviderPool([gem, groq], budgets={"gemini:m1": ProviderBudget(rpd=1, clock=c, today=lambda: c.day)})
    d = client(pool).post("/api/v1/chat", json={"question": "కొలెస్ట్రాల్ అంటే ఏమిటి?", "language": "te"}).json()
    assert len(gem.calls) == 1 and gem.calls[0]["json_mode"] is False  # the rewrite used Gemini's only request
    assert len(groq.calls) == 1 and d["provider"] == "groq:g"


def test_all_budgets_used_up_gives_translated_notice_never_error():
    c = Clock()
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    pool = ProviderPool(
        [gem, groq], budgets={"gemini:m1": ProviderBudget(rpd=0, rpm=0, tpm=1, clock=c, today=lambda: c.day), "groq:g": ProviderBudget(tpd=1, clock=c, today=lambda: c.day)}
    )
    for lang, marker in [("en", "limit"), ("te", "పరిమితి"), ("hi", "सीमा")]:
        r = client(pool).post("/api/v1/chat", json={"question": "What is cholesterol?", "language": lang})
        assert r.status_code == 200
        d = r.json()
        assert d["mode"] == "fallback" and marker in d["notice"] and d["citations"], lang
    assert gem.calls == [] and groq.calls == []


def test_429_cools_down_and_fills_minute():
    c = Clock()
    gem = FakeProvider("gemini", "m1", error=ProviderError("429", quota=True, status=429))
    groq = FakeProvider("groq", "g", private_ok=True)
    b = ProviderBudget(rpm=12, clock=c, today=lambda: c.day)
    pool = ProviderPool([gem, groq], cooldown_s=300, budgets={"gemini:m1": b})
    d = client(pool).post("/api/v1/chat", json=Q).json()
    assert d["provider"] == "groq:g" and b.remaining()["requests_per_minute_left"] == 0
    assert pool.lane(False) == [groq]


def test_health_reports_budgets_without_secrets():
    s = settings(gemini_api_key="placeholder-secret-value", groq_api_key="another-secret-value", mb_disable_gemini=False)
    from fastapi.testclient import TestClient

    from medbridge.hosted.app import create_app

    r = TestClient(create_app(s)).get("/api/v1/health")
    d = r.json()
    assert "placeholder-secret-value" not in r.text and "another-secret-value" not in r.text
    models = {(b["provider"], b["model"]) for b in d["budgets"]}
    assert models == {("gemini", "gemini-3.5-flash-lite"), ("gemini", "gemini-3.1-flash-lite"), ("groq", "openai/gpt-oss-120b")}
    g = next(b for b in d["budgets"] if b["model"] == "gemini-3.5-flash-lite")
    assert g["requests_per_minute_left"] == 12 and g["requests_per_day_left"] == 450 and g["tokens_per_minute_left"] == 200000
    q = next(b for b in d["budgets"] if b["provider"] == "groq")
    assert q["tokens_per_day_left"] == 180000 and q["used_for_personal_data"] is True
    assert d["llm_available"] is True and "restart" in d["counters_note"]


def test_estimate_tokens():
    assert estimate_tokens("a" * 300, [{"content": "b" * 300}], 900) == 1100
    assert json.dumps(estimate_tokens("", [], 0)) == "0"


def test_groq_budget_env_overrides_for_render(monkeypatch):
    from medbridge.hosted.settings import HostedSettings

    monkeypatch.setenv("GROQ_RPM_BUDGET", "8")
    monkeypatch.setenv("GROQ_RPD_BUDGET", "90")
    s = HostedSettings(_env_file=None)
    assert (s.groq_rpm_budget, s.groq_rpd_budget) == (8, 90)
    monkeypatch.setenv("GROQ_RPM_BUDGET", "25")
    assert HostedSettings(_env_file=None).groq_rpm_budget == 25


def test_health_default_pool_without_gemini():
    from fastapi.testclient import TestClient

    from medbridge.hosted.app import create_app

    d = TestClient(create_app(settings(gemini_api_key="placeholder-secret-value", groq_api_key="another-secret-value"))).get("/api/v1/health").json()
    assert {(b["provider"], b["model"]) for b in d["budgets"]} == {("groq", "openai/gpt-oss-120b")}
    q = d["budgets"][0]
    assert q["requests_per_minute_left"] == 8 and q["requests_per_day_left"] == 90
    assert d["llm_provider"] == "groq"
