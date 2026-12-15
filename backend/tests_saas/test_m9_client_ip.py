"""M9 security fix: the per-IP sign-in limits can no longer be dodged with a forged X-Forwarded-For, and the
same-origin /api/* rewrite (render.review.yaml) bypasses no control.

Before the fix uvicorn ran with --proxy-headers --forwarded-allow-ips "*": every peer was trusted and the
LEFT-most X-Forwarded-For entry (written by the client; Render appends to it) became the IP. Now uvicorn runs
with --no-proxy-headers and medbridge/saas/client_ip.py trusts forwarding headers only from a configured
peer (SAAS_TRUSTED_PROXIES, default none), then True-Client-IP (SAAS_CLIENT_IP_HEADER) or the N-th
X-Forwarded-For entry from the right (SAAS_TRUSTED_PROXY_HOPS). X-Real-IP and Forwarded are never read.

The TestClient's `client=` is the TCP peer uvicorn would report with --no-proxy-headers. Rate-limit values
are pinned at the end of this file: this change touches none of them.
"""

from __future__ import annotations

import base64
import contextlib
import hashlib

import pytest

from medbridge.saas import auth, review
from medbridge.saas.client_ip import ClientIp, parse_trusted

from .conftest import EMAIL, P, T, refresh_cookie_of
from .test_review_env import TOKEN, _code, _enrol, _login

WEB = "https://medbridge-review-web.onrender.com"
API_HOST = "medbridge-review-api.onrender.com"
RENDER_LB = ("10.214.3.7", 41000)  # Render's private load balancer hop (trusted in render.review.yaml)
INTERNET = ("198.51.100.66", 50000)  # any peer that is not configured as trusted
RENDER_ENV = {"SAAS_TRUSTED_PROXIES": "10.0.0.0/8,127.0.0.1/32", "SAAS_CLIENT_IP_HEADER": "true-client-ip", "SAAS_TRUSTED_PROXY_HOPS": "3"}
PER_IP = auth.LIMITS["otp_verify_ip"][0]  # review sign-in attempts per IP (30 per 15 min, unchanged)
PER_ACCOUNT = auth.LIMITS["totp_user"][0]  # per account (5 per 5 min, unchanged)


def forged(i: int) -> dict[str, str]:
    """Every client-writable IP header, with a new value each call."""
    return {
        "X-Forwarded-For": f"203.0.113.{i % 250 + 1}",
        "X-Real-IP": f"192.0.2.{i % 250 + 1}",
        "Forwarded": f"for=198.18.0.{i % 250 + 1};proto=https",
        "True-Client-IP": f"198.18.1.{i % 250 + 1}",
        "CF-Connecting-IP": f"198.18.2.{i % 250 + 1}",
        "X-Client-IP": f"198.18.3.{i % 250 + 1}",
    }


@pytest.fixture
def make_client(db_url, monkeypatch):
    """make_client(peer, **env) -> a TestClient on the review API (same-origin mode: Strict cookie, the
    web origin allow-listed), whose TCP peer is `peer`."""
    from fastapi.testclient import TestClient

    from medbridge.saas import settings
    from medbridge.saas.app import create_app

    monkeypatch.setenv("SAAS_ENV", "review")
    monkeypatch.setenv("SAAS_JWT_SECRET", "review-test-secret-" + "s" * 40)
    monkeypatch.setenv("SAAS_TOTP_KEY", base64.b64encode(b"T" * 32).decode())
    # the seed's names were sealed with the dev/test field key; the review app reads them with the same key
    monkeypatch.setenv("SAAS_FIELD_KEY", base64.b64encode(hashlib.sha256(b"medbridge-dev-only-field-key").digest()).decode())
    monkeypatch.setenv("SAAS_ALLOWED_ORIGINS", WEB)
    monkeypatch.setenv("SAAS_COOKIE_SAMESITE", "strict")
    monkeypatch.setenv("REVIEW_BOOTSTRAP_TOKEN", TOKEN)
    for k in ("SAAS_TRUSTED_PROXIES", "SAAS_CLIENT_IP_HEADER", "SAAS_TRUSTED_PROXY_HOPS"):
        monkeypatch.delenv(k, raising=False)
    stack = contextlib.ExitStack()
    booted = []

    def _make(peer, **env):
        for k, v in env.items():
            monkeypatch.setenv(k, v)
        settings.get_saas_settings.cache_clear()
        s = settings.get_saas_settings()
        if not booted:
            assert review.bootstrap(s)["invited"] == 5
            booted.append(1)
        return stack.enter_context(TestClient(create_app(), client=peer))

    yield _make
    stack.close()
    settings.get_saas_settings.cache_clear()


