"""M15 (owner, 2026-12-24): the invite-only pilot on production, member invitations through the Resend sender,
pilot revoke and test-window cleanup, and AI off for real accounts. Production-shaped app, a fake Resend,
synthetic @example.test addresses only."""

from __future__ import annotations

import re
import time
from datetime import UTC, datetime, timedelta

import pytest

from medbridge.saas import clinical_ai
from medbridge.saas import flags as flags_mod
from medbridge.saas.pilot import NOTICE_VERSION

from .access_support import PLATFORM, make_platform_admin, prod_client, sign_in_and_enrol
from .m10_support import GOOD_PW
from .test_m12_google_prod import CLINIC, GOOGLE_ON, RealGoogleFake, cookie_from, google
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

LISTED = "pilot.family.one@example.test"
LISTED_G = "pilot.google.two@example.test"
DOCTOR_G = "pilot.doctor@example.test"
STAFF = "pilot.staff@example.test"
OTHER = "not.on.the.list@example.test"
RESEND = {
    "SAAS_EMAIL_SENDER": "resend",
    "RESEND_API_KEY": "re_test_only_not_a_key",
    "SAAS_EMAIL_FROM": "MedBridge <no-reply@mail.example.com>",
    "SAAS_APP_BASE_URL": "https://medbridge.rsprsai.com",
}
KEYS = (
    "SAAS_FLAG_INVITE_PILOT",
    "SAAS_PILOT_ALLOWED_EMAILS",
    "SAAS_PILOT_UNTIL",
    "SAAS_FLAG_PATIENT_SIGNUP_TEST",
    "SAAS_ONBOARDING_ALLOWED_EMAILS",
    "SAAS_ONBOARDING_UNTIL",
    "SAAS_FLAG_PROFESSIONAL_ONBOARDING",
    "SAAS_FLAG_REAL_PATIENT_ONBOARDING",
)


def _at(days: float) -> str:
    return (datetime.now(UTC) + timedelta(days=days)).astimezone().isoformat()


def _pilot(**extra) -> dict:
    return {**RESEND, "SAAS_FLAG_INVITE_PILOT": "on", "SAAS_PILOT_ALLOWED_EMAILS": f"{LISTED},{LISTED_G},{DOCTOR_G},{STAFF}", **extra}


def _clear(monkeypatch):
    for k in KEYS:
        monkeypatch.delenv(k, raising=False)


def _code(text: str) -> str:
    return re.search(r"\b(\d{6})\b", text).group(1)


def _bearer(r) -> dict:
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _register(c, box, email: str) -> dict:
    body = {"email": email, "password": GOOD_PW, "display_name": "Pilot Person", "accept_terms": True}
    r = c.post("/api/v2/auth/register/start", json=body)
    assert r.status_code == 202, r.text
    ok = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box.last(email))})
    assert ok.status_code == 201, ok.text
    return _bearer(ok)


def _google_apply(c, g, intent: str, **claims):
    r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, "intent": intent})
    assert r.status_code == 200, r.text
    bind = cookie_from(r, "mb_goidc")
    code, state = g.authorize(r.json()["auth_url"], **claims)
    return c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"})


def _real_doctor(url: str, email: str) -> None:
    """A real (not synthetic) doctor on a real clinic, with a password and no authenticator yet."""
    import uuid

    from medbridge.saas.review import hash_password

    uid = str(uuid.uuid4())
    with _db(url, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")
        conn.execute("INSERT INTO mb.tenants (id, kind, name, slug, is_synthetic) VALUES (%s, 'clinic', 'Pilot test clinic', 'g-test', false) ON CONFLICT DO NOTHING", (CLINIC,))
        conn.execute("INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, %s, 'Doctor (test)', false)", (uid, f"local:{uid}", email))
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'doctor')", (CLINIC, uid))
        conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'staff_reset')", (uid, hash_password(GOOD_PW)))


