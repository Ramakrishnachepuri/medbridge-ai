"""Auth (acceptance A1, A2, A3, A5, A6; code expiry, refresh rotation, revoke, MFA, rate limits)."""

from __future__ import annotations

import time

import pytest

from medbridge.saas import tokens, totp
from medbridge.saas.auth import make_provider
from medbridge.saas.settings import SaasSettings

from .conftest import EMAIL, Session, T, refresh_call, refresh_cookie_of


def _start(client, email):
    r = client.post("/api/v2/auth/otp/start", json={"email": email})
    assert r.status_code == 200, r.text
    return r.json()["challenge_id"], client.get("/api/v2/dev/mailbox", params={"email": email}).json()["code"]


def test_a1_new_user_signs_in_and_gets_a_user_row(client, owner):
    s = Session(client, "new.person@example.test")
    assert s.tokens["aal"] == "aal1" and s.tokens["mfa"] == "not_required"
    row = owner.execute("SELECT idp_subject, is_synthetic FROM mb.users WHERE email = 'new.person@example.test'").fetchone()
    assert row[0].startswith("local:") and row[1] is True
    me = client.get("/api/v2/me", headers=s.h()).json()
    assert me["workspaces"] == ["patient"] and me["memberships"][0]["role"] == "patient"


def test_code_is_stored_hashed_never_plain(client, owner):
    cid, code = _start(client, EMAIL["asha"])
    h, salt = owner.execute("SELECT code_hash, salt FROM mb_auth.otp_challenges WHERE id = %s", (cid,)).fetchone()
    assert code.encode() not in bytes(h) and len(bytes(salt)) == 16


def test_a2_five_wrong_codes_lock_the_challenge(client):
    cid, code = _start(client, EMAIL["asha"])
    wrong = "000000" if code != "000000" else "111111"
    for _ in range(5):
        r = client.post("/api/v2/auth/otp/verify", json={"challenge_id": cid, "code": wrong})
        assert r.status_code == 400 and r.json()["error"] == "code_invalid"
    r = client.post("/api/v2/auth/otp/verify", json={"challenge_id": cid, "code": code})
    assert r.status_code == 400 and r.json()["error"] == "code_locked"


def test_code_expiry(client, owner):
    cid, code = _start(client, EMAIL["asha"])
    owner.execute("UPDATE mb_auth.otp_challenges SET created_at = now() - interval '11 minutes', expires_at = now() - interval '1 minute' WHERE id = %s", (cid,))
    r = client.post("/api/v2/auth/otp/verify", json={"challenge_id": cid, "code": code})
    assert r.json()["error"] == "code_expired"


def test_code_is_single_use(client):
    cid, code = _start(client, EMAIL["asha"])
    assert client.post("/api/v2/auth/otp/verify", json={"challenge_id": cid, "code": code}).status_code == 200
    assert client.post("/api/v2/auth/otp/verify", json={"challenge_id": cid, "code": code}).status_code == 400


def test_brute_force_rate_limit_on_code_requests(client):
    for _ in range(5):
        assert client.post("/api/v2/auth/otp/start", json={"email": EMAIL["ravi"]}).status_code == 200
    r = client.post("/api/v2/auth/otp/start", json={"email": EMAIL["ravi"]})
    assert r.status_code == 429 and r.json()["error"] == "rate_limited"


def test_brute_force_rate_limit_on_code_checks_per_ip(client):
    statuses = []
    for i in range(31):
        statuses.append(client.post("/api/v2/auth/otp/verify", json={"challenge_id": "00000000-0000-0000-0000-000000000000", "code": f"{i:06d}"}).status_code)
    assert statuses[:30] == [400] * 30 and statuses[30] == 429


def test_totp_rate_limit(login):
    s = login("farah")
    s.secret = s.c.post("/api/v2/auth/mfa/enrol", headers=s.h()).json()["secret"]
    codes = [
        s.c.post("/api/v2/auth/mfa/verify", json={"code": "123456" if totp.code_at(s.secret, totp.current_step()) != "123456" else "654321"}, headers=s.h()).status_code
        for _ in range(6)
    ]
    assert codes[:5] == [400] * 5 and codes[5] == 429


def test_synthetic_only_addresses_outside_prod(client):
    r = client.post("/api/v2/auth/otp/start", json={"email": "someone@gmail.com"})
    assert r.status_code == 422 and r.json()["error"] == "synthetic_only"


