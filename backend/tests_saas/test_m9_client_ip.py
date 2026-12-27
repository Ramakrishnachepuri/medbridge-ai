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
from medbridge.saas.client_ip import CLOUDFLARE_RANGES, MAX_WALK, ClientIp, ViaRewrite, parse_rewrite, parse_trusted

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
    for k in ("SAAS_TRUSTED_PROXIES", "SAAS_CLIENT_IP_HEADER", "SAAS_TRUSTED_PROXY_HOPS", "SAAS_REWRITE_PROXIES"):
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


def _blueprint_uvicorn_flags(blueprint: str = "render.review.yaml", service: str = "medbridge-review-api") -> list[str]:
    import shlex
    from pathlib import Path

    # the API service's startCommand (a folded YAML block ending before healthCheckPath); plain text so the
    # test needs no YAML library
    text = (Path(__file__).resolve().parents[2] / blueprint).read_text(encoding="utf-8")
    block = text.split(f"name: {service}", 1)[1].split("startCommand:", 1)[1]
    block = min((block.split(k, 1)[0] for k in ("healthCheckPath:", "envVars:")), key=len)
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
    env = {k: v for k, v in os.environ.items() if not k.startswith("SAAS_TRUSTED") and k not in ("SAAS_CLIENT_IP_HEADER", "SAAS_REWRITE_PROXIES")}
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


# ================= the static-site /api/* rewrite from Render's outbound range (finding 2026-12-21) =================
#
# Production, 2026-12-21: a refused sign-in sent through the web service's /api/* rewrite was counted under
# the Render outbound address 74.220.48.242 (Cloudflare in front of the API saw the rewrite proxy coming from
# Render's shared egress and set True-Client-IP to it), so every browser user shared one per-IP bucket.
# With SAAS_REWRITE_PROXIES (Render's outbound CIDRs) the visitor comes from X-Forwarded-For, right to left
# past Render / Cloudflare / private hops, and each per-IP kind also counts in "<kind>:rewrite".
#
# Visitor addresses below must be global (documentation ranges such as 198.51.100.0/24 are not global and
# are deliberately not taken as a visitor), so the tests use 11.x.y.z (a global, non-Render, non-Cloudflare
# block) for visitors.

REWRITE_EGRESS = "74.220.48.242"  # the observed rewrite egress (Oregon range, PTR oregon-egress.render.com)
RENDER_SG = "74.220.52.17"  # a Singapore egress address (a Render-hosted caller in the API's region)
CF_API_EDGE = "172.71.8.8"  # Cloudflare in front of the API (172.64.0.0/13)
CF_WEB_EDGE = "162.158.1.20"  # Cloudflare in front of the static site (162.158.0.0/15)
PROD_ENV = {**RENDER_ENV, "SAAS_REWRITE_PROXIES": "74.220.48.0/20"}
AGG = auth.REWRITE_LIMITS["otp_verify_ip"][0]  # 300 = 10 x 30 per 15 min


def via_rewrite(visitor: str, forged_left: str = "", layout: int = 0) -> dict[str, str]:
    """Headers the API sees for a browser request through the rewrite. Render does not document how many
    entries the rewrite appends, so three layouts: the visitor alone, the visitor + the static site's
    Cloudflare edge, and that + a private hop. Cloudflare in front of the API appends the egress and the
    Render load balancer appends the API edge."""
    mid = [visitor, *([CF_WEB_EDGE] if layout >= 1 else []), *(["10.17.0.4"] if layout >= 2 else [])]
    chain = [*([forged_left] if forged_left else []), *mid, REWRITE_EGRESS, CF_API_EDGE]
    return {"Host": API_HOST, "True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": ", ".join(chain), "X-Forwarded-Proto": "https"}


@pytest.mark.parametrize("layout", [0, 1, 2])
def test_rewrite_from_render_egress_gives_each_visitor_its_own_bucket(make_client, layout):
    """The per-IP limit holds per visitor through the rewrite (forged left entries rotate on every try and
    change nothing), and a second visitor through the same egress keeps its own allowance."""
    c = make_client(RENDER_LB, **PROD_ENV)
    assert_per_ip_limit_trips(c, lambda i: {**via_rewrite("11.20.30.40", f"11.9.{i // 250}.{i % 250 + 1}", layout), "X-Real-IP": f"11.8.0.{i % 250 + 1}"})
    assert bad_login(c, 999, via_rewrite("11.20.30.41", "11.20.30.40", layout)).status_code == 400