def test_flag_rules(monkeypatch):
    _clear(monkeypatch)
    assert flags_mod.load("prod").pilot_open is False  # off by default
    for k, v in RESEND.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setenv("SAAS_FLAG_INVITE_PILOT", "on")
    with pytest.raises(flags_mod.FlagError, match="production only"):
        flags_mod.load("test")
    with pytest.raises(flags_mod.FlagError, match="SAAS_PILOT_ALLOWED_EMAILS"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_PILOT_ALLOWED_EMAILS", f"{LISTED}, {STAFF.upper()}")
    f = flags_mod.load("prod")  # no end date needed; no 24-hour limit
    assert f.pilot_open and f.pilot_allows(LISTED.upper()) and f.pilot_allows(STAFF) and not f.pilot_allows(OTHER)
    assert f.patient_signup_allows(LISTED) and not f.patient_signup_allows(OTHER) and f.onboarding_allows(STAFF) and not f.onboarding_allows(OTHER)
    view = f.public_view()
    assert view["invite_pilot"] is True and view["registration"] == "off" and view["patient_onboarding"] is False and view["professional_onboarding"] is True
    assert view["professional_onboarding_until"] is None and LISTED not in str(view) and "example.test" not in str(view)
    monkeypatch.setenv("SAAS_PILOT_UNTIL", _at(60))  # weeks away is fine
    assert flags_mod.load("prod").pilot_until > time.time() + 59 * 86400
    monkeypatch.setenv("SAAS_PILOT_UNTIL", _at(-1))
    f = flags_mod.load("prod")  # a passed end date never stops the API from starting: the pilot is closed
    assert f.invite_pilot and not f.pilot_open and not f.patient_signup_allows(LISTED) and not f.onboarding_allows(STAFF)
    monkeypatch.setenv("SAAS_PILOT_UNTIL", "2027-02-28")
    with pytest.raises(flags_mod.FlagError, match="ISO time with a zone"):
        flags_mod.load("prod")
    monkeypatch.delenv("SAAS_PILOT_UNTIL")
    monkeypatch.setenv("SAAS_FLAG_PATIENT_SIGNUP_TEST", "on")
    with pytest.raises(flags_mod.FlagError, match="replaces"):
        flags_mod.load("prod")
    monkeypatch.delenv("SAAS_FLAG_PATIENT_SIGNUP_TEST")
    monkeypatch.setenv("SAAS_FLAG_REAL_PATIENT_ONBOARDING", "on")
    with pytest.raises(flags_mod.FlagError, match="REAL_PATIENT_ONBOARDING"):
        flags_mod.load("prod")
    monkeypatch.delenv("SAAS_FLAG_REAL_PATIENT_ONBOARDING")
    monkeypatch.setenv("SAAS_EMAIL_SENDER", "none")
    with pytest.raises(flags_mod.FlagError, match="email sender"):
        flags_mod.load("prod")


def test_pilot_is_pinned_off_in_the_production_blueprint():
    from pathlib import Path

    yaml = (Path(__file__).resolve().parents[2] / "render.production.yaml").read_text()
    m = re.search(r"- key: SAAS_FLAG_INVITE_PILOT\n\s+value: \"?off\"?", yaml)
    assert m, "render.production.yaml must pin SAAS_FLAG_INVITE_PILOT off"
    assert re.search(r"- key: SAAS_PILOT_ALLOWED_EMAILS\n\s+sync: false", yaml) and re.search(r"- key: SAAS_PILOT_UNTIL\n\s+sync: false", yaml)


def test_listed_address_gets_a_real_account_others_the_same_answer_and_no_email(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_pilot())
    try:
        assert c.get("/api/v2/auth/options").json()["invite_pilot"] is True
        body = {"password": GOOD_PW, "display_name": "Someone", "accept_terms": True}
        other = c.post("/api/v2/auth/register/start", json={**body, "email": OTHER})
        listed = c.post("/api/v2/auth/register/start", json={**body, "email": LISTED})
        assert other.status_code == listed.status_code == 202
        assert other.json()["message"] == listed.json()["message"] and set(other.json()) == set(listed.json())
        assert not [m for m in box.sent if m["to"] == [OTHER]]  # no code and no email for an address not on the list
        ok = c.post("/api/v2/auth/register/verify", json={"flow_id": listed.json()["flow_id"], "code": _code(box.last(LISTED))})
        assert ok.status_code == 201, ok.text
        with _db(prod_db) as conn:
            assert conn.execute("SELECT u.is_synthetic, m.role_code FROM mb.users u JOIN mb.memberships m ON m.user_id = u.id WHERE u.email = %s", (LISTED,)).fetchall() == [
                (False, "patient")
            ]
            assert conn.execute("SELECT a.kind, a.notice_version FROM mb_auth.pilot_accounts a JOIN mb.users u ON u.id = a.user_id WHERE u.email = %s", (LISTED,)).fetchall() == [
                ("patient", None)
            ]
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email = %s", (OTHER,)).fetchone()[0] == 0
    finally:
        c.__exit__(None, None, None)


def test_the_pilot_notice_comes_first_and_is_recorded_with_its_version(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_pilot())
    try:
        h = _register(c, box, LISTED)
        r = c.get("/api/v2/patient/emergency", headers=h)
        assert r.status_code == 403 and r.json()["error"] == "pilot_notice_required", r.text
        assert c.get("/api/v2/me/pilot", headers=h).json() == {"pilot": True, "notice_required": True, "version": NOTICE_VERSION}
        assert c.post("/api/v2/me/pilot/accept", json={"version": "pilot-old"}, headers=h).status_code == 409
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=h).status_code == 200
        assert c.get("/api/v2/me/pilot", headers=h).json()["notice_required"] is False
        assert c.get("/api/v2/patient/emergency", headers=h).status_code == 200
        with _db(prod_db) as conn:
            row = conn.execute(
                "SELECT a.notice_version, a.accepted_at IS NOT NULL FROM mb_auth.pilot_accounts a JOIN mb.users u ON u.id = a.user_id WHERE u.email = %s", (LISTED,)
            ).fetchone()
            assert row == (NOTICE_VERSION, True)
            assert conn.execute("SELECT details->>'version' FROM mb.audit_log WHERE action = 'pilot.notice_accept'").fetchone()[0] == NOTICE_VERSION
    finally:
        c.__exit__(None, None, None)


