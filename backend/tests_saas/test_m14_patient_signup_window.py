"""M14 (owner, 2026-12-24): patient self-registration on production stays closed (real patient onboarding OFF),
except for a time-boxed, allow-listed test window: SAAS_FLAG_PATIENT_SIGNUP_TEST with the existing
SAAS_ONBOARDING_ALLOWED_EMAILS and SAAS_ONBOARDING_UNTIL. Inside it only the listed addresses can create a
patient account (email + password with an emailed code, or Continue with Google); the account is marked as a
test account. Everyone else gets the same "not open" answer as before. Synthetic data only."""

from __future__ import annotations

import re
import time
from datetime import UTC, datetime, timedelta

import pytest

from medbridge.saas import flags as flags_mod

from .access_support import prod_client
from .m10_support import GOOD_PW
from .test_m12_google_prod import GOOGLE_ON, RealGoogleFake, google
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

LISTED = "patient.test.one@example.com"
OTHER = "not.listed@example.com"
RESEND = {
    "SAAS_EMAIL_SENDER": "resend",
    "RESEND_API_KEY": "re_test_only_not_a_key",
    "SAAS_EMAIL_FROM": "MedBridge <no-reply@mail.example.com>",
    "SAAS_APP_BASE_URL": "https://medbridge.rsprsai.com",
}


def _until(hours: float) -> str:
    return (datetime.now(UTC) + timedelta(hours=hours)).astimezone().isoformat()


def _window(**extra) -> dict:
    return {
        **RESEND,
        "SAAS_FLAG_PATIENT_SIGNUP_TEST": "on",
        "SAAS_ONBOARDING_ALLOWED_EMAILS": f"{LISTED},google.patient@example.com",
        "SAAS_ONBOARDING_UNTIL": _until(2),
        **extra,
    }


def _clear(monkeypatch):
    for k in ("SAAS_FLAG_PATIENT_SIGNUP_TEST", "SAAS_ONBOARDING_ALLOWED_EMAILS", "SAAS_ONBOARDING_UNTIL", "SAAS_FLAG_PROFESSIONAL_ONBOARDING", "SAAS_FLAG_REAL_PATIENT_ONBOARDING"):
        monkeypatch.delenv(k, raising=False)


