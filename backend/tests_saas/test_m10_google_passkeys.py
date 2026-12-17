"""M10 Phase 3: Continue with Google (FR-01) against a local fake issuer, and passkeys (FR-22) with a software
authenticator. Server-side ID token checks (signature, iss, aud, azp, exp, email_verified, nonce and its
browser binding), roles never from Google, linking only after the account's own password (+ second step),
staff MFA that neither Google nor anything else bypasses; passkey registration and sign-in with user
verification, counter checks, single-use challenges, origin and RP checks. Synthetic data only."""

from __future__ import annotations

import time

from cryptography.hazmat.primitives.asymmetric import rsa

from medbridge.saas import totp

from .conftest import EMAIL, Session, T, U
from .m10_support import (
    GOOD_PW,
    FakeIssuer,
    SoftAuthenticator,
    Tokens,
    add_passkey,
    captured,
    give_password,
    google_nonce,
    google_signin,
    m10,  # noqa: F401
    password_login,
    register,
    staff_with_totp,
    stale,
)


def app_with_issuer(m10):  # noqa: F811
    c = m10()
    issuer = FakeIssuer()
    c.app_ref.state.google_verifier.transport = issuer.transport()
    return c, issuer


# ---------------------------------------------------------------- Google
def test_google_creates_a_patient_account_keyed_on_sub_and_roles_never_come_from_google(m10, owner):  # noqa: F811
    c, issuer = app_with_issuer(m10)
    r = google_signin(c, issuer, sub="111222333", email="g.new@example.test", roles=["platform_admin"], hd="example.test")
    t = Tokens(c, r)
    assert r.status_code == 201 and t.data["aal"] == "aal1"
    uid = owner.execute("SELECT user_id::text FROM mb_auth.google_identities WHERE sub = '111222333'").fetchone()[0]
    assert owner.execute("SELECT array_agg(role_code) FROM mb.memberships WHERE user_id = %s", (uid,)).fetchone()[0] == ["patient"]
    assert t.get("/api/v2/patient/profiles").json()["items"] == []
    # the same Google account signs in to the same MedBridge account, even if its email changes at Google;
    # on the browser that created it there is no extra step, on a new browser the risk step applies
    again = google_signin(c, issuer, device=t.device, sub="111222333", email="renamed@example.test")
    assert again.status_code == 200 and "access_token" in again.json()
    elsewhere = google_signin(c, issuer, sub="111222333", email="renamed@example.test")
    assert elsewhere.json()["step"] == "verify" and elsewhere.json()["reasons"] == ["new_device"]


def test_google_tokens_are_checked_on_the_server(m10):  # noqa: F811
    c, issuer = app_with_issuer(m10)
    other_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = int(time.time())
    cases = {
        "wrong audience": {"aud": "someone-else.apps.googleusercontent.com"},
        "wrong azp": {"azp": "someone-else.apps.googleusercontent.com"},
        "wrong issuer": {"iss": "https://accounts.evil.example"},
        "expired": {"exp": now - 120, "iat": now - 3700},
        "issued in the future": {"iat": now + 600},
        "email not verified": {"email_verified": False},
        "no email": {"email": None},
        "no sub": {"sub": None},
    }
    for name, over in cases.items():
        r = google_signin(c, issuer, **over)
        assert r.status_code == 401 and r.json()["error"] == "google_invalid", name
    nonce, bind = google_nonce(c)
    forged = issuer.mint(nonce, key=other_key)
    assert c.post("/api/v2/auth/google/signin", json={"accept_terms": True, "credential": forged}, headers={"Cookie": f"mb_gbind={bind}"}).status_code == 401
    unknown_kid = issuer.mint(nonce, kid="not-published")
    assert c.post("/api/v2/auth/google/signin", json={"accept_terms": True, "credential": unknown_kid}, headers={"Cookie": f"mb_gbind={bind}"}).status_code == 401
    none_alg = issuer.mint(nonce, alg="none")
    assert c.post("/api/v2/auth/google/signin", json={"accept_terms": True, "credential": none_alg}, headers={"Cookie": f"mb_gbind={bind}"}).status_code == 401