def test_a3_doctor_and_admin_must_enrol_mfa_before_any_workspace(login):
    for who, tenant, ws in [("farah", T["clinic"], "doctor"), ("clinicadmin", T["clinic"], "admin"), ("padmin1", T["platform"], "admin")]:
        s = login(who, tenant)
        assert s.tokens["mfa"] == "enrol_required"
        assert s.get(f"/api/v2/workspaces/{ws}").json()["error"] == "mfa_required"
        assert s.get("/api/v2/me").json()["mfa_satisfied"] is False
        s.mfa()
        assert s.tokens["aal"] == "aal2"
        assert s.get(f"/api/v2/workspaces/{ws}").status_code == 200
    # next sign-in on an enrolled account asks to verify, not enrol
    assert login("farah").tokens["mfa"] == "verify_required"


def test_patient_does_not_need_mfa(login):
    s = login("asha")
    assert s.tokens["mfa"] == "not_required"
    assert s.get("/api/v2/workspaces/patient").status_code == 200


def test_totp_code_cannot_be_replayed(login):
    s = login("farah").mfa()
    used = totp.code_at(s.secret, s.last_step)
    r = s.c.post("/api/v2/auth/mfa/verify", json={"code": used}, headers=s.h())
    assert r.status_code == 400


def test_refresh_rotation_and_reuse_detection(login, client):
    s = login("asha")
    first, csrf1 = s.refresh_cookie, s.csrf
    r = s.refresh()
    assert r.status_code == 200
    second = r.json()
    assert "refresh_token" not in second
    raw2 = refresh_cookie_of(r)
    assert raw2 != first and second["csrf_token"] != csrf1
    # replaying the rotated token ends the whole session
    r = refresh_call(client, first, csrf1)
    assert r.status_code == 401 and r.json()["error"] == "refresh_reused"
    assert refresh_call(client, raw2, second["csrf_token"]).status_code == 401
    assert client.get("/api/v2/me", headers={"Authorization": f"Bearer {second['access_token']}"}).status_code == 401


def test_aal2_survives_refresh(login, client):
    s = login("kiran").mfa()
    r = s.refresh().json()
    assert r["aal"] == "aal2"


def test_mfa_retires_the_pre_mfa_refresh_token(login, client):
    """Security assessment live test (2026-12-30): the refresh token issued at the email code (aal1) stayed valid
    after the authenticator step and, refreshed, minted an aal2 session (the session row carries the aal). The
    second factor now retires every earlier refresh token of the session: presenting one counts as reuse."""
    s = login("kiran")
    pre, pre_csrf = s.refresh_cookie, s.csrf
    s.mfa()
    assert s.refresh_cookie != pre
    r = refresh_call(client, pre, pre_csrf)
    assert r.status_code == 401 and r.json()["error"] == "refresh_reused"
    # reuse of a retired token ends the session, as for any rotated token
    assert s.refresh().status_code == 401


def test_mfa_then_refresh_keeps_working_with_the_new_token(login, client):
    s = login("farah").mfa()
    r = s.refresh()
    assert r.status_code == 200 and r.json()["aal"] == "aal2"


def test_s7_refresh_token_only_in_an_httponly_secure_samesite_cookie(login, client):
    s = login("asha")
    cid, code = _start(client, EMAIL["ravi"])
    r = client.post("/api/v2/auth/otp/verify", json={"challenge_id": cid, "code": code})
    assert r.status_code == 200 and "refresh_token" not in r.json() and r.json()["csrf_token"]
    raw = refresh_cookie_of(r)
    assert raw not in r.text  # never in the JSON body
    sc = {h.split("=", 1)[0]: h.lower() for h in r.headers.get_list("set-cookie")}
    refresh_c, csrf_c = sc["mb_refresh"], sc["mb_csrf"]
    for part in ("httponly", "secure", "samesite=strict", "path=/api/v2/auth"):
        assert part in refresh_c, part
    assert "secure" in csrf_c and "samesite=strict" in csrf_c and "httponly" not in csrf_c
    csrf_raw = next(h for h in r.headers.get_list("set-cookie") if h.startswith("mb_csrf="))
    assert csrf_raw.split(";", 1)[0].split("=", 1)[1] == r.json()["csrf_token"]
    # a body token is no longer accepted: the endpoint reads only the cookie
    r2 = client.post("/api/v2/auth/refresh", json={"refresh_token": s.refresh_cookie})
    assert r2.status_code == 401 and r2.json()["error"] == "invalid_refresh"


def test_s7_refresh_needs_the_csrf_header(login, client):
    s = login("asha")
    assert s.refresh(csrf="").status_code == 403  # cookie alone (what a cross-site form would send)
    r = s.refresh(csrf="A" * 43)  # a guessed header
    assert r.status_code == 403 and r.json()["error"] == "csrf_failed"
    other = login("ravi")
    assert s.refresh(csrf=other.csrf).status_code == 403  # another session's CSRF value is useless
    # the refused attempts did not consume the token: the real pair still works once
    r = s.refresh()
    assert r.status_code == 200 and r.json()["aal"] == "aal1"