def test_rewrite_forged_entries_never_choose_the_bucket():
    """Forged entries on the left (a client-written X-Forwarded-For, X-Real-IP, Forwarded, CF-Connecting-IP)
    never become the IP; only the entry the rewrite appended does."""
    r = ClientIp(trusted=parse_trusted("10.0.0.0/8,127.0.0.1/32"), header="true-client-ip", hops=3, rewrite=parse_rewrite("74.220.48.0/20"))
    for layout in (0, 1, 2):
        h = via_rewrite("11.20.30.40", "11.6.6.6, 11.7.7.7", layout)
        h.update({"X-Real-IP": "11.5.5.5", "Forwarded": "for=11.4.4.4", "CF-Connecting-IP": "11.3.3.3"})
        got = r.of(_Req("10.214.3.7", h))
        assert got == "11.20.30.40" and isinstance(got, ViaRewrite), (layout, got)


def test_render_hosted_spoofer_rotating_x_forwarded_for_is_capped_by_the_aggregate(make_client):
    """Any service on Render shares the egress ranges and can write the left of X-Forwarded-For. A
    Render-hosted caller calling the API directly with a new fake visitor on every try never trips a per-IP
    bucket, but the "<kind>:rewrite" aggregate refuses it after 10 x the per-IP max in the window. A caller
    outside Render is unaffected (Cloudflare gives its real address, not in SAAS_REWRITE_PROXIES)."""
    c = make_client(RENDER_LB, **PROD_ENV)

    def spoof(i):
        return {"True-Client-IP": RENDER_SG, "X-Forwarded-For": f"11.{i // 250 + 30}.{i % 250}.9, {RENDER_SG}, {CF_API_EDGE}"}

    codes = [bad_login(c, i, spoof(i)).status_code for i in range(AGG + 1)]
    assert codes[:AGG] == [400] * AGG, codes.count(429)
    assert codes[AGG] == 429
    # the aggregate is shared by everything that comes from Render: the bound a Render-hosted attacker can
    # impose on browser users for one window (accepted; docs/security/client-ip.md)
    assert bad_login(c, 5000, via_rewrite("11.20.30.50")).status_code == 429
    # a direct caller outside Render keeps its own bucket, and its forged chain is still never read
    assert bad_login(c, 5001, {"True-Client-IP": "11.200.0.1", "X-Forwarded-For": f"11.1.1.1, {REWRITE_EGRESS}, 11.200.0.1, {CF_API_EDGE}"}).status_code == 400


def test_non_render_direct_caller_is_unaffected_by_the_rewrite_setting(make_client):
    """True-Client-IP outside the Render ranges: exactly the old behaviour (its own bucket, X-Forwarded-For
    not read even when it names a Render address and a fake visitor)."""
    c = make_client(RENDER_LB, **PROD_ENV)
    real = "11.100.0.7"
    assert_per_ip_limit_trips(c, lambda i: {"True-Client-IP": real, "X-Forwarded-For": f"11.9.0.{i % 250 + 1}, {REWRITE_EGRESS}, {real}, {CF_API_EDGE}"})


def test_untrusted_peer_ignores_a_render_true_client_ip(make_client):
    """A peer that is not Render's hop sending True-Client-IP = a Render address and a rewrite-like chain:
    every header is ignored (the peer is the IP)."""
    c = make_client(INTERNET, **PROD_ENV)
    assert_per_ip_limit_trips(c, lambda i: via_rewrite(f"11.21.0.{i % 250 + 1}", f"11.22.0.{i % 250 + 1}"))


