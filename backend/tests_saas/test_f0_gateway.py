"""F0 provider gateway: consent, PHI routing guard, minimisation, budgets, timeouts, one retry for idempotent calls,
circuit breaker, fallback, and an audit row with no content. Provider failure and fallback tests (requirement 11.8)
use fake adapters; no database, no network (the database audit writer is in test_f0_db.py)."""

from __future__ import annotations

import time

import pytest

from medbridge.saas.providers import gateway as gw
from medbridge.saas.providers import models, ocr, rate_limit, speech
from medbridge.saas.providers.base import ProviderError, ProviderTransient

SCHEMA = {"required": ["summary"]}
PATIENT = "20000000-0000-0000-0000-000000000001"


class Fake:
    def __init__(self, name, fail=None, slow=0.0, value="ok"):
        self.name, self.fail, self.slow, self.value, self.calls, self.seen = name, list(fail or []), slow, value, 0, []

    def run(self, req):
        self.calls += 1
        self.seen.append(req)
        if self.slow:
            time.sleep(self.slow)
        if self.fail:
            raise self.fail.pop(0)
        return self.value


def invoke(adapter, req):
    return adapter.run(req)


@pytest.fixture
def g():
    rows = []
    consent = {"document_ai_processing", "health_record_storage"}
    G = gw.Gateway(
        "test",
        consent=lambda subject, purpose: subject == PATIENT and purpose in consent,
        audit=lambda ctx, row: rows.append(row),
        limiter=rate_limit.MemoryRateLimiter(),
        breaker=gw.Breaker(),
        register=frozenset({"ai_models:local", "ai_models:azure_openai"}),
        timeout_s=0.5,
    )
    G.rows = rows
    return G


def ctx(slot="ai_models", purpose="document_ai_processing", data_class="personal", subject=PATIENT):
    return gw.CallContext(slot, purpose, data_class, subject)


def test_unknown_purpose_slot_or_data_class_is_refused(g):
    for c in (ctx(purpose="marketing"), ctx(slot="nope"), ctx(data_class="secret")):
        with pytest.raises(gw.GatewayRefused):
            g.call(c, [("local", Fake("local"))], invoke)


def test_consent_is_required_for_personal_data_and_not_for_synthetic(g):
    with pytest.raises(gw.GatewayRefused, match="consent_required"):
        g.call(ctx(subject="20000000-0000-0000-0000-000000000099"), [("local", Fake("local"))], invoke)
    assert g.rows[-1]["outcome"] == "consent_required"
    r = g.call(ctx(data_class="synthetic", subject=None), [("mock", Fake("mock"))], invoke)
    assert r.provider == "mock"
    default = gw.Gateway("test", audit=lambda c, r: None, limiter=rate_limit.MemoryRateLimiter(), register=frozenset())
    with pytest.raises(gw.GatewayRefused, match="consent_required"):  # no consent hook: personal data refused
        default.call(ctx(), [("local", Fake("local"))], invoke)


def test_phi_guard_skips_external_adapters_outside_the_register(g, monkeypatch):
    groq, local = Fake("groq"), Fake("local")
    monkeypatch.setattr(g, "env", "dev")
    r = g.call(ctx(), [("groq", groq), ("local", local)], invoke)
    assert r.provider == "local" and groq.calls == 0 and r.tried == ["groq:phi_refused"]
    r = g.call(ctx(data_class="deidentified"), [("groq", groq), ("local", local)], invoke)
    assert groq.calls == 0 and r.tried == ["groq:phi_refused"]
    r = g.call(ctx(data_class="synthetic"), [("groq", groq)], invoke)
    assert r.provider == "groq" and groq.calls == 1  # synthetic data, dev: allowed


