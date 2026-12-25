"""M16 consolidated UAT fixes (owner UAT on production cdcfc67, 2026-12-24). Production-shaped app, a fake Resend,
synthetic @example.test addresses only.

UAT-03: a doctor or clinic applicant on the invite-only pilot list whose address Google never returns (a Gmail plus
address) applies with email from signin.html?join=doctor. Before M16 that email form made a PATIENT account (the
owner's report: doctor registration opened the Patient workspace). Now it makes an account with no role (an
applicant, exactly as Apply with Google), and the plain patient sign-up is unchanged."""

from __future__ import annotations

from .access_support import prod_client
from .m10_support import GOOD_PW
from .test_m15_pilot import DOCTOR_G, LISTED, OTHER, _clear, _code, _pilot
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401


def _start(c, email: str, intent: str = ""):
    body = {"email": email, "password": GOOD_PW, "display_name": "Pilot Applicant", "accept_terms": True}
    return c.post("/api/v2/auth/register/start", json={**body, **({"intent": intent} if intent else {})})


def test_uat03_email_applicant_gets_no_role_and_patient_signup_is_unchanged(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_pilot())
    try:
        r = _start(c, DOCTOR_G, "doctor")
        assert r.status_code == 202, r.text
        ok = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box.last(DOCTOR_G))})
        assert ok.status_code == 201, ok.text
        me = c.get("/api/v2/me", headers={"Authorization": f"Bearer {ok.json()['access_token']}"})
        assert me.status_code == 200 and me.json()["memberships"] == [], me.text  # never a patient
        # the plain sign-up (no intent) still makes a patient
        p = _start(c, LISTED)
        assert p.status_code == 202
        assert c.post("/api/v2/auth/register/verify", json={"flow_id": p.json()["flow_id"], "code": _code(box.last(LISTED))}).status_code == 201
        with _db(prod_db) as conn:
            rows = dict(conn.execute("SELECT u.email, a.kind FROM mb_auth.pilot_accounts a JOIN mb.users u ON u.id = a.user_id").fetchall())
            assert rows == {DOCTOR_G: "applicant", LISTED: "patient"}
            roles = conn.execute("SELECT u.email, m.role_code FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id WHERE u.email IN (%s, %s)", (DOCTOR_G, LISTED)).fetchall()
            assert roles == [(LISTED, "patient")]
            assert conn.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'register.start' AND details->>'applicant' = 'doctor'").fetchone()[0] == 1
    finally:
        c.__exit__(None, None, None)


def test_uat03_email_applicant_not_on_the_list_gets_the_neutral_answer_and_no_email(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_pilot())
    try:
        other = _start(c, OTHER, "clinic")
        listed = _start(c, DOCTOR_G, "clinic")
        assert other.status_code == listed.status_code == 202
        assert other.json()["message"] == listed.json()["message"]
        assert not [m for m in box.sent if m["to"] == [OTHER]]
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email = %s", (OTHER,)).fetchone()[0] == 0
    finally:
        c.__exit__(None, None, None)


def test_uat03_intent_is_ignored_outside_doctor_and_clinic(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_pilot())
    try:
        r = _start(c, LISTED, "admin")  # not an applicant intent: the ordinary patient sign-up
        assert r.status_code == 202
        assert c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box.last(LISTED))}).status_code == 201
        with _db(prod_db) as conn:
            assert conn.execute("SELECT m.role_code FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id WHERE u.email = %s", (LISTED,)).fetchall() == [("patient",)]
    finally:
        c.__exit__(None, None, None)


# ---------------------------------------------------------------- UAT-02 GET /api/v2/emergency/detect
from .test_m9_client_ip import PROD_ENV, RENDER_LB, make_client, via_rewrite  # noqa: E402,F401


def test_uat02_detect_suggests_only_a_reviewed_country_from_the_edge_header(make_client):  # noqa: F811
    c = make_client(RENDER_LB, **PROD_ENV)
    direct = {"True-Client-IP": "11.20.30.40"}  # Cloudflare in front of the API saw the visitor itself
    assert c.get("/api/v2/emergency/detect", headers={**direct, "CF-IPCountry": "gb"}).json() == {"country": "GB", "source": "edge"}
    assert c.get("/api/v2/emergency/detect", headers={**direct, "CF-IPCountry": "US"}).json()["country"] == "US"
    for raw in ("FR", "XX", "T1", "", "INDIA"):  # not in data/emergency.json, unknown, Tor, none, junk: no guess
        assert c.get("/api/v2/emergency/detect", headers={**direct, "CF-IPCountry": raw}).json() == {"country": None, "source": None}, raw
    assert c.get("/api/v2/emergency/detect", headers=direct).json()["country"] is None


def test_uat02_detect_ignores_the_header_through_the_web_rewrite(make_client):  # noqa: F811
    """Through the static site's /api/* rewrite the edge saw Render's outbound address, so its country is not the
    visitor's: nothing is suggested (the browser falls back to the time zone hint, else asks)."""
    c = make_client(RENDER_LB, **PROD_ENV)
    for layout in (0, 1, 2):
        h = {**via_rewrite("11.20.30.40", "11.20.30.40", layout), "CF-IPCountry": "US"}
        assert c.get("/api/v2/emergency/detect", headers=h).json() == {"country": None, "source": None}
