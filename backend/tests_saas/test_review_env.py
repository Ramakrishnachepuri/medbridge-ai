"""Review environment (hardening item 5, M3 design): invite-only synthetic accounts, sign-in with a
password AND an authenticator code, one-time enrolment page, health, CORS allow-list, noindex."""

from __future__ import annotations

import base64
import re

import pytest

from medbridge.saas import review, totp

from .conftest import EMAIL, refresh_call, refresh_cookie_of

TOKEN = "r" * 48
SITE = "https://medbridge-review.example.test"


@pytest.fixture
def rclient(db_url, monkeypatch):
    from fastapi.testclient import TestClient

    from medbridge.saas import settings
    from medbridge.saas.app import create_app

    monkeypatch.setenv("SAAS_ENV", "review")
    monkeypatch.setenv("SAAS_JWT_SECRET", "review-test-secret-" + "q" * 40)
    monkeypatch.setenv("SAAS_TOTP_KEY", base64.b64encode(b"T" * 32).decode())
    monkeypatch.setenv("SAAS_FIELD_KEY", base64.b64encode(b"F" * 32).decode())
    monkeypatch.setenv("SAAS_ALLOWED_ORIGINS", SITE)
    monkeypatch.setenv("SAAS_COOKIE_SAMESITE", "none")
    monkeypatch.setenv("REVIEW_BOOTSTRAP_TOKEN", TOKEN)
    settings.get_saas_settings.cache_clear()
    s = settings.get_saas_settings()
    assert review.bootstrap(s) == {"invited": 5, "newly_added": 5, "enrolled": 0}
    with TestClient(create_app()) as c:
        yield c
    settings.get_saas_settings.cache_clear()


def _enrol(c, reissue: str = "") -> dict[str, tuple[str, str]]:
    r = c.post("/api/v2/review/enrol", data={"token": TOKEN, "reissue": reissue})
    assert r.status_code == 200, r.text
    assert r.headers["cache-control"] == "no-store" and "noindex" in r.headers["x-robots-tag"]
    out = {}
    for card in r.text.split("<div class='card'>")[1:]:
        codes = re.findall(r"<code>([^<]+)</code>", card)
        email = re.search(r"([a-z0-9.]+@example\.test)", card).group(1)
        if codes:
            out[email] = (codes[0], codes[1])  # (password, authenticator secret)
    return out


def _login(c, email: str, password: str, code: str, **headers):
    return c.post("/api/v2/auth/review/login", json={"email": email, "password": password, "code": code}, headers=headers)


def _code(secret: str, offset: int = 0) -> str:
    return totp.code_at(secret, totp.current_step() + offset)


def test_review_sign_in_needs_password_and_authenticator_code(rclient, owner):
    creds = _enrol(rclient)
    assert sorted(creds) == sorted(e for e, _ in review.REVIEW_ACCOUNTS)
    pw, secret = creds[EMAIL["kiran"]]
    assert len(pw) >= 20 and len(secret) >= 32
    # code alone (wrong password) and password alone (wrong code) are both refused, the same way
    r1 = _login(rclient, EMAIL["kiran"], "not-the-password-123", _code(secret))
    r2 = _login(rclient, EMAIL["kiran"], pw, "000000" if _code(secret) != "000000" else "111111")
    assert r1.status_code == r2.status_code == 400 and r1.json() == r2.json() and r1.json()["error"] == "login_invalid"
    used = _code(secret)  # M5 flake fix: computed once, so the replay below is the SAME code even across a 30 s step boundary
    r = _login(rclient, EMAIL["kiran"], pw, used)
    assert r.status_code == 200, r.text
    tok = r.json()
    assert tok["aal"] == "aal2" and "refresh_token" not in tok and tok["csrf_token"]
    me = rclient.get("/api/v2/me", headers={"Authorization": f"Bearer {tok['access_token']}"}).json()
    assert me["mfa_satisfied"] and "doctor" in me["workspaces"]
    # replaying the same code (with the right password) is refused
    assert _login(rclient, EMAIL["kiran"], pw, used).status_code == 400
    # stored: only a scrypt hash of the password, the TOTP secret sealed
    row = owner.execute(
        "SELECT ra.password_hash, f.secret_enc, f.secret_b32 FROM mb_auth.review_accounts ra JOIN mb_auth.totp_factors f ON f.user_id = ra.user_id"
        " JOIN mb.users u ON u.id = ra.user_id WHERE u.email = %s",
        (EMAIL["kiran"],),
    ).fetchone()
    assert len(bytes(row[0])) == 50 and pw.encode() not in bytes(row[0]) and secret.encode() not in bytes(row[1]) and row[2] is None
    acts = [a for (a,) in owner.execute("SELECT outcome FROM mb.audit_log WHERE action = 'review.login' ORDER BY id")]
    assert acts.count("denied") >= 2 and "success" in acts
    # cross-site cookie for the review static site: SameSite=None, still httpOnly + Secure
    sc = next(h.lower() for h in r.headers.get_list("set-cookie") if h.startswith("mb_refresh="))
    assert "samesite=none" in sc and "secure" in sc and "httponly" in sc
    ok = refresh_call(rclient, refresh_cookie_of(r), tok["csrf_token"])
    assert ok.status_code == 200 and ok.json()["aal"] == "aal2"


