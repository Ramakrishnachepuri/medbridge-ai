"""Shared helpers for the M10 Phase 3 tests: an app with the new flags on, a local fake Google issuer
(RSA key + JWKS served by an httpx MockTransport), a software passkey authenticator (EC P-256, attestation
"none", the real WebAuthn byte formats), and readers for the captured email. Synthetic data only."""

from __future__ import annotations

import base64
import hashlib
import json
import struct
import time
import uuid

import cbor2
import httpx
import pytest
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec, padding, rsa

from medbridge.saas import settings, totp
from medbridge.saas.review import hash_password

from .conftest import EMAIL, Session, refresh_cookie_of

ORIGIN = "https://app.example.test"
RP_ID = "app.example.test"
CLIENT_ID = "test-client-123.apps.googleusercontent.com"
ISSUER = "https://fake-issuer.example.test"
JWKS_URL = "https://fake-issuer.example.test/certs"

FLAGS_ON = {
    "SAAS_FLAG_PUBLIC_REGISTRATION": "public",
    "SAAS_PUBLIC_REGISTRATION_APPROVAL": "test-only approval (pytest)",
    "SAAS_EMAIL_SENDER": "capture",
    "SAAS_APP_BASE_URL": ORIGIN,
    "SAAS_FLAG_GOOGLE_SIGNIN": "on",
    "SAAS_GOOGLE_CLIENT_ID": CLIENT_ID,
    "SAAS_GOOGLE_ISSUER": ISSUER,
    "SAAS_GOOGLE_JWKS_URL": JWKS_URL,
    "SAAS_FLAG_PASSKEYS": "on",
    "SAAS_WEBAUTHN_RP_ID": RP_ID,
    "SAAS_WEBAUTHN_ORIGINS": ORIGIN,
    "SAAS_FLAG_GOOGLE_CALENDAR": "on",
    "SAAS_GCAL_ADAPTER": "fake",
    "SAAS_GCAL_REDIRECT_URI": ORIGIN + "/gcal/callback",
    "SAAS_FLAG_GOOGLE_MEET": "on",
}
ALL_FLAG_VARS = tuple(FLAGS_ON) + (
    "SAAS_EMAIL_DAILY_CAP",
    "SAAS_EMAIL_MONTHLY_CAP",
    "SAAS_EMAIL_AUTH_RESERVE",
    "SAAS_RECOVERY_DELAY_S",
    "RESEND_API_KEY",
    "SAAS_EMAIL_FROM",
    "SAAS_VIDEO_FALLBACK",
    "SAAS_GOOGLE_SIGNIN_REDIRECT_URI",
    "SAAS_GOOGLE_CLIENT_SECRET",
    "SAAS_GOOGLE_AUTH_URL",
    "SAAS_GOOGLE_TOKEN_URL",
    "SAAS_ONBOARDING_ALLOWED_EMAILS",
    "SAAS_ONBOARDING_UNTIL",
)
GOOD_PW = "Correct horse 4 battery"


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


# ---------------------------------------------------------------- app with flags
def make_client(monkeypatch, **env):
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    for k in ALL_FLAG_VARS:
        monkeypatch.delenv(k, raising=False)
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    settings.get_saas_settings.cache_clear()
    app = create_app()
    tc = TestClient(app)
    tc.__enter__()
    tc.app_ref = app
    return tc


@pytest.fixture
def m10(db_url, monkeypatch):
    """Factory: m10() = an app with every M10 flag on (test values); m10(**env) = exactly those flags."""
    made = []

    def _make(**env):
        tc = make_client(monkeypatch, **(env or FLAGS_ON))
        made.append(tc)
        return tc

    yield _make
    for tc in made:
        tc.__exit__(None, None, None)


def cookie_from(r, name: str) -> str:
    for h in r.headers.get_list("set-cookie"):
        if h.startswith(name + "="):
            return h.split(";", 1)[0].split("=", 1)[1]
    return ""


def captured(client, email: str) -> dict:
    r = client.get("/api/v2/dev/email-capture", params={"email": email})
    assert r.status_code == 200, r.text
    return r.json()


def all_mail(client) -> list[dict]:
    return list(client.app_ref.state.mailer.captured)