def test_flag_rules(monkeypatch):
    _clear(monkeypatch)
    assert flags_mod.load("prod").patient_test_open is False  # default off
    for k, v in RESEND.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setenv("SAAS_FLAG_PATIENT_SIGNUP_TEST", "on")
    with pytest.raises(flags_mod.FlagError, match="production only"):
        flags_mod.load("test")
    with pytest.raises(flags_mod.FlagError, match="SAAS_ONBOARDING_ALLOWED_EMAILS"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_ONBOARDING_ALLOWED_EMAILS", LISTED)
    with pytest.raises(flags_mod.FlagError, match="SAAS_ONBOARDING_UNTIL"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_ONBOARDING_UNTIL", _until(30))
    with pytest.raises(flags_mod.FlagError, match="24 hours"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_ONBOARDING_UNTIL", _until(1))
    f = flags_mod.load("prod")
    assert f.patient_test_open and f.patient_signup_allows(LISTED.upper()) and not f.patient_signup_allows(OTHER)
    assert f.onboarding_open is False  # doctor and clinic onboarding stay closed
    view = f.public_view()
    assert view["patient_signup_window"] is True and view["patient_onboarding"] is False and view["registration"] == "off"
    assert LISTED not in str(view)
    monkeypatch.setenv("SAAS_EMAIL_SENDER", "none")
    with pytest.raises(flags_mod.FlagError, match="email sender"):
        flags_mod.load("prod")


def _code(box, to: str) -> str:
    return re.search(r"\b(\d{6})\b", box.last(to)).group(1)


def test_only_a_listed_address_creates_a_test_patient_with_an_emailed_code(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_window())
    try:
        o = c.get("/api/v2/auth/options").json()
        assert o["patient_signup_window"] is True and o["registration"] == "off"
        body = {"password": GOOD_PW, "display_name": "Test Patient", "accept_terms": True}
        r = c.post("/api/v2/auth/register/start", json={**body, "email": OTHER})
        assert r.status_code == 403 and r.json()["error"] == "patient_onboarding_closed"
        assert c.post("/api/v2/auth/register/start", json={**body, "email": LISTED, "accept_terms": False}).status_code == 422
        r = c.post("/api/v2/auth/register/start", json={**body, "email": LISTED})
        assert r.status_code == 202, r.text
        flow = r.json()["flow_id"]
        bad = c.post("/api/v2/auth/register/verify", json={"flow_id": flow, "code": "000000"})
        assert bad.status_code == 400
        ok = c.post("/api/v2/auth/register/verify", json={"flow_id": flow, "code": _code(box, LISTED)})
        assert ok.status_code == 201, ok.text
        # the same address again: the neutral answer, an "already have an account" email, no second account
        again = c.post("/api/v2/auth/register/start", json={**body, "email": LISTED})
        assert again.status_code == 202 and again.json()["message"] == r.json()["message"]
        with _db(prod_db) as conn:
            rows = conn.execute("SELECT u.is_synthetic, m.role_code FROM mb.users u JOIN mb.memberships m ON m.user_id = u.id WHERE u.email = %s", (LISTED,)).fetchall()
            assert rows == [(True, "patient")]
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email = %s", (OTHER,)).fetchone()[0] == 0
        # password sign-in works afterwards
        assert c.post("/api/v2/auth/password/login", json={"email": LISTED, "password": GOOD_PW}).status_code == 200
    finally:
        c.__exit__(None, None, None)


def test_the_window_closes_while_running_and_off_by_default(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_window())
    try:
        body = {"password": GOOD_PW, "display_name": "Late", "accept_terms": True, "email": LISTED}
        r = c.post("/api/v2/auth/register/start", json=body)
        assert r.status_code == 202
        object.__setattr__(c.app.state.flags, "onboarding_until", time.time() - 1)  # the end passes
        assert c.get("/api/v2/auth/options").json()["patient_signup_window"] is False
        late = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box, LISTED)})
        assert late.status_code == 404
        assert c.post("/api/v2/auth/register/start", json=body).status_code == 404
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email = %s", (LISTED,)).fetchone()[0] == 0
    finally:
        c.__exit__(None, None, None)
    _clear(monkeypatch)
    c2, _ = prod_client(monkeypatch, **RESEND)
    try:
        assert c2.get("/api/v2/auth/options").json()["patient_signup_window"] is False
        assert c2.post("/api/v2/auth/register/start", json={"email": LISTED, "password": GOOD_PW, "accept_terms": True}).status_code == 404
    finally:
        c2.__exit__(None, None, None)


def test_google_sign_up_only_for_a_listed_address(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, _box = prod_client(monkeypatch, **GOOGLE_ON, **_window())
    g = RealGoogleFake()
    c.app.state.google_verifier.transport = g.transport()
    c.app.state.google_oidc.transport = g.transport()
    try:
        r = google(c, g, sub="m14-p-1", email=OTHER, name="Not Listed")
        assert r.status_code == 403 and r.json()["error"] == "registration_closed", r.text
        ok = google(c, g, sub="m14-p-2", email="google.patient@example.com", name="Google Patient")
        assert ok.status_code == 201, ok.text
        with _db(prod_db) as conn:
            rows = conn.execute(
                "SELECT u.is_synthetic, m.role_code FROM mb.users u JOIN mb.memberships m ON m.user_id = u.id WHERE u.email = 'google.patient@example.com'"
            ).fetchall()
            assert rows == [(True, "patient")]
            assert conn.execute("SELECT count(*) FROM mb_auth.google_identities WHERE sub = 'm14-p-1'").fetchone()[0] == 0
    finally:
        c.__exit__(None, None, None)
