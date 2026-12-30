"""F0 registry v2: twelve services, one variable each (old names as aliases), fail-closed rules at start-up and at
use, the start-up equivalence check for prod, the approved-for-personal-data register, and a status that never shows
a secret or a URL. No database, no network."""

from __future__ import annotations

import pytest

from medbridge.saas import providers as reg
from medbridge.saas.providers.base import STATUSES, AdapterConfigError

ENVS = ("dev", "test", "demo", "review", "prod")
NEW_VARS = [s.env for s in reg.SLOTS.values() if not s.legacy]
ALL_VARS = [v for s in reg.SLOTS.values() for v in (s.env, *s.aliases)] + ["SAAS_PROVIDER_PHI_REGISTER", "SAAS_AI_FALLBACK", "SAAS_NOTE_FALLBACK", "SAAS_AI_PHI_ALLOWED_PROVIDERS"]


@pytest.fixture
def clean(monkeypatch):
    for v in ALL_VARS:
        monkeypatch.delenv(v, raising=False)
    return monkeypatch


def test_all_twelve_services_have_a_slot_and_every_adapter_a_known_status():
    assert {s.service for s in reg.SLOTS.values()} == set(range(13))  # 1..12 plus the auxiliary interfaces (0)
    for key, slot in reg.SLOTS.items():
        assert slot.env.startswith("SAAS_") and slot.adapters and slot.interface and slot.purpose, key
        for name, a in slot.adapters.items():
            assert a.status in STATUSES, (key, name)
            assert (a.status == "needs_paid_activation") == (a.activation in ("config", "code", "flag")), (key, name)
            if a.caps.cost == "paid" and a.caps.runs_on == "external":
                assert a.caps.budget == (0, 0), (key, name)  # a paid external adapter can never spend until the owner sets a budget
        working = [n for n, a in slot.adapters.items() if a.status == "working"]
        assert working or key in ("payments",), key  # payments: mock only until the owner activates a gateway
    assert set(reg.PROD_BASELINE) == set(reg.SLOTS)


def test_defaults_resolve_to_todays_providers(clean):
    assert reg.validate_startup("prod") == reg.PROD_BASELINE
    test = reg.validate_startup("test")
    assert test["document_storage"] == "postgres_sealed" and test["payments"] == "mock" and test["email_otp"] == ""
    for env in ENVS:
        reg.validate_startup(env)


@pytest.mark.parametrize("var", NEW_VARS)
def test_every_new_variable_fails_closed_on_unknown_stub_and_mock_in_prod(var, clean):
    key = next(k for k, s in reg.SLOTS.items() if s.env == var)
    slot = reg.SLOTS[key]
    clean.setenv(var, "no_such_adapter")
    for env in ENVS:
        with pytest.raises(AdapterConfigError, match="unknown adapter"):
            reg.validate_startup(env)
    for name, a in slot.adapters.items():
        clean.setenv(var, name)
        for env in ENVS:
            if a.activation == "code" or (a.status == "mock" and env == "prod") or env not in a.envs:
                with pytest.raises(AdapterConfigError):
                    reg.validate_startup(env)
                with pytest.raises(AdapterConfigError):
                    reg.make(key, env)
            else:
                assert reg.validate_startup(env)[key] == name
                assert reg.make(key, env) is not None


@pytest.mark.parametrize("key", [k for k, s in reg.SLOTS.items() if s.legacy])
def test_legacy_variables_keep_their_own_validation_and_only_stubs_are_new_refusals(key, clean):
    slot = reg.SLOTS[key]
    clean.setenv(slot.env, "made_up_name")
    reg.validate_startup("prod")  # unknown names stay the job of flags.py / ai.py / adapters.py, as before F0
    reg.validate_startup("test")
    for name, a in slot.adapters.items():
        if a.activation == "code":
            clean.setenv(slot.env, name)
            with pytest.raises(AdapterConfigError, match="disabled stub"):
                reg.validate_startup("test")
            with pytest.raises(AdapterConfigError, match="disabled stub"):
                reg.validate_startup("prod")


def test_payments_mock_in_prod_is_still_refused_at_use_and_live_modes_never_resolve(clean):
    clean.setenv("SAAS_PAYMENT_ADAPTER", "mock")
    reg.validate_startup("prod")  # unchanged start-up behaviour
    with pytest.raises(AdapterConfigError, match="mock"):
        reg.make("payments", "prod")
    for live in ("razorpay_live", "stripe_live"):
        clean.setenv("SAAS_PAYMENT_ADAPTER", live)
        with pytest.raises(AdapterConfigError):
            reg.make("payments", "test")


