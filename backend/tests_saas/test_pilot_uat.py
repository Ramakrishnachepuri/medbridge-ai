"""Pilot UAT-10 (owner, 2026-12-28 00:15 CST, production b7e06a5): the first registration with Continue with Google
opened the patient workspace with no emailed code; only the second sign-in asked for one. With
SAAS_FLAG_EMAIL_CODE_SIGNIN on, every new Google account (patient, doctor or clinic applicant) now waits for the emailed
code before any session, the same as every later sign-in (owner rule 2026-12-27 14:25: emailed code for every sign-in;
LIVE-VERIFY-PILOT steps 16 and 17). Email sign-up keeps its own emailed code at creation (no account before it).
With the flag off nothing changes (a new Google account gets its session at once, as on fc95271)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from .m10_support import GOOD_PW
from .test_m12_google_prod import cookie_from
from .test_pilot_email_code import _client, _code, _db
from .test_prod_local_auth import prod_db, prod_template  # noqa: F401


def _google(c, g, sub: str, email: str, intent: str = ""):
    r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, **({"intent": intent} if intent else {})})
    bind = cookie_from(r, "mb_goidc")
    code, state = g.authorize(r.json()["auth_url"], sub=sub, email=email, name="Uat Person")
    return c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"})


def _sessions(url: str, email: str) -> int:
    with _db(url) as conn:
        return conn.execute("SELECT count(*) FROM mb_auth.sessions s JOIN mb.users u ON u.id = s.user_id WHERE u.email = %s", (email,)).fetchone()[0]


def test_first_google_registration_needs_the_emailed_code_before_any_session(prod_db, monkeypatch):  # noqa: F811
    until = (datetime.now(UTC) + timedelta(days=20)).isoformat()
    c, box, g = _client(monkeypatch, SAAS_FLAG_OPEN_PILOT="on", SAAS_PILOT_UNTIL=until)
    try:
        for sub, email, intent in (("uat-p", "uat.gpatient@example.test", ""), ("uat-d", "uat.gdoctor@example.test", "doctor")):
            step = _google(c, g, sub, email, intent)
            assert step.status_code == 200, step.text
            body = step.json()
            assert body["step"] == "verify" and body["methods"] == ["email_code"] and body["reasons"] == ["email_code_signin"], body
            assert "access_token" not in body and "mb_refresh" not in step.headers.get("set-cookie", "")
            assert _sessions(prod_db, email) == 0  # no workspace before the code
            assert c.post("/api/v2/auth/login/email-code", json={"flow_id": body["flow_id"]}).status_code == 200
            v = c.post("/api/v2/auth/login/verify", json={"flow_id": body["flow_id"], "method": "email_code", "code": _code(box, email)})
            assert v.status_code == 200 and v.json()["aal"] == "aal2", v.text
            assert _sessions(prod_db, email) == 1
        # email sign-up: still no account and no session until its own emailed code
        new = "uat.email@example.test"
        r = c.post("/api/v2/auth/register/start", json={"email": new, "password": GOOD_PW, "accept_terms": True})
        assert r.status_code == 202 and "access_token" not in r.json()
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email = %s", (new,)).fetchone()[0] == 0
        assert c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": "000000"}).status_code == 400
        ok = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box, new)})
        assert ok.status_code == 201, ok.text
    finally:
        c.__exit__(None, None, None)


def test_flag_off_keeps_the_old_google_registration(prod_db, monkeypatch):  # noqa: F811
    until = (datetime.now(UTC) + timedelta(days=20)).isoformat()
    c, box, g = _client(monkeypatch, SAAS_FLAG_OPEN_PILOT="on", SAAS_PILOT_UNTIL=until, SAAS_FLAG_EMAIL_CODE_SIGNIN="off")
    try:
        r = _google(c, g, "uat-off", "uat.off@example.test")
        assert r.status_code == 201 and r.json().get("access_token"), r.text
    finally:
        c.__exit__(None, None, None)