def test_google_nonce_is_single_use_and_bound_to_the_browser_that_asked(m10):  # noqa: F811
    c, issuer = app_with_issuer(m10)
    nonce, bind = google_nonce(c)
    tok = issuer.mint(nonce, email="nonce.case@example.test")
    assert c.post("/api/v2/auth/google/signin", json={"accept_terms": True, "credential": tok}).status_code == 401  # no binding cookie
    _, other_bind = google_nonce(c)
    assert c.post("/api/v2/auth/google/signin", json={"accept_terms": True, "credential": tok}, headers={"Cookie": f"mb_gbind={other_bind}"}).status_code == 401
    ok = c.post("/api/v2/auth/google/signin", json={"accept_terms": True, "credential": tok}, headers={"Cookie": f"mb_gbind={bind}"})
    assert ok.status_code == 201
    replay = c.post("/api/v2/auth/google/signin", json={"accept_terms": True, "credential": tok}, headers={"Cookie": f"mb_gbind={bind}"})
    assert replay.status_code == 401  # nonce used
    made_up = issuer.mint("a-nonce-we-never-issued", email="x2@example.test")
    assert c.post("/api/v2/auth/google/signin", json={"accept_terms": True, "credential": made_up}, headers={"Cookie": f"mb_gbind={bind}"}).status_code == 401


def test_google_links_to_an_existing_account_only_after_its_own_sign_in(m10, owner):  # noqa: F811
    c, issuer = app_with_issuer(m10)
    email = "link.me@example.test"
    t = register(c, email)
    r = google_signin(c, issuer, sub="999000111", email=email)
    assert r.status_code == 409 and r.json()["step"] == "link_required"
    ticket = r.json()["link_ticket"]
    assert owner.execute("SELECT count(*) FROM mb_auth.google_identities WHERE sub = '999000111'").fetchone()[0] == 0
    # a session that did not sign in with the password cannot link (here: the registration session)
    assert t.post("/api/v2/auth/google/link", {"link_ticket": ticket}).status_code == 403
    pw = Tokens(c, password_login(c, email, device=t.device))
    # another account's session cannot use the ticket
    other = register(c, "someone.else@example.test")
    other_pw = Tokens(c, password_login(c, "someone.else@example.test", device=other.device))
    assert other_pw.post("/api/v2/auth/google/link", {"link_ticket": ticket}).status_code == 400
    ok = pw.post("/api/v2/auth/google/link", {"link_ticket": ticket})
    assert ok.status_code == 200, ok.text
    assert captured(c, email)["template"] == "account_changed"
    assert pw.post("/api/v2/auth/google/link", {"link_ticket": ticket}).status_code == 400  # single use
    after = google_signin(c, issuer, sub="999000111", email=email)
    assert after.status_code == 200


def test_google_never_replaces_a_staff_second_factor(m10, owner):  # noqa: F811
    c, issuer = app_with_issuer(m10)
    staff_with_totp(c, owner, "kiran")
    owner.execute("INSERT INTO mb_auth.google_identities (sub, user_id, email) VALUES ('kiran-google-sub', %s, %s)", (U["kiran"], EMAIL["kiran"]))
    r = google_signin(c, issuer, sub="kiran-google-sub", email=EMAIL["kiran"])
    assert r.status_code == 200 and r.json()["step"] == "verify" and r.json()["methods"] == ["totp"]
    assert "access_token" not in r.json()
    assert c.post("/api/v2/auth/login/email-code", json={"flow_id": r.json()["flow_id"]}).status_code == 403


def test_google_cannot_create_accounts_when_registration_is_off(m10):  # noqa: F811
    c = m10(
        SAAS_FLAG_GOOGLE_SIGNIN="on",
        SAAS_GOOGLE_CLIENT_ID="test-client-123.apps.googleusercontent.com",
        SAAS_GOOGLE_ISSUER="https://fake-issuer.example.test",
        SAAS_GOOGLE_JWKS_URL="https://fake-issuer.example.test/certs",
    )
    issuer = FakeIssuer()
    c.app_ref.state.google_verifier.transport = issuer.transport()
    r = google_signin(c, issuer, email="closed@example.test")
    assert r.status_code == 403 and r.json()["error"] == "registration_closed"
    assert c.post("/api/v2/auth/password/login", json={"email": "a@example.test", "password": "x" * 12}).status_code == 404


def test_google_jwks_is_cached(m10):  # noqa: F811
    c, issuer = app_with_issuer(m10)
    google_signin(c, issuer, email="cache1@example.test")
    google_signin(c, issuer, email="cache2@example.test")
    assert issuer.fetches == 1