def test_env_rules_stubs_and_mock_in_prod_are_skipped(g, monkeypatch):
    groq, stub = Fake("groq"), Fake("azure_openai")
    with pytest.raises(gw.GatewayRefused) as e:
        g.call(ctx(data_class="synthetic"), [("groq", groq), ("azure_openai", stub)], invoke)  # groq not in test; stub
    assert e.value.tried == ["groq:env_refused", "azure_openai:not_activated"] and groq.calls == stub.calls == 0
    monkeypatch.setattr(g, "env", "prod")
    with pytest.raises(gw.GatewayRefused) as e:
        g.call(ctx(data_class="synthetic"), [("mock", Fake("mock"))], invoke)
    assert e.value.tried == ["mock:mock_in_prod"]


def test_minimisation_for_external_adapters_only(g, monkeypatch):
    text = "Asha a.patient@example.test +91 98765 43210 ABHA 12-3456-7890-1234 Hb 13.2 g/dL on 2026-12-01"
    monkeypatch.setenv("SAAS_PROVIDER_BUDGET_OCR_AZURE_DI", "5/10")
    ext = Fake("resend")
    g.register = frozenset({"email_otp:resend"})
    g.call(gw.CallContext("email_otp", "account_email", "personal", PATIENT), [("resend", ext)], invoke, {"text": text})
    sent = ext.seen[0]["text"]
    assert "example.test" not in sent and "98765" not in sent and "3456" not in sent and "Hb 13.2 g/dL" in sent and "2026-12-01" in sent
    local = Fake("local")
    g.register = frozenset({"ai_models:local"})
    g.call(ctx(), [("local", local)], invoke, text)
    assert local.seen[0] == text  # self-hosted: unchanged
    assert gw.minimise_text("call 9876543210 or +919876543210") == "call [phone] or [phone]"


def test_daily_budget_for_a_free_tier_and_budget_settings(g, monkeypatch):
    monkeypatch.setattr(g, "env", "dev")
    groq = Fake("groq")
    monkeypatch.setenv("SAAS_PROVIDER_BUDGET_AI_MODELS_GROQ", "2/50")
    for _ in range(2):
        g.call(ctx(data_class="synthetic"), [("groq", groq)], invoke)
    with pytest.raises(gw.GatewayRefused) as e:
        g.call(ctx(data_class="synthetic"), [("groq", groq)], invoke)
    assert e.value.tried == ["groq:budget_daily"] and groq.calls == 2
    monkeypatch.setenv("SAAS_PROVIDER_BUDGET_AI_MODELS_GROQ", "bad")
    with pytest.raises(ValueError):
        gw.budget_for("ai_models", "groq")
    monkeypatch.delenv("SAAS_PROVIDER_BUDGET_AI_MODELS_GROQ")
    assert gw.budget_for("ai_models", "groq") == (100, 3000) and gw.budget_for("ocr", "azure_di") == (0, 0)


def test_paid_adapter_is_refused_by_a_zero_budget_even_when_activated(g, monkeypatch):
    from medbridge.saas import providers as reg

    a = reg.SLOTS["ai_models"].adapters["azure_openai"]
    monkeypatch.setitem(reg.SLOTS["ai_models"].adapters, "azure_openai", reg.Adapter("needs_paid_activation", a.caps, "config"))
    paid = Fake("azure_openai")
    with pytest.raises(gw.GatewayRefused) as e:
        g.call(ctx(), [("azure_openai", paid)], invoke)
    assert e.value.tried == ["azure_openai:budget_zero"] and paid.calls == 0
    monkeypatch.setenv("SAAS_PROVIDER_BUDGET_AI_MODELS_AZURE_OPENAI", "1/1")
    assert g.call(ctx(), [("azure_openai", paid)], invoke).provider == "azure_openai"