def test_rewrite_junk_or_short_chains_fall_back_to_the_egress_bucket(make_client):
    """Nothing usable after the infrastructure hops: the Render egress address itself (one shared bucket),
    never a value further left."""
    c = make_client(RENDER_LB, **PROD_ENV)
    bad = [
        lambda i: f"{REWRITE_EGRESS}, {CF_API_EDGE}",  # nothing appended
        lambda i: f"11.9.0.{i % 250 + 1}, not-an-ip, {REWRITE_EGRESS}, {CF_API_EDGE}",  # junk stops the walk
        lambda i: f"11.9.0.{i % 250 + 1}, 192.168.1.{i % 250 + 1}, {REWRITE_EGRESS}",  # private: not a visitor
        lambda i: f"11.9.0.{i % 250 + 1}, 198.51.100.{i % 250 + 1}, {REWRITE_EGRESS}",  # documentation range
        lambda i: ", ".join([f"11.9.0.{i % 250 + 1}"] + [CF_API_EDGE] * MAX_WALK),  # beyond the walk limit
        lambda i: "",
    ]
    assert_per_ip_limit_trips(c, lambda i: {"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": bad[i % len(bad)](i)})


def test_resolver_rewrite_rules():
    r = ClientIp(trusted=parse_trusted("10.0.0.0/8,127.0.0.1/32"), header="true-client-ip", hops=3, rewrite=parse_rewrite("74.220.48.0/20"))
    lb = "10.214.3.7"

    def of(h):
        return r.of(_Req(lb, h))

    v = of({"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": f"11.6.6.6, 11.20.30.40, {REWRITE_EGRESS}, {CF_API_EDGE}"})
    assert v == "11.20.30.40" and isinstance(v, ViaRewrite) and v.via_rewrite
    # several X-Forwarded-For header lines are one chain
    assert of({"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": "11.20.30.40"}) == "11.20.30.40"
    # IPv6 visitor, with and without brackets and port
    assert of({"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": f"[2a01:4f8::1]:5000, {CF_WEB_EDGE}, {REWRITE_EGRESS}"}) == "2a01:4f8::1"
    assert of({"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": f"2a01:4f8::2, 2606:4700::1, {REWRITE_EGRESS}"}) == "2a01:4f8::2"
    # fallbacks: the egress, still marked as through Render
    for xff in ("", REWRITE_EGRESS, f"11.6.6.6, junk, {REWRITE_EGRESS}", f"11.6.6.6, 127.0.0.2, 100.64.0.1, {REWRITE_EGRESS}", f"11.6.6.6, 0.0.0.0, {REWRITE_EGRESS}"):
        got = of({"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": xff})
        assert got == REWRITE_EGRESS and isinstance(got, ViaRewrite), xff
    # a visitor further left than MAX_WALK skipped hops is never reached
    assert of({"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": ", ".join(["11.20.30.40"] + [CF_API_EDGE] * MAX_WALK)}) == REWRITE_EGRESS
    assert of({"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": ", ".join(["11.20.30.40"] + [CF_API_EDGE] * (MAX_WALK - 1))}) == "11.20.30.40"
    # a Render visitor entry is a hop, not a visitor
    assert of({"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": f"11.6.6.6, {RENDER_SG}, {REWRITE_EGRESS}"}) == "11.6.6.6"
    # True-Client-IP outside the Render ranges: a plain IP, X-Forwarded-For never read
    plain = of({"True-Client-IP": "11.100.0.7", "X-Forwarded-For": f"11.6.6.6, {REWRITE_EGRESS}"})
    assert plain == "11.100.0.7" and not isinstance(plain, ViaRewrite)
    # an untrusted peer: the peer, whatever the headers say
    assert r.of(_Req("11.0.0.1", {"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": "11.20.30.40"})) == "11.0.0.1"
    # without SAAS_REWRITE_PROXIES the old behaviour: the egress itself, plain
    old = ClientIp(trusted=parse_trusted("10.0.0.0/8"), header="true-client-ip", hops=3).of(_Req(lb, via_rewrite("11.20.30.40")))
    assert old == REWRITE_EGRESS and not isinstance(old, ViaRewrite)


