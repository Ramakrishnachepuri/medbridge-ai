"""OpenAI ChatModel adapter (ai_models:openai): ready but disabled. Start-up rules, synthetic-only guard, redaction,
JSON schema request, reply checks, error mapping, audit without content, cost estimate, and the gateway path with
fallback to the rules floor. Mock transport only: no socket is opened and nothing reaches OpenAI."""

from __future__ import annotations

import json

import pytest

from medbridge.saas import providers as reg
from medbridge.saas.providers import gateway as gw
from medbridge.saas.providers import openai_model as oa
from medbridge.saas.providers import rate_limit
from medbridge.saas.providers.base import AdapterConfigError, ProviderError, ProviderTransient

ENVS = ("dev", "test", "demo", "review", "prod")
# Built at run time so the repository secret scan (tests_hosted/test_privacy_secrets.py) sees no key-shaped literal.
FAKE_KEY = "sk-" + "test-NOT-A-REAL-KEY-0123456789"
SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["urgency", "specialty"],
    "properties": {"urgency": {"type": "string"}, "specialty": {"type": "string"}},
}
VARS = (
    oa.FLAG,
    oa.KEY,
    "SAAS_OPENAI_MODEL",
    "SAAS_OPENAI_BASE_URL",
    "SAAS_OPENAI_TIMEOUT_S",
    "SAAS_OPENAI_MAX_OUTPUT_TOKENS",
    "SAAS_OPENAI_MAX_INPUT_CHARS",
    "SAAS_OPENAI_PRICE_IN_PER_M",
    "SAAS_OPENAI_PRICE_OUT_PER_M",
    "SAAS_PROVIDER_BUDGET_AI_MODELS_OPENAI",
    "SAAS_PROVIDER_PHI_REGISTER",
    "SAAS_AI_PRIMARY",
    "SAAS_NOTE_PROVIDER",
)


@pytest.fixture
def clean(monkeypatch):
    for v in VARS:
        monkeypatch.delenv(v, raising=False)

    def no_network(*a, **k):
        raise AssertionError("the OpenAI adapter must not open a network connection in tests")

    monkeypatch.setattr(oa, "default_transport", no_network)
    import httpx

    monkeypatch.setattr(httpx, "post", no_network)
    return monkeypatch


@pytest.fixture
def active(clean):
    clean.setenv(oa.FLAG, "on")
    clean.setenv(oa.KEY, FAKE_KEY)
    return clean


class FakeTransport:
    def __init__(self, replies):
        self.replies = list(replies)
        self.calls = []

    def __call__(self, url, headers, body, timeout):
        self.calls.append({"url": url, "headers": headers, "body": json.loads(body), "timeout": timeout})
        r = self.replies.pop(0)
        if isinstance(r, Exception):
            raise r
        return r


def ok_reply(content='{"urgency": "routine", "specialty": "dermatology"}', finish="stop", usage=(1000, 500), refusal=None, model="gpt-6-luna-2026"):
    msg = {"role": "assistant", "content": content}
    if refusal:
        msg["refusal"] = refusal
    return 200, json.dumps({"model": model, "choices": [{"message": msg, "finish_reason": finish}], "usage": {"prompt_tokens": usage[0], "completion_tokens": usage[1]}}).encode()


def model(transport, rows=None, env="test"):
    return oa.OpenAIChatModel(env, transport=transport, audit=(rows.append if rows is not None else (lambda r: None)))


MSGS = [{"role": "system", "content": "Return JSON."}, {"role": "user", "content": "Synthetic: itchy rash for five days"}]


# ---------------- start-up and registry ----------------
def test_disabled_by_default_everywhere(clean):
    for env in ENVS:
        reg.validate_startup(env)
        assert oa.activation_problem(env) and "off" in oa.activation_problem(env)
        with pytest.raises(AdapterConfigError):
            reg.make("ai_models", env, "openai")
        with pytest.raises(AdapterConfigError):
            oa.OpenAIChatModel(env, transport=FakeTransport([]))


