"""M10 Phase 3 accounts: email registration and verification (FR-02), password sign-in with a risk-based
second step (FR-17/FR-20), mandatory strong MFA for staff that no email code can replace (FR-18), forgot
password, lost-authenticator recovery with its delay and staff reset through an admin (FR-04). Security
cases: no account enumeration, single-use and expiring codes and links, rate limits, CSRF on the refresh
cookie. Synthetic data only."""

from __future__ import annotations

import re

import psycopg
import pytest

from medbridge.saas import totp

from .conftest import EMAIL, Session, T, U
from .m10_support import (
    GOOD_PW,
    ORIGIN,
    Tokens,
    all_mail,
    captured,
    give_password,
    m10,  # noqa: F401
    password_login,
    register,
    staff_with_totp,
)

HEALTH_WORDS = re.compile(r"(?i)diabet|sugar|cardio|doctor|dr\.? |farah|kiran|symptom|medicine|prescri|report|diagnos|fever|pain")


def fresh_email(tag: str) -> str:
    import uuid

    return f"{tag}.{uuid.uuid4().hex[:8]}@example.test"


# ---------------------------------------------------------------- registration
def test_register_verify_creates_an_empty_patient_account(m10, owner):  # noqa: F811
    c = m10()
    email = fresh_email("new")
    t = register(c, email, display_name="Lakshmi (synthetic)")
    assert t.data["aal"] == "aal1" and t.data["mfa"] == "not_required" and t.device
    uid = owner.execute("SELECT id::text FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    roles = owner.execute("SELECT tenant_id::text, role_code FROM mb.memberships WHERE user_id = %s", (uid,)).fetchall()
    assert roles == [(T["platform"], "patient")]  # roles never come from registration
    assert owner.execute("SELECT set_reason FROM mb_auth.passwords WHERE user_id = %s", (uid,)).fetchone()[0] == "register"
    # new accounts have empty health records
    assert t.get("/api/v2/patient/profiles").json()["items"] == []
    home = t.get("/api/v2/workspaces/patient").json()
    assert home["profiles"] == [] and home["active_consents"] == 0
    for table in ("patients", "reports", "patient_medications", "appointments", "consents", "family_links", "access_grants"):
        col = "owner_user_id" if table == "patients" else ("booked_by_user_id" if table == "appointments" else ("given_by_user_id" if table == "consents" else None))
        if col:
            assert owner.execute(f"SELECT count(*) FROM mb.{table} WHERE {col} = %s", (uid,)).fetchone()[0] == 0, table
    # the email carries only the code and the link
    m = captured(c, email)
    assert m["template"] == "register_code" and not HEALTH_WORDS.search(m["text"])
    assert "MedBridge" in m["subject"] and "RSPRS" not in m["text"] and "Powered by" not in m["text"]


def test_registration_answers_the_same_for_a_taken_address(m10):  # noqa: F811
    c = m10()
    new, taken = fresh_email("n"), EMAIL["asha"]
    a = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": new, "password": GOOD_PW})
    b = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": taken, "password": GOOD_PW})
    assert a.status_code == b.status_code == 202
    assert set(a.json()) == set(b.json()) and a.json()["message"] == b.json()["message"]
    m = captured(c, taken)
    assert m["template"] == "register_exists" and "code" not in m["params"]
    # the taken account's flow has no code that could create a second account
    bad = c.post("/api/v2/auth/register/verify", json={"flow_id": b.json()["flow_id"], "code": "000000"})
    assert bad.status_code == 400 and bad.json()["error"] == "code_invalid"


def test_registration_code_is_single_use_limited_and_expires(m10, owner):  # noqa: F811
    c = m10()
    email = fresh_email("once")
    r = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW}).json()
    code = captured(c, email)["params"]["code"]
    wrong = f"{(int(code) + 1) % 10**6:06d}"
    for _ in range(5):
        assert c.post("/api/v2/auth/register/verify", json={"flow_id": r["flow_id"], "code": wrong}).json()["error"] == "code_invalid"
    assert c.post("/api/v2/auth/register/verify", json={"flow_id": r["flow_id"], "code": code}).json()["error"] == "code_locked"
    # a new request replaces the old one; it works once
    r2 = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW}).json()
    code2 = captured(c, email)["params"]["code"]
    assert c.post("/api/v2/auth/register/verify", json={"flow_id": r2["flow_id"], "code": code2}).status_code == 201
    again = c.post("/api/v2/auth/register/verify", json={"flow_id": r2["flow_id"], "code": code2})
    assert again.status_code == 400 and again.json()["error"] == "code_invalid"
    # expiry: a code older than 10 minutes is refused
    email3 = fresh_email("late")
    r3 = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email3, "password": GOOD_PW}).json()
    code3 = captured(c, email3)["params"]["code"]
    owner.execute("UPDATE mb_auth.email_tokens SET created_at = now() - interval '11 minutes', expires_at = now() + interval '1 minute' WHERE flow_id = %s", (r3["flow_id"],))
    assert c.post("/api/v2/auth/register/verify", json={"flow_id": r3["flow_id"], "code": code3}).json()["error"] == "code_expired"


