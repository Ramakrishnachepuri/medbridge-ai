"""M12 follow-up (owner 2026-12-22 22:58 CST): Continue with Google switched ON on a production-shaped app for a
controlled owner-only test, with registration and real patient onboarding OFF, the redirect at
https://medbridge.rsprsai.com/patient.html, and Google's real endpoints answered by a local fake (no network).

Proves, for an existing email account of each staff kind (platform admin, doctor, clinic admin):
  1. Google links only after that account's own password AND authenticator code;
  2. after linking, a Google sign-in still asks for the authenticator code before any token (no MFA bypass;
     an email code never stands in for it);
  3. with registration and real patient onboarding off, an unknown Google account creates nothing and gets
     the neutral "not open" refusal;
  4. Google never grants a role (memberships are exactly what they were; role-like claims are ignored).
Synthetic data only."""

from __future__ import annotations

import base64
import hashlib
import uuid
from urllib.parse import parse_qs, urlsplit

import httpx
import pytest

from medbridge.saas import flags as flags_mod
from medbridge.saas import totp
from medbridge.saas.review import hash_password

from .access_support import PLATFORM, make_platform_admin, prod_client, sign_in_and_enrol
from .m10_support import GOOD_PW, FakeIssuer, cookie_from
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

CLIENT = "123456789012-owneronlytest.apps.googleusercontent.com"
SECRET = "prod-shaped-test-secret-not-real"
REDIRECT = "https://medbridge.rsprsai.com/patient.html"
GOOGLE_ON = {
    "SAAS_FLAG_GOOGLE_SIGNIN": "on",
    "SAAS_GOOGLE_CLIENT_ID": CLIENT,
    "SAAS_GOOGLE_CLIENT_SECRET": SECRET,
    "SAAS_GOOGLE_SIGNIN_REDIRECT_URI": REDIRECT,
    # as render.production.yaml pins them: no registration, no real patient onboarding
    "SAAS_FLAG_PUBLIC_REGISTRATION": "off",
    "SAAS_FLAG_REAL_PATIENT_ONBOARDING": "off",
}
CLINIC = "0c000000-0000-0000-0000-0000000000a1"


class RealGoogleFake(FakeIssuer):
    """Google's production endpoints (token, JWKS) answered locally; ID tokens from https://accounts.google.com."""

    def __init__(self):
        super().__init__()
        self.codes: dict[str, dict] = {}

    def authorize(self, auth_url: str, **claims) -> tuple[str, str]:
        u = urlsplit(auth_url)
        assert f"{u.scheme}://{u.netloc}{u.path}" == flags_mod.GOOGLE_AUTH_URL  # the real Google page on prod
        q = {k: v[0] for k, v in parse_qs(u.query).items()}
        assert q["redirect_uri"] == REDIRECT and q["client_id"] == CLIENT
        code = "code-" + uuid.uuid4().hex
        self.codes[code] = {"q": q, "claims": claims}
        return code, q["state"]

    def transport(self) -> httpx.MockTransport:
        def handle(req: httpx.Request) -> httpx.Response:
            if str(req.url) == flags_mod.GOOGLE_JWKS:
                return httpx.Response(200, json=self.jwks(), headers={"cache-control": "public, max-age=3600"})
            if str(req.url) == flags_mod.GOOGLE_TOKEN_URL and req.method == "POST":
                form = {k: v[0] for k, v in parse_qs(req.content.decode()).items()}
                got = self.codes.pop(form.get("code", ""), None)
                if not got:
                    return httpx.Response(400, json={"error": "invalid_grant"})
                q = got["q"]
                challenge = base64.urlsafe_b64encode(hashlib.sha256(form.get("code_verifier", "").encode()).digest()).rstrip(b"=").decode()
                if challenge != q["code_challenge"] or form.get("client_secret") != SECRET or form.get("redirect_uri") != REDIRECT:
                    return httpx.Response(400, json={"error": "invalid_grant"})
                tok = self.mint(q["nonce"], iss="https://accounts.google.com", aud=CLIENT, azp=CLIENT, **got["claims"])
                return httpx.Response(200, json={"access_token": "ya29.discard", "id_token": tok, "scope": "openid email profile", "token_type": "Bearer", "expires_in": 3599})
            return httpx.Response(404)

        return httpx.MockTransport(handle)


@pytest.fixture
def gprod(prod_db, monkeypatch):  # noqa: F811
    c, _box = prod_client(monkeypatch, **GOOGLE_ON)
    g = RealGoogleFake()
    c.app.state.google_verifier.transport = g.transport()
    c.app.state.google_oidc.transport = g.transport()
    try:
        yield c, g, prod_db
    finally:
        c.__exit__(None, None, None)


def google(c, g, **claims):
    r = c.post("/api/v2/auth/google/start", json={"accept_terms": True})
    assert r.status_code == 200, r.text
    bind = cookie_from(r, "mb_goidc")
    code, state = g.authorize(r.json()["auth_url"], **claims)
    return c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"})