def test_rewrite_setting_is_parsed_and_refused_when_broad(monkeypatch):
    from medbridge.saas import settings

    for bad in ("*", "0.0.0.0/0", "::/0", "10.0.0.0/8", "192.168.0.0/16", "74.220.48.0/20,render"):
        with pytest.raises(ValueError, match="SAAS_REWRITE_PROXIES"):
            parse_rewrite(bad)
    assert parse_rewrite(" 74.220.48.0/20 , 74.220.52.7 ") == ("74.220.48.0/20", "74.220.52.7/32")
    with pytest.raises(ValueError, match="whole internet"):
        parse_trusted("0.0.0.0/0")
    with pytest.raises(ValueError, match="needs SAAS_CLIENT_IP_HEADER"):
        ClientIp(trusted=("10.0.0.0/8",), rewrite=("74.220.48.0/20",))
    for k, v in PROD_ENV.items():
        monkeypatch.setenv(k, v)
    settings.get_saas_settings.cache_clear()
    assert settings.get_saas_settings().client_ip.rewrite == ("74.220.48.0/20",)
    monkeypatch.setenv("SAAS_REWRITE_PROXIES", "0.0.0.0/0")
    settings.get_saas_settings.cache_clear()
    with pytest.raises(ValueError, match="SAAS_REWRITE_PROXIES"):
        settings.get_saas_settings()
    monkeypatch.delenv("SAAS_REWRITE_PROXIES")
    settings.get_saas_settings.cache_clear()
    assert settings.get_saas_settings().client_ip.rewrite == ()  # default: no rewrite range
    settings.get_saas_settings.cache_clear()


def test_prod_guard_bounds_the_rewrite_setting_and_aggregates(monkeypatch):
    from medbridge.saas import prod_guard, rxnotify

    from .test_prod_auth_guard import OFF, good, refused

    ok = ClientIp(trusted=("10.0.0.0/8", "127.0.0.1/32"), header="true-client-ip", hops=3, rewrite=("74.220.48.0/20",))
    assert prod_guard.problems(good(client_ip=ok), OFF, {}) == []
    broad = ClientIp(trusted=("10.0.0.0/8",), header="true-client-ip", rewrite=("74.0.0.0/8",))
    assert "C4 SAAS_REWRITE_PROXIES 74.0.0.0/8 is broader" in refused(good(client_ip=broad))
    over = ClientIp(trusted=("74.220.48.0/24",), header="true-client-ip", rewrite=("74.220.48.0/20",))
    assert "C4 SAAS_REWRITE_PROXIES 74.220.48.0/20 overlaps SAAS_TRUSTED_PROXIES 74.220.48.0/24" in refused(good(client_ip=over))
    monkeypatch.setitem(auth.REWRITE_LIMITS, "pw_login_ip", (20 * 26, 900))
    assert "C4 rewrite aggregate limit pw_login_ip" in refused(good(client_ip=ok))
    monkeypatch.setitem(auth.REWRITE_LIMITS, "pw_login_ip", (20, 900))  # not above the per-IP max
    assert "C4 rewrite aggregate limit pw_login_ip" in refused(good(client_ip=ok))
    monkeypatch.setitem(auth.REWRITE_LIMITS, "pw_login_ip", (200, 60))  # another window
    assert "C4 rewrite aggregate limit pw_login_ip" in refused(good(client_ip=ok))
    monkeypatch.delitem(auth.REWRITE_LIMITS, "pw_login_ip")
    assert "C4 rewrite aggregate limit pw_login_ip is missing" in refused(good(client_ip=ok))
    monkeypatch.undo()
    monkeypatch.setitem(rxnotify.REWRITE_LIMITS, "rx_webhook_ip", (5000, 60))
    assert "C4 rewrite aggregate limit rx_webhook_ip" in refused(good(client_ip=ok))


