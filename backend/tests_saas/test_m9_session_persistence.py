"""M9 DEC-7: stay signed in after a page reload, safely.

The web app keeps the access token and the CSRF value in memory only (no browser storage). After a
reload it calls POST /api/v2/auth/session (refresh cookie + strict Origin check) for the CSRF value of
the cookie it holds, then POST /api/v2/auth/refresh with it. These tests cover that bootstrap, the CSRF
and Origin refusals, idle and absolute expiry, rotation with reuse detection, sign-out with the cookie
alone, signing out every other session, the fresh identity check for security changes, MFA on a fresh
sign-in, role and workspace isolation after a refresh, and the cookie flags.
"""

from __future__ import annotations

import pytest

from medbridge.saas.settings import SaasSettings

from .conftest import EMAIL, T, U, refresh_cookie_of
from .test_review_env import SITE, _code, _enrol, _login, rclient  # noqa: F401  (rclient is a fixture)

OWN = "http://testserver"  # the TestClient's own origin (no allow-list in the test environment)


def bootstrap(client, raw: str | None, origin: str | None = OWN):
    h = {}
    if raw is not None:
        h["Cookie"] = f"mb_refresh={raw}"
    if origin is not None:
        h["Origin"] = origin
    return client.post("/api/v2/auth/session", headers=h)


def reload_resume(client, raw: str, origin: str | None = OWN):
    """What the web app does after a reload: CSRF bootstrap, then refresh with that value."""
    b = bootstrap(client, raw, origin)
    assert b.status_code == 200, b.text
    assert set(b.json()) == {"csrf_token"}  # no token, no user details
    h = {"Cookie": f"mb_refresh={raw}", "X-MB-CSRF": b.json()["csrf_token"]}
    if origin:
        h["Origin"] = origin
    return client.post("/api/v2/auth/refresh", headers=h)


def bearer(tok: str, tenant: str | None = None) -> dict:
    h = {"Authorization": f"Bearer {tok}"}
    if tenant:
        h["X-MB-Tenant"] = tenant
    return h


# ---------------------------------------------------------------- reload keeps the session
def test_reload_resumes_the_same_session_with_a_rotated_token(login, client, owner):
    s = login("asha")
    b = bootstrap(client, s.refresh_cookie)
    assert b.status_code == 200 and b.json()["csrf_token"] == s.csrf  # the value for exactly this cookie
    r = reload_resume(client, s.refresh_cookie)
    assert r.status_code == 200, r.text
    tok = r.json()
    assert "refresh_token" not in tok and tok["mfa"] == "not_required"
    raw2 = refresh_cookie_of(r)
    assert raw2 != s.refresh_cookie
    me = client.get("/api/v2/me", headers=bearer(tok["access_token"])).json()
    assert me["user_id"] == U["asha"] and me["workspaces"] == ["patient"]
    # still one session: a reload does not start a new one
    n = owner.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (U["asha"],)).fetchone()[0]
    assert n == 1
    # and a second reload works from the rotated cookie
    assert reload_resume(client, raw2).status_code == 200


def test_bootstrap_needs_the_cookie_and_an_allowed_origin(login, client):
    s = login("asha")
    assert bootstrap(client, None).json()["error"] == "no_session"
    assert bootstrap(client, None).status_code == 401
    for origin in (None, "https://evil.example.test", "http://testserver.evil.test", "null", "https://medbridge-review-web.onrender.com"):
        r = bootstrap(client, s.refresh_cookie, origin)
        assert r.status_code == 403 and r.json()["error"] == "origin_not_allowed", origin
        assert "csrf_token" not in r.json()


def test_refresh_refuses_a_missing_or_wrong_csrf_and_a_foreign_origin(login, client):
    s = login("asha")
    assert s.refresh(csrf="").status_code == 403
    assert s.refresh(csrf="B" * 43).json()["error"] == "csrf_failed"
    r = client.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={s.refresh_cookie}", "X-MB-CSRF": s.csrf, "Origin": "https://evil.example.test"})
    assert r.status_code == 403 and r.json()["error"] == "origin_not_allowed"
    # none of the refused calls used the token up
    assert reload_resume(client, s.refresh_cookie).status_code == 200