def test_registration_link_works_only_with_the_browser_that_asked(m10):  # noqa: F811
    c = m10()
    email = fresh_email("link")
    r = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW}).json()
    link = captured(c, email)["params"]["link"]
    token = link.split("t=", 1)[1]
    # fragment (never sent to a server) on the patient page, never the site root (the frozen v1.1.1 app on production)
    assert link.startswith("https://app.example.test/patient.html#/create/verify?t="), link
    other = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": fresh_email("x"), "password": GOOD_PW}).json()
    assert c.post("/api/v2/auth/register/verify", json={"flow_id": other["flow_id"], "link": token}).status_code == 400
    ok = c.post("/api/v2/auth/register/verify", json={"flow_id": r["flow_id"], "link": token})
    assert ok.status_code == 201


def test_weak_passwords_and_wrong_addresses_are_refused(m10):  # noqa: F811
    c = m10()
    for pw in ("short1", "aaaaaaaaaaaa", "password123"):
        r = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": fresh_email("w"), "password": pw})
        assert r.status_code == 422 and r.json()["error"] == "weak_password", pw
    r = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": "real.person@gmail.com", "password": GOOD_PW})
    assert r.status_code == 422 and r.json()["error"] == "synthetic_only"


def test_creating_an_account_needs_the_terms_and_privacy_agreement(m10):  # noqa: F811
    from .m10_support import FakeIssuer, google_signin

    c = m10()
    r = c.post("/api/v2/auth/register/start", json={"email": fresh_email("terms"), "password": GOOD_PW})
    assert r.status_code == 422 and r.json()["error"] == "terms_required"
    issuer = FakeIssuer()
    c.app_ref.state.google_verifier.transport = issuer.transport()
    g = google_signin(c, issuer, accept_terms=False, email=fresh_email("gterms"))
    assert g.status_code == 422 and g.json()["error"] == "terms_required"


def test_registration_start_is_rate_limited_per_address(m10):  # noqa: F811
    c = m10()
    email = fresh_email("rl")
    for _ in range(3):
        assert c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW}).status_code == 202
    r = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW})
    assert r.status_code == 429 and r.json()["error"] == "rate_limited"


def test_invite_mode_needs_a_single_use_invitation_from_a_platform_admin(m10, owner):  # noqa: F811
    env = {"SAAS_FLAG_PUBLIC_REGISTRATION": "invite", "SAAS_EMAIL_SENDER": "capture", "SAAS_APP_BASE_URL": "https://app.example.test"}
    c = m10(**env)
    email = fresh_email("inv")
    assert c.get("/api/v2/auth/options").json()["registration"] == "invite"
    r = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW})
    assert r.status_code == 403 and r.json()["error"] == "invite_required"
    # only a platform admin, with a fresh second step, can invite
    patient = Session(c, "asha")
    assert patient.post("/api/v2/admin/registration-invites", {"email": email}).status_code in (403, 404)
    pa = Session(c, "padmin1").mfa()
    inv = pa.post("/api/v2/admin/registration-invites", {"email": email})
    assert inv.status_code == 201, inv.text
    assert "token" not in inv.text and "t=" not in inv.text  # the invitation link goes only to the invitee
    link = captured(c, email)["params"]["link"]
    # CI #212: a patient invitation (the default kind) opens the patient page, never the site root
    assert link.startswith("https://app.example.test/patient.html#/create?t="), link
    token = link.split("t=", 1)[1]
    assert (
        c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": fresh_email("other"), "password": GOOD_PW, "invite": token}).status_code == 403
    )  # bound to its address
    start = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW, "invite": token}).json()
    code = captured(c, email)["params"]["code"]
    assert c.post("/api/v2/auth/register/verify", json={"flow_id": start["flow_id"], "code": code}).status_code == 201
    assert c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": fresh_email("again"), "password": GOOD_PW, "invite": token}).status_code == 403