def test_limiters_count_a_rewrite_key_in_the_aggregate_bucket(db_url):
    """At the database: pw_login_ip (production's password sign-in, 20 per IP / 200 through Render per 15
    minutes) and the prescription limiter both count "<kind>:rewrite"; a plain IP never does."""
    import psycopg

    from medbridge.saas import rxnotify, settings
    from medbridge.saas.db import tx

    p = auth.make_provider(settings.get_saas_settings())
    mx, agg = auth.M10_LIMITS["pw_login_ip"][0], auth.REWRITE_LIMITS["pw_login_ip"][0]
    with tx("mb_auth") as cur:
        for i in range(agg):
            p._limit(cur, "pw_login_ip", ViaRewrite(f"11.{i // 250 + 40}.{i % 250}.1"))
        with pytest.raises(auth.AuthError) as ei:
            p._limit(cur, "pw_login_ip", ViaRewrite("11.99.0.1"))
        assert ei.value.status == 429
        for _ in range(mx):
            p._limit(cur, "pw_login_ip", "11.100.0.7")  # outside Render: its own bucket only
    rx_agg = rxnotify.REWRITE_LIMITS["rx_optout_ip"][0]
    assert all(rxnotify.RxNotify.allowed("rx_optout_ip", ViaRewrite(f"11.{i // 250 + 60}.{i % 250}.1")) for i in range(rx_agg))
    assert rxnotify.RxNotify.allowed("rx_optout_ip", ViaRewrite("11.99.0.2")) is False
    assert rxnotify.RxNotify.allowed("rx_optout_ip", "11.99.0.2") is True  # outside Render: own bucket
    with psycopg.connect(db_url) as conn:
        rows = dict(conn.execute("SELECT bucket, count(*) FROM mb_auth.attempts WHERE bucket LIKE '%:rewrite' GROUP BY bucket").fetchall())
        plain = conn.execute("SELECT count(*) FROM mb_auth.attempts WHERE bucket = %s", ("pw_login_ip:" + hashlib.sha256(b"11.100.0.7").hexdigest()[:24],)).fetchone()[0]
    assert rows["pw_login_ip:rewrite"] == agg and rows["rx_optout_ip:rewrite"] == rx_agg and plain == mx


def test_rewrite_aggregate_values_and_cloudflare_ranges_are_pinned():
    from medbridge.saas import client_ip, rxnotify

    assert client_ip.REWRITE_FACTOR == 10
    assert auth.REWRITE_LIMITS == {
        "otp_start_ip": (200, 900),
        "otp_verify_ip": (300, 900),
        "review_enrol_ip": (100, 900),
        "pw_login_ip": (200, 900),
        "reg_start_ip": (100, 3600),
        "forgot_ip": (100, 3600),
        "code_verify_ip": (300, 900),
        "google_ip": (300, 900),
        "passkey_ip": (300, 900),
        "application_ip": (50, 3600),  # M12 Work with Us / Partner with Us forms
        "open_pilot_ip": (50, 86400),  # open pilot (2026-12-27): new open accounts per address a day, 10 times 5
    }
    assert rxnotify.REWRITE_LIMITS == {"rx_redeem_ip": (200, 60), "rx_verify_ip": (300, 60), "rx_optout_ip": (100, 60), "rx_webhook_ip": (1000, 60)}
    # the per-IP and per-account values themselves are unchanged
    assert auth.M10_LIMITS == {
        "pw_login_ip": (20, 900),
        "pw_login_email": (10, 900),
        "reg_start_email": (3, 3600),
        "reg_start_ip": (10, 3600),
        "forgot_email": (3, 3600),
        "forgot_ip": (10, 3600),
        "flow_code_send": (3, 900),
        "code_verify_ip": (30, 900),
        "google_ip": (30, 900),
        "passkey_ip": (30, 900),
        "email_change_user": (3, 3600),
        "recovery_user": (3, 86400),
        "admin_reset_actor": (10, 3600),
        "invite_actor": (20, 3600),
        "application_ip": (5, 3600),  # M12 (new; the values above are unchanged)
        "application_email": (3, 86400),
        "onboarding_user": (60, 3600),  # M13 onboarding workspace, per signed-in person (not per IP, so no rewrite aggregate)
        "open_pilot_ip": (5, 86400),  # open pilot (2026-12-27): new open accounts per client address a day
        "login_code_email": (3, 900),  # pilot email code sign-in: codes per address per 15 minutes (not per IP)
    }
    assert rxnotify.LIMITS == {"rx_redeem_user": (10, 60), "rx_redeem_ip": (20, 60), "rx_verify_ip": (30, 60), "rx_optout_ip": (10, 60), "rx_webhook_ip": (600, 60)}
    # https://www.cloudflare.com/ips-v4 and /ips-v6 as fetched 2026-12-21
    assert len(CLOUDFLARE_RANGES) == 22 and "172.64.0.0/13" in CLOUDFLARE_RANGES and "2606:4700::/32" in CLOUDFLARE_RANGES
    # every IP-keyed limit kind in use has an aggregate (a kind without one refuses a rewrite key outright)
    assert set(auth.IP_KINDS) == {k for k in {**auth.LIMITS, **auth.M10_LIMITS} if k.endswith("_ip")}


