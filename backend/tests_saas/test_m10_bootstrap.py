"""M10 final, access track (item 2): the owner-run production bootstrap of the first platform admin: a one-time
setup link printed once to the owner's terminal, audited, refused once a platform admin exists; then the
setup link sets the password and the owner signs in and adds an authenticator app. Synthetic data only."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from medbridge.saas import bootstrap, settings

from .access_support import sign_in_and_enrol
from .m10_support import GOOD_PW, captured, m10  # noqa: F401
from .test_prod_local_auth import ORIGIN, _app, _db, prod_db, prod_template  # noqa: F401

CONFIRM = bootstrap.CONFIRM
OWNER_EMAIL = "owner.access@example.com"


def _bootstrap(url: str, email: str = OWNER_EMAIL) -> str:
    link = bootstrap.create_owner(url, email, "Owner (synthetic test)", ORIGIN)
    assert link.startswith(f"{ORIGIN}/admin.html#/setup?t=")
    return link.split("t=", 1)[1]


def test_prod_bootstrap_setup_link_then_sign_in_and_authenticator(prod_db):  # noqa: F811
    token = _bootstrap(prod_db)
    with TestClient(_app()) as c:
        r = c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": GOOD_PW})
        assert r.status_code == 200, r.text
        h = sign_in_and_enrol(c, OWNER_EMAIL)
        me = c.get("/api/v2/me", headers={"Authorization": h["Authorization"]}).json()
        assert me["aal"] == "aal2" and [m.get("role", m.get("role_code")) for m in me["memberships"]] == ["platform_admin"]


def test_prod_bootstrap_is_one_time_audited_and_refuses_bad_input(prod_db):  # noqa: F811
    with pytest.raises(bootstrap.BootstrapError, match="synthetic"):
        bootstrap.create_owner(prod_db, "someone@example.test", "X", ORIGIN)
    with pytest.raises(bootstrap.BootstrapError, match="base-url"):
        bootstrap.create_owner(prod_db, OWNER_EMAIL, "X", "http://127.0.0.1:4780")
    token = _bootstrap(prod_db)
    with pytest.raises(bootstrap.BootstrapError, match="already exists"):
        bootstrap.create_owner(prod_db, "second.owner@example.com", "Second", ORIGIN)
    assert bootstrap.status(prod_db) == {"platform_tenant": True, "platform_admins": 1}
    with _db(prod_db) as conn:
        u = conn.execute("SELECT id, is_synthetic, mfa_enrolled FROM mb.users WHERE email = %s", (OWNER_EMAIL,)).fetchone()
        assert u[1] is False and u[2] is False
        assert conn.execute("SELECT count(*) FROM mb_auth.passwords WHERE user_id = %s", (u[0],)).fetchone()[0] == 0  # no password until the link
        a = conn.execute("SELECT details FROM mb.audit_log WHERE action = 'platform.bootstrap_owner' AND entity_id = %s", (str(u[0]),)).fetchone()[0]
        assert a["email_domain"] == "example.com" and token not in json.dumps(a)
        stored = conn.execute("SELECT link_hash, expires_at - created_at FROM mb_auth.email_tokens WHERE user_id = %s", (u[0],)).fetchone()
        assert token.encode() not in bytes(stored[0]) and stored[1].total_seconds() == 24 * 3600
    with TestClient(_app()) as c:
        assert c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": "short"}).status_code == 422
        assert c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": GOOD_PW}).status_code == 200
        again = c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": GOOD_PW + "2"})
        assert again.status_code == 400 and again.json()["error"] == "link_invalid"  # single use


def test_prod_bootstrap_cli_prints_the_link_once_and_refuses_without_confirm(prod_db, capsys):  # noqa: F811
    assert bootstrap.main(["create-owner", "--email", OWNER_EMAIL, "--name", "Owner", "--base-url", ORIGIN]) == 2
    assert bootstrap.main(["create-owner", "--email", OWNER_EMAIL, "--name", "Owner", "--base-url", ORIGIN, "--confirm", CONFIRM]) == 0
    out = capsys.readouterr().out
    assert out.count("/admin.html#/setup?t=") == 1
    assert bootstrap.main(["create-owner", "--email", "b@example.com", "--name", "B", "--base-url", ORIGIN, "--confirm", CONFIRM]) == 3
    assert "already exists" in capsys.readouterr().err
    assert bootstrap.main(["status"]) == 0 and json.loads(capsys.readouterr().out)["platform_admins"] == 1


def test_bootstrap_is_production_only(db_url, monkeypatch, capsys):
    monkeypatch.setenv("SAAS_ENV", "test")
    settings.get_saas_settings.cache_clear()
    try:
        assert bootstrap.main(["status"]) == 2
    finally:
        settings.get_saas_settings.cache_clear()
