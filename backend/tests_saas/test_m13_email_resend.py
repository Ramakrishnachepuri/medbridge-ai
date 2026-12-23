"""M13 item 3 (email preparation, no account and no key): the Resend sender path end to end through the real app,
with a fake Resend (httpx MockTransport) in place of api.resend.com. Account creation code, forgot password,
reset and the "account changed" notice each leave MedBridge as one Resend API request with the right sender,
one recipient, the fixed template text and no secret in the body; the code in the email works. Also: the
production configuration the owner will set (docs/handover/EMAIL-RESEND-SETUP.md) loads in prod, turns on
password reset only, and keeps registration and patient onboarding off. Synthetic @example.test data only."""

from __future__ import annotations

import json
import re
from pathlib import Path

import httpx
import pytest
import yaml

from medbridge.saas import flags as flags_mod

from .m10_support import FLAGS_ON, GOOD_PW, m10, password_login  # noqa: F401

KEY = "re_test_SECRET_value_m13"
FROM = "MedBridge <no-reply@mail.medbridge.example.test>"
ROOT = Path(__file__).resolve().parents[2]


class FakeResend:
    def __init__(self):
        self.requests: list[httpx.Request] = []

    def transport(self) -> httpx.MockTransport:
        def handle(req: httpx.Request) -> httpx.Response:
            self.requests.append(req)
            return httpx.Response(200, json={"id": f"re_fake_{len(self.requests)}"})

        return httpx.MockTransport(handle)

    def bodies(self, to: str) -> list[dict]:
        return [json.loads(r.content) for r in self.requests if json.loads(r.content)["to"] == [to]]

    def code(self, to: str) -> str:
        m = re.search(r"\b(\d{6})\b", self.bodies(to)[-1]["text"])
        assert m, self.bodies(to)[-1]["text"]
        return m.group(1)


@pytest.fixture
def resend_app(m10):  # noqa: F811
    c = m10(**{**FLAGS_ON, "SAAS_EMAIL_SENDER": "resend", "SAAS_EMAIL_FROM": FROM, "RESEND_API_KEY": KEY})
    fake = FakeResend()
    c.app_ref.state.mailer.transport = fake.transport()
    return c, fake


def test_register_forgot_reset_and_notice_all_go_through_resend(resend_app, caplog):
    c, fake = resend_app
    email = "m13.resend@example.test"
    # account creation: the code arrives through Resend and works
    r = c.post("/api/v2/auth/register/start", json={"email": email, "password": GOOD_PW, "accept_terms": True})
    assert r.status_code == 202, r.text
    v = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": fake.code(email)})
    assert v.status_code == 201, v.text
    # forgot password: the reset code arrives through Resend; the reset works; the old password stops working
    f = c.post("/api/v2/auth/password/forgot", json={"email": email})
    assert f.status_code == 202, f.text
    new_pw = "A brand new pass m13 77"
    rr = c.post("/api/v2/auth/password/reset", json={"flow_id": f.json()["flow_id"], "code": fake.code(email), "new_password": new_pw})
    assert rr.status_code == 200, rr.text
    assert password_login(c, email).status_code == 400
    assert password_login(c, email, new_pw).status_code == 200
    bodies = fake.bodies(email)
    assert len(bodies) >= 3
    assert any("changed" in b["subject"].lower() for b in bodies[2:]), [b["subject"] for b in bodies]
    keys = set()
    for req, b in zip([q for q in fake.requests if json.loads(q.content)["to"] == [email]], bodies):
        assert str(req.url) == "https://api.resend.com/emails" and req.method == "POST"
        assert req.headers["authorization"] == f"Bearer {KEY}"
        keys.add(req.headers["idempotency-key"])
        assert b["from"] == FROM and b["to"] == [email] and set(b) <= {"from", "to", "subject", "text", "headers"}
        assert KEY not in json.dumps(b) and GOOD_PW not in b["text"] and new_pw not in b["text"]
    assert len(keys) == len(bodies)  # one idempotency key per email
    assert KEY not in caplog.text and email not in caplog.text


def test_an_unknown_address_sends_nothing_and_a_resend_outage_answers_the_same(resend_app):
    c, fake = resend_app
    assert c.post("/api/v2/auth/password/forgot", json={"email": "nobody.m13@example.test"}).status_code == 202
    assert fake.bodies("nobody.m13@example.test") == []
    # Resend down: the request still answers without leaking anything
    c.app_ref.state.mailer.transport = httpx.MockTransport(lambda r: httpx.Response(500, json={"message": "down"}))
    r = c.post("/api/v2/auth/register/start", json={"email": "down.m13@example.test", "password": GOOD_PW, "accept_terms": True})
    assert r.status_code in (202, 503), r.text
    assert KEY not in r.text


def _blueprint_values() -> dict:
    bp = yaml.safe_load((ROOT / "render.production.yaml").read_text(encoding="utf-8"))
    api = next(s for s in bp["services"] if s["name"] == "medbridge-saas-api")
    return {e["key"]: str(e["value"]) for e in api["envVars"] if "value" in e}


OWNER_EMAIL = {  # docs/handover/EMAIL-RESEND-SETUP.md, the four values the owner saves in Render
    "SAAS_EMAIL_SENDER": "resend",
    "RESEND_API_KEY": "re_placeholder_not_a_key",
    "SAAS_EMAIL_FROM": "MedBridge <no-reply@mail.rsprsai.com>",
    "SAAS_APP_BASE_URL": "https://medbridge.rsprsai.com",
}


def _prod_env(monkeypatch, **values):
    import os

    for k in list(os.environ):
        if k.startswith("SAAS_") or k == "RESEND_API_KEY":
            monkeypatch.delenv(k, raising=False)
    for k, v in {**_blueprint_values(), **values}.items():
        monkeypatch.setenv(k, v)


def test_the_owner_email_settings_load_in_prod_and_open_only_password_reset(monkeypatch):
    _prod_env(monkeypatch, **OWNER_EMAIL)
    f = flags_mod.load("prod")
    assert f.email_sender == "resend" and f.email and f.email_from == OWNER_EMAIL["SAAS_EMAIL_FROM"]
    assert f.resend_url == "https://api.resend.com/emails"
    assert (f.email_daily_cap, f.email_monthly_cap) == (100, 3000)  # Resend Free limits, sign-in mail reserved
    view = f.public_view()
    assert view["password_reset"] is True
    assert view["registration"] == "off" and view["patient_onboarding"] is False and not f.patient_accounts


@pytest.mark.parametrize(
    "broken, message",
    [
        ({"RESEND_API_KEY": ""}, "needs RESEND_API_KEY"),
        ({"SAAS_EMAIL_FROM": "no-reply@mail.rsprsai.com"}, "SAAS_EMAIL_FROM must look like"),
        ({"SAAS_APP_BASE_URL": "http://medbridge.rsprsai.com"}, "SAAS_APP_BASE_URL"),
        ({"SAAS_RESEND_API_URL": "http://127.0.0.1:9999"}, "never in prod"),
    ],
)
def test_a_wrong_email_setting_stops_production_start_up(monkeypatch, broken, message):
    _prod_env(monkeypatch, **{**OWNER_EMAIL, **broken})
    with pytest.raises(flags_mod.FlagError, match=message):
        flags_mod.load("prod")


def test_the_capture_sender_is_refused_in_prod(monkeypatch):
    _prod_env(monkeypatch, **{**OWNER_EMAIL, "SAAS_EMAIL_SENDER": "capture"})
    with pytest.raises(flags_mod.FlagError, match="dev and test only"):
        flags_mod.load("prod")