@contextlib.contextmanager
def _serve(db_url: str, flags: list[str], **extra: str):
    """A real uvicorn (the given start flags) on a free local port, review mode; yields its base URL."""
    import os
    import socket
    import subprocess
    import sys
    import time
    from pathlib import Path

    import httpx

    with socket.socket() as so:
        so.bind(("127.0.0.1", 0))
        port = so.getsockname()[1]
    env = {k: v for k, v in os.environ.items() if not k.startswith("SAAS_TRUSTED") and k not in ("SAAS_CLIENT_IP_HEADER", "SAAS_REWRITE_PROXIES")}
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
        **extra,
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
        yield base
    finally:
        p.terminate()
        try:
            p.wait(timeout=20)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait(timeout=10)


def _review_login(h, i: int, headers: dict[str, str]) -> int:
    body = {"email": f"nobody{i}@example.test", "password": "not-the-password-123", "code": "000000"}
    return h.post("/api/v2/auth/review/login", json=body, headers={"Origin": WEB, **headers}).status_code


PROD_IP_ENV = {"SAAS_CLIENT_IP_HEADER": "true-client-ip", "SAAS_TRUSTED_PROXY_HOPS": "3", "SAAS_REWRITE_PROXIES": "74.220.48.0/20"}


def test_real_uvicorn_rewrite_chain_gives_the_visitor(db_url):
    """Over a real socket with render.production.yaml's API start flags, the peer trusted (as Render's hop is
    on Render) and SAAS_REWRITE_PROXIES set: two visitors through the rewrite get separate buckets, forged
    left entries rotating and every rewrite layout; the 31st try of the first visitor is 429, the second
    visitor is not blocked."""
    import httpx

    flags = _blueprint_uvicorn_flags("render.production.yaml", "medbridge-saas-api")
    assert "--no-proxy-headers" in flags and "--forwarded-allow-ips" not in flags
    with _serve(db_url, flags, SAAS_TRUSTED_PROXIES="10.0.0.0/8,127.0.0.1/32", **PROD_IP_ENV) as base, httpx.Client(base_url=base, timeout=30, trust_env=False) as h:
        codes = [_review_login(h, i, via_rewrite("11.20.30.40", f"11.9.0.{i % 250 + 1}", i % 3)) for i in range(PER_IP + 1)]
        other = _review_login(h, 999, via_rewrite("11.20.30.41", "11.20.30.40"))
    assert codes[:PER_IP] == [400] * PER_IP and codes[PER_IP] == 429, codes
    assert other == 400


def test_real_uvicorn_production_flags_untrusted_peer_forged_headers_still_429(db_url):
    """End to end with render.production.yaml's API start flags and production's client-IP settings, from a
    peer that is not trusted (127.0.0.1 outside SAAS_TRUSTED_PROXIES=10.0.0.0/8): 31+ tries, each with a
    new forged X-Forwarded-For, True-Client-IP (also a Render egress address with a rewrite-like chain),
    CF-Connecting-IP, X-Real-IP and Forwarded, all land in the peer's one bucket: the 31st and 32nd are 429."""
    import httpx

    flags = _blueprint_uvicorn_flags("render.production.yaml", "medbridge-saas-api")

    def headers(i):
        h = forged(i)
        if i % 2:
            h.update(via_rewrite(f"11.23.0.{i % 250 + 1}", f"11.24.0.{i % 250 + 1}"))
        return h

    with _serve(db_url, flags, SAAS_TRUSTED_PROXIES="10.0.0.0/8", **PROD_IP_ENV) as base, httpx.Client(base_url=base, timeout=30, trust_env=False) as h:
        codes = [_review_login(h, i, headers(i)) for i in range(PER_IP + 2)]
    assert codes[:PER_IP] == [400] * PER_IP and codes[PER_IP:] == [429, 429], codes


# ---------------- owner list 2026-12-21: named coverage ----------------


