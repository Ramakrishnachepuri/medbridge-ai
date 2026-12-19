"""M10 final, access track (item 3): SAAS_FLAG_REAL_PATIENT_ONBOARDING (default off). While off, no patient or
family account can be created on production by any path (invitation, Google, public or invited registration,
the email-code sign-up, a clinic adding a patient); clinic admin and doctor invitations still work, and the
person sees a clear message. Synthetic data only."""

from __future__ import annotations

import uuid

import pytest
from fastapi.testclient import TestClient

from medbridge.saas import settings
from medbridge.saas.auth import AuthError

from .access_support import ADMIN_EMAIL, PROD_INVITES, code_in, make_platform_admin, prod_client, sign_in_and_enrol
from .conftest import Session, T
from .m10_support import GOOD_PW, captured, m10  # noqa: F401
from .test_prod_local_auth import ORIGIN, _app, _db, prod_db, prod_template  # noqa: F401


def test_prod_patient_invitations_and_patient_accounts_are_closed_staff_invites_work(prod_db, monkeypatch):  # noqa: F811
    make_platform_admin(prod_db)
    c, box = prod_client(monkeypatch, **PROD_INVITES)
    try:
        h = {"Authorization": sign_in_and_enrol(c, ADMIN_EMAIL)["Authorization"]}
        assert c.get("/api/v2/auth/options").json()["patient_onboarding"] is False
        # a patient (or family) invitation is refused, and audited
        r = c.post("/api/v2/admin/registration-invites", json={"email": "patient.one@example.com", "kind": "patient"}, headers=h)
        assert r.status_code == 403 and r.json()["error"] == "patient_onboarding_closed"
        r = c.post("/api/v2/admin/registration-invites", json={"email": "patient.one@example.com"}, headers=h)  # the default kind
        assert r.status_code == 403 and r.json()["error"] == "patient_onboarding_closed"
        assert not [m for m in box.sent if m["to"] == ["patient.one@example.com"]]
        # registration without an invitation: invitation needed
        r = c.post("/api/v2/auth/register/start", json={"email": "walk.in@example.com", "password": GOOD_PW, "accept_terms": True})
        assert r.status_code == 403 and r.json()["error"] == "invite_required"
        # a staff invitation works: the account is made with NO patient role
        r = c.post("/api/v2/admin/registration-invites", json={"email": "doctor.one@example.com", "kind": "staff"}, headers=h)
        assert r.status_code == 201 and r.json()["kind"] == "staff", r.text
        # CI #212: the link opens the clinic staff page (admin.html), never the site root (the frozen v1.1.1 app)
        text = box.last("doctor.one@example.com")
        assert f"{ORIGIN}/admin.html#/create?t=" in text and f"{ORIGIN}/#/create" not in text, text
        token = text.split("t=", 1)[1].split()[0]
        start = c.post("/api/v2/auth/register/start", json={"email": "doctor.one@example.com", "password": GOOD_PW, "accept_terms": True, "invite": token})
        assert start.status_code == 202, start.text
        v = c.post("/api/v2/auth/register/verify", json={"flow_id": start.json()["flow_id"], "code": code_in(box.last("doctor.one@example.com"))})
        assert v.status_code == 201, v.text
        dh = {"Authorization": f"Bearer {v.json()['access_token']}"}
        assert c.get("/api/v2/me", headers=dh).json()["memberships"] == []
        assert c.get("/api/v2/me/invitations", headers=dh).json() == {"items": []}  # an account with no role can see invitations
        # no clinic or staff route can make a patient: a staff account cannot create a patient profile
        r = c.post("/api/v2/patient/profiles", json={"name": "Clinic added", "kind": "self"}, headers=dh)
        assert r.status_code == 403
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.memberships WHERE role_code IN ('patient','family_member')").fetchone()[0] == 0
            assert conn.execute("SELECT count(*) FROM mb.patients").fetchone()[0] == 0
            kinds = [r[0] for r in conn.execute("SELECT details->>'kind' FROM mb.audit_log WHERE action = 'registration.invite' ORDER BY occurred_at").fetchall()]
            assert kinds == ["patient", "patient", "staff"]
    finally:
        c.__exit__(None, None, None)