def test_registry_entry_is_paid_flag_activated_never_phi_approvable_and_zero_budget(clean):
    a = reg.SLOTS["ai_models"].adapters["openai"]
    assert (a.status, a.activation, a.caps.runs_on, a.caps.cost, a.caps.phi_approvable, a.caps.budget) == ("needs_paid_activation", "flag", "external", "paid", False, (0, 0))
    clean.setenv("SAAS_PROVIDER_PHI_REGISTER", "ai_models:openai")
    with pytest.raises(AdapterConfigError, match="may not receive personal data"):
        reg.validate_startup("test")
    assert gw.budget_for("ai_models", "openai") == (0, 0)


def test_flag_without_key_refuses_start_up_in_every_environment(clean):
    clean.setenv(oa.FLAG, "on")
    for env in ENVS:
        with pytest.raises(AdapterConfigError, match="needs SAAS_OPENAI_API_KEY"):
            reg.validate_startup(env)


def test_key_without_flag_refuses_prod_and_stays_disabled_elsewhere(clean):
    clean.setenv(oa.KEY, FAKE_KEY)
    with pytest.raises(AdapterConfigError, match="flag is off|is off"):
        reg.validate_startup("prod")
    for env in ("dev", "test", "demo", "review"):
        reg.validate_startup(env)
        with pytest.raises(AdapterConfigError):
            reg.make("ai_models", env, "openai")


def test_flag_and_key_activate_it_in_every_environment(active):
    for env in ENVS:
        assert reg.validate_startup(env)
        assert oa.activation_problem(env) is None
        m = reg.make("ai_models", env, "openai", transport=FakeTransport([]))
        assert isinstance(m, oa.OpenAIChatModel) and m.cfg.model == oa.DEFAULT_MODEL


@pytest.mark.parametrize(
    "var,value,msg",
    [
        (oa.FLAG, "maybe", "use on or off"),
        ("SAAS_OPENAI_MODEL", "gpt-6.3-astra", "not on the evaluated list"),
        ("SAAS_OPENAI_BASE_URL", "https://proxy.example.com/v1", "only the OpenAI API URL"),
        ("SAAS_OPENAI_TIMEOUT_S", "300", "1 to 60"),
        ("SAAS_OPENAI_MAX_OUTPUT_TOKENS", "100000", "16 to 2000"),
        ("SAAS_OPENAI_PRICE_IN_PER_M", "cheap", "USD per 1M"),
    ],
)
def test_bad_settings_refuse_start_up(active, var, value, msg):
    active.setenv(var, value)
    with pytest.raises(AdapterConfigError, match=msg):
        reg.validate_startup("test")


def test_status_never_shows_the_key_or_a_url(active):
    text = repr(reg.status("test"))
    assert FAKE_KEY not in text and "api.openai.com" not in text
    assert "needs_paid_activation (flag)" in text


# ---------------- calls ----------------
def test_synthetic_only_guard_refuses_before_any_request(active):
    t = FakeTransport([ok_reply()])
    m = model(t)
    for dc in (None, "personal", "deidentified", "SYNTHETIC "):
        with pytest.raises(ProviderError, match="synthetic_only") as e:
            m.complete_json(MSGS, SCHEMA, data_class=dc)
        assert e.value.detail == oa.SYNTHETIC_ONLY
    assert t.calls == []


def test_request_is_json_schema_temperature_zero_not_stored_capped_and_authenticated(active):
    active.setenv("SAAS_OPENAI_MAX_OUTPUT_TOKENS", "300")
    t = FakeTransport([ok_reply()])
    r = model(t).complete_json(MSGS, SCHEMA, max_tokens=900, data_class="synthetic")
    assert (r.output, r.provider, r.model, r.version) == ({"urgency": "routine", "specialty": "dermatology"}, "openai", "gpt-6-luna", "gpt-6-luna-2026")
    c = t.calls[0]
    assert c["url"] == "https://api.openai.com/v1/chat/completions" and c["timeout"] == 20.0
    assert c["headers"]["Authorization"] == "Bearer " + FAKE_KEY
    b = c["body"]
    assert b["model"] == "gpt-6-luna" and b["temperature"] == 0 and b["store"] is False and b["max_completion_tokens"] == 300
    assert b["response_format"] == {"type": "json_schema", "json_schema": {"name": "medbridge_answer", "schema": SCHEMA, "strict": True}}