def test_ai_is_not_available_to_a_pilot_account_and_nothing_is_sent(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    calls = []

    def never(*a, **k):
        calls.append(a)
        raise AssertionError("no AI provider may be called for a real account")

    monkeypatch.setattr(clinical_ai, "ask", never)
    monkeypatch.setattr(clinical_ai, "draft_note", never)
    c, box = prod_client(monkeypatch, **_pilot())
    try:
        h = _register(c, box, LISTED)
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=h).status_code == 200
        for lang in ("en", "te", "hi"):
            r = c.post("/api/v2/patient/ask", json={"question": "What is diabetes?", "language": lang}, headers=h)
            assert r.status_code == 200, r.text
            out = r.json()
            assert out["kind"] == "pilot_unavailable" and out["ai_used"] is False and out["citations"] == [] and out["answer"]
        assert "pilot" in c.post("/api/v2/patient/ask", json={"question": "What is diabetes?", "language": "en"}, headers=h).json()["answer"]
        # emergency guidance is not AI and still answers
        e = c.post("/api/v2/patient/ask", json={"question": "I have severe chest pain and cannot breathe", "language": "en"}, headers=h).json()
        assert e["kind"] == "emergency"
        with _db(prod_db) as conn:
            uid = conn.execute("SELECT id FROM mb.users WHERE email = %s", (LISTED,)).fetchone()[0]
            assert conn.execute("SELECT count(*) FROM mb.ai_runs WHERE user_id = %s", (uid,)).fetchone()[0] == 0
        # a real doctor account (not synthetic): the reference assistant and the scribe answer "not available"
        _real_doctor(prod_db, "pilot.doctor.direct@example.test")
        dh = {"Authorization": sign_in_and_enrol(c, "pilot.doctor.direct@example.test")["Authorization"], "X-MB-Tenant": CLINIC}
        r = c.post("/api/v2/assistant/ask", json={"question": "What is diabetes?"}, headers=dh)
        assert r.status_code == 403 and r.json()["error"] == "ai_pilot_off" and "pilot" in r.json()["message"], r.text
        for path in ("transcript", "note-draft", "rx-draft"):
            r = c.post(f"/api/v2/encounters/00000000-0000-0000-0000-00000000abcd/{path}", json={"script_id": "x"}, headers=dh)
            assert r.status_code == 403 and r.json()["error"] == "ai_pilot_off", (path, r.text)
        assert calls == []
    finally:
        c.__exit__(None, None, None)


