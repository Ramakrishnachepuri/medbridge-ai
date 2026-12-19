"""Helpers for the M10 final access track tests (production-shaped app, a fake Resend, a signed-in
platform admin). Synthetic data only."""

from __future__ import annotations

import json
import re
import uuid

import httpx
from fastapi.testclient import TestClient

from medbridge.saas import totp
from medbridge.saas.review import hash_password

from .m10_support import GOOD_PW
from .test_prod_local_auth import ORIGIN, _app, _db

PLATFORM = "00000000-0000-0000-0000-000000000001"
ADMIN_EMAIL = "platform.access@example.com"
PROD_INVITES = {
    "SAAS_FLAG_PUBLIC_REGISTRATION": "invite",
    "SAAS_PUBLIC_REGISTRATION_APPROVAL": "owner approval 2026-12-19 (test)",
    "SAAS_EMAIL_SENDER": "resend",
    "RESEND_API_KEY": "re_test_only_not_a_key",
    "SAAS_EMAIL_FROM": "MedBridge <no-reply@mail.example.com>",
    "SAAS_APP_BASE_URL": ORIGIN,
}


class Outbox:
    """A fake Resend for the production mailer: keeps every message (synthetic addresses only)."""

    def __init__(self):
        self.sent: list[dict] = []

    def handle(self, req: httpx.Request) -> httpx.Response:
        assert req.url.host == "api.resend.com"
        self.sent.append(json.loads(req.content))
        return httpx.Response(200, json={"id": f"re_{len(self.sent)}"})

    def last(self, to: str) -> str:
        return next(m["text"] for m in reversed(self.sent) if m["to"] == [to])


def prod_client(monkeypatch, **env) -> tuple[TestClient, Outbox]:
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    app = _app()
    box = Outbox()
    app.state.mailer.transport = httpx.MockTransport(box.handle)
    c = TestClient(app)
    c.__enter__()
    return c, box


def make_platform_admin(url: str, email: str = ADMIN_EMAIL) -> str:
    """An existing real platform admin with a password and no second step yet (as after the bootstrap)."""
    uid = str(uuid.uuid4())
    with _db(url, autocommit=True) as conn:
        conn.execute("INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, %s, 'Platform admin (test)', false)", (uid, f"local:{uid}", email))
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'platform_admin')", (PLATFORM, uid))
        conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'staff_reset')", (uid, hash_password(GOOD_PW)))
    return uid


def sign_in_and_enrol(c: TestClient, email: str) -> dict:
    """Password sign-in of a staff account with no factor, then the authenticator: aal2 headers + secret."""
    r = c.post("/api/v2/auth/password/login", json={"email": email, "password": GOOD_PW})
    assert r.status_code == 200, r.text
    first = r.json()
    assert first["aal"] == "aal1" and first["mfa"] == "enrol_required"  # staff enrol before anything else
    h = {"Authorization": f"Bearer {first['access_token']}"}
    assert c.get("/api/v2/admin/overview", headers=h).status_code == 403  # nothing until the second step
    secret = c.post("/api/v2/auth/mfa/enrol", headers=h).json()["secret"]
    r = c.post("/api/v2/auth/mfa/verify", json={"code": totp.code_at(secret, totp.current_step())}, headers=h)
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}", "secret": secret}


def code_in(text: str) -> str:
    return re.search(r"\b(\d{6})\b", text).group(1)