# ---------------------------------------------------------------- passkeys
def test_passkey_registration_and_passwordless_sign_in(m10, owner):  # noqa: F811
    c = m10()
    email = "pk.user@example.test"
    t = register(c, email)
    auth = SoftAuthenticator()
    r = add_passkey(c, t, auth)
    assert r.status_code == 201, r.text
    assert r.json()["aal"] == "aal2"
    assert captured(c, email)["template"] == "account_changed"
    row = owner.execute("SELECT rp_id, sign_count, label FROM mb_auth.webauthn_credentials WHERE user_id = (SELECT id FROM mb.users WHERE email = %s)", (email,)).fetchone()
    assert row == ("app.example.test", 0, "My phone")
    o = c.post("/api/v2/auth/passkeys/login/options", json={}).json()
    assert o["publicKey"]["userVerification"] == "required" and o["publicKey"]["rpId"] == "app.example.test"
    v = c.post("/api/v2/auth/passkeys/login/verify", json={"challenge_id": o["challenge_id"], "credential": auth.get(o["publicKey"])})
    s = Tokens(c, v)
    assert s.data["aal"] == "aal2" and s.device
    listed = s.get("/api/v2/auth/passkeys").json()["items"]
    assert len(listed) == 1 and listed[0]["label"] == "My phone" and listed[0]["last_used_at"]


def test_passkey_checks_counter_challenge_origin_and_user_verification(m10):  # noqa: F811
    c = m10()
    t = register(c, "pk.checks@example.test")
    auth = SoftAuthenticator()
    assert add_passkey(c, t, auth).status_code == 201

    def attempt(**kw):
        o = c.post("/api/v2/auth/passkeys/login/options", json={}).json()
        return o, c.post("/api/v2/auth/passkeys/login/verify", json={"challenge_id": o["challenge_id"], "credential": auth.get(o["publicKey"], **kw)})

    assert attempt(count=5)[1].status_code == 200
    assert attempt(count=5)[1].status_code == 400  # counter did not go up: a cloned key
    assert attempt(count=3)[1].status_code == 400
    assert attempt(uv=False, count=10)[1].status_code == 400  # no fingerprint / face / PIN
    assert attempt(origin="https://evil.example.test", count=11)[1].status_code == 400
    o, ok = attempt(count=12)
    assert ok.status_code == 200
    replay = c.post("/api/v2/auth/passkeys/login/verify", json={"challenge_id": o["challenge_id"], "credential": auth.get(o["publicKey"], count=13)})
    assert replay.status_code == 400  # the challenge is single use
    o2 = c.post("/api/v2/auth/passkeys/login/options", json={}).json()
    wrong_challenge = c.post(
        "/api/v2/auth/passkeys/login/verify", json={"challenge_id": o2["challenge_id"], "credential": auth.get(o2["publicKey"], count=14, challenge="AAAA" * 11)}
    )
    assert wrong_challenge.status_code == 400
    stranger = SoftAuthenticator()
    stranger.user_handle = b"x" * 16
    o3 = c.post("/api/v2/auth/passkeys/login/options", json={}).json()
    assert c.post("/api/v2/auth/passkeys/login/verify", json={"challenge_id": o3["challenge_id"], "credential": stranger.get(o3["publicKey"])}).status_code == 400


def test_registering_a_passkey_with_another_rp_or_without_uv_is_refused(m10):  # noqa: F811
    c = m10()
    t = register(c, "pk.reg@example.test")
    for auth, kw in ((SoftAuthenticator(rp_id="evil.example.test"), {}), (SoftAuthenticator(), {"uv": False}), (SoftAuthenticator(), {"origin": "https://evil.example.test"})):
        o = t.post("/api/v2/auth/passkeys/register/options").json()
        r = t.post("/api/v2/auth/passkeys/register/verify", {"challenge_id": o["challenge_id"], "credential": auth.create(o["publicKey"], **kw)})
        assert r.status_code == 400


def test_adding_or_removing_a_passkey_needs_a_fresh_identity_check(m10, owner):  # noqa: F811
    c = m10()
    email = "pk.stale@example.test"
    t = register(c, email)
    auth = SoftAuthenticator()
    assert add_passkey(c, t, auth).status_code == 201
    stale(owner, email)
    assert t.post("/api/v2/auth/passkeys/register/options").json()["error"] == "step_up_required"
    kid = t.get("/api/v2/auth/passkeys").json()["items"][0]["id"]
    assert t.post(f"/api/v2/auth/passkeys/{kid}/remove").json()["error"] == "step_up_required"
    # confirm with the passkey itself, then the removal works
    o = t.post("/api/v2/auth/passkeys/reauth/options").json()
    assert t.post("/api/v2/auth/passkeys/reauth/verify", {"challenge_id": o["challenge_id"], "credential": auth.get(o["publicKey"])}).status_code == 200
    assert t.post(f"/api/v2/auth/passkeys/{kid}/remove").status_code == 200