def test_prod_public_registration_and_google_cannot_create_patient_accounts(prod_db, monkeypatch):  # noqa: F811
    env = {**PROD_INVITES, "SAAS_FLAG_PUBLIC_REGISTRATION": "public", "SAAS_FLAG_GOOGLE_SIGNIN": "on", "SAAS_GOOGLE_CLIENT_ID": "1234567890-test.apps.googleusercontent.com"}
    c, box = prod_client(monkeypatch, **env)
    try:
        r = c.post("/api/v2/auth/register/start", json={"email": "walk.in@example.com", "password": GOOD_PW, "accept_terms": True})
        assert r.status_code == 403 and r.json()["error"] == "patient_onboarding_closed"
        assert "not open for new patient or family accounts" in r.json()["message"] and not box.sent
        # Continue with Google for a new address (the token check itself is tested in test_m10_google*)
        n = c.post("/api/v2/auth/google/nonce", headers={"Origin": ORIGIN})
        assert n.status_code == 200, n.text
        claims = {"sub": "g-" + uuid.uuid4().hex, "email": "new.person@example.com", "name": "New person", "nonce": n.json()["nonce"], "email_verified": True}
        c.app.state.google_verifier.verify = lambda _cred: claims
        g = c.post("/api/v2/auth/google/signin", json={"credential": "x", "accept_terms": True}, headers={"Origin": ORIGIN, "Cookie": f"mb_gbind={n.cookies.get('mb_gbind')}"})
        assert g.status_code == 403 and g.json()["error"] == "patient_onboarding_closed", g.text
    finally:
        c.__exit__(None, None, None)
    with _db(prod_db) as conn:
        assert conn.execute("SELECT count(*) FROM mb.users").fetchone()[0] == 0
        assert conn.execute("SELECT count(*) FROM mb.audit_log WHERE outcome = 'denied' AND details->>'reason' = 'patient_onboarding_closed'").fetchone()[0] == 2


def test_prod_email_code_signup_never_creates_an_account(prod_db):  # noqa: F811
    """Defence in depth behind the closed /auth/otp routes: the provider itself refuses to make an account."""
    from medbridge.saas.auth import LocalDevAuthProvider

    with TestClient(_app()):
        p = object.__new__(LocalDevAuthProvider)  # its sign-up step only; production never builds it without prod_guard
        p.s = settings.get_saas_settings()
        with pytest.raises(AuthError, match="registration_closed"):
            p._find_or_create_user("someone@example.com")
    with _db(prod_db) as conn:
        assert conn.execute("SELECT count(*) FROM mb.users").fetchone()[0] == 0


def test_prod_real_patient_onboarding_on_reopens_patient_invitations(prod_db, monkeypatch):  # noqa: F811
    make_platform_admin(prod_db)
    c, box = prod_client(monkeypatch, **PROD_INVITES, SAAS_FLAG_REAL_PATIENT_ONBOARDING="on")
    try:
        h = {"Authorization": sign_in_and_enrol(c, ADMIN_EMAIL)["Authorization"]}
        assert c.get("/api/v2/auth/options").json()["patient_onboarding"] is True
        assert c.post("/api/v2/admin/registration-invites", json={"email": "patient.two@example.com", "kind": "patient"}, headers=h).status_code == 201
    finally:
        c.__exit__(None, None, None)


def test_a_staff_account_has_no_role_until_it_accepts_the_clinics_invitation(m10, owner):  # noqa: F811
    c = m10(SAAS_FLAG_PUBLIC_REGISTRATION="invite", SAAS_EMAIL_SENDER="capture", SAAS_APP_BASE_URL="https://app.example.test")
    pa = Session(c, "padmin1").mfa()
    email = f"staff.{uuid.uuid4().hex[:8]}@example.test"
    assert pa.post("/api/v2/admin/registration-invites", {"email": email, "kind": "nurse"}).status_code == 422
    assert pa.post("/api/v2/admin/registration-invites", {"email": email, "kind": "staff"}).status_code == 201
    link = captured(c, email)["params"]["link"]
    assert link.startswith("https://app.example.test/admin.html#/create?t="), link  # CI #212: a SaaS page, not the root
    token = link.split("t=", 1)[1]
    start = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW, "invite": token}).json()
    v = c.post("/api/v2/auth/register/verify", json={"flow_id": start["flow_id"], "code": captured(c, email)["params"]["code"]})
    assert v.status_code == 201, v.text
    uid = owner.execute("SELECT id::text FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    assert owner.execute("SELECT count(*) FROM mb.memberships WHERE user_id = %s", (uid,)).fetchone()[0] == 0
    assert owner.execute("SELECT details->>'kind' FROM mb.audit_log WHERE action = 'user.register' AND actor_user_id = %s", (uid,)).fetchone()[0] == "staff"
    staff = {"Authorization": f"Bearer {v.json()['access_token']}"}
    # the clinic admin invites the new account as a doctor; it sees and accepts the invitation with no role yet
    cadmin = Session(c, "clinicadmin", T["clinic"]).mfa()
    inv = cadmin.post("/api/v2/admin/members/invite", {"email": email, "role": "doctor"}, headers=cadmin.h(T["clinic"]))
    assert inv.status_code == 201, inv.text
    items = c.get("/api/v2/me/invitations", headers=staff).json()["items"]
    assert [i["role"] for i in items] == ["doctor"]
    assert c.post(f"/api/v2/me/invitations/{items[0]['id']}/accept", headers=staff).status_code == 200
    assert owner.execute("SELECT role_code, tenant_id::text FROM mb.memberships WHERE user_id = %s", (uid,)).fetchall() == [("doctor", T["clinic"])]
    # a staff account with no role reaches nothing else
    other = f"other.{uuid.uuid4().hex[:8]}@example.test"
    assert pa.post("/api/v2/admin/registration-invites", {"email": other, "kind": "staff"}).status_code == 201
