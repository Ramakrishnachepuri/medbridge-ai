"""M14 (owner, 2026-12-23): server-side access control for a professional onboarding window.
SAAS_ONBOARDING_ALLOWED_EMAILS (exact Google account emails) and SAAS_ONBOARDING_UNTIL (ISO time with a zone,
future, at most 24 hours away). On production with SAAS_FLAG_PROFESSIONAL_ONBOARDING on both are required, or
the API refuses to start. A Google account not on the list gets the normal "not open" answer and no account.
After the end time the running API treats onboarding as off, and a restart is refused. Synthetic data only."""

from __future__ import annotations

import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from medbridge.saas import flags as flags_mod

from .m10_support import m10  # noqa: F401
from .test_m13_professional_onboarding import CLINIC, ON, _app, _google, _roles, put

ROOT = Path(__file__).resolve().parents[2]
ENV_KEYS = ("SAAS_FLAG_PROFESSIONAL_ONBOARDING", "SAAS_ONBOARDING_ALLOWED_EMAILS", "SAAS_ONBOARDING_UNTIL")


def _until(hours: float) -> str:
    return (datetime.now(UTC) + timedelta(hours=hours)).astimezone().isoformat()


def test_production_window_needs_an_allow_list_and_a_short_future_end(monkeypatch):
    for k in ENV_KEYS:
        monkeypatch.delenv(k, raising=False)
    f = flags_mod.load("prod")
    assert f.professional_onboarding is False and f.onboarding_open is False  # default off
    monkeypatch.setenv("SAAS_FLAG_PROFESSIONAL_ONBOARDING", "on")
    with pytest.raises(flags_mod.FlagError, match="SAAS_ONBOARDING_ALLOWED_EMAILS"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_ONBOARDING_ALLOWED_EMAILS", " , ")
    with pytest.raises(flags_mod.FlagError, match="SAAS_ONBOARDING_ALLOWED_EMAILS"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_ONBOARDING_ALLOWED_EMAILS", "not-an-address")
    with pytest.raises(flags_mod.FlagError, match="exact email"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_ONBOARDING_ALLOWED_EMAILS", "Owner.Test.Doctor@Example.com, owner.test.clinic@example.com")
    with pytest.raises(flags_mod.FlagError, match="SAAS_ONBOARDING_UNTIL"):
        flags_mod.load("prod")
    for bad, msg in (("2027-01-07T20:00:00", "zone"), (_until(-1), "has passed"), (_until(30), "more than 24 hours")):
        monkeypatch.setenv("SAAS_ONBOARDING_UNTIL", bad)
        with pytest.raises(flags_mod.FlagError, match=msg):
            flags_mod.load("prod")
    monkeypatch.setenv("SAAS_ONBOARDING_UNTIL", _until(2))
    f = flags_mod.load("prod")
    assert f.onboarding_open and f.onboarding_until > time.time()
    assert f.onboarding_allowed_emails == frozenset({"owner.test.doctor@example.com", "owner.test.clinic@example.com"})
    assert f.onboarding_allows("OWNER.test.doctor@example.com") and not f.onboarding_allows("someone.else@example.com")
    assert "owner.test" not in repr(f)  # the list is never in a repr or a log line
    assert f.public_view()["professional_onboarding"] is True and "owner.test" not in str(f.public_view())
    # the flag off: the window values are ignored (no refusal for a leftover end time)
    monkeypatch.setenv("SAAS_FLAG_PROFESSIONAL_ONBOARDING", "off")
    monkeypatch.setenv("SAAS_ONBOARDING_UNTIL", _until(-5))
    assert flags_mod.load("prod").onboarding_open is False


def test_outside_production_the_list_is_optional_and_the_end_is_checked_when_given(monkeypatch):
    for k in ENV_KEYS:
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("SAAS_FLAG_PROFESSIONAL_ONBOARDING", "on")
    f = flags_mod.load("dev")
    assert f.onboarding_open and f.onboarding_allows("anyone@example.test")  # the local demo
    monkeypatch.setenv("SAAS_ONBOARDING_UNTIL", _until(-1))
    with pytest.raises(flags_mod.FlagError, match="has passed"):
        flags_mod.load("dev")


def test_a_window_that_ended_reads_as_off():
    ended = flags_mod.Flags(professional_onboarding=True, onboarding_until=time.time() - 1)
    assert ended.onboarding_open is False and ended.public_view()["professional_onboarding"] is False
    assert not ended.onboarding_allows("anyone@example.test")


def test_only_allow_listed_google_accounts_can_start_an_application(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **ON, SAAS_ONBOARDING_ALLOWED_EMAILS="invited.doctor@example.test,invited.clinic@example.test", SAAS_ONBOARDING_UNTIL=_until(1))
    assert c.get("/api/v2/auth/options").json()["professional_onboarding"] is True
    r = _google(c, issuer, "doctor", sub="m14-w-1", email="not.invited@example.test")
    assert r.status_code == 403 and r.json()["error"] == "applications_closed", r.text
    assert r.json()["message"] == "Online applications are not open for this account right now."  # no word about a list
    assert owner.execute("SELECT count(*) FROM mb.users WHERE email = 'not.invited@example.test'").fetchone()[0] == 0
    assert owner.execute("SELECT count(*) FROM mb_auth.google_identities WHERE sub = 'm14-w-1'").fetchone()[0] == 0
    denied = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'login.google' AND outcome = 'denied' ORDER BY id DESC LIMIT 1").fetchone()[0]
    assert denied == {"reason": "onboarding_closed", "applicant": "doctor"}
    ok = _google(c, issuer, "clinic", sub="m14-w-2", email="Invited.Clinic@example.test")
    assert ok.status_code == 201, ok.text
    assert _roles(owner, "m14-w-2") == set()  # still an applicant with no role
    from .m10_support import Tokens

    t = Tokens(c, ok, "invited.clinic@example.test")
    assert put(t, "clinic", CLINIC).status_code == 200


def test_the_running_api_closes_onboarding_when_the_window_ends(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **ON, SAAS_ONBOARDING_ALLOWED_EMAILS="late.doctor@example.test,early.doctor@example.test", SAAS_ONBOARDING_UNTIL=_until(1))
    early = _google(c, issuer, "doctor", sub="m14-w-3", email="early.doctor@example.test")
    assert early.status_code == 201
    from .m10_support import Tokens

    t = Tokens(c, early, "early.doctor@example.test")
    assert t.get("/api/v2/onboarding").status_code == 200
    # the end time passes while the API keeps running
    object.__setattr__(c.app_ref.state.flags, "onboarding_until", time.time() - 1)
    assert c.get("/api/v2/auth/options").json()["professional_onboarding"] is False
    assert t.get("/api/v2/onboarding").status_code == 404
    assert t.c.put("/api/v2/onboarding/doctor", json={"details": {}}, headers=t.h()).status_code == 404
    late = _google(c, issuer, "doctor", sub="m14-w-4", email="late.doctor@example.test")
    assert late.status_code == 403 and late.json()["error"] == "applications_closed"
    assert late.json()["message"] == "Online applications are not open for this account right now."
    assert owner.execute("SELECT count(*) FROM mb.users WHERE email = 'late.doctor@example.test'").fetchone()[0] == 0


def test_render_production_keeps_onboarding_off_and_the_window_values_owner_set():
    y = (ROOT / "render.production.yaml").read_text()
    i = y.index("key: SAAS_FLAG_PROFESSIONAL_ONBOARDING\n")
    assert 'value: "off"' in y[i : i + 80]
    for k in ("SAAS_ONBOARDING_ALLOWED_EMAILS", "SAAS_ONBOARDING_UNTIL"):
        j = y.index(f"key: {k}\n")
        assert "sync: false" in y[j : j + 60] and "value:" not in y[j : j + 60].split("- key:")[0].split("\n", 1)[1][:40]
    env = (ROOT / "docs/handover/SAAS-ENV.md").read_text()
    assert "SAAS_ONBOARDING_ALLOWED_EMAILS" in env and "SAAS_ONBOARDING_UNTIL" in env