def staff(url: str, kind: str) -> tuple[str, str]:
    """An existing real staff account (password, no authenticator yet): platform admin, doctor or clinic admin."""
    if kind == "platform_admin":
        return make_platform_admin(url, "owner.gmail.test@example.com"), "owner.gmail.test@example.com"
    uid, email = str(uuid.uuid4()), f"{kind}.google.test@example.com"
    with _db(url, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")  # the tenant trigger calls tenant_is_synthetic() unqualified
        conn.execute("INSERT INTO mb.tenants (id, kind, name, slug, is_synthetic) VALUES (%s, 'clinic', 'Google test clinic', 'g-test', false) ON CONFLICT DO NOTHING", (CLINIC,))
        conn.execute("INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, %s, 'Staff (test)', false)", (uid, f"local:{uid}", email))
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, %s)", (CLINIC, uid, kind))
        conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'staff_reset')", (uid, hash_password(GOOD_PW)))
    return uid, email


def roles_of(url: str, uid: str) -> list[tuple[str, str]]:
    with _db(url) as conn:
        return sorted((str(t), r) for t, r in conn.execute("SELECT tenant_id, role_code FROM mb.memberships WHERE user_id = %s", (uid,)).fetchall())


def test_prod_starts_with_google_on_and_the_redirect_at_the_patient_page(gprod):
    c, _g, _url = gprod
    o = c.get("/api/v2/auth/options").json()
    assert o["registration"] == "off" and o["google"]["mode"] == "redirect"


@pytest.mark.parametrize("kind", ["platform_admin", "doctor", "tenant_admin"])
def test_staff_google_links_only_after_password_and_authenticator_and_never_skips_the_code(gprod, kind):
    c, g, url = gprod
    uid, email = staff(url, kind)
    before = roles_of(url, uid)
    sub = "google-sub-" + kind
    # Google for an address that already has an account: no session, only a link ticket
    r = google(c, g, sub=sub, email=email, name="Owner Test", roles=["platform_admin"], hd="example.com")
    assert r.status_code == 200 and r.json()["step"] == "link_required" and "access_token" not in r.json()
    ticket = r.json()["link_ticket"]
    # 1a. the password alone (staff with no authenticator yet: an enrol-only session) cannot link
    pw = c.post("/api/v2/auth/password/login", json={"email": email, "password": GOOD_PW}).json()
    assert pw["aal"] == "aal1" and pw["mfa"] == "enrol_required"
    assert c.post("/api/v2/auth/google/link", json={"link_ticket": ticket}, headers={"Authorization": f"Bearer {pw['access_token']}"}).status_code == 403
    with _db(url) as conn:
        assert conn.execute("SELECT count(*) FROM mb_auth.google_identities WHERE user_id = %s", (uid,)).fetchone()[0] == 0
    # 1b. password AND authenticator code (aal2, password sign-in, fresh): the link is accepted
    h = sign_in_and_enrol(c, email)
    ok = c.post("/api/v2/auth/google/link", json={"link_ticket": ticket}, headers={"Authorization": h["Authorization"]})
    assert ok.status_code == 200, ok.text
    # 2. a later Google sign-in asks for the authenticator code first: no token, an email code is refused,
    #    a wrong code is refused, and only the right code gives the aal2 session the staff screens need
    again = google(c, g, sub=sub, email=email, name="Owner Test")
    j = again.json()
    assert again.status_code == 200 and j["step"] == "verify" and j["methods"] == ["totp"] and "staff_mfa" in j["reasons"], j
    assert "access_token" not in j
    assert c.post("/api/v2/auth/login/email-code", json={"flow_id": j["flow_id"]}).status_code == 403
    wrong = str((int(totp.code_at(h["secret"], totp.current_step() + 1)) + 1) % 1_000_000).zfill(6)
    assert c.post("/api/v2/auth/login/verify", json={"flow_id": j["flow_id"], "method": "totp", "code": wrong}).status_code in (400, 401)
    v = c.post("/api/v2/auth/login/verify", json={"flow_id": j["flow_id"], "method": "totp", "code": totp.code_at(h["secret"], totp.current_step() + 1)})
    assert v.status_code == 200 and v.json()["aal"] == "aal2", v.text
    if kind == "platform_admin":
        assert c.get("/api/v2/admin/overview", headers={"Authorization": f"Bearer {v.json()['access_token']}"}).status_code == 200
    # 4. Google granted nothing: the memberships are exactly as before (role-like claims ignored)
    assert roles_of(url, uid) == before


def test_unknown_google_account_creates_nothing_with_registration_and_patient_onboarding_off(gprod):
    c, g, url = gprod
    with _db(url) as conn:
        users = conn.execute("SELECT count(*) FROM mb.users").fetchone()[0]
    for email in ("someone.new@gmail.example.com", "another.person@example.com"):
        r = google(c, g, email=email, name="Unknown Person", roles=["platform_admin"])
        assert r.status_code == 403 and r.json()["error"] == "registration_closed", r.text
        assert "access_token" not in r.json() and email not in r.text  # neutral: says nothing about any account
    with _db(url) as conn:
        assert conn.execute("SELECT count(*) FROM mb.users").fetchone()[0] == users
        assert conn.execute("SELECT count(*) FROM mb_auth.google_identities").fetchone()[0] == 0
        assert conn.execute("SELECT count(*) FROM mb.memberships WHERE tenant_id = %s AND role_code <> 'platform_admin'", (PLATFORM,)).fetchone()[0] == 0
