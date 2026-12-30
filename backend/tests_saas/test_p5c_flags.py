"""P5.C flags: credits off by default in every environment; real payments and referral rewards need the owner's
paid activation, so start-up refuses either one on (fail closed), with or without credits."""

from __future__ import annotations

import pytest

from medbridge.saas import flags


def test_credits_are_off_by_default_everywhere(monkeypatch):
    for k in ("SAAS_FLAG_CREDITS", "SAAS_FLAG_REAL_PAYMENTS", "SAAS_FLAG_REFERRALS"):
        monkeypatch.delenv(k, raising=False)
    for env in ("dev", "test", "review", "prod"):
        assert flags.load(env).credits is False


def test_credits_can_be_turned_on_outside_the_owner_rules(monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_CREDITS", "on")
    assert flags.load("test").credits is True
    assert flags.load("test").public_view()["credits"] is True


@pytest.mark.parametrize("name,words", [("SAAS_FLAG_REAL_PAYMENTS", "paid activation"), ("SAAS_FLAG_REFERRALS", "referral campaign")])
@pytest.mark.parametrize("credits", ["on", "off"])
def test_real_payments_and_referrals_are_refused_at_start_up(monkeypatch, name, words, credits):
    monkeypatch.setenv("SAAS_FLAG_CREDITS", credits)
    monkeypatch.setenv(name, "on")
    for env in ("dev", "test", "prod"):
        with pytest.raises(flags.FlagError, match=words):
            flags.load(env)