def bad_login(c, i: int, headers: dict[str, str]):
    """A refused review sign-in for an unknown account (so only the per-IP limit can trip)."""
    return _login(c, f"nobody{i}@example.test", "not-the-password-123", "000000", Origin=WEB, **headers)


def assert_per_ip_limit_trips(c, headers_for):
    codes = [bad_login(c, i, headers_for(i)).status_code for i in range(PER_IP + 1)]
    assert codes[:PER_IP] == [400] * PER_IP, codes
    assert codes[PER_IP] == 429, codes


# ---------------- forged headers from an untrusted peer are ignored ----------------


def test_default_trusts_no_forwarding_header(make_client):
    """No SAAS_TRUSTED_PROXIES: X-Forwarded-For, X-Real-IP, Forwarded, True-Client-IP, CF-Connecting-IP are all
    ignored; rotating them does not escape the per-IP limit (direct call)."""
    c = make_client(INTERNET)
    assert_per_ip_limit_trips(c, forged)


def test_untrusted_peer_is_ignored_even_when_proxies_are_configured(make_client):
    """Render's settings, but the peer is not Render's hop: every header is ignored."""
    c = make_client(INTERNET, **RENDER_ENV)
    assert_per_ip_limit_trips(c, forged)


def test_untrusted_peer_through_the_rewrite_headers_is_ignored(make_client):
    """The same-origin rewrite's headers (Host = API host, X-Forwarded-For appended, X-Forwarded-Proto) from a
    peer that is not trusted change nothing."""
    c = make_client(INTERNET, **RENDER_ENV)
    assert_per_ip_limit_trips(c, lambda i: {**forged(i), "Host": API_HOST, "X-Forwarded-For": f"203.0.113.{i + 1}, 198.51.100.20", "X-Forwarded-Proto": "https"})


# ---------------- from Render's trusted hop the real client IP is used ----------------


def test_trusted_hop_uses_true_client_ip_not_the_forged_chain(make_client):
    """Direct to the API through Render's edge: Cloudflare overwrites True-Client-IP with the real client, the
    client's own X-Forwarded-For entry stays on the left. Rotating the forged entry does not help, and
    another real client keeps its own allowance."""
    c = make_client(RENDER_LB, **RENDER_ENV)
    real = "198.51.100.20"
    assert_per_ip_limit_trips(
        c,
        lambda i: {
            "True-Client-IP": real,
            "X-Forwarded-For": f"203.0.113.{i + 1}, {real}, 172.71.4.9, 10.214.3.7",
            "X-Real-IP": f"192.0.2.{i + 1}",
            "Forwarded": f"for=192.0.2.{i + 1}",
        },
    )
    other = bad_login(c, 999, {"True-Client-IP": "198.51.100.21", "X-Forwarded-For": "198.51.100.21, 172.71.4.9, 10.214.3.7"})
    assert other.status_code == 400  # a different real client is not blocked by the first one's attempts


def test_trusted_hop_via_the_static_site_rewrite(make_client):
    """Through the /api/* rewrite (Render: visitor IP appended to X-Forwarded-For and sent in True-Client-IP)
    the chain is longer; True-Client-IP still names the visitor, so the per-IP limit holds per visitor."""
    c = make_client(RENDER_LB, **RENDER_ENV)
    real = "198.51.100.30"
    chain = lambda i: f"203.0.113.{i + 1}, {real}, 172.71.4.9, 216.24.57.1, 172.71.8.8, 10.214.3.7"  # noqa: E731
    assert_per_ip_limit_trips(c, lambda i: {"Host": API_HOST, "True-Client-IP": real, "X-Forwarded-For": chain(i), "X-Forwarded-Proto": "https"})
    assert bad_login(c, 999, {"Host": API_HOST, "True-Client-IP": "198.51.100.31", "X-Forwarded-For": "198.51.100.31, 172.71.4.9, 10.214.3.7"}).status_code == 400


def test_trusted_hop_without_true_client_ip_takes_the_third_entry_from_the_right(make_client):
    c = make_client(RENDER_LB, **RENDER_ENV)
    real = "198.51.100.40"
    assert_per_ip_limit_trips(c, lambda i: {"X-Forwarded-For": f"203.0.113.{i + 1}, 192.0.2.{i + 1}, {real}, 172.71.4.9, 10.214.3.7"})