# ---------------------------------------------------------------- password sign-in and risk
def test_wrong_password_and_unknown_address_look_the_same(m10, owner):  # noqa: F811
    c = m10()
    give_password(owner, "ravi")
    a = password_login(c, EMAIL["ravi"], "Wrong password 999")
    b = password_login(c, "nobody.here@example.test", "Wrong password 999")
    d = password_login(c, EMAIL["meena"], GOOD_PW)  # an account with no password set
    assert a.status_code == b.status_code == d.status_code == 400
    assert a.json() == b.json() == d.json() == {"error": "login_invalid", "message": "That email or password is not right."}


def test_known_browser_signs_in_with_the_password_alone_a_new_one_needs_a_code(m10):  # noqa: F811
    c = m10()
    email = fresh_email("risk")
    t = register(c, email)
    known = password_login(c, email, device=t.device)
    assert known.status_code == 200 and "access_token" in known.json() and known.json()["aal"] == "aal1"
    new = password_login(c, email)
    assert new.status_code == 200 and new.json()["step"] == "verify"
    assert new.json()["reasons"] == ["new_device"] and new.json()["methods"] == ["email_code"]
    flow = new.json()["flow_id"]
    assert c.post("/api/v2/auth/login/email-code", json={"flow_id": flow}).status_code == 200
    code = captured(c, email)["params"]["code"]
    assert captured(c, email)["template"] == "login_code"
    v = c.post("/api/v2/auth/login/verify", json={"flow_id": flow, "method": "email_code", "code": code})
    t2 = Tokens(c, v, email)
    assert t2.device and t2.device != t.device and t2.data["aal"] == "aal1"
    # the flow is single use
    assert c.post("/api/v2/auth/login/verify", json={"flow_id": flow, "method": "email_code", "code": code}).json()["error"] == "flow_invalid"


def test_several_wrong_passwords_bring_back_the_code_step(m10):  # noqa: F811
    c = m10()
    email = fresh_email("fails")
    t = register(c, email)
    for _ in range(3):
        assert password_login(c, email, "Not my password 1", device=t.device).status_code == 400
    r = password_login(c, email, device=t.device)
    assert r.json()["step"] == "verify" and r.json()["reasons"] == ["recent_failures"]


def test_sign_in_routes_refuse_a_foreign_browser_origin(m10):  # noqa: F811
    c = m10()
    bad = {"Origin": "https://evil.example.test"}
    for path, body in (
        ("/api/v2/auth/password/login", {"email": "a@example.test", "password": GOOD_PW}),
        ("/api/v2/auth/login/verify", {"flow_id": "x", "method": "totp", "code": "123456"}),
        ("/api/v2/auth/register/verify", {"flow_id": "x", "code": "123456"}),
        ("/api/v2/auth/google/nonce", None),
        ("/api/v2/auth/google/signin", {"credential": "a.b.c"}),
        ("/api/v2/auth/passkeys/login/verify", {"challenge_id": "x", "credential": {}}),
    ):
        r = c.post(path, json=body, headers=bad)
        assert r.status_code == 403 and r.json()["error"] == "origin_not_allowed", path


def test_password_sign_in_is_rate_limited_before_any_lookup(m10):  # noqa: F811
    c = m10()
    for _ in range(10):
        assert password_login(c, "ghost@example.test", "Whatever pass 1").status_code == 400
    r = password_login(c, "ghost@example.test", "Whatever pass 1")
    assert r.status_code == 429


def test_refresh_after_password_sign_in_still_needs_the_csrf_header(m10):  # noqa: F811
    c = m10()
    email = fresh_email("csrf")
    t = register(c, email)
    r = password_login(c, email, device=t.device)
    tk = Tokens(c, r, email)
    no = c.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={tk.refresh_cookie}"})
    assert no.status_code == 403 and no.json()["error"] == "csrf_failed"
    ok = c.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={tk.refresh_cookie}", "X-MB-CSRF": tk.csrf})
    assert ok.status_code == 200