class Tokens:
    """A signed-in browser from a token response (access token in memory, refresh + device cookies)."""

    def __init__(self, client, r, email: str = ""):
        assert r.status_code in (200, 201), r.text
        d = r.json()
        self.c, self.email, self.data = client, email, d
        self.access, self.csrf = d["access_token"], d["csrf_token"]
        self.refresh_cookie = refresh_cookie_of(r)
        self.device = cookie_from(r, "mb_device")

    def h(self, tenant: str | None = None) -> dict:
        h = {"Authorization": f"Bearer {self.access}"}
        if tenant:
            h["X-MB-Tenant"] = tenant
        return h

    def get(self, path, tenant=None, **kw):
        return self.c.get(path, headers=self.h(tenant), **kw)

    def post(self, path, json=None, tenant=None, **kw):
        return self.c.post(path, json=json, headers=self.h(tenant), **kw)


def register(client, email: str, password: str = GOOD_PW, **extra) -> Tokens:
    r = client.post("/api/v2/auth/register/start", json={"email": email, "password": password, "accept_terms": True, **extra})
    assert r.status_code == 202, r.text
    code = captured(client, email)["params"]["code"]
    v = client.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": code})
    assert v.status_code == 201, v.text
    return Tokens(client, v, email)


def password_login(client, email: str, password: str = GOOD_PW, device: str = ""):
    headers = {"Cookie": f"mb_device={device}"} if device else {}
    return client.post("/api/v2/auth/password/login", json={"email": email, "password": password}, headers=headers)


def give_password(owner, who: str, pw: str = GOOD_PW) -> None:
    owner.execute(
        "INSERT INTO mb_auth.passwords (user_id, hash, set_reason) SELECT id, %s, 'register' FROM mb.users WHERE email = %s"
        " ON CONFLICT (user_id) DO UPDATE SET hash = EXCLUDED.hash",
        (hash_password(pw), EMAIL.get(who, who)),
    )


def enrol_totp(client, sess_or_tokens) -> str:
    """Set up an authenticator for a signed-in session; returns the secret."""
    r = sess_or_tokens.post("/api/v2/auth/mfa/enrol")
    assert r.status_code == 200, r.text
    secret = r.json()["secret"]
    v = sess_or_tokens.post("/api/v2/auth/mfa/verify", {"code": totp.code_at(secret, totp.current_step())})
    assert v.status_code == 200, v.text
    return secret


def staff_with_totp(client, owner, who: str) -> str:
    """Seed staff member signed in through the dev path once to enrol an authenticator; returns the secret."""
    s = Session(client, who)
    s.mfa()
    give_password(owner, who)
    return s.secret


def stale(owner, user_email: str) -> None:
    """Make every session of this account older than the step-up window."""
    owner.execute(
        "UPDATE mb_auth.sessions SET auth_at = now() - interval '20 minutes', mfa_at = CASE WHEN mfa_at IS NULL THEN NULL ELSE now() - interval '20 minutes' END,"
        " reauth_at = NULL WHERE user_id = (SELECT id FROM mb.users WHERE email = %s)",
        (user_email,),
    )


# ---------------------------------------------------------------- fake Google issuer
class FakeIssuer:
    def __init__(self, kid: str = "k1"):
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        self.kid = kid
        self.fetches = 0

    def jwks(self) -> dict:
        n = self.key.public_key().public_numbers()
        return {"keys": [{"kty": "RSA", "kid": self.kid, "alg": "RS256", "use": "sig", "n": b64u(n.n.to_bytes(256, "big")), "e": b64u(n.e.to_bytes(3, "big"))}]}

    def transport(self) -> httpx.MockTransport:
        def handle(req: httpx.Request) -> httpx.Response:
            if str(req.url) == JWKS_URL:
                self.fetches += 1
                return httpx.Response(200, json=self.jwks(), headers={"cache-control": "public, max-age=3600"})
            return httpx.Response(404)

        return httpx.MockTransport(handle)

    def mint(self, nonce: str, key=None, kid: str | None = None, alg: str = "RS256", **over) -> str:
        now = int(time.time())
        claims = {
            "iss": ISSUER,
            "aud": CLIENT_ID,
            "azp": CLIENT_ID,
            "sub": "1000" + uuid.uuid4().hex[:12],
            "email": "new.person@example.test",
            "email_verified": True,
            "iat": now,
            "exp": now + 3600,
            "nonce": nonce,
            "name": "New Person",
        }
        claims.update(over)
        claims = {k: v for k, v in claims.items() if v is not None}
        h = b64u(json.dumps({"alg": alg, "kid": kid or self.kid, "typ": "JWT"}).encode())
        p = b64u(json.dumps(claims).encode())
        sig = (key or self.key).sign(f"{h}.{p}".encode(), padding.PKCS1v15(), hashes.SHA256())
        return f"{h}.{p}.{b64u(sig)}"


