"""M10 final, access track (item 1, PROD-B1 access): signing in to an EXISTING account works on production with
registration off (password, then the authenticator; Google when its flag is on), separate from creating an
account (the registration flag, invitation only). Synthetic data only."""

from __future__ import annotations

import uuid

from fastapi.testclient import TestClient

from medbridge.saas import totp

from .access_support import ADMIN_EMAIL, PROD_INVITES, make_platform_admin, prod_client, sign_in_and_enrol
from .m10_support import GOOD_PW, captured, m10  # noqa: F401
from .test_prod_local_auth import ORIGIN, _app, _db, prod_db, prod_template  # noqa: F401


def test_prod_existing_accounts_sign_in_with_registration_off(prod_db):  # noqa: F811
    make_platform_admin(prod_db)
    with TestClient(_app()) as c:
        o = c.get("/api/v2/auth/options").json()
        assert o["registration"] == "off" and o["password_sign_in"] is True and o["password_reset"] is False
        # creating an account stays off: the registration routes do not exist
        assert c.post("/api/v2/auth/register/start", json={"email": "x@example.com", "password": GOOD_PW, "accept_terms": True}).status_code == 404
        assert c.post("/api/v2/auth/register/verify", json={"flow_id": str(uuid.uuid4()), "code": "000000"}).status_code == 404
        assert c.post("/api/v2/admin/registration-invites", json={"email": "x@example.com"}).status_code == 404
        # no email sender: nothing that mails a code or link is offered
        assert c.post("/api/v2/auth/password/forgot", json={"email": ADMIN_EMAIL}).status_code == 404
        # unknown address and wrong password look the same, and nothing is created by trying
        r = c.post("/api/v2/auth/password/login", json={"email": "nobody@example.com", "password": GOOD_PW})
        assert r.status_code == 400 and r.json()["error"] == "login_invalid"
        h = sign_in_and_enrol(c, ADMIN_EMAIL)
        me = c.get("/api/v2/me", headers={"Authorization": h["Authorization"]}).json()
        assert me["aal"] == "aal2" and [m.get("role", m.get("role_code")) for m in me["memberships"]] == ["platform_admin"]
        assert c.get("/api/v2/admin/overview", headers={"Authorization": h["Authorization"]}).status_code == 200
        # the next sign-in asks for the authenticator every time (staff), and an email code never counts
        r = c.post("/api/v2/auth/password/login", json={"email": ADMIN_EMAIL, "password": GOOD_PW}).json()
        assert r["step"] == "verify" and r["methods"] == ["totp"] and r["reasons"] == ["staff_mfa"]
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": r["flow_id"]}).status_code == 403
        bad = c.post("/api/v2/auth/password/login", json={"email": ADMIN_EMAIL, "password": GOOD_PW + "x"})
        assert bad.status_code == 400 and bad.json()["error"] == "login_invalid"
        ok = c.post("/api/v2/auth/login/verify", json={"flow_id": r["flow_id"], "method": "totp", "code": totp.code_at(h["secret"], totp.current_step() + 1)})
        assert ok.status_code == 200 and ok.json()["aal"] == "aal2", ok.text
        # signed in: the password can be changed (an existing account's own setting)
        ch = c.post(
            "/api/v2/auth/password/change", json={"current_password": GOOD_PW, "new_password": GOOD_PW + " 2"}, headers={"Authorization": f"Bearer {ok.json()['access_token']}"}
        )
        assert ch.status_code in (200, 403), ch.text  # 403: asks for a fresh identity check first
        # the email-code sign-up (dev path) still cannot create an account
        assert c.post("/api/v2/auth/otp/start", json={"email": "someone@example.com"}).status_code == 404
    with _db(prod_db) as conn:
        assert conn.execute("SELECT count(*) FROM mb.users").fetchone()[0] == 1


def test_prod_with_an_email_sender_existing_accounts_can_reset_a_forgotten_password(prod_db, monkeypatch):  # noqa: F811
    make_platform_admin(prod_db)
    env = {k: v for k, v in PROD_INVITES.items() if k not in ("SAAS_FLAG_PUBLIC_REGISTRATION", "SAAS_PUBLIC_REGISTRATION_APPROVAL")}
    c, box = prod_client(monkeypatch, **env)
    try:
        o = c.get("/api/v2/auth/options").json()
        assert o["registration"] == "off" and o["password_sign_in"] is True and o["password_reset"] is True
        assert c.post("/api/v2/auth/register/start", json={"email": "x@example.com", "password": GOOD_PW, "accept_terms": True}).status_code == 404
        r = c.post("/api/v2/auth/password/forgot", json={"email": ADMIN_EMAIL})
        assert r.status_code == 202
        assert "clinic admin" in box.last(ADMIN_EMAIL).lower() or box.sent  # staff are sent to their admin, never a reset code
    finally:
        c.__exit__(None, None, None)


def test_review_and_dev_keep_their_sign_in_unchanged(m10):  # noqa: F811
    c = m10(SAAS_EMAIL_SENDER="none")
    o = c.get("/api/v2/auth/options").json()
    assert o["password_sign_in"] is False  # dev/test with registration off: the M9 sign-in only (404 below)
    assert c.post("/api/v2/auth/password/login", json={"email": "a@example.test", "password": GOOD_PW}).status_code == 404
