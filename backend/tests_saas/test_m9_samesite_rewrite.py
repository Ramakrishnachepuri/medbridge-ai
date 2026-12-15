"""M9 S15 (Safari session persistence): the review on ONE site through the Render static-site rewrite of
/api/* to the API (render.review.yaml), with SAAS_COOKIE_SAMESITE=strict and SAAS_ALLOWED_ORIGINS = the
web origin (the same value as in the two-site mode).

Through the rewrite the API sees the browser's Origin (the web origin) while Host is the API's own host
(Render sets Host to the destination host). So the allow-list, not the own-origin rule, must decide, and
it must keep refusing every other Origin. The cookies become first-party: SameSite=Strict, no
Partitioned, host-only, Secure, httpOnly, scoped to /api/v2/auth, Max-Age = the idle window. CSRF and the
bootstrap rules are unchanged.
"""

from __future__ import annotations

import base64

import pytest

from medbridge.saas import review

from .conftest import EMAIL, refresh_cookie_of
from .test_review_env import TOKEN, _code, _enrol, _login

WEB = "https://medbridge-review-web.onrender.com"  # the page and, through the rewrite, /api/*
API_HOST = "medbridge-review-api.onrender.com"  # what the API sees as Host behind the rewrite
REWRITE = {"Host": API_HOST, "X-Forwarded-For": "203.0.113.7, 198.51.100.20", "X-Forwarded-Proto": "https"}


@pytest.fixture
def sclient(db_url, monkeypatch):
    from fastapi.testclient import TestClient

    from medbridge.saas import settings
    from medbridge.saas.app import create_app

    monkeypatch.setenv("SAAS_ENV", "review")
    monkeypatch.setenv("SAAS_JWT_SECRET", "review-test-secret-" + "s" * 40)
    monkeypatch.setenv("SAAS_TOTP_KEY", base64.b64encode(b"T" * 32).decode())
    monkeypatch.setenv("SAAS_FIELD_KEY", base64.b64encode(b"F" * 32).decode())
    monkeypatch.setenv("SAAS_ALLOWED_ORIGINS", WEB)
    monkeypatch.setenv("SAAS_COOKIE_SAMESITE", "strict")
    monkeypatch.setenv("REVIEW_BOOTSTRAP_TOKEN", TOKEN)
    settings.get_saas_settings.cache_clear()
    s = settings.get_saas_settings()
    assert s.cookie_samesite == "strict" and s.allowed_origins == (WEB,)
    assert review.bootstrap(s) == {"invited": 5, "newly_added": 5, "enrolled": 0}
    with TestClient(create_app()) as c:
        yield c
    settings.get_saas_settings.cache_clear()


def _set_cookies(r) -> dict[str, str]:
    return {h.split("=", 1)[0]: h.lower() for h in r.headers.get_list("set-cookie")}


def _sign_in(c):
    pw, secret = _enrol(c)[EMAIL["asha"]]
    r = _login(c, EMAIL["asha"], pw, _code(secret), Origin=WEB, **REWRITE)
    assert r.status_code == 200, r.text
    return r


def test_same_site_cookies_are_strict_first_party_and_not_partitioned(sclient):
    r = _sign_in(sclient)
    c = _set_cookies(r)
    for part in ("httponly", "secure", "samesite=strict", "path=/api/v2/auth", "max-age=1800"):
        assert part in c["mb_refresh"], part
    assert "domain=" not in c["mb_refresh"] and "partitioned" not in c["mb_refresh"] and "samesite=none" not in c["mb_refresh"]
    assert "httponly" not in c["mb_csrf"] and "secure" in c["mb_csrf"] and "samesite=strict" in c["mb_csrf"] and "partitioned" not in c["mb_csrf"]
    assert "refresh_token" not in r.json() and r.json()["csrf_token"]


def test_reload_through_the_rewrite_resumes_and_rotates(sclient):
    raw = refresh_cookie_of(_sign_in(sclient))
    b = sclient.post("/api/v2/auth/session", headers={"Cookie": f"mb_refresh={raw}", "Origin": WEB, **REWRITE})
    assert b.status_code == 200 and set(b.json()) == {"csrf_token"}
    r = sclient.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={raw}", "X-MB-CSRF": b.json()["csrf_token"], "Origin": WEB, **REWRITE})
    assert r.status_code == 200, r.text
    raw2 = refresh_cookie_of(r)
    assert raw2 != raw and "samesite=strict" in _set_cookies(r)["mb_refresh"]
    # the rotated-out cookie is now a reuse: the whole session ends
    b2 = sclient.post("/api/v2/auth/session", headers={"Cookie": f"mb_refresh={raw}", "Origin": WEB, **REWRITE})
    again = sclient.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={raw}", "X-MB-CSRF": b2.json()["csrf_token"], "Origin": WEB, **REWRITE})
    assert again.status_code == 401 and again.json()["error"] == "refresh_reused"


def test_host_behind_the_rewrite_never_lets_another_origin_in(sclient):
    """Host is the API's host behind the rewrite, so an Origin equal to that host, a missing Origin, any
    other onrender.com site and 'null' are all refused: only the allow-listed web origin passes."""
    raw = refresh_cookie_of(_sign_in(sclient))
    for origin in (None, f"https://{API_HOST}", "https://attacker.onrender.com", "null", "https://evil.example.test", WEB + "/"):
        h = {"Cookie": f"mb_refresh={raw}", **REWRITE, **({"Origin": origin} if origin else {})}
        r = sclient.post("/api/v2/auth/session", headers=h)
        assert r.status_code == 403 and r.json()["error"] == "origin_not_allowed", origin
        assert "access-control-allow-origin" not in r.headers
    # CSRF is unchanged: the cookie alone (what a cross-site form would send) is refused, nothing consumed
    no_csrf = sclient.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={raw}", "Origin": WEB, **REWRITE})
    assert no_csrf.status_code == 403 and no_csrf.json()["error"] == "csrf_failed"
    wrong = sclient.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={raw}", "X-MB-CSRF": "A" * 43, "Origin": WEB, **REWRITE})
    assert wrong.status_code == 403 and wrong.json()["error"] == "csrf_failed"
    b = sclient.post("/api/v2/auth/session", headers={"Cookie": f"mb_refresh={raw}", "Origin": WEB, **REWRITE})
    ok = sclient.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={raw}", "X-MB-CSRF": b.json()["csrf_token"], "Origin": WEB, **REWRITE})
    assert ok.status_code == 200


def test_logout_through_the_rewrite_clears_strict_cookies(sclient):
    r = _sign_in(sclient)
    out = sclient.post("/api/v2/auth/logout", headers={"Authorization": f"Bearer {r.json()['access_token']}", "Origin": WEB, **REWRITE})
    assert out.status_code in (200, 204), out.text
    cleared = [h.lower() for h in out.headers.get_list("set-cookie")]
    assert any(h.startswith("mb_refresh=") and "max-age=0" in h and "samesite=strict" in h and "path=/api/v2/auth" in h and "partitioned" not in h for h in cleared)
    assert any(h.startswith("mb_csrf=") and "max-age=0" in h for h in cleared)