def test_rewrite_one_visitor_tripped_the_other_still_signs_in(make_client):
    """(3) Two visitors through the same Render egress: one meets the existing per-IP limit (31st try 429),
    the other then signs in for real (password + code) through the rewrite."""
    c = make_client(RENDER_LB, **PROD_ENV)
    pw, secret = _enrol(c)[EMAIL["asha"]]
    assert_per_ip_limit_trips(c, lambda i: via_rewrite("11.20.30.70", f"11.9.1.{i % 250 + 1}", i % 3))
    r = _login(c, EMAIL["asha"], pw, _code(secret), Origin=WEB, **via_rewrite("11.20.30.71", "11.20.30.70"))
    assert r.status_code == 200 and "access_token" in r.json(), r.text
    assert bad_login(c, 9999, via_rewrite("11.20.30.70")).status_code == 429  # the first is still held


@pytest.mark.parametrize("var", ["SAAS_TRUSTED_PROXIES", "SAAS_REWRITE_PROXIES"])
def test_trusted_proxy_validation_refuses_bad_ranges_at_settings(monkeypatch, var):
    """(1) '*', the whole internet in IPv4 or IPv6, malformed CIDRs and names are refused when the settings
    load (the API does not start)."""
    from medbridge.saas import settings

    for k, v in PROD_ENV.items():
        monkeypatch.setenv(k, v)
    for bad in ("*", "0.0.0.0/0", "::/0", "10.0.0.0/33", "2001:db8::/129", "10.0.0.0/8,render.com", "1.2.3", "fe80::1%eth0"):
        monkeypatch.setenv(var, bad)
        settings.get_saas_settings.cache_clear()
        with pytest.raises(ValueError, match=var):
            settings.get_saas_settings()
    settings.get_saas_settings.cache_clear()


def test_trusted_proxy_validation_refuses_broad_ranges_at_prod_guard():
    """(1) prod_guard C4, for settings built without the parser: 0.0.0.0/0 and ::/0 (and anything wider than
    /8 v4 or /32 v6) as trusted proxies; rewrite ranges wider than /16 v4 or /32 v6, or private."""
    from .test_prod_auth_guard import good, refused

    for n in ("0.0.0.0/0", "::/0", "8.0.0.0/7", "2000::/3"):
        assert f"C4 SAAS_TRUSTED_PROXIES {n} trusts too much" in refused(good(client_ip=ClientIp(trusted=(n,), header="true-client-ip"))), n
    for n in ("0.0.0.0/0", "::/0", "74.0.0.0/15", "2a06:98c0::/29", "10.0.0.0/16"):
        msg = refused(good(client_ip=ClientIp(trusted=("127.0.0.1/32",), header="true-client-ip", rewrite=(n,))))
        assert f"C4 SAAS_REWRITE_PROXIES {n} is broader" in msg, n
    with pytest.raises(ValueError):
        ClientIp(trusted=("10.0.0.0/33",))


def test_peer_outside_trusted_proxies_ignores_every_forwarding_header():
    """(1)(2) Unit: an untrusted peer is the IP whatever the headers, with or without the rewrite setting."""
    for r in (ClientIp(), ClientIp(trusted=("10.0.0.0/8",), header="true-client-ip", hops=3, rewrite=("74.220.48.0/20",))):
        for i in range(5):
            h = {**forged(i), **(via_rewrite("11.20.30.40", "11.6.6.6", i % 3) if i % 2 else {})}
            got = r.of(_Req("11.0.0.9", h))
            assert got == "11.0.0.9" and not isinstance(got, ViaRewrite)