def test_identifiers_are_redacted_before_the_request_is_built(active):
    t = FakeTransport([ok_reply()])
    text = (
        "Patient Name: Test Person TP-5V93    Age: 46 years\nUHID: MB-0042-77\nSample ID: SYN-972011\n"
        "mail test.person@example.com, phone +91 98765 43210 or 040-0000-1001, ABHA 12-3456-7890-1234, Aadhaar 1234 5678 9012\n"
        "Haemoglobin | 10.2 | g/dL | 12.0 - 15.0 | L"
    )
    model(t).complete_json([{"role": "user", "content": text}], SCHEMA, data_class="synthetic")
    sent = t.calls[0]["body"]["messages"][0]["content"]
    for s in ("TP-5V93", "MB-0042-77", "SYN-972011", "test.person@example.com", "98765", "040-0000-1001", "7890-1234", "5678 9012"):
        assert s not in sent, s
    assert "Haemoglobin | 10.2 | g/dL | 12.0 - 15.0 | L" in sent and "Age: 46 years" in sent


@pytest.mark.parametrize(
    "reply,code",
    [
        (ok_reply(content='{"urgency": "routine"}'), "reply_schema_mismatch"),
        (ok_reply(content="I think it is a rash"), "reply_not_json"),
        (ok_reply(finish="length"), "reply_truncated"),
        (ok_reply(content="", refusal="cannot help"), "refused"),
        ((200, b"not json"), "reply_not_json"),
        ((401, b"{}"), "auth_failed"),
        ((400, b"{}"), "bad_request"),
    ],
)
def test_bad_replies_are_provider_errors(active, reply, code):
    with pytest.raises(ProviderError) as e:
        model(FakeTransport([reply])).complete_json(MSGS, SCHEMA, data_class="synthetic")
    assert e.value.code == code and not isinstance(e.value, ProviderTransient)


@pytest.mark.parametrize("reply,code", [((429, b"{}"), "rate_limited"), ((503, b"{}"), "provider_error"), (ProviderTransient("timeout"), "timeout")])
def test_transient_failures_let_the_gateway_retry_or_fall_back(active, reply, code):
    rows = []
    with pytest.raises(ProviderTransient) as e:
        model(FakeTransport([reply]), rows).complete_json(MSGS, SCHEMA, data_class="synthetic")
    assert e.value.code == code and rows[0]["outcome"] in (code, "rate_limited", "provider_5xx")


def test_input_size_cap(active):
    active.setenv("SAAS_OPENAI_MAX_INPUT_CHARS", "500")
    t = FakeTransport([ok_reply()])
    with pytest.raises(ProviderError, match="input_too_large"):
        model(t).complete_json([{"role": "user", "content": "x" * 600}], SCHEMA, data_class="synthetic")
    assert t.calls == []


def test_audit_row_per_call_has_no_content_no_key_and_an_estimated_cost(active):
    rows = []
    model(FakeTransport([ok_reply(usage=(1000, 500))]), rows).complete_json(MSGS, SCHEMA, data_class="synthetic")
    assert len(rows) == 1
    r = rows[0]
    assert r["outcome"] == "ok" and r["provider"] == "openai" and r["model"] == "gpt-6-luna" and r["data_class"] == "synthetic"
    assert (r["tokens_in"], r["tokens_out"]) == (1000, 500) and r["est_cost_usd"] == pytest.approx(0.00035)
    text = json.dumps(r)
    for s in ("rash", "Return JSON", FAKE_KEY, "dermatology"):
        assert s not in text


def test_cost_table_and_overrides(active):
    assert oa.OpenAIConfig.from_env("test").cost_usd(1_000_000, 1_000_000) == pytest.approx(0.60)
    active.setenv("SAAS_OPENAI_MODEL", "gpt-4o-mini")
    assert oa.OpenAIConfig.from_env("test").cost_usd(1_000_000, 1_000_000) == pytest.approx(0.75)
    active.setenv("SAAS_OPENAI_MODEL", "gpt-4.1-mini")
    assert oa.OpenAIConfig.from_env("test").cost_usd(1_000_000, 1_000_000) == pytest.approx(2.00)
    active.setenv("SAAS_OPENAI_PRICE_OUT_PER_M", "2.0")
    assert oa.OpenAIConfig.from_env("test").cost_usd(0, 1_000_000) == pytest.approx(2.0)