def test_staff_need_their_authenticator_every_time_and_an_email_code_never_counts(m10, owner):  # noqa: F811
    c = m10()
    secret = staff_with_totp(c, owner, "kiran")
    r = password_login(c, EMAIL["kiran"])
    assert r.status_code == 200 and r.json()["step"] == "verify"
    flow = r.json()
    assert flow["methods"] == ["totp"] and flow["reasons"] == ["staff_mfa"] and "email_code" not in flow["methods"]
    send = c.post("/api/v2/auth/login/email-code", json={"flow_id": flow["flow_id"]})
    assert send.status_code == 403 and send.json()["error"] == "method_not_allowed"
    by_email = c.post("/api/v2/auth/login/verify", json={"flow_id": flow["flow_id"], "method": "email_code", "code": "123456"})
    assert by_email.status_code == 403
    assert not [m for m in all_mail(c) if m["to"] == EMAIL["kiran"] and m["template"] == "login_code"]
    # the database refuses an email method on a staff flow too
    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute(
            "INSERT INTO mb_auth.login_flows (user_id, first_factor, reasons, methods, staff, expires_at) VALUES (%s, 'password', '{x}', '{email_code}', true, now() + interval '1 minute')",
            (U["kiran"],),
        )
    code = totp.code_at(secret, totp.current_step() + 1)
    v = c.post("/api/v2/auth/login/verify", json={"flow_id": flow["flow_id"], "method": "totp", "code": code})
    t = Tokens(c, v)
    assert t.data["aal"] == "aal2"
    # even from a browser it knows, a staff sign-in always asks for the second step
    again = password_login(c, EMAIL["kiran"], device=t.device)
    assert again.json()["step"] == "verify" and again.json()["methods"] == ["totp"]


def test_staff_without_a_factor_get_only_an_enrol_session(m10, owner):  # noqa: F811
    c = m10()
    give_password(owner, "farah")
    r = password_login(c, EMAIL["farah"])
    t = Tokens(c, r)
    assert t.data["aal"] == "aal1" and t.data["mfa"] == "enrol_required"
    tenant = owner.execute("SELECT tenant_id::text FROM mb.doctors WHERE user_id = %s LIMIT 1", (U["farah"],)).fetchone()[0]
    blocked = t.get("/api/v2/workspaces/doctor", tenant=tenant)
    assert blocked.status_code == 403 and blocked.json()["error"] == "mfa_required"