def test_review_enrolment_is_one_time_and_token_gated(rclient, monkeypatch):
    assert rclient.post("/api/v2/review/enrol", data={"token": "x" * 48}).status_code == 403
    first = _enrol(rclient)
    again = rclient.post("/api/v2/review/enrol", data={"token": TOKEN}).text
    assert again.count("Already set up") == 5 and "<code>" not in again
    for pw, secret in first.values():
        assert pw not in again and secret not in again
    rotated = _enrol(rclient, reissue=EMAIL["asha"])
    assert list(rotated) == [EMAIL["asha"]] and rotated[EMAIL["asha"]] != first[EMAIL["asha"]]
    # the old password no longer works, the new one does
    old_pw, _ = first[EMAIL["asha"]]
    new_pw, new_secret = rotated[EMAIL["asha"]]
    assert _login(rclient, EMAIL["asha"], old_pw, _code(new_secret)).status_code == 400
    assert _login(rclient, EMAIL["asha"], new_pw, _code(new_secret, 1)).status_code == 200
    monkeypatch.delenv("REVIEW_BOOTSTRAP_TOKEN")
    assert rclient.get("/review/enrol").status_code == 404
    assert rclient.post("/api/v2/review/enrol", data={"token": TOKEN}).status_code == 404


def test_review_refuses_non_invited_and_email_code_sign_in(rclient):
    _enrol(rclient)
    r = _login(rclient, EMAIL["stranger"], "x" * 24, "123456")
    assert r.status_code == 400 and r.json()["error"] == "login_invalid"
    assert rclient.post("/api/v2/auth/otp/start", json={"email": EMAIL["asha"]}).status_code == 404
    assert rclient.post("/api/v2/auth/otp/verify", json={"challenge_id": "00000000-0000-0000-0000-000000000000", "code": "123456"}).status_code == 404
    assert rclient.get("/api/v2/dev/mailbox", params={"email": EMAIL["asha"]}).status_code == 404


def test_review_bootstrap_refuses_a_non_synthetic_user(db_url, owner, monkeypatch):
    from medbridge.saas import settings

    monkeypatch.setenv("SAAS_ENV", "review")
    monkeypatch.setenv("SAAS_JWT_SECRET", "review-test-secret-" + "q" * 40)
    monkeypatch.setenv("SAAS_TOTP_KEY", base64.b64encode(b"T" * 32).decode())
    monkeypatch.setenv("SAAS_FIELD_KEY", base64.b64encode(b"F" * 32).decode())
    settings.get_saas_settings.cache_clear()
    owner.execute("INSERT INTO mb.users (idp_subject, email, display_name, is_synthetic) VALUES ('local:x', 'real.person@gmail.com', 'Real', false)")
    with pytest.raises(review.ReviewError, match="non-synthetic"):
        review.bootstrap(settings.get_saas_settings())
    settings.get_saas_settings.cache_clear()