def test_trusted_hop_with_a_short_chain_or_junk_falls_back_to_the_peer(make_client):
    """Too few entries, or values that are not IP addresses: the peer (one shared bucket), never a forged value."""
    c = make_client(RENDER_LB, SAAS_TRUSTED_PROXIES="10.0.0.0/8", SAAS_TRUSTED_PROXY_HOPS="3")
    assert_per_ip_limit_trips(c, lambda i: {"X-Forwarded-For": f"203.0.113.{i + 1}, 172.71.4.9"} if i % 2 else {"X-Forwarded-For": f"x{i}, not-an-ip, 10.0.0.1"})


# ---------------- unit: the resolver ----------------


class _Req:
    def __init__(self, peer: str, headers: dict[str, str]):
        from starlette.datastructures import Headers

        self.client = type("C", (), {"host": peer})() if peer else None
        self.headers = Headers(headers=headers)


def test_resolver_rules():
    off = ClientIp()
    assert off.of(_Req("198.51.100.1", {"X-Forwarded-For": "1.2.3.4", "X-Real-IP": "1.2.3.5", "True-Client-IP": "1.2.3.6"})) == "198.51.100.1"
    assert off.of(_Req("", {"X-Forwarded-For": "1.2.3.4"})) == "0.0.0.0"
    r = ClientIp(trusted=parse_trusted("10.0.0.0/8, 127.0.0.1"), header="true-client-ip", hops=3)
    assert r.of(_Req("10.1.1.1", {"True-Client-IP": "198.51.100.9"})) == "198.51.100.9"
    assert r.of(_Req("10.1.1.1", {"True-Client-IP": "junk", "X-Forwarded-For": "6.6.6.6, 198.51.100.9, 172.71.0.1, 10.0.0.2"})) == "198.51.100.9"
    assert r.of(_Req("10.1.1.1", {"X-Real-IP": "6.6.6.6", "Forwarded": "for=6.6.6.6"})) == "10.1.1.1"  # never read
    assert r.of(_Req("10.1.1.1", {"X-Forwarded-For": "6.6.6.6, 10.0.0.2"})) == "10.1.1.1"  # short chain
    assert r.of(_Req("127.0.0.1", {"X-Forwarded-For": "[2001:db8::1]:443, 172.71.0.1, 10.0.0.2"})) == "2001:db8::1"
    assert r.of(_Req("11.0.0.1", {"True-Client-IP": "198.51.100.9"})) == "11.0.0.1"  # untrusted peer
    with pytest.raises(ValueError, match=r"'\*' is not allowed"):
        parse_trusted("*")
    with pytest.raises(ValueError):
        parse_trusted("10.0.0.0/8,render")
    with pytest.raises(ValueError):
        ClientIp(hops=11)


def test_settings_refuse_trusting_everyone(monkeypatch):
    from medbridge.saas import settings

    monkeypatch.setenv("SAAS_TRUSTED_PROXIES", "*")
    settings.get_saas_settings.cache_clear()
    with pytest.raises(ValueError, match="not allowed"):
        settings.get_saas_settings()
    monkeypatch.delenv("SAAS_TRUSTED_PROXIES")
    settings.get_saas_settings.cache_clear()
    assert settings.get_saas_settings().client_ip == ClientIp()  # default: trust none
    settings.get_saas_settings.cache_clear()


# ---------------- the same-origin rewrite bypasses nothing ----------------

REWRITE = {"Host": API_HOST, "Origin": WEB, "X-Forwarded-For": "203.0.113.7, 198.51.100.20", "X-Forwarded-Proto": "https"}


def _sign_in(c, who: str = "asha"):
    pw, secret = _enrol(c)[EMAIL[who]]
    r = _login(c, EMAIL[who], pw, _code(secret), **REWRITE)
    assert r.status_code == 200, r.text
    return r


def test_rewrite_unauthenticated_calls_are_401(make_client):
    c = make_client(RENDER_LB, **RENDER_ENV)
    for path in ("/api/v2/workspaces/patient", "/api/v2/patient/profiles", f"/api/v2/patient/{P['asha']}/records"):
        assert c.get(path, headers=REWRITE).status_code == 401, path
        assert c.get(path, headers={**REWRITE, "Authorization": "Bearer not-a-token"}).status_code == 401, path
    # a refresh cookie alone (no CSRF) refreshes nothing, and without a cookie the refresh is 401/403
    assert c.post("/api/v2/auth/refresh", headers=REWRITE).status_code in (401, 403)


