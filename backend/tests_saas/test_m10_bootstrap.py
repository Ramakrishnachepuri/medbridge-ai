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
    assert bootstrap.status(prod_db) == {"platform_tenant": True, "platform_admins": 1, "protected_admins": 0}  # P4.2 (0058): status also counts protected admins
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


def test_prod_bootstrap_new_setup_link_only_before_the_owner_used_one(prod_db, capsys):  # noqa: F811
    with pytest.raises(bootstrap.BootstrapError, match="not the only"):
        bootstrap.new_setup_link(prod_db, OWNER_EMAIL, ORIGIN)  # nothing bootstrapped yet
    first = _bootstrap(prod_db)
    with pytest.raises(bootstrap.BootstrapError, match="not the only"):
        bootstrap.new_setup_link(prod_db, "someone.else@example.com", ORIGIN)
    with pytest.raises(bootstrap.BootstrapError, match="base-url"):
        bootstrap.new_setup_link(prod_db, OWNER_EMAIL, "http://127.0.0.1:4780")
    # the first link expired unused: a new one works once, and the old one no longer works
    with _db(prod_db) as conn:
        conn.execute("UPDATE mb_auth.email_tokens SET created_at = now() - interval '25 hours', expires_at = now() - interval '1 hour' WHERE purpose = 'staff_reset'")
        conn.commit()
    assert bootstrap.main(["new-setup-link", "--email", OWNER_EMAIL, "--base-url", ORIGIN]) == 2  # needs --confirm
    assert bootstrap.main(["new-setup-link", "--email", OWNER_EMAIL, "--base-url", ORIGIN, "--confirm", CONFIRM]) == 0
    out = capsys.readouterr().out
    assert out.count("/admin.html#/setup?t=") == 1
    second = out.split("t=", 1)[1].split()[0]
    with TestClient(_app()) as c:
        assert c.post("/api/v2/auth/staff-reset/complete", json={"token": first, "new_password": GOOD_PW}).status_code == 400
        assert c.post("/api/v2/auth/staff-reset/complete", json={"token": second, "new_password": GOOD_PW}).status_code == 200
    with _db(prod_db) as conn:
        acts = [a for (a,) in conn.execute("SELECT action FROM mb.audit_log WHERE action LIKE 'platform.bootstrap%' ORDER BY id").fetchall()]
        assert acts == ["platform.bootstrap_owner", "platform.bootstrap_link"]
    # once the owner set a password, no further setup link
    with pytest.raises(bootstrap.BootstrapError, match="already set up"):
        bootstrap.new_setup_link(prod_db, OWNER_EMAIL, ORIGIN)
    assert bootstrap.status(prod_db)["platform_admins"] == 1


# ---------------------------------------------------------------- M14 break-glass for a platform admin
def test_prod_break_glass_recovers_a_platform_admin_who_must_add_an_authenticator_again(prod_db, capsys):  # noqa: F811
    token = _bootstrap(prod_db)
    with TestClient(_app()) as c:
        assert c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": GOOD_PW}).status_code == 200
        h = sign_in_and_enrol(c, OWNER_EMAIL)  # the owner is signed in with password + authenticator
        assert c.get("/api/v2/me", headers={"Authorization": h["Authorization"]}).status_code == 200
    reason = "lost phone and password, checked in person"
    with pytest.raises(bootstrap.BootstrapError, match="not an active platform admin"):
        bootstrap.recover_platform_admin(prod_db, "someone.else@example.com", ORIGIN, reason)
    with pytest.raises(bootstrap.BootstrapError, match="reason"):
        bootstrap.recover_platform_admin(prod_db, OWNER_EMAIL, ORIGIN, "short")
    with pytest.raises(bootstrap.BootstrapError, match="base-url"):
        bootstrap.recover_platform_admin(prod_db, OWNER_EMAIL, "http://127.0.0.1:4780", reason)
    args = ["recover-platform-admin", "--email", OWNER_EMAIL, "--base-url", ORIGIN, "--reason", reason]
    assert bootstrap.main(args) == 2  # needs its own --confirm
    assert bootstrap.main([*args, "--confirm", CONFIRM]) == 2  # the bootstrap phrase is not enough
    assert bootstrap.main([*args, "--confirm", bootstrap.CONFIRM_RECOVER]) == 0
    out = capsys.readouterr().out
    assert out.count("/admin.html#/setup?t=") == 1
    link = out.split("t=", 1)[1].split()[0]
    with _db(prod_db) as conn:
        uid = conn.execute("SELECT id FROM mb.users WHERE email = %s", (OWNER_EMAIL,)).fetchone()[0]
        for q in (
            "SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = %s",
            "SELECT count(*) FROM mb_auth.passwords WHERE user_id = %s",
            "SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL",
        ):
            assert conn.execute(q, (uid,)).fetchone()[0] == 0, q
        a = conn.execute("SELECT details FROM mb.audit_log WHERE action = 'platform.break_glass_reset' AND entity_id = %s", (str(uid),)).fetchone()[0]
        assert a["reason_len"] == len(reason) and a["other_platform_admins"] == 0
        assert reason not in json.dumps(a) and link not in json.dumps(a) and OWNER_EMAIL not in json.dumps(a)
    with TestClient(_app()) as c:
        assert c.get("/api/v2/me", headers={"Authorization": h["Authorization"]}).status_code == 401  # old session ended
        assert c.post("/api/v2/auth/password/login", json={"email": OWNER_EMAIL, "password": GOOD_PW}).status_code == 400  # old password gone
        assert c.post("/api/v2/auth/staff-reset/complete", json={"token": link, "new_password": GOOD_PW}).status_code == 200
        assert c.post("/api/v2/auth/staff-reset/complete", json={"token": link, "new_password": GOOD_PW}).status_code == 400  # once
        sign_in_and_enrol(c, OWNER_EMAIL)  # asserts aal1 + enrol_required first: the second step is never skipped