def test_allow_listed_cross_site_origin_only(rclient):  # noqa: F811
    """Review: web and API on two onrender.com sites (onrender.com is on the Public Suffix List, so
    every subdomain is its own site). Only the allow-listed web origin may bootstrap or refresh."""
    pw, secret = _enrol(rclient)[EMAIL["asha"]]
    r = _login(rclient, EMAIL["asha"], pw, _code(secret), Origin=SITE)
    assert r.status_code == 200, r.text
    raw = refresh_cookie_of(r)
    for origin in (None, "https://medbridge-review-api.onrender.com", "https://attacker.onrender.com", "http://medbridge-review.example.test"):
        assert bootstrap(rclient, raw, origin).status_code == 403, origin
    b = bootstrap(rclient, raw, SITE)
    assert b.status_code == 200 and b.headers["access-control-allow-origin"] == SITE and b.headers["access-control-allow-credentials"] == "true"
    bad = rclient.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={raw}", "X-MB-CSRF": b.json()["csrf_token"], "Origin": "https://attacker.onrender.com"})
    assert bad.status_code == 403 and "access-control-allow-origin" not in bad.headers
    ok = reload_resume(rclient, raw, SITE)
    assert ok.status_code == 200 and ok.json()["aal"] == "aal2"
    # the CORS preflight for the bootstrap is answered for the web origin only
    pre = rclient.options("/api/v2/auth/session", headers={"Origin": SITE, "Access-Control-Request-Method": "POST"})
    assert pre.status_code == 200 and pre.headers["access-control-allow-origin"] == SITE
    evil = rclient.options("/api/v2/auth/session", headers={"Origin": "https://attacker.onrender.com", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in evil.headers


# ---------------------------------------------------------------- cookie flags
def _cookie_headers(r) -> dict[str, str]:
    return {h.split("=", 1)[0]: h.lower() for h in r.headers.get_list("set-cookie")}


def test_cookie_flags_one_site(login, client):
    s = login("asha")
    r = reload_resume(client, s.refresh_cookie)
    c = _cookie_headers(r)
    for part in ("httponly", "secure", "samesite=strict", "path=/api/v2/auth", "max-age=1800"):
        assert part in c["mb_refresh"], part
    assert "domain=" not in c["mb_refresh"] and "partitioned" not in c["mb_refresh"]
    assert "httponly" not in c["mb_csrf"] and "secure" in c["mb_csrf"] and "samesite=strict" in c["mb_csrf"]
    # the bootstrap sets no cookie and returns no token
    b = bootstrap(client, refresh_cookie_of(r))
    assert not b.headers.get_list("set-cookie") and "access_token" not in b.json()


def test_cookie_flags_cross_site_are_none_secure_partitioned(rclient):  # noqa: F811
    pw, secret = _enrol(rclient)[EMAIL["asha"]]
    r = _login(rclient, EMAIL["asha"], pw, _code(secret), Origin=SITE)
    c = _cookie_headers(r)
    for part in ("httponly", "secure", "samesite=none", "path=/api/v2/auth", "partitioned"):
        assert part in c["mb_refresh"], part
    assert "domain=" not in c["mb_refresh"]
    tok = r.json()
    out = rclient.post("/api/v2/auth/logout", headers={**bearer(tok["access_token"]), "Origin": SITE})
    cleared = [h.lower() for h in out.headers.get_list("set-cookie")]
    assert any(h.startswith("mb_refresh=") and "max-age=0" in h and "partitioned" in h and "path=/api/v2/auth" in h for h in cleared)


# ---------------------------------------------------------------- expiry
def test_idle_expiry_ends_the_session(login, client, owner):
    s = login("asha")
    # just inside the idle window: still fine
    owner.execute(
        "UPDATE mb_auth.refresh_tokens t SET created_at = now() - interval '29 minutes' FROM mb_auth.sessions x WHERE x.id = t.session_id AND x.user_id = %s", (U["asha"],)
    )
    r = reload_resume(client, s.refresh_cookie)
    assert r.status_code == 200
    raw = refresh_cookie_of(r)
    owner.execute(
        "UPDATE mb_auth.refresh_tokens t SET created_at = now() - interval '31 minutes' FROM mb_auth.sessions x WHERE x.id = t.session_id AND x.user_id = %s", (U["asha"],)
    )
    r = reload_resume(client, raw)
    assert r.status_code == 401 and r.json()["error"] == "session_expired"
    assert any(h.startswith("mb_refresh=") and "max-age=0" in h.lower() for h in r.headers.get_list("set-cookie"))
    assert owner.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (U["asha"],)).fetchone()[0] == 0
    assert owner.execute("SELECT details->>'reason' FROM mb.audit_log WHERE action = 'session.expire' ORDER BY id DESC LIMIT 1").fetchone()[0] == "idle"
    # the access token of the ended session stops working at once, and the expired token stays refused
    assert client.get("/api/v2/me", headers=bearer(s.tokens["access_token"])).status_code == 401
    assert reload_resume(client, raw).status_code == 401


def test_absolute_expiry_ends_the_session_even_when_active(login, client, owner):
    s = login("asha")
    owner.execute("UPDATE mb_auth.sessions SET expires_at = now() - interval '1 second' WHERE user_id = %s", (U["asha"],))
    r = reload_resume(client, s.refresh_cookie)
    assert r.status_code == 401 and r.json()["error"] == "session_expired"
    assert owner.execute("SELECT details->>'reason' FROM mb.audit_log WHERE action = 'session.expire' ORDER BY id DESC LIMIT 1").fetchone()[0] == "absolute"
    # the 12-hour limit is a database rule too
    with pytest.raises(Exception, match="check"):
        owner.execute("UPDATE mb_auth.sessions SET expires_at = created_at + interval '13 hours' WHERE user_id = %s", (U["asha"],))


def test_idle_window_setting_is_bounded():
    base = dict(database_url="x", env="test", jwt_secret="t" * 40, auth_provider="local")
    assert SaasSettings(**base).session_idle_s == 1800
    for bad in (0, 299, 12 * 3600 + 1):
        with pytest.raises(ValueError, match="SAAS_SESSION_IDLE_S"):
            SaasSettings(**base, session_idle_s=bad)


def test_inactive_account_cannot_refresh(login, client, owner):
    s = login("ravi")
    owner.execute("UPDATE mb.users SET status = 'suspended' WHERE id = %s", (U["ravi"],))
    r = reload_resume(client, s.refresh_cookie)
    assert r.status_code == 401 and r.json()["error"] == "session_ended"


# ---------------------------------------------------------------- rotation, reuse, revocation
def test_reuse_of_a_rotated_cookie_after_reload_ends_the_session(login, client, owner):
    s = login("asha")
    stolen = s.refresh_cookie
    r = reload_resume(client, stolen)  # the real tab reloads: rotation
    assert r.status_code == 200
    fresh = refresh_cookie_of(r)
    # a copy of the old cookie is replayed through the same bootstrap
    replay = reload_resume(client, stolen)
    assert replay.status_code == 401 and replay.json()["error"] == "refresh_reused"
    # the whole session is gone: the newest cookie and the newest access token too
    assert reload_resume(client, fresh).status_code == 401
    assert client.get("/api/v2/me", headers=bearer(r.json()["access_token"])).status_code == 401
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'session.refresh_reuse' AND actor_user_id = %s", (U["asha"],)).fetchone()[0] == 1


def test_revoked_session_cannot_refresh(login, client, owner):
    s = login("asha")
    owner.execute("UPDATE mb_auth.sessions SET revoked_at = now() WHERE user_id = %s", (U["asha"],))
    r = reload_resume(client, s.refresh_cookie)
    assert r.status_code == 401 and r.json()["error"] == "session_ended"


def test_logout_then_reload_stays_signed_out(login, client, owner):
    s = login("asha")
    r = client.post("/api/v2/auth/logout", headers={**s.h(), "Cookie": f"mb_refresh={s.refresh_cookie}", "X-MB-CSRF": s.csrf, "Origin": OWN})
    assert r.status_code == 200
    cleared = [h.lower() for h in r.headers.get_list("set-cookie")]
    assert any(h.startswith("mb_refresh=") and "max-age=0" in h for h in cleared)
    # even a browser that kept the cookie cannot come back
    assert reload_resume(client, s.refresh_cookie).json()["error"] == "session_ended"
    assert client.get("/api/v2/me", headers=s.h()).status_code == 401


def test_logout_with_the_cookie_alone_after_the_access_token_expired(login, client, owner):
    s = login("asha")
    # no access token (expired or lost on reload): cookie + CSRF header end the session
    no_csrf = client.post("/api/v2/auth/logout", headers={"Cookie": f"mb_refresh={s.refresh_cookie}", "Origin": OWN})
    assert no_csrf.status_code == 401  # the cookie alone (what a cross-site form sends) ends nothing
    assert owner.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (U["asha"],)).fetchone()[0] == 1
    foreign = client.post("/api/v2/auth/logout", headers={"Cookie": f"mb_refresh={s.refresh_cookie}", "X-MB-CSRF": s.csrf, "Origin": "https://evil.example.test"})
    assert foreign.status_code == 403
    r = client.post("/api/v2/auth/logout", headers={"Cookie": f"mb_refresh={s.refresh_cookie}", "X-MB-CSRF": s.csrf, "Origin": OWN})
    assert r.status_code == 200
    assert owner.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (U["asha"],)).fetchone()[0] == 0
    assert client.get("/api/v2/me", headers=s.h()).status_code == 401
    assert reload_resume(client, s.refresh_cookie).status_code == 401