def test_rewrite_csrf_and_foreign_origin_are_403(make_client):
    c = make_client(RENDER_LB, **RENDER_ENV)
    raw = refresh_cookie_of(_sign_in(c))
    ck = {"Cookie": f"mb_refresh={raw}"}
    assert c.post("/api/v2/auth/refresh", headers={**REWRITE, **ck}).json()["error"] == "csrf_failed"
    r = c.post("/api/v2/auth/refresh", headers={**REWRITE, **ck, "X-MB-CSRF": "A" * 43})
    assert r.status_code == 403 and r.json()["error"] == "csrf_failed"
    for origin in ("https://attacker.onrender.com", f"https://{API_HOST}", "null"):
        r = c.post("/api/v2/auth/session", headers={**REWRITE, **ck, "Origin": origin})
        assert r.status_code == 403 and r.json()["error"] == "origin_not_allowed", origin
    b = c.post("/api/v2/auth/session", headers={**REWRITE, **ck})
    assert c.post("/api/v2/auth/refresh", headers={**REWRITE, **ck, "X-MB-CSRF": b.json()["csrf_token"]}).status_code == 200  # nothing used up


def test_rewrite_per_account_limit_still_trips_at_the_sixth_attempt(make_client):
    """5 per 5 minutes per account, unchanged: the 6th try is refused even with the right password and code,
    whatever IP the headers claim, through the rewrite."""
    c = make_client(RENDER_LB, **RENDER_ENV)
    pw, secret = _enrol(c)[EMAIL["kiran"]]
    codes = []
    for i in range(PER_ACCOUNT):
        h = {**REWRITE, "True-Client-IP": f"198.51.100.{100 + i}", "X-Forwarded-For": f"198.51.100.{100 + i}, 172.71.0.1, 10.0.0.2"}
        codes.append(_login(c, EMAIL["kiran"], "not-the-password-123", _code(secret), **h).status_code)
    assert codes == [400] * PER_ACCOUNT
    sixth = _login(c, EMAIL["kiran"], pw, _code(secret), **{**REWRITE, "True-Client-IP": "198.51.100.200"})
    assert sixth.status_code == 429 and "access_token" not in sixth.text


def test_rewrite_tenant_header_tampering_is_denied(make_client, owner):
    c = make_client(RENDER_LB, **RENDER_ENV)
    tok = _sign_in(c).json()["access_token"]
    h = {**REWRITE, "Authorization": f"Bearer {tok}"}
    assert c.get("/api/v2/workspaces/patient", headers=h).status_code == 200
    for t in (T["clinic"], T["solo"], T["org"], T["orgclinic"]):
        r = c.get("/api/v2/workspaces/patient", headers={**h, "X-MB-Tenant": t})
        assert r.status_code == 403 and r.json()["error"] == "not_a_member", t
    assert c.get("/api/v2/workspaces/patient", headers={**h, "X-MB-Tenant": "not-a-uuid"}).status_code in (400, 403, 404, 422)  # refused, never the workspace
    # another patient's records stay closed to Asha
    assert c.get(f"/api/v2/patient/{P['ravi']}/records", headers=h).status_code in (403, 404)


def test_rewrite_proxy_headers_grant_nothing(make_client):
    """What the proxy hop adds (Host = API host, X-Forwarded-For, X-Forwarded-Proto) plus every other
    infrastructure-looking header is not an identity, a tenant, a CSRF value or an origin the API honours."""
    c = make_client(RENDER_LB, **RENDER_ENV)
    extra = {
        "X-Forwarded-Host": WEB.split("//")[1],
        "X-Forwarded-User": EMAIL["kiran"],
        "X-Original-URL": "/api/v2/health",
        "X-Real-IP": "127.0.0.1",
        "Forwarded": "for=127.0.0.1;host=localhost;proto=https",
        "True-Client-IP": "127.0.0.1",
    }
    assert c.get("/api/v2/workspaces/patient", headers={**REWRITE, **extra}).status_code == 401
    # Origin-like headers do not stand in for Origin
    r = c.post("/api/v2/auth/session", headers={"Host": API_HOST, "X-Forwarded-Host": "medbridge-review-web.onrender.com", "Referer": WEB + "/"})
    assert r.status_code == 403
    tok = _sign_in(c).json()["access_token"]
    r = c.get("/api/v2/workspaces/patient", headers={**REWRITE, **extra, "Authorization": f"Bearer {tok}", "X-Forwarded-Tenant": T["clinic"]})
    assert r.status_code == 200  # an unknown header is not X-MB-Tenant: still Asha's own (platform) workspace