def google_nonce(client) -> tuple[str, str]:
    r = client.post("/api/v2/auth/google/nonce")
    assert r.status_code == 200, r.text
    return r.json()["nonce"], cookie_from(r, "mb_gbind")


def google_signin(client, issuer: FakeIssuer, device: str = "", accept_terms: bool = True, **claims):
    nonce, bind = google_nonce(client)
    tok = issuer.mint(nonce, **claims)
    cookie = f"mb_gbind={bind}" + (f"; mb_device={device}" if device else "")
    return client.post("/api/v2/auth/google/signin", json={"credential": tok, "accept_terms": accept_terms}, headers={"Cookie": cookie})


# ---------------------------------------------------------------- software passkey (WebAuthn)
class SoftAuthenticator:
    def __init__(self, rp_id: str = RP_ID, origin: str = ORIGIN):
        self.rp_id, self.origin = rp_id, origin
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.cred_id = uuid.uuid4().bytes + uuid.uuid4().bytes
        self.count = 0
        self.user_handle = b""

    def _cose(self) -> bytes:
        n = self.key.public_key().public_numbers()
        return cbor2.dumps({1: 2, 3: -7, -1: 1, -2: n.x.to_bytes(32, "big"), -3: n.y.to_bytes(32, "big")})

    def _client_data(self, typ: str, challenge: str, origin: str | None = None) -> bytes:
        return json.dumps({"type": typ, "challenge": challenge, "origin": origin or self.origin, "crossOrigin": False}).encode()

    def create(self, options: dict, uv: bool = True, origin: str | None = None) -> dict:
        self.user_handle = unb64u(options["user"]["id"])
        rp_hash = hashlib.sha256(self.rp_id.encode()).digest()
        flags = 0x01 | (0x04 if uv else 0) | 0x40
        att = b"\0" * 16 + struct.pack(">H", len(self.cred_id)) + self.cred_id + self._cose()
        auth_data = rp_hash + bytes([flags]) + struct.pack(">I", self.count) + att
        cd = self._client_data("webauthn.create", options["challenge"], origin)
        ao = cbor2.dumps({"fmt": "none", "attStmt": {}, "authData": auth_data})
        return {
            "id": b64u(self.cred_id),
            "rawId": b64u(self.cred_id),
            "type": "public-key",
            "response": {"clientDataJSON": b64u(cd), "attestationObject": b64u(ao), "transports": ["internal"]},
            "clientExtensionResults": {},
        }

    def get(self, options: dict, uv: bool = True, count: int | None = None, origin: str | None = None, challenge: str | None = None) -> dict:
        self.count = self.count + 1 if count is None else count
        rp_hash = hashlib.sha256(self.rp_id.encode()).digest()
        auth_data = rp_hash + bytes([0x01 | (0x04 if uv else 0)]) + struct.pack(">I", self.count)
        cd = self._client_data("webauthn.get", challenge or options["challenge"], origin)
        sig = self.key.sign(auth_data + hashlib.sha256(cd).digest(), ec.ECDSA(hashes.SHA256()))
        return {
            "id": b64u(self.cred_id),
            "rawId": b64u(self.cred_id),
            "type": "public-key",
            "response": {"clientDataJSON": b64u(cd), "authenticatorData": b64u(auth_data), "signature": b64u(sig), "userHandle": b64u(self.user_handle)},
            "clientExtensionResults": {},
        }


def add_passkey(client, t, auth: SoftAuthenticator):
    o = t.post("/api/v2/auth/passkeys/register/options")
    assert o.status_code == 200, o.text
    r = t.post("/api/v2/auth/passkeys/register/verify", {"challenge_id": o.json()["challenge_id"], "credential": auth.create(o.json()["publicKey"]), "label": "My phone"})
    return r