def test_ai_slot_follows_the_existing_chain_and_its_aliases(clean):
    clean.setenv("SAAS_NOTE_PROVIDER", "local")
    assert reg.resolve("ai_models", "test") == "local"
    clean.setenv("SAAS_AI_PRIMARY", "groq")
    assert reg.resolve("ai_models", "dev") == "groq"
    with pytest.raises(AdapterConfigError):
        reg.make("ai_models", "prod")  # groq may not run in prod
    clean.setenv("SAAS_AI_PRIMARY", "azure_openai")  # unknown to the clinical chain and a stub here
    with pytest.raises(AdapterConfigError):
        reg.validate_startup("test")


def test_prod_equivalence_check_refuses_a_changed_default(clean, monkeypatch):
    changed = dict(reg.SLOTS)
    s = reg.SLOTS["ocr"]
    monkeypatch.setitem(changed, "ocr", reg.Slot(s.key, s.service, s.service_name, s.interface, s.env, s.default, "pdf_text", s.adapters, s.purpose))
    monkeypatch.setattr(reg, "SLOTS", changed)
    with pytest.raises(AdapterConfigError, match="not today's"):
        reg.validate_startup("prod")
    clean.setenv("SAAS_OCR_ADAPTER", "pdf_text")  # an explicit setting is the owner's choice
    assert reg.validate_startup("prod")["ocr"] == "pdf_text"


def test_phi_register_defaults_and_refusals(clean):
    r = reg.phi_register("prod")
    assert {"email_otp:resend", "human_check:turnstile", "identity_provider:google", "ai_models:local"} <= r
    for bad, msg in (("ai_models:groq", "may not receive"), ("ocr:azure_di", "disabled stub"), ("nope:x", "unknown entry"), ("drug_knowledge:openfda_rxnorm", "may not receive")):
        clean.setenv("SAAS_PROVIDER_PHI_REGISTER", bad)
        with pytest.raises(AdapterConfigError, match=msg):
            reg.validate_startup("test")
    clean.setenv("SAAS_PROVIDER_PHI_REGISTER", "document_storage:postgres_sealed")
    assert "document_storage:postgres_sealed" in reg.phi_register("test")


def test_status_lists_every_slot_with_capabilities_and_never_a_secret(clean):
    clean.setenv("RESEND_API_KEY", "re_SECRET_should_not_show")
    clean.setenv("SAAS_TURNSTILE_SECRET", "0xSECRETturnstile")
    clean.setenv("SAAS_FIELD_KEY", "c2VjcmV0LWZpZWxkLWtleS1zaG91bGQtbm90LXNob3c=")
    clean.setenv("SAAS_EMAIL_SENDER", "resend")
    st = reg.status("test")
    assert [r["slot"] for r in st] == list(reg.SLOTS)
    by = {r["slot"]: r for r in st}
    assert by["email_otp"]["adapter"] == "resend" and by["email_otp"]["status"] == "working" and by["email_otp"]["capabilities"]["runs_on"] == "external"
    assert by["payments"]["alternatives"]["razorpay_test"] == "needs_paid_activation (code)"
    assert by["database"]["alternatives"]["neon_launch"] == "needs_paid_activation (config)"
    text = repr(st)
    for s in ("re_SECRET_should_not_show", "0xSECRETturnstile", "c2VjcmV0", "https://", "http://", "postgresql://"):
        assert s not in text
    prod = {r["slot"]: r for r in reg.status("prod")}
    assert prod["payments"]["available"] is False and prod["staff_email"]["available"] is False and prod["document_storage"]["adapter"] == "device_only"


def test_health_is_cached_and_builds_adapters_without_network(clean, monkeypatch):
    import socket

    reg._HEALTH.clear()

    def refuse(*a, **k):
        raise AssertionError("status used the network")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    calls = []
    real = reg._factories

    def counting():
        f = real()
        return {k: (lambda n, e, _k=k, _f=v, **kw: (calls.append(_k), _f(n, e, **kw))[1]) for k, v in f.items()}

    monkeypatch.setattr(reg, "_factories", counting)
    reg.status("test")
    first = len(calls)
    reg.status("test")
    assert first > 0 and len(calls) == first  # second status within 60 s: cached