def test_sign_out_every_other_session_needs_a_fresh_identity_check(login, client, owner):
    a = login("asha")
    b = login("asha")
    c = login("asha")
    r = a.post("/api/v2/auth/sessions/revoke-others")
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    assert b.get("/api/v2/me").status_code == 200
    a.reauth()
    r = a.post("/api/v2/auth/sessions/revoke-others")
    assert r.status_code == 200 and r.json()["revoked"] == 2
    for other in (b, c):
        assert other.get("/api/v2/me").status_code == 401
        assert reload_resume(client, other.refresh_cookie).status_code == 401
    assert a.get("/api/v2/me").status_code == 200
    assert reload_resume(client, a.refresh_cookie).status_code == 200
    devs = {d["current"]: d for d in client.get("/api/v2/devices", headers=a.h()).json()["items"] if d["current"] or d["revoked_at"]}
    assert devs[True]["revoked_at"] is None
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'session.revoke_others' AND outcome = 'success'").fetchone()[0] == 1
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'session.revoke_others' AND outcome = 'denied'").fetchone()[0] == 1
    # another person's sessions are untouched
    r2 = login("ravi")
    a.post("/api/v2/auth/sessions/revoke-others")
    assert r2.get("/api/v2/me").status_code == 200


def test_reload_does_not_refresh_the_identity_check(login, client, owner):
    k = login("kiran", T["solo"], mfa=True)
    owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '6 minutes', reauth_at = NULL WHERE user_id = %s", (U["kiran"],))
    r = reload_resume(client, k.refresh_cookie)
    assert r.status_code == 200 and r.json()["aal"] == "aal2"
    k.tokens = r.json()
    assert k.post("/api/v2/auth/sessions/revoke-others").json()["error"] == "step_up_required"