def test_health_noindex_and_cors_allow_list(rclient):
    h = rclient.get("/api/v2/health")
    assert h.status_code == 200 and h.json() == {"status": "ok", "env": "review", "database": "ok"}
    assert h.headers["x-robots-tag"] == "noindex, nofollow"
    pre = rclient.options("/api/v2/auth/refresh", headers={"Origin": SITE, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "x-mb-csrf"})
    assert pre.status_code == 200 and pre.headers["access-control-allow-origin"] == SITE and pre.headers["access-control-allow-credentials"] == "true"
    bad = rclient.options("/api/v2/auth/refresh", headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "POST"})
    assert "access-control-allow-origin" not in bad.headers
    plain = rclient.get("/api/v2/health", headers={"Origin": "https://evil.example"})
    assert "access-control-allow-origin" not in plain.headers
    r = rclient.post("/api/v2/auth/refresh", headers={"Origin": "https://evil.example", "Cookie": "mb_refresh=x", "X-MB-CSRF": "y"})
    assert r.status_code == 403 and r.json()["error"] == "origin_not_allowed"


def test_health_and_headers_outside_review(client):
    h = client.get("/api/v2/health")
    assert h.status_code == 200 and h.json()["env"] == "test"
    assert "x-robots-tag" not in h.headers  # only when SAAS_ROBOTS=noindex or on review
    assert "access-control-allow-origin" not in client.get("/api/v2/health", headers={"Origin": SITE}).headers  # no CORS unless listed
    assert client.post("/api/v2/auth/review/login", json={"email": EMAIL["asha"], "password": "x" * 20, "code": "123456"}).status_code in (404, 405)


@pytest.mark.parametrize("bad", ["*", "http://evil.example", "https://ok.example/"])
def test_allowed_origins_must_be_exact_https(bad):
    from medbridge.saas.settings import SaasSettings

    with pytest.raises(ValueError, match="SAAS_ALLOWED_ORIGINS"):
        SaasSettings(database_url="x", env="test", jwt_secret="t" * 40, auth_provider="local", allowed_origins=(bad,))


def test_review_needs_real_secrets():
    from medbridge.saas.settings import SaasSettings

    base = dict(database_url="x", env="review", auth_provider="local")
    with pytest.raises(ValueError):
        SaasSettings(**base, jwt_secret="dev-only-secret-change-me-0123456789abcdef", totp_key_b64="a", field_key_b64="b")
    with pytest.raises(ValueError, match="SAAS_TOTP_KEY"):
        SaasSettings(**base, jwt_secret="z" * 40, field_key_b64="b")
    with pytest.raises(ValueError, match="SAAS_FIELD_KEY"):
        SaasSettings(**base, jwt_secret="z" * 40, totp_key_b64="a")


def test_review_confirm_it_is_you_never_returns_a_code(rclient):
    """M9 WP-D security rule: the confirm-it-is-you code is shown on screen only in the in-browser demo
    (PGlite) build. On the review API the step is authenticator-only and no response body carries a code,
    a challenge or the authenticator secret; there is no email code and no dev mailbox to read one from."""
    creds = _enrol(rclient)
    pw, secret = creds[EMAIL["asha"]]
    r = _login(rclient, EMAIL["asha"], pw, _code(secret))
    assert r.status_code == 200, r.text
    hdr = {"Authorization": f"Bearer {r.json()['access_token']}"}
    st = rclient.post("/api/v2/auth/reauth/start", headers=hdr)
    assert st.status_code == 200, st.text
    assert st.json() == {"method": "authenticator"}
    assert not re.search(r"\b\d{6}\b", st.text) and "code" not in st.text and secret not in st.text
    v = rclient.post("/api/v2/auth/reauth/verify", json={"code": _code(secret, 1)}, headers=hdr)
    assert v.status_code == 200, v.text
    assert set(v.json()) == {"ok", "method", "fresh_for_s"} and not re.search(r"\b\d{6}\b", v.text) and secret not in v.text
    assert rclient.get("/api/v2/dev/mailbox", params={"email": EMAIL["asha"]}).status_code == 404