# ---------------- the limits themselves are unchanged ----------------


def test_rate_limit_values_are_unchanged():
    assert auth.LIMITS == {
        "otp_start_email": (5, 900),
        "otp_start_ip": (20, 900),
        "otp_verify_ip": (30, 900),
        "totp_user": (5, 300),
        "review_enrol_ip": (10, 900),
    }


# ---------------- a real uvicorn with the Blueprint's own start flags ----------------


def _blueprint_uvicorn_flags() -> list[str]:
    import shlex
    from pathlib import Path

    # the API service's startCommand (a folded YAML block ending before healthCheckPath); plain text so the
    # test needs no YAML library
    text = (Path(__file__).resolve().parents[2] / "render.review.yaml").read_text(encoding="utf-8")
    block = text.split("name: medbridge-review-api", 1)[1].split("startCommand:", 1)[1].split("healthCheckPath:", 1)[0]
    cmd = shlex.split(" ".join(line.strip() for line in block.splitlines() if not line.strip().startswith("#")).split("exec uvicorn ", 1)[1])
    out, skip = [], False
    for a in cmd:  # keep the flags, replace host/port with a local free port
        if skip:
            skip = False
            continue
        if a in ("--host", "--port"):
            skip = True
            continue
        out.append(a)
    assert "--forwarded-allow-ips" not in out and "--proxy-headers" not in out and "--no-proxy-headers" in out
    return out


def test_real_uvicorn_with_blueprint_flags_ignores_forged_headers(db_url, monkeypatch):
    """Over a real socket (peer 127.0.0.1, not trusted by default), the start command in render.review.yaml
    gives every forged X-Forwarded-For / X-Real-IP / Forwarded / True-Client-IP one bucket."""
    import os
    import socket
    import subprocess
    import sys
    import time
    from pathlib import Path

    import httpx

    flags = _blueprint_uvicorn_flags()
    with socket.socket() as so:
        so.bind(("127.0.0.1", 0))
        port = so.getsockname()[1]
    env = {k: v for k, v in os.environ.items() if not k.startswith("SAAS_TRUSTED") and k != "SAAS_CLIENT_IP_HEADER"}
    env.update(
        SAAS_ENV="review",
        SAAS_DATABASE_URL=db_url,
        AUTH_PROVIDER="local",
        SAAS_JWT_SECRET="review-test-secret-" + "s" * 40,
        SAAS_TOTP_KEY=base64.b64encode(b"T" * 32).decode(),
        SAAS_FIELD_KEY=base64.b64encode(b"F" * 32).decode(),
        SAAS_ALLOWED_ORIGINS=WEB,
        SAAS_COOKIE_SAMESITE="strict",
        SAAS_ASSISTANT_RETRIEVER="keyword",
    )
    p = subprocess.Popen(
        [sys.executable, "-m", "uvicorn", *flags, "--host", "127.0.0.1", "--port", str(port), "--log-level", "warning"],
        cwd=Path(__file__).resolve().parents[1],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    try:
        base = f"http://127.0.0.1:{port}"
        for _ in range(150):
            try:
                if httpx.get(base + "/api/v2/health", timeout=2, trust_env=False).status_code == 200:
                    break
            except httpx.HTTPError:
                pass
            if p.poll() is not None:
                pytest.fail(p.stderr.read().decode()[-2000:])
            time.sleep(0.2)
        with httpx.Client(base_url=base, timeout=30, trust_env=False) as h:
            rs = [
                h.post(
                    "/api/v2/auth/review/login",
                    json={"email": f"nobody{i}@example.test", "password": "not-the-password-123", "code": "000000"},
                    headers={"Origin": WEB, **forged(i)},
                )
                for i in range(PER_IP + 1)
            ]
        codes = [r.status_code for r in rs]
        assert codes[:PER_IP] == [400] * PER_IP and codes[PER_IP] == 429, (codes, rs[0].text)
    finally:
        p.terminate()
        try:
            p.wait(timeout=20)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait(timeout=10)
