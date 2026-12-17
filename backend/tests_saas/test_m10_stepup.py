"""M10 Phase 3 step-up (FR-19): export, consent changes (give, withdraw, family sharing, a doctor's access),
email change and factor changes need a fresh identity check, enforced in the existing endpoints. Deletion
keeps its stricter M9 check. A password-only sign-in does not count as fresh. Synthetic data only."""

from __future__ import annotations

import time

from medbridge.saas import stepup, totp
from medbridge.saas.auth import Principal

from .conftest import EMAIL, P, Session
from .m10_support import Tokens, captured, m10, password_login, register, stale  # noqa: F401

LINK_MEENA_ASHA = "31000000-0000-0000-0000-000000000001"


def test_fresh_rule_unit():
    now = time.time()
    w = 300
    assert stepup.is_fresh(Principal("u", "s", "aal1", None, "", auth_at=now - 10, auth_method="email_code"), w, now)
    assert stepup.is_fresh(Principal("u", "s", "aal1", None, "", auth_at=now - 10, auth_method="password+email_code"), w, now)
    assert stepup.is_fresh(Principal("u", "s", "aal2", None, "", auth_at=now - 10, auth_method="passkey"), w, now)
    assert not stepup.is_fresh(Principal("u", "s", "aal1", None, "", auth_at=now - 10, auth_method="password"), w, now)
    assert not stepup.is_fresh(Principal("u", "s", "aal1", None, "", auth_at=now - 10, auth_method="google"), w, now)
    assert not stepup.is_fresh(Principal("u", "s", "aal1", None, "", auth_at=now - 400, auth_method="email_code"), w, now)
    assert stepup.is_fresh(Principal("u", "s", "aal1", None, "", reauth_at=now - 5, auth_at=now - 900, auth_method="password"), w, now)
    assert stepup.is_fresh(Principal("u", "s", "aal2", now - 5, ""), w, now)


def test_consent_changes_need_a_fresh_check_in_the_existing_endpoints(m10, owner):  # noqa: F811
    c = m10()
    asha = Session(c, "asha")
    stale(owner, EMAIL["asha"])
    grant = owner.execute("SELECT id::text FROM mb.access_grants WHERE patient_id = %s AND status = 'active' LIMIT 1", (P["asha"],)).fetchone()
    cons = owner.execute("SELECT id::text FROM mb.consents WHERE patient_id = %s AND withdrawn_at IS NULL LIMIT 1", (P["asha"],)).fetchone()
    calls = [
        ("POST", f"/api/v2/patient/{P['asha']}/consents", {"purpose": "health_record_storage", "language": "en"}),
        ("POST", f"/api/v2/patient/consents/{cons[0]}/withdraw", None),
        ("POST", f"/api/v2/patient/{P['asha']}/family/invite", {"email": EMAIL["ravi"], "relationship": "brother", "scopes": ["view_summary"]}),
        ("POST", f"/api/v2/patient/family/{LINK_MEENA_ASHA}/scopes", {"scopes": ["view_summary"]}),
        ("POST", f"/api/v2/patient/family/{LINK_MEENA_ASHA}/revoke", None),
        ("POST", f"/api/v2/consents/{cons[0]}/withdraw", None),
        ("POST", "/api/v2/consents", {"patient_id": P["asha"], "purpose": "health_record_storage"}),
        ("POST", f"/api/v2/family-links/{LINK_MEENA_ASHA}/revoke", None),
        ("GET", f"/api/v2/patients/{P['asha']}/fhir", None),
    ]
    if grant:
        calls += [("POST", f"/api/v2/patient/grants/{grant[0]}/revoke", None), ("POST", f"/api/v2/grants/{grant[0]}/revoke", None)]
    for method, path, body in calls:
        r = c.request(method, path, json=body, headers=asha.h())
        assert r.status_code == 403 and r.json()["error"] == "step_up_required", (path, r.status_code, r.text)
    denied = owner.execute(
        "SELECT count(*) FROM mb.audit_log WHERE actor_user_id = (SELECT id FROM mb.users WHERE email = %s) AND outcome = 'denied' AND details->>'reason' = 'step_up_required'",
        (EMAIL["asha"],),
    ).fetchone()[0]
    assert denied >= len(calls)
    # nothing changed
    assert owner.execute("SELECT status::text FROM mb.family_links WHERE id = %s", (LINK_MEENA_ASHA,)).fetchone()[0] == "active"
    # confirm it is you (a new email code to the account), then it works
    asha.reauth()
    assert c.post(f"/api/v2/patient/family/{LINK_MEENA_ASHA}/scopes", json={"scopes": ["view_summary"]}, headers=asha.h()).status_code == 200
    assert c.get(f"/api/v2/patients/{P['asha']}/fhir", headers=asha.h()).status_code == 200


