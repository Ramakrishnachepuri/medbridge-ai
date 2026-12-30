"""M14: `bootstrap add-platform-admin`, the owner-terminal way to add the SECOND production platform admin:
only while exactly one platform admin exists, typed confirmation, single-use 24-hour setup link (hash only),
emailed through the Resend sender when it is set up and printed once, audited, and the new admin must add an
authenticator before anything else. Synthetic data only (example.com addresses never receive mail here)."""

from __future__ import annotations

import json

import pytest
from fastapi.testclient import TestClient

from medbridge.saas import bootstrap

from .access_support import sign_in_and_enrol
from .m10_support import GOOD_PW, captured, m10  # noqa: F401
from .test_prod_local_auth import ORIGIN, _app, _db, prod_db, prod_template  # noqa: F401

OWNER = "owner.add@example.com"
SECOND = "second.admin@example.com"


def _owner(url: str) -> None:
    bootstrap.create_owner(url, OWNER, "Owner (synthetic test)", ORIGIN)


def _fake_send(sent: list):
    def send(conn, email, link, lang):
        sent.append((email, link, lang))
        return "sent"

    return send


def test_second_admin_gets_setup_link_signs_in_and_must_add_authenticator(prod_db):  # noqa: F811
    _owner(prod_db)
    sent: list = []
    link, outcome = bootstrap.add_platform_admin(prod_db, SECOND, "Second admin (synthetic)", ORIGIN, "te", send=_fake_send(sent))
    assert outcome == "sent" and sent == [(SECOND, link, "te")]
    assert link.startswith(f"{ORIGIN}/admin.html#/setup?t=")
    token = link.split("t=", 1)[1]
    with TestClient(_app()) as c:
        r = c.post("/api/v2/auth/password/login", json={"email": SECOND, "password": GOOD_PW})
        assert r.status_code == 400  # no password before the setup link
        assert c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": GOOD_PW}).status_code == 200
        again = c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": GOOD_PW + "2"})
        assert again.status_code == 400 and again.json()["error"] == "link_invalid"  # single use
        h = sign_in_and_enrol(c, SECOND)  # asserts enrol_required before anything else
        me = c.get("/api/v2/me", headers={"Authorization": h["Authorization"]}).json()
        assert me["aal"] == "aal2" and [m.get("role", m.get("role_code")) for m in me["memberships"]] == ["platform_admin"]
    assert bootstrap.status(prod_db) == {"platform_tenant": True, "platform_admins": 2, "protected_admins": 0}  # P4.2 (0058): status also counts protected admins
    with _db(prod_db) as conn:
        uid, synth, lang = conn.execute("SELECT id, is_synthetic, language::text FROM mb.users WHERE email = %s", (SECOND,)).fetchone()
        assert synth is False and lang == "te"
        d = conn.execute("SELECT details FROM mb.audit_log WHERE action = 'platform.add_admin' AND entity_id = %s", (str(uid),)).fetchone()[0]
        assert d["email_domain"] == "example.com" and d["emailed"] is True and token not in json.dumps(d) and SECOND not in json.dumps(d)
        stored = conn.execute("SELECT link_hash, expires_at - created_at FROM mb_auth.email_tokens WHERE user_id = %s", (uid,)).fetchone()
        assert token.encode() not in bytes(stored[0]) and stored[1].total_seconds() == 24 * 3600


def test_add_platform_admin_refuses_without_exactly_one_admin_and_bad_input(prod_db):  # noqa: F811
    sent: list = []
    with pytest.raises(bootstrap.BootstrapError, match="exactly one"):
        bootstrap.add_platform_admin(prod_db, SECOND, "Second", ORIGIN, send=_fake_send(sent))  # no admin yet
    _owner(prod_db)
    with pytest.raises(bootstrap.BootstrapError, match="synthetic"):
        bootstrap.add_platform_admin(prod_db, "x@example.test", "X", ORIGIN, send=_fake_send(sent))
    with pytest.raises(bootstrap.BootstrapError, match="already has an account"):
        bootstrap.add_platform_admin(prod_db, OWNER, "Owner", ORIGIN, send=_fake_send(sent))
    with pytest.raises(bootstrap.BootstrapError, match="base-url"):
        bootstrap.add_platform_admin(prod_db, SECOND, "Second", "http://127.0.0.1:4780", send=_fake_send(sent))
    with pytest.raises(bootstrap.BootstrapError, match="--lang"):
        bootstrap.add_platform_admin(prod_db, SECOND, "Second", ORIGIN, "fr", send=_fake_send(sent))
    bootstrap.add_platform_admin(prod_db, SECOND, "Second", ORIGIN, send=_fake_send(sent))
    with pytest.raises(bootstrap.BootstrapError, match="exactly one"):
        bootstrap.add_platform_admin(prod_db, "third.admin@example.com", "Third", ORIGIN, send=_fake_send(sent))  # a third is refused
    assert len(sent) == 1


def test_setup_email_not_sent_when_resend_is_off_and_link_still_returned(prod_db, monkeypatch):  # noqa: F811
    monkeypatch.setenv("SAAS_EMAIL_SENDER", "none")
    _owner(prod_db)
    link, outcome = bootstrap.add_platform_admin(prod_db, SECOND, "Second", ORIGIN)
    assert outcome == "email_off" and "#/setup?t=" in link
    with _db(prod_db) as conn:
        assert conn.execute("SELECT details->>'emailed' FROM mb.audit_log WHERE action = 'platform.add_admin'").fetchone()[0] == "false"


def test_cli_needs_the_typed_confirmation(prod_db, monkeypatch, capsys):  # noqa: F811
    _owner(prod_db)
    monkeypatch.setattr(bootstrap.prod_guard, "require_database_role", lambda url: None)
    rc = bootstrap.main(["add-platform-admin", "--email", SECOND, "--name", "Second", "--base-url", ORIGIN, "--confirm", "yes"])
    assert rc == 2 and "add a second platform admin" in capsys.readouterr().err
    assert bootstrap.status(prod_db)["platform_admins"] == 1


def test_setup_template_in_three_languages_names_no_code():
    from medbridge.saas import mailer

    for t in ("platform_admin_setup", "platform_admin_setup_te", "platform_admin_setup_hi"):
        subject, text = mailer.render(t, {"link": f"{ORIGIN}/admin.html#/setup?t=abc", "hours": 24})
        assert "MedBridge" in subject and f"{ORIGIN}/admin.html#/setup?t=abc" in text and "24" in text
        assert "\u2014" not in text and "\u2013" not in text