# ---------------- through the gateway ----------------
class RulesFloor:
    name = "rules"

    def complete_json(self, messages, schema, max_tokens=700, *, data_class=None):
        return {"urgency": "routine", "specialty": "general_physician", "source": "rules"}


def _gateway(rows):
    return gw.Gateway("test", audit=lambda ctx, row: rows.append(row), limiter=rate_limit.MemoryRateLimiter(), breaker=gw.Breaker(), register=frozenset(), timeout_s=1.0)


def _invoke(adapter, req):
    r = adapter.complete_json(req, SCHEMA, data_class="synthetic")
    return r.output if hasattr(r, "output") else r


def test_gateway_skips_it_when_disabled_and_refuses_a_zero_budget(clean, monkeypatch):
    monkeypatch.setitem(reg.SLOTS["ai_models"].adapters, "rules_floor", reg.Adapter("working", reg.SERVER))
    rows = []
    g = _gateway(rows)
    c = gw.CallContext("ai_models", "document_ai_processing", "synthetic", None)
    res = g.call(c, [("openai", object()), ("rules_floor", RulesFloor())], _invoke, MSGS)
    assert res.provider == "rules_floor" and res.tried == ["openai:not_activated"]
    clean.setenv(oa.FLAG, "on")
    clean.setenv(oa.KEY, FAKE_KEY)
    t = FakeTransport([ok_reply()])
    res = g.call(c, [("openai", model(t)), ("rules_floor", RulesFloor())], _invoke, MSGS)
    assert res.provider == "rules_floor" and res.tried == ["openai:budget_zero"] and t.calls == []


def test_gateway_uses_it_with_a_budget_and_falls_back_to_the_rules_floor_when_it_fails(active, monkeypatch):
    monkeypatch.setitem(reg.SLOTS["ai_models"].adapters, "rules_floor", reg.Adapter("working", reg.SERVER))
    active.setenv("SAAS_PROVIDER_BUDGET_AI_MODELS_OPENAI", "50/1000")
    rows = []
    g = _gateway(rows)
    c = gw.CallContext("ai_models", "document_ai_processing", "synthetic", None)
    ok = g.call(c, [("openai", model(FakeTransport([ok_reply()]))), ("rules_floor", RulesFloor())], _invoke, MSGS)
    assert ok.provider == "openai" and ok.value["specialty"] == "dermatology"
    bad = g.call(c, [("openai", model(FakeTransport([(429, b"{}"), (503, b"{}")]))), ("rules_floor", RulesFloor())], _invoke, MSGS, idempotent=True)
    assert bad.provider == "rules_floor" and bad.value["source"] == "rules" and bad.tried == ["openai:provider_error"]
    assert all("rash" not in json.dumps(r) for r in rows)


def test_personal_data_never_reaches_it_through_the_gateway(active, monkeypatch):
    monkeypatch.setitem(reg.SLOTS["ai_models"].adapters, "rules_floor", reg.Adapter("working", reg.SERVER))
    active.setenv("SAAS_PROVIDER_BUDGET_AI_MODELS_OPENAI", "50/1000")
    t = FakeTransport([ok_reply()])
    g = gw.Gateway(
        "test", consent=lambda s, p: True, audit=lambda ctx, row: None, limiter=rate_limit.MemoryRateLimiter(), breaker=gw.Breaker(), register=frozenset(), timeout_s=1.0
    )
    c = gw.CallContext("ai_models", "document_ai_processing", "personal", "20000000-0000-0000-0000-000000000001")
    res = g.call(c, [("openai", model(t)), ("rules_floor", RulesFloor())], _invoke, MSGS)
    assert res.provider == "rules_floor" and res.tried == ["openai:phi_refused"] and t.calls == []
