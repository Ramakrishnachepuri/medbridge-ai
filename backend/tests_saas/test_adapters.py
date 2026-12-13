"""Contract tests for the M4 adapters (medbridge.saas.adapters). Every adapter, mock or real, must pass
the contract for its kind; a real provider added later (M6) is appended to the parametrised lists.
No network and no database."""

from __future__ import annotations

import pytest

from medbridge.saas import adapters

EMAILS = [adapters.MockEmail(synthetic_only=True)]
PAYMENTS = [adapters.MockPayments()]


@pytest.mark.parametrize("ad", EMAILS, ids=lambda a: a.name)
def test_email_contract(ad):
    assert ad.accepts("Someone@Example.test") and not ad.accepts("someone@gmail.com") and not ad.accepts("not-an-address")
    mid = ad.send("someone@example.test", "Invitation", "Hello")
    assert isinstance(mid, str) and mid and mid != ad.send("someone@example.test", "Invitation", "Hello")
    for to, subject, text in (
        ("someone@gmail.com", "x", "y"),
        ("bad", "x", "y"),
        ("a@example.test", "", "y"),
        ("a@example.test", "x" * 201, "y"),
        ("a@example.test", "x", "y" * 5001),
    ):
        with pytest.raises(adapters.AdapterRefused):
            ad.send(to, subject, text)


def test_mock_email_keeps_only_recent_messages_and_finds_the_latest():
    ad = adapters.MockEmail()
    for i in range(205):
        ad.send("a@example.test", f"s{i}", "t")
    assert len(ad.outbox) == 200 and ad.latest("A@example.test")["subject"] == "s204" and ad.latest("b@example.test") is None


@pytest.mark.parametrize("ad", PAYMENTS, ids=lambda a: a.name)
def test_payment_refund_contract(ad):
    r1 = ad.refund("pay_mock_seed1", 1000, "refund-key-0001")
    assert r1.status in ("processed", "failed") and r1.provider_refund_id
    assert ad.refund("pay_mock_seed1", 1000, "refund-key-0001") == r1  # idempotent for the same key
    assert ad.refund("pay_mock_seed1", 1000, "refund-key-0002").provider_refund_id != r1.provider_refund_id
    for args in (("pay_mock_seed1", 0, "refund-key-0003"), ("pay_mock_seed1", -5, "refund-key-0003"), ("", 100, "refund-key-0003"), ("pay_mock_seed1", 100, "short")):
        with pytest.raises(adapters.AdapterRefused):
            ad.refund(*args)
    assert isinstance(ad.providers, tuple) and ad.providers


@pytest.mark.parametrize("env", ["dev", "test", "demo", "review"])
def test_mock_adapters_run_outside_prod_and_email_stays_synthetic(env):
    e = adapters.make_email("mock", env)
    assert e.name == "mock" and not e.accepts("person@gmail.com")
    assert adapters.make_payments("mock", env).name == "mock"


@pytest.mark.parametrize("maker", [adapters.make_email, adapters.make_payments])
def test_l5_fail_closed_unknown_name_and_mock_in_prod(maker):
    for name, env in (("", "prod"), ("mock", "prod"), ("stripe", "test"), ("razorpay_live", "dev"), ("", "test")):
        with pytest.raises(adapters.AdapterConfigError):
            maker(name, env)


def test_prod_api_refuses_invites_and_refunds_without_a_real_adapter():
    """L5 at the API: in prod with no adapter configured the call fails closed (503), never a silent mock.
    (The full prod app cannot start in M4 because the prod sign-in adapter is still a stub, so the admin
    routes are registered on their own with prod settings.)"""
    from fastapi import FastAPI

    from medbridge.saas import admin
    from medbridge.saas.app import Problem
    from medbridge.saas.settings import SaasSettings

    s = SaasSettings(
        database_url="postgresql://unused/x",
        env="prod",
        jwt_secret="p" * 48,
        auth_provider="supabase",
        totp_key_b64="MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
        field_key_b64="ZmllbGQta2V5LWZvci10ZXN0cy0zMi1ieXRlcy0hISE=",
        email_adapter="",
        payment_adapter="",
    )
    app = FastAPI()
    admin.register(app, admin.Helpers(s=s, context=lambda: None, require_mfa=lambda c: None, audit=lambda *a, **k: None, step_up=lambda c: None))
    with pytest.raises(Problem) as ei:
        app.state.email_adapter()
    assert ei.value.status == 503 and ei.value.code == "adapter_unavailable"
    assert not any(r.path == "/api/v2/dev/outbox" for r in app.routes)  # no dev outbox outside dev and test
    s2 = SaasSettings(**{**s.__dict__, "email_adapter": "mock"})
    app2 = FastAPI()
    admin.register(app2, admin.Helpers(s=s2, context=lambda: None, require_mfa=lambda c: None, audit=lambda *a, **k: None, step_up=lambda c: None))
    with pytest.raises(Problem):
        app2.state.email_adapter()  # a mock in prod is refused too