def test_google_patient_and_applicant_only_from_the_list(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, _box = prod_client(monkeypatch, **GOOGLE_ON, **_pilot())
    g = RealGoogleFake()
    c.app.state.google_verifier.transport = g.transport()
    c.app.state.google_oidc.transport = g.transport()
    try:
        r = google(c, g, sub="m15-1", email=OTHER, name="Not Listed")
        assert r.status_code == 403 and r.json()["error"] == "registration_closed", r.text
        r = google(c, g, sub="m15-2", email=LISTED_G, name="Listed Patient")
        assert r.status_code == 201, r.text
        r = _google_apply(c, g, "doctor", sub="m15-3", email=OTHER, name="Not Listed")
        assert r.status_code == 403 and r.json()["error"] == "applications_closed", r.text
        r = _google_apply(c, g, "doctor", sub="m15-4", email=DOCTOR_G, name="Pilot Doctor")
        assert r.status_code == 201, r.text
        with _db(prod_db) as conn:
            rows = dict(conn.execute("SELECT u.email, a.kind FROM mb_auth.pilot_accounts a JOIN mb.users u ON u.id = a.user_id").fetchall())
            assert rows == {LISTED_G: "patient", DOCTOR_G: "applicant"}
            assert conn.execute("SELECT count(*) FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id WHERE u.email = %s", (DOCTOR_G,)).fetchone()[0] == 0
            assert conn.execute("SELECT bool_or(is_synthetic) FROM mb.users WHERE email IN (%s, %s)", (LISTED_G, DOCTOR_G)).fetchone()[0] is False
            assert conn.execute("SELECT count(*) FROM mb_auth.google_identities WHERE sub IN ('m15-1', 'm15-3')").fetchone()[0] == 0
    finally:
        c.__exit__(None, None, None)


def test_the_end_date_closes_sign_up_while_running(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_pilot(SAAS_PILOT_UNTIL=_at(10)))
    try:
        body = {"password": GOOD_PW, "display_name": "Late", "accept_terms": True, "email": LISTED}
        r = c.post("/api/v2/auth/register/start", json=body)
        assert r.status_code == 202
        object.__setattr__(c.app.state.flags, "pilot_until", time.time() - 1)  # the end date passes
        assert c.get("/api/v2/auth/options").json()["invite_pilot"] is False
        late = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box.last(LISTED))})
        assert late.status_code == 404
        assert c.post("/api/v2/auth/register/start", json=body).status_code == 404
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email = %s", (LISTED,)).fetchone()[0] == 0
    finally:
        c.__exit__(None, None, None)


def test_a_platform_admin_revokes_a_pilot_account(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_pilot())
    try:
        _register(c, box, LISTED)
        make_platform_admin(prod_db, "pilot.owner.admin@example.test")
        a = sign_in_and_enrol(c, "pilot.owner.admin@example.test")
        ah = {"Authorization": a["Authorization"]}
        items = c.get("/api/v2/admin/pilot/accounts", headers=ah).json()["items"]
        me = next(i for i in items if i["email"] == LISTED)
        assert me["kind"] == "patient" and me["notice_current"] is False and me["revoked_at"] is None
        r = c.post(f"/api/v2/admin/pilot/accounts/{me['id']}/revoke", json={"reason": "pilot finished"}, headers=ah)
        assert r.status_code == 200, r.text
        assert c.post("/api/v2/auth/password/login", json={"email": LISTED, "password": GOOD_PW}).status_code == 400
        with _db(prod_db) as conn:
            assert conn.execute("SELECT status::text FROM mb.users WHERE email = %s", (LISTED,)).fetchone()[0] == "suspended"
            assert (
                conn.execute("SELECT count(*) FROM mb_auth.sessions s JOIN mb.users u ON u.id = s.user_id WHERE u.email = %s AND s.revoked_at IS NULL", (LISTED,)).fetchone()[0]
                == 0
            )
            assert conn.execute("SELECT details->>'kind' FROM mb.audit_log WHERE action = 'pilot.revoke'").fetchone()[0] == "pilot"
        # not a pilot or test account: refused
        assert c.post("/api/v2/admin/pilot/accounts/00000000-0000-0000-0000-00000000beef/revoke", json={}, headers=ah).status_code == 404
    finally:
        c.__exit__(None, None, None)


def test_a_test_window_patient_is_listed_and_closed_by_the_admin(prod_db, monkeypatch):  # noqa: F811
    """M14 pending item: a patient made in the M14 sign-up test window (a synthetic account on production) is
    closed by a platform admin through the same revoke (cleanup-onboarding-test.sql refuses accounts with records)."""
    _clear(monkeypatch)
    window = {
        **RESEND,
        "SAAS_FLAG_PATIENT_SIGNUP_TEST": "on",
        "SAAS_ONBOARDING_ALLOWED_EMAILS": OTHER,
        "SAAS_ONBOARDING_UNTIL": (datetime.now(UTC) + timedelta(hours=2)).isoformat(),
    }
    c, box = prod_client(monkeypatch, **window)
    try:
        _register(c, box, OTHER)
        make_platform_admin(prod_db, "pilot.owner.admin@example.test")
        ah = {"Authorization": sign_in_and_enrol(c, "pilot.owner.admin@example.test")["Authorization"]}
        items = c.get("/api/v2/admin/pilot/accounts", headers=ah).json()["items"]
        t = next(i for i in items if i["email"] == OTHER)
        assert t["kind"] == "test_window"
        assert c.post(f"/api/v2/admin/pilot/accounts/{t['id']}/revoke", json={"reason": "test over"}, headers=ah).status_code == 200
        with _db(prod_db) as conn:
            assert conn.execute("SELECT status::text FROM mb.users WHERE email = %s", (OTHER,)).fetchone()[0] == "suspended"
            assert conn.execute("SELECT details->>'kind' FROM mb.audit_log WHERE action = 'pilot.revoke'").fetchone()[0] == "test_window"
    finally:
        c.__exit__(None, None, None)