def test_fallback_on_failure_timeout_and_unexpected_errors(g):
    a = Fake("local", fail=[ProviderError("boom")])
    b = Fake("mock")
    r = g.call(ctx(data_class="synthetic"), [("local", a), ("mock", b)], invoke)
    assert r.provider == "mock" and r.tried == ["local:boom"]
    slow = Fake("local", slow=1.5)
    r = g.call(ctx(data_class="synthetic"), [("local", slow), ("mock", Fake("mock"))], invoke)
    assert r.tried == ["local:timeout"] and r.provider == "mock"
    weird = Fake("local", fail=[KeyError("x")])
    r = g.call(ctx(data_class="synthetic"), [("local", weird), ("mock", Fake("mock"))], invoke)
    assert r.tried == ["local:KeyError"]
    with pytest.raises(gw.GatewayRefused) as e:
        g.call(ctx(data_class="synthetic"), [("local", Fake("local", fail=[ProviderError("x")]))], invoke)
    assert e.value.code == "no_provider" and g.rows[-1]["outcome"] == "no_provider"


def test_one_more_try_only_for_idempotent_transient_failures(g):
    a = Fake("local", fail=[ProviderTransient("timeout")])
    assert g.call(ctx(data_class="synthetic"), [("local", a)], invoke, idempotent=True).provider == "local" and a.calls == 2
    b = Fake("local", fail=[ProviderTransient("timeout")])
    with pytest.raises(gw.GatewayRefused):
        g.call(ctx(data_class="synthetic"), [("local", b)], invoke)
    assert b.calls == 1
    c = Fake("local", fail=[ProviderError("bad_request")])
    with pytest.raises(gw.GatewayRefused):
        g.call(ctx(data_class="synthetic"), [("local", c)], invoke, idempotent=True)
    assert c.calls == 1  # a non-transient failure is never retried


def test_circuit_breaker_opens_after_three_failures_and_closes_after_the_cool_down(g):
    now = [0.0]
    g.breaker = gw.Breaker(clock=lambda: now[0])
    bad = Fake("local", fail=[ProviderError("x")] * 3)
    for _ in range(3):
        g.call(ctx(data_class="synthetic"), [("local", bad), ("mock", Fake("mock"))], invoke)
    r = g.call(ctx(data_class="synthetic"), [("local", bad), ("mock", Fake("mock"))], invoke)
    assert r.tried == ["local:circuit_open"] and bad.calls == 3
    now[0] += 61
    r = g.call(ctx(data_class="synthetic"), [("local", bad), ("mock", Fake("mock"))], invoke)
    assert r.provider == "local" and r.tried == []


def test_device_adapters_answer_with_a_directive_and_stubs_move_on(g):
    r = g.call(gw.CallContext("ocr", "document_ocr", "personal", PATIENT), [("tesseract_device", ocr.make("tesseract_device", "test"))], lambda a, req: a.read([b"x"], ["en"]))
    assert r.directive["engine"] == "tesseract.js" and r.value is None
    r = g.call(
        gw.CallContext("speech_to_text", "voice_assistant", "synthetic"),
        [("sarvam", speech.make("sarvam", "test")), ("browser", speech.make("browser", "test"))],
        lambda a, req: a.open_stream("te"),
    )
    assert r.tried == ["sarvam:not_activated"] and r.directive["lang"] == "te-IN"


def test_real_model_adapters_through_the_gateway_with_fallback_to_the_simulation(g):
    def broken(m, **k):
        raise ConnectionError("down")

    chain = [("local", models.ChatModel("local", chat=broken)), ("mock", models.make("mock", "test"))]
    r = g.call(ctx(data_class="synthetic"), chain, lambda a, req: a.complete_json(req, SCHEMA), [{"role": "user", "content": "synthetic"}])
    assert r.provider == "mock" and r.value.simulated and r.tried[0].startswith("local:")


def test_audit_row_has_no_content_and_names_what_ran(g):
    text = "Asha a.patient@example.test Hb 9.1"
    g.call(ctx(), [("local", Fake("local", value="secret answer Hb 9.1"))], invoke, text)
    row = g.rows[-1]
    assert set(row) == {"slot", "provider", "region", "data_class", "purpose", "outcome", "latency_ms", "tried"}
    assert row["provider"] == "local" and row["outcome"] == "ok" and row["data_class"] == "personal"
    assert "Asha" not in repr(g.rows) and "9.1" not in repr(g.rows) and "example.test" not in repr(g.rows)