def test_staff_passkey_as_second_step_and_the_last_factor_stays(m10, owner):  # noqa: F811
    c = m10()
    give_password(owner, "farah")
    t = Tokens(c, password_login(c, EMAIL["farah"]))
    assert t.data["mfa"] == "enrol_required"
    auth = SoftAuthenticator()
    r = add_passkey(c, t, auth)  # a staff account's first factor needs no extra check
    assert r.status_code == 201 and r.json()["aal"] == "aal2"
    # next sign-in: password, then the passkey (no email code offered)
    flow = password_login(c, EMAIL["farah"]).json()
    assert flow["step"] == "verify" and flow["methods"] == ["passkey"]
    o = c.post("/api/v2/auth/passkeys/login/options", json={"flow_id": flow["flow_id"]}).json()
    assert len(o["publicKey"]["allowCredentials"]) == 1
    v = c.post("/api/v2/auth/passkeys/login/verify", json={"challenge_id": o["challenge_id"], "credential": auth.get(o["publicKey"])})
    s = Tokens(c, v)
    assert s.data["aal"] == "aal2"
    doc = s.get("/api/v2/workspaces/doctor", tenant=T["clinic"])
    assert doc.status_code == 200, doc.text
    kid = s.get("/api/v2/auth/passkeys").json()["items"][0]["id"]
    assert s.post(f"/api/v2/auth/passkeys/{kid}/remove").json()["error"] == "last_factor"
    # a passkey from another account cannot finish this flow
    other = register(c, "pk.other@example.test")
    other_auth = SoftAuthenticator()
    add_passkey(c, other, other_auth)
    flow2 = password_login(c, EMAIL["farah"]).json()
    o2 = c.post("/api/v2/auth/passkeys/login/options", json={"flow_id": flow2["flow_id"]}).json()
    assert c.post("/api/v2/auth/passkeys/login/verify", json={"challenge_id": o2["challenge_id"], "credential": other_auth.get(o2["publicKey"])}).status_code == 400


def test_staff_reauth_never_falls_back_to_an_email_code(m10, owner):  # noqa: F811
    c = m10()
    give_password(owner, "farah")
    t = Tokens(c, password_login(c, EMAIL["farah"]))
    add_passkey(c, t, SoftAuthenticator())
    r = t.post("/api/v2/auth/reauth/start", tenant=T["clinic"])
    assert r.status_code == 200 and r.json() == {"method": "passkey"}
    # and the dev email path is refused for staff even with a valid code
    s = Session(c, "frontdesk", tenant=T["clinic"])
    s.mfa()
    start = s.c.post("/api/v2/auth/otp/start", json={"email": EMAIL["frontdesk"]}).json()
    code = s.c.get("/api/v2/dev/mailbox", params={"email": EMAIL["frontdesk"]}).json()["code"]
    owner.execute("DELETE FROM mb_auth.totp_factors WHERE user_id = %s", (U["frontdesk"],))
    v = s.post("/api/v2/auth/reauth/verify", {"challenge_id": start["challenge_id"], "code": code})
    assert v.status_code == 409 and v.json()["error"] == "reauth_unavailable"


def test_patient_with_a_passkey_gets_it_offered_first_on_a_new_device(m10):  # noqa: F811
    c = m10()
    email = "pk.risk@example.test"
    t = register(c, email)
    add_passkey(c, t, SoftAuthenticator())
    r = password_login(c, email, GOOD_PW)
    assert r.json()["methods"] == ["passkey", "email_code"]


def test_totp_second_step_for_a_patient_who_chose_one(m10):  # noqa: F811
    c = m10()
    email = "totp.patient@example.test"
    t = register(c, email)
    secret = t.post("/api/v2/auth/mfa/enrol").json()["secret"]
    t.post("/api/v2/auth/mfa/verify", {"code": totp.code_at(secret, totp.current_step())})
    flow = password_login(c, email).json()
    assert flow["methods"] == ["totp", "email_code"]
    v = c.post("/api/v2/auth/login/verify", json={"flow_id": flow["flow_id"], "method": "totp", "code": totp.code_at(secret, totp.current_step() + 1)})
    assert v.status_code == 200 and v.json()["aal"] == "aal2"