def test_member_invitation_goes_through_resend_and_the_link_works_once_with_registration_off(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_pilot())
    try:
        make_platform_admin(prod_db, "pilot.owner.admin@example.test")
        ah = {"Authorization": sign_in_and_enrol(c, "pilot.owner.admin@example.test")["Authorization"], "X-MB-Tenant": PLATFORM}
        assert c.get("/api/v2/auth/options").json()["registration"] == "off"
        # not on the pilot list: no invitation stays open
        r = c.post("/api/v2/admin/members/invite", json={"email": OTHER, "role": "auditor"}, headers=ah)
        assert r.status_code == 422 and r.json()["error"] == "pilot_not_listed", r.text
        r = c.post("/api/v2/admin/members/invite", json={"email": STAFF, "role": "auditor", "lang": "te"}, headers=ah)
        assert r.status_code == 201 and r.json()["email_sent"] is True, r.text
        mail = next(m for m in reversed(box.sent) if m["to"] == [STAFF])
        assert "MedBridge" in mail["subject"] and "ఆహ్వాన" in mail["text"]  # Telugu, as asked
        token = re.search(r"#/create\?t=([A-Za-z0-9_-]+)", mail["text"]).group(1)
        body = {"email": STAFF, "password": GOOD_PW, "display_name": "Pilot Staff", "accept_terms": True}
        assert c.post("/api/v2/auth/register/start", json=body).status_code == 202  # no invite: the pilot path (listed)
        r = c.post("/api/v2/auth/register/start", json={**body, "invite": token})
        assert r.status_code == 202, r.text
        ok = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box.last(STAFF))})
        assert ok.status_code == 201, ok.text
        sh = _bearer(ok)
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=sh).status_code == 200
        inv = c.get("/api/v2/me/invitations", headers=sh).json()["items"]
        assert [i["role"] for i in inv] == ["auditor"], inv
        # single use: the link cannot start a second sign-up
        again = c.post("/api/v2/auth/register/start", json={**body, "email": STAFF, "invite": token})
        assert again.status_code == 403 and again.json()["error"] == "invite_required"
        with _db(prod_db) as conn:
            assert conn.execute("SELECT a.kind FROM mb_auth.pilot_accounts a JOIN mb.users u ON u.id = a.user_id WHERE u.email = %s", (STAFF,)).fetchone()[0] == "staff"
            assert conn.execute("SELECT count(*) FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id WHERE u.email = %s", (STAFF,)).fetchone()[0] == 0
    finally:
        c.__exit__(None, None, None)


def test_member_invitation_link_without_the_pilot(prod_db, monkeypatch):  # noqa: F811
    """Pilot off: a clinic or platform admin's invitation still emails a single-use link through Resend and the
    invitee can create the account from it (registration stays off; patients still cannot sign up)."""
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **RESEND)
    try:
        make_platform_admin(prod_db, "pilot.owner.admin@example.test")
        ah = {"Authorization": sign_in_and_enrol(c, "pilot.owner.admin@example.test")["Authorization"], "X-MB-Tenant": PLATFORM}
        r = c.post("/api/v2/admin/members/invite", json={"email": STAFF, "role": "auditor"}, headers=ah)
        assert r.status_code == 201, r.text
        token = re.search(r"#/create\?t=([A-Za-z0-9_-]+)", box.last(STAFF)).group(1)
        body = {"email": STAFF, "password": GOOD_PW, "display_name": "Staff", "accept_terms": True}
        assert c.post("/api/v2/auth/register/start", json=body).status_code == 404  # no invite: sign-up is closed
        bad = c.post("/api/v2/auth/register/start", json={**body, "invite": "not-a-real-token-0000000000"})
        assert bad.status_code == 403 and bad.json()["error"] == "invite_required"
        r = c.post("/api/v2/auth/register/start", json={**body, "invite": token})
        assert r.status_code == 202, r.text
        ok = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box.last(STAFF))})
        assert ok.status_code == 201, ok.text
        with _db(prod_db) as conn:
            assert conn.execute("SELECT is_synthetic FROM mb.users WHERE email = %s", (STAFF,)).fetchone()[0] is False
            assert conn.execute("SELECT count(*) FROM mb_auth.pilot_accounts").fetchone()[0] == 0
    finally:
        c.__exit__(None, None, None)