def test_s7_logout_clears_the_cookies(login, client):
    s = login("asha")
    r = s.post("/api/v2/auth/logout")
    assert r.status_code == 200
    cleared = [h.lower() for h in r.headers.get_list("set-cookie")]
    assert any(h.startswith("mb_refresh=") and "max-age=0" in h for h in cleared)
    assert any(h.startswith("mb_csrf=") and "max-age=0" in h for h in cleared)
    assert s.refresh().status_code == 401


def test_a5_revoked_device_gets_401_on_next_call(login, client):
    a = login("asha")
    b = login("asha")
    devices = a.get("/api/v2/devices").json()["items"]
    other = next(d for d in devices if not d["current"] and d["revoked_at"] is None)
    # M9 DEC-7: a security change needs a fresh identity check (5-minute step-up window)
    r = a.post(f"/api/v2/devices/{other['id']}/revoke")
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    assert b.get("/api/v2/me").status_code == 200
    a.reauth()
    assert a.post(f"/api/v2/devices/{other['id']}/revoke").status_code == 200
    assert b.get("/api/v2/me").status_code == 401
    assert b.refresh().status_code == 401
    assert a.get("/api/v2/me").status_code == 200


def test_cannot_revoke_someone_elses_device(login):
    a = login("asha")
    r = login("ravi")
    dev = r.get("/api/v2/devices").json()["items"][0]["id"]
    a.reauth()
    assert a.post(f"/api/v2/devices/{dev}/revoke").status_code == 404


def test_logout_ends_session(login):
    s = login("asha")
    assert s.post("/api/v2/auth/logout").status_code == 200
    assert s.get("/api/v2/me").status_code == 401


def test_a6_token_from_another_environment_is_refused(login, client):
    s = login("asha")
    claims = tokens.verify(s.tokens["access_token"], "test-secret-" + "x" * 40, env="test")
    demo_token = tokens.sign({**claims, "env": "demo"}, "test-secret-" + "x" * 40)
    assert client.get("/api/v2/me", headers={"Authorization": f"Bearer {demo_token}"}).status_code == 401
    forged = tokens.sign({**claims, "aal": "aal2"}, "wrong-secret-" + "y" * 40)
    assert client.get("/api/v2/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401


def test_aal_claim_cannot_be_raised_without_the_session(login, client):
    s = login("farah", T["clinic"])
    claims = tokens.verify(s.tokens["access_token"], "test-secret-" + "x" * 40, env="test")
    lifted = tokens.sign({**claims, "aal": "aal2"}, "test-secret-" + "x" * 40)  # even with the key, the session row says aal1
    r = client.get("/api/v2/workspaces/doctor", headers={"Authorization": f"Bearer {lifted}", "X-MB-Tenant": T["clinic"]})
    assert r.json()["error"] == "mfa_required"


def test_expired_access_token(login, client):
    s = login("asha")
    claims = tokens.verify(s.tokens["access_token"], "test-secret-" + "x" * 40, env="test")
    old = tokens.sign({**claims, "exp": int(time.time()) - 1}, "test-secret-" + "x" * 40)
    assert client.get("/api/v2/me", headers={"Authorization": f"Bearer {old}"}).status_code == 401


def test_providers_fail_closed():
    base = dict(database_url="postgresql://x", env="test", jwt_secret="z" * 40)
    with pytest.raises(RuntimeError, match="not activated"):
        make_provider(SaasSettings(**base, auth_provider="supabase"))
    with pytest.raises(RuntimeError, match="fails closed"):
        make_provider(SaasSettings(**base, auth_provider="magic"))
    with pytest.raises(ValueError):
        SaasSettings(database_url="x", env="prod", jwt_secret="z" * 40, auth_provider="local")
    with pytest.raises(ValueError):
        SaasSettings(database_url="x", env="test", jwt_secret="short", auth_provider="local")
    with pytest.raises(ValueError, match="real SAAS_JWT_SECRET"):
        SaasSettings(database_url="x", env="demo", jwt_secret="dev-only-secret-change-me-0123456789abcdef", auth_provider="local")


def test_totp_matches_rfc6238_vector():
    # RFC 6238 appendix B, SHA-1, T = 59 s -> 94287082 (8 digits); 6-digit truncation is 287082
    secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
    assert totp.code_at(secret, 59 // 30) == "287082"