# ---------------------------------------------------------------- forgot password, reset, recovery
def test_forgot_password_answers_the_same_and_resets_once(m10, owner):  # noqa: F811
    c = m10()
    email = fresh_email("forgot")
    register(c, email)
    a = c.post("/api/v2/auth/password/forgot", json={"email": email})
    b = c.post("/api/v2/auth/password/forgot", json={"email": "unknown.person@example.test"})
    assert a.status_code == b.status_code == 202 and set(a.json()) == set(b.json()) and a.json()["message"] == b.json()["message"]
    assert not [m for m in all_mail(c) if m["to"] == "unknown.person@example.test"]
    m = captured(c, email)
    assert m["template"] == "reset_code" and not HEALTH_WORDS.search(m["text"])
    new_pw = "A brand new pass 77"
    r = c.post("/api/v2/auth/password/reset", json={"flow_id": a.json()["flow_id"], "code": m["params"]["code"], "new_password": new_pw})
    assert r.status_code == 200, r.text
    # every session and known browser ended; the old password no longer works
    uid = owner.execute("SELECT id FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    assert owner.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (uid,)).fetchone()[0] == 0
    assert password_login(c, email).status_code == 400
    after = password_login(c, email, new_pw)
    assert after.json()["step"] == "verify" and set(after.json()["reasons"]) >= {"new_device", "recent_reset"}
    assert captured(c, email)["template"] == "account_changed"
    again = c.post("/api/v2/auth/password/reset", json={"flow_id": a.json()["flow_id"], "code": m["params"]["code"], "new_password": "Yet another pass 88"})
    assert again.status_code == 400 and again.json()["error"] == "code_invalid"


def test_forgot_is_rate_limited_for_known_and_unknown_alike(m10):  # noqa: F811
    c = m10()
    for who in (EMAIL["asha"], "nobody2@example.test"):
        for _ in range(3):
            assert c.post("/api/v2/auth/password/forgot", json={"email": who}).status_code == 202
        assert c.post("/api/v2/auth/password/forgot", json={"email": who}).status_code == 429


def test_staff_cannot_reset_themselves_by_email(m10, owner):  # noqa: F811
    c = m10()
    staff_with_totp(c, owner, "kiran")
    r = c.post("/api/v2/auth/password/forgot", json={"email": EMAIL["kiran"]})
    assert r.status_code == 202
    m = captured(c, EMAIL["kiran"])
    # M14: Dr Kiran is also the tenant admin of his own practice, so the email names the clinic admin path
    assert m["template"] == "reset_clinic_admin" and "code" not in m["params"] and "admin" in m["text"]
    bad = c.post("/api/v2/auth/password/reset", json={"flow_id": r.json()["flow_id"], "code": "123456", "new_password": "Brand new pass 123"})
    assert bad.status_code == 400


def test_lost_authenticator_recovery_waits_then_needs_a_fresh_code(m10, owner):  # noqa: F811
    c = m10()
    email = fresh_email("lost")
    t = register(c, email)
    enrol_secret = None
    r = t.post("/api/v2/auth/mfa/enrol")
    enrol_secret = r.json()["secret"]
    assert t.post("/api/v2/auth/mfa/verify", {"code": totp.code_at(enrol_secret, totp.current_step())}).status_code == 200
    f = c.post("/api/v2/auth/password/forgot", json={"email": email}).json()
    code = captured(c, email)["params"]["code"]
    need = c.post("/api/v2/auth/password/reset", json={"flow_id": f["flow_id"], "code": code, "new_password": "Recovered pass 2026"})
    assert need.status_code == 409 and need.json()["error"] == "factor_required" and "lost_factor" in need.json()["methods"]
    rec = c.post("/api/v2/auth/password/reset", json={"flow_id": f["flow_id"], "code": code, "new_password": "Recovered pass 2026", "lost_factor": True})
    assert rec.status_code == 202 and rec.json()["status"] == "recovery_pending", rec.text
    rid = rec.json()["recovery_id"]
    notice = captured(c, email)
    assert notice["template"] == "recovery_requested" and notice["params"]["hours"] == 24
    # nothing changes during the waiting time; the old password still works and a sign-in asks for a code
    early = c.post("/api/v2/auth/recovery/finish/start", json={"recovery_id": rid})
    assert early.status_code == 409 and early.json()["error"] == "recovery_waiting"
    owner.execute("UPDATE mb_auth.recoveries SET not_before = now() - interval '1 second', created_at = now() - interval '1 day' WHERE id = %s", (rid,))
    assert c.post("/api/v2/auth/recovery/finish/start", json={"recovery_id": rid}).status_code == 200
    rcode = captured(c, email)["params"]["code"]
    done = c.post("/api/v2/auth/recovery/finish/verify", json={"recovery_id": rid, "code": rcode})
    assert done.status_code == 200, done.text
    uid = owner.execute("SELECT id FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    assert owner.execute("SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = %s", (uid,)).fetchone()[0] == 0
    assert owner.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (uid,)).fetchone()[0] == 0
    assert c.post("/api/v2/auth/recovery/finish/verify", json={"recovery_id": rid, "code": rcode}).status_code == 400  # single use
    assert password_login(c, email, "Recovered pass 2026").json()["step"] == "verify"


def test_recovery_can_be_cancelled_from_the_email_link(m10, owner):  # noqa: F811
    c = m10()
    email = fresh_email("cancel")
    t = register(c, email)
    secret = t.post("/api/v2/auth/mfa/enrol").json()["secret"]
    t.post("/api/v2/auth/mfa/verify", {"code": totp.code_at(secret, totp.current_step())})
    f = c.post("/api/v2/auth/password/forgot", json={"email": email}).json()
    code = captured(c, email)["params"]["code"]
    rid = c.post("/api/v2/auth/password/reset", json={"flow_id": f["flow_id"], "code": code, "new_password": "Recovered pass 2026", "lost_factor": True}).json()["recovery_id"]
    cancel = captured(c, email)["params"]["link"].split("t=", 1)[1]
    assert c.post("/api/v2/auth/recovery/cancel", json={"token": cancel}).status_code == 200
    owner.execute("UPDATE mb_auth.recoveries SET not_before = now() - interval '1 second', created_at = now() - interval '1 day' WHERE id = %s", (rid,))
    assert c.post("/api/v2/auth/recovery/finish/start", json={"recovery_id": rid}).status_code == 400
    assert password_login(c, email, GOOD_PW).status_code == 200  # old password kept


def test_reset_with_the_authenticator_code_changes_the_password_at_once(m10, owner):  # noqa: F811
    c = m10()
    email = fresh_email("withtotp")
    t = register(c, email)
    secret = t.post("/api/v2/auth/mfa/enrol").json()["secret"]
    t.post("/api/v2/auth/mfa/verify", {"code": totp.code_at(secret, totp.current_step())})
    f = c.post("/api/v2/auth/password/forgot", json={"email": email}).json()
    code = captured(c, email)["params"]["code"]
    wrong = c.post("/api/v2/auth/password/reset", json={"flow_id": f["flow_id"], "code": code, "new_password": "Fresh password 31", "totp_code": "000000"})
    assert wrong.status_code == 400
    f = c.post("/api/v2/auth/password/forgot", json={"email": email}).json()
    code = captured(c, email)["params"]["code"]
    ok = c.post(
        "/api/v2/auth/password/reset", json={"flow_id": f["flow_id"], "code": code, "new_password": "Fresh password 31", "totp_code": totp.code_at(secret, totp.current_step() + 1)}
    )
    assert ok.status_code == 200, ok.text


# ---------------------------------------------------------------- staff reset through an admin
def test_clinic_admin_resets_a_doctors_sign_in_and_the_doctor_enrols_again(m10, owner):  # noqa: F811
    c = m10()
    staff_with_totp(c, owner, "farah")  # Dr Farah, doctor at the clinic (seed)
    admin = Session(c, "clinicadmin", tenant=T["clinic"]).mfa()
    other_org_admin = Session(c, "kiran", tenant=T["solo"]).mfa()  # tenant admin of another organisation
    body = {"reason": "lost phone, checked by video call", "identity_checked": True}
    # a patient cannot, another organisation's admin cannot, and the admin must confirm the identity check
    assert Session(c, "asha").post(f"/api/v2/admin/staff/{U['farah']}/reset-sign-in", body).status_code == 403
    assert other_org_admin.post(f"/api/v2/admin/staff/{U['farah']}/reset-sign-in", body).status_code == 404
    assert admin.post(f"/api/v2/admin/staff/{U['farah']}/reset-sign-in", {"reason": body["reason"]}).status_code == 422
    assert admin.post(f"/api/v2/admin/staff/{U['padmin1']}/reset-sign-in", body).status_code == 404  # not their staff
    assert admin.post(f"/api/v2/admin/staff/{U['asha']}/reset-sign-in", body).status_code == 404  # patients recover by email
    r = admin.post(f"/api/v2/admin/staff/{U['farah']}/reset-sign-in", body)
    assert r.status_code == 200, r.text
    assert owner.execute("SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = %s", (U["farah"],)).fetchone()[0] == 0
    assert owner.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (U["farah"],)).fetchone()[0] == 0
    m = captured(c, EMAIL["farah"])
    # the link opens "Set your password" on the doctor's own workspace page, never the patient site root
    assert m["params"]["link"].startswith(f"{ORIGIN}/doctor.html#/staff/reset?t="), m["params"]["link"]
    # outside the link (a page name, not health information) the email says nothing about care
    assert m["template"] == "staff_reset" and not HEALTH_WORDS.search(m["text"].replace(m["params"]["link"], "").replace("MedBridge", ""))
    token = m["params"]["link"].split("t=", 1)[1]
    assert c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": "Doctor new pass 2026"}).status_code == 200
    assert c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": "Doctor new pass 2027"}).status_code == 400
    t = Tokens(c, password_login(c, EMAIL["farah"], "Doctor new pass 2026"))
    assert t.data["aal"] == "aal1" and t.data["mfa"] == "enrol_required"
    acts = [a for (a,) in owner.execute("SELECT action FROM mb.audit_log WHERE actor_user_id = %s", (U["clinicadmin"],)).fetchall()]
    assert "staff.reset" in acts


def test_a_staff_reset_link_for_non_doctor_staff_opens_the_admin_page(m10, owner):  # noqa: F811
    c = m10()
    staff_with_totp(c, owner, "frontdesk")  # front desk at the clinic (seed)
    admin = Session(c, "clinicadmin", tenant=T["clinic"]).mfa()
    r = admin.post(f"/api/v2/admin/staff/{U['frontdesk']}/reset-sign-in", {"reason": "lost phone, checked by video call", "identity_checked": True})
    assert r.status_code == 200, r.text
    m = captured(c, EMAIL["frontdesk"])
    assert m["template"] == "staff_reset" and m["params"]["link"].startswith(f"{ORIGIN}/admin.html#/staff/reset?t="), m["params"]["link"]


def test_an_admin_cannot_reset_their_own_sign_in(m10, owner):  # noqa: F811
    c = m10()
    pa = Session(c, "padmin1").mfa()
    r = pa.post(f"/api/v2/admin/staff/{U['padmin1']}/reset-sign-in", {"reason": "trying my own account", "identity_checked": True})
    assert r.status_code == 403
