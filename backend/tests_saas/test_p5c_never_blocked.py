"""P5.C never blocked by credits (owner rule, row 7.15): with credits on and a balance of 0, emergency guidance,
safety information (the emergency numbers and an emergency question), records access (home, records, the library)
and booking (book and cancel) all still work, and the price list can never put a cost on them. Synthetic data only."""

from __future__ import annotations

import json

import psycopg
import pytest

from .conftest import P, T, U, as_user
from .p5c_helpers import ask, balance, credits_on, drain, fake_ask, key  # noqa: F401 - fixtures

ESSENTIAL = ("emergency_guidance", "safety_info", "records_access", "booking")


@pytest.fixture
def library_on(monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_RECORDS_LIBRARY", "on")
    monkeypatch.setenv("SAAS_BLOB_ADAPTER", "postgres_sealed")
    monkeypatch.setenv("SAAS_SCAN_ADAPTER", "static")


def test_with_no_credits_safety_records_and_booking_still_work(credits_on, library_on, fake_ask, login, owner):  # noqa: F811
    drain(owner, "asha")
    asha = login("asha")
    assert balance(asha)["balance"] == 0
    # safety information and emergency guidance
    r = asha.get("/api/v2/patient/emergency")
    assert r.status_code == 200 and r.json()["numbers"]
    e = ask(asha, "I have crushing chest pain and cannot breathe", key())
    assert e.status_code == 200 and e.json()["kind"] == "emergency" and e.json()["ai_used"] is False
    # records access
    for path in ("home", "records", "documents"):
        assert asha.get(f"/api/v2/patient/{P['asha']}/{path}").status_code == 200, path
    # booking: a new visit and its cancellation
    slot = owner.execute(
        "SELECT id::text FROM mb.slots WHERE doctor_id = '40000000-0000-0000-0000-0000000000d1' AND status = 'open' AND starts_at > now() + interval '1 hour' ORDER BY starts_at LIMIT 1"
    ).fetchone()[0]
    b = asha.post(f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": slot, "consent": True, "language": "en"}, headers=key())
    assert b.status_code == 201, b.text
    assert asha.post(f"/api/v2/patient/appointments/{b.json()['id']}/cancel").status_code == 200
    # a paid action is refused for credits, with the reassurance
    assert ask(asha, headers=key()).json()["kind"] == "credits_needed"
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.credit_journal WHERE kind = 'usage'").fetchone()[0] == 0


def test_charging_an_essential_action_costs_nothing_even_at_zero(credits_on, login, owner):  # noqa: F811
    drain(owner, "asha")
    balance(login("asha"))
    as_user(owner, U["asha"], T["platform"])
    for a in ESSENTIAL:
        r = owner.execute("SELECT mb.cr_charge(%s, %s, %s)", (a, P["asha"], f"essential-{a}")).fetchone()[0]
        assert r == {"charged": 0, "journal_id": None, "never_blocked": True}, a
    with pytest.raises(psycopg.errors.RaiseException, match="credits_needed"):
        owner.execute("SELECT mb.cr_charge('report_analysis', %s, 'paid-one-0001')", (P["asha"],))


@pytest.mark.parametrize(
    "change,reason",
    [
        ({"actions": {"report_analysis": 2, "booking": 1}}, "never-blocked list cannot cost"),
        ({"never_blocked": ["emergency_guidance", "safety_info", "records_access"]}, "must stay on the never-blocked list"),
        ({"plans": {"b2c_free": {"kind": "individual", "price_paise": 100, "monthly_allowance": 30}}}, "every price is 0"),
        ({"topup_packs": [{"code": "pack_50", "credits": 50, "price_paise": 4900}]}, "every price is 0"),
        ({"referral": {"enabled": True, "referrer_credits": 10, "referred_credits": 10}}, "referral rewards stay disabled"),
        ({"currency": "USD"}, "the currency is INR"),
    ],
)
def test_the_price_list_check_refuses_costs_on_essentials_prices_and_referrals(owner, change, reason):
    owner.execute("RESET ROLE")
    cfg = owner.execute("SELECT config FROM mb.pricing_versions WHERE status = 'live'").fetchone()[0]
    assert owner.execute("SELECT mb.cr_config_check(%s::jsonb)", (json.dumps(cfg),)).fetchone()[0] is None
    why = owner.execute("SELECT mb.cr_config_check(%s::jsonb)", (json.dumps({**cfg, **change}),)).fetchone()[0]
    assert why and reason in why