# ---------------------------------------------------------------- MFA, roles and workspaces
def test_mfa_still_required_on_a_fresh_sign_in_and_kept_across_reload(login, client):
    k = login("kiran", T["solo"], mfa=True)  # aal2 in this session
    fresh = login("kiran", T["solo"])  # a new sign-in is aal1 however recent the other session's MFA
    assert fresh.tokens["aal"] == "aal1" and fresh.tokens["mfa"] == "verify_required"
    assert fresh.get("/api/v2/workspaces/doctor").json()["error"] == "mfa_required"
    # reloading the half-signed-in page does not skip the authenticator step
    r = reload_resume(client, fresh.refresh_cookie)
    assert r.json()["aal"] == "aal1" and r.json()["mfa"] == "verify_required"
    assert client.get("/api/v2/workspaces/doctor", headers=bearer(r.json()["access_token"], T["solo"])).json()["error"] == "mfa_required"
    # the signed-in session keeps aal2 across a reload
    r = reload_resume(client, k.refresh_cookie)
    assert r.json()["aal"] == "aal2" and r.json()["mfa"] == "done"
    assert client.get("/api/v2/workspaces/doctor", headers=bearer(r.json()["access_token"], T["solo"])).status_code == 200


def test_roles_and_workspaces_unchanged_after_reload(login, client):
    asha = login("asha")
    r = reload_resume(client, asha.refresh_cookie).json()["access_token"]
    me = client.get("/api/v2/me", headers=bearer(r)).json()
    assert me["workspaces"] == ["patient"]
    for ws, tenant in (("doctor", T["solo"]), ("admin", T["clinic"]), ("admin", T["platform"])):
        assert client.get(f"/api/v2/workspaces/{ws}", headers=bearer(r, tenant)).status_code in (403, 404)
    # a doctor of one practice stays out of another clinic's data after a reload
    k = login("kiran", T["solo"], mfa=True)
    kr = reload_resume(client, k.refresh_cookie).json()["access_token"]
    assert client.get("/api/v2/workspaces/doctor", headers=bearer(kr, T["solo"])).status_code == 200
    assert client.get("/api/v2/workspaces/admin", headers=bearer(kr, T["org"])).status_code in (403, 404)
    assert client.get("/api/v2/workspaces/admin", headers=bearer(kr, T["platform"])).status_code in (403, 404)