def test_ipv4_and_ipv6_address_handling():
    """(5) IPv6 visitors, IPv4-mapped IPv6 normalised to IPv4, zone ids / broken brackets / bad ports junk,
    IPv6 Cloudflare hops skipped, IPv6 trusted peers. Render publishes no IPv6 outbound range (only IPv4
    /24s inside 74.220.48.0/20), so an IPv6 True-Client-IP is never a rewrite."""
    from medbridge.saas.client_ip import _ip

    assert _ip("::ffff:1.2.3.4") == "1.2.3.4" and _ip("[::ffff:1.2.3.4]:443") == "1.2.3.4"
    assert _ip("2001:DB8:0::0001") == "2001:db8::1" and _ip("[2001:db8::1]") == "2001:db8::1" and _ip("[2001:db8::1]:8443") == "2001:db8::1"
    assert _ip("1.2.3.4:443") == "1.2.3.4" and _ip(" 1.2.3.4 ") == "1.2.3.4"
    for junk in (
        "fe80::1%eth0",
        "[fe80::1%25eth0]:80",
        "[2001:db8::1",
        "[2001:db8::1]x",
        "[2001:db8::1]:",
        "[2001:db8::1]:99999999",
        "1.2.3.4:abc",
        "1.2.3.4:",
        "[1.2.3.4]x",
        "",
        "[]",
        "unknown",
        "_hidden",
        "1.2.3.4.5",
    ):
        assert _ip(junk) is None, junk
    r = ClientIp(trusted=parse_trusted("10.0.0.0/8,fd00::/8"), header="true-client-ip", hops=3, rewrite=parse_rewrite("74.220.48.0/20"))
    # an IPv4-mapped Render egress in True-Client-IP is still the rewrite; an IPv6 visitor behind IPv6 Cloudflare
    got = r.of(_Req("fd00::5", {"True-Client-IP": "::ffff:74.220.48.242", "X-Forwarded-For": "2a01:4f8::9, 2a06:98c0::1, ::ffff:74.220.48.242"}))
    assert got == "2a01:4f8::9" and isinstance(got, ViaRewrite)
    # an IPv4-mapped visitor is the IPv4 visitor (one bucket)
    assert r.of(_Req("10.0.0.1", {"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": f"::ffff:11.20.30.40, {REWRITE_EGRESS}"})) == "11.20.30.40"
    # an IPv6 direct caller: its own address, X-Forwarded-For not read
    direct = r.of(_Req("10.0.0.1", {"True-Client-IP": "2a01:4f8::7", "X-Forwarded-For": "2a01:4f8::66"}))
    assert direct == "2a01:4f8::7" and not isinstance(direct, ViaRewrite)
    # a mapped peer address is the IPv4 peer (trusted 10.0.0.0/8)
    assert r.peer_trusted("::ffff:10.1.2.3") and not r.peer_trusted("fe80::1%eth0")
    assert r.of(_Req("::ffff:10.1.2.3", {"True-Client-IP": "11.100.0.8"})) == "11.100.0.8"
    # a zone-id visitor is junk: the egress bucket
    assert r.of(_Req("10.0.0.1", {"True-Client-IP": REWRITE_EGRESS, "X-Forwarded-For": f"fe80::1%eth0, {REWRITE_EGRESS}"})) == REWRITE_EGRESS


def test_ipv4_mapped_and_plain_ipv4_visitor_share_one_bucket(make_client):
    """(5) End to end: alternating ::ffff:a.b.c.d and a.b.c.d for the same visitor does not double its
    allowance; an IPv6 visitor through the rewrite has its own bucket."""
    c = make_client(RENDER_LB, **PROD_ENV)
    assert_per_ip_limit_trips(c, lambda i: via_rewrite("::ffff:11.20.30.80" if i % 2 else "11.20.30.80", f"11.9.2.{i % 250 + 1}"))
    assert bad_login(c, 999, via_rewrite("2a01:4f8::80", "11.20.30.80")).status_code == 400


def test_runbook_v3_script_names_the_buckets_the_api_writes():
    """scripts/prod/client-ip-check.py expect <ip> prints the same bucket the limiter writes (V3)."""
    import importlib.util
    from pathlib import Path

    from medbridge.saas import client_ip

    path = Path(__file__).resolve().parents[2] / "scripts" / "prod" / "client-ip-check.py"
    spec = importlib.util.spec_from_file_location("client_ip_check", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    for ip in ("52.26.208.45", "::ffff:52.26.208.45", "2a01:4f8::9"):
        want = client_ip.limit_buckets("pw_login_ip", client_ip._ip(ip), 20, auth.REWRITE_LIMITS)[0][0]
        assert mod.bucket(ip) == want, ip
    assert mod.bucket("52.26.208.45") == "pw_login_ip:" + hashlib.sha256(b"52.26.208.45").hexdigest()[:24]
    assert "mb_auth.attempts" in mod.SQL and "pw_login_ip:%" in mod.SQL and "DELETE" not in mod.SQL.upper()