def test_a_code_at_sign_in_counts_as_fresh_for_five_minutes(m10):  # noqa: F811
    c = m10()
    asha = Session(c, "asha")  # signed in with an email code just now
    r = c.get(f"/api/v2/patients/{P['asha']}/fhir", headers=asha.h())
    assert r.status_code == 200, r.text


def test_password_only_sign_in_is_not_fresh_enough(m10):  # noqa: F811
    c = m10()
    email = "pw.only@example.test"
    t = register(c, email)
    pw = Tokens(c, password_login(c, email, device=t.device))
    r = pw.post("/api/v2/auth/email/change/start", {"new_email": "pw.only2@example.test"})
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    r = pw.post("/api/v2/auth/password/change", {"current_password": "x", "new_password": "Another good pass 9"})
    assert r.status_code == 403
    assert pw.post("/api/v2/auth/mfa/enrol").status_code == 403  # adding a factor is a factor change
    # the registration session (verified by its email code) is fresh
    assert t.post("/api/v2/auth/mfa/enrol").status_code == 200


def test_email_change_confirms_the_new_address_and_tells_the_old_one(m10, owner):  # noqa: F811
    c = m10()
    old = "change.me@example.test"
    t = register(c, old)
    taken = t.post("/api/v2/auth/email/change/start", {"new_email": EMAIL["asha"]})
    fresh = t.post("/api/v2/auth/email/change/start", {"new_email": "changed.now@example.test"})
    assert taken.status_code == fresh.status_code == 202 and taken.json()["message"] == fresh.json()["message"]
    code = captured(c, "changed.now@example.test")["params"]["code"]
    assert t.post("/api/v2/auth/email/change/verify", {"flow_id": fresh.json()["flow_id"], "code": code}).status_code == 200
    assert owner.execute("SELECT count(*) FROM mb.users WHERE email = 'changed.now@example.test'").fetchone()[0] == 1
    assert captured(c, old)["template"] == "account_changed"
    assert t.post("/api/v2/auth/email/change/verify", {"flow_id": fresh.json()["flow_id"], "code": code}).status_code == 400


def test_review_accounts_keep_their_email(m10, owner):  # noqa: F811
    c = m10()
    owner.execute("INSERT INTO mb_auth.review_accounts (user_id, label) SELECT id, 'Patient (synthetic)' FROM mb.users WHERE email = %s ON CONFLICT DO NOTHING", (EMAIL["asha"],))
    asha = Session(c, "asha")
    r = c.post("/api/v2/auth/email/change/start", json={"new_email": "asha.new@example.test"}, headers=asha.h())
    assert r.status_code == 409


def test_removing_the_authenticator_is_a_factor_change(m10, owner):  # noqa: F811
    c = m10()
    email = "rm.totp@example.test"
    t = register(c, email)
    secret = t.post("/api/v2/auth/mfa/enrol").json()["secret"]
    t.post("/api/v2/auth/mfa/verify", {"code": totp.code_at(secret, totp.current_step())})
    stale(owner, email)
    assert t.post("/api/v2/auth/mfa/remove").status_code == 403
    staff = Session(c, "kiran").mfa()
    r = staff.post("/api/v2/auth/mfa/remove")
    assert r.status_code == 409 and r.json()["error"] == "last_factor"


def test_deletion_keeps_its_stricter_m9_check(m10):  # noqa: F811
    c = m10()
    asha = Session(c, "asha")  # an email code at sign-in is NOT enough for an irreversible delete
    r = c.post("/api/v2/patient/erase-all", json={"confirm_text": "DELETE"}, headers=asha.h())
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
