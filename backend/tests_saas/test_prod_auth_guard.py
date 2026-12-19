"""PROD-B1: AUTH_PROVIDER=local on production starts only with every safeguard on (medbridge/saas/prod_guard.py).

One test per refusal (C1 to C9) plus the allowed path. No database: the start-up seed check (C8 at start) and
the closed routes are tested against PostgreSQL in tests_saas/test_prod_local_auth.py.

It lives in tests_saas (not tests_render) because it imports the API itself (auth, secretbox, starlette),
which needs the full requirements-saas-dev.txt; the Blueprint guard job installs only pyyaml + pytest.
"""

from __future__ import annotations

import base64
import dataclasses
import hashlib
import os

import pytest

from medbridge.saas import auth, flags, prod_guard
from medbridge.saas.client_ip import ClientIp
from medbridge.saas.settings import SaasSettings


def _k() -> str:
    return base64.b64encode(os.urandom(32)).decode()


def good(**over) -> SaasSettings:
    base = dict(
        database_url="postgresql://mb_owner@db.example.test/medbridge?sslmode=verify-full",
        env="prod",
        jwt_secret=base64.b64encode(os.urandom(32)).decode(),
        auth_provider="local",
        totp_key_b64=_k(),
        field_key_b64=_k(),
        cookie_samesite="strict",
        allowed_origins=("https://medbridge.rsprsai.com",),
        robots_noindex=True,
        email_adapter="",
        payment_adapter="",
        client_ip=ClientIp(trusted=("10.0.0.0/8", "127.0.0.1/32"), header="true-client-ip", hops=3),
    )
    base.update(over)
    return SaasSettings(**base)


OFF = flags.Flags(env="prod")


def refused(s, f=OFF, env=None) -> str:
    with pytest.raises(prod_guard.ProdStartRefused) as ei:
        prod_guard.require(s, f, env or {})
    return str(ei.value)


def test_allowed_path_gives_a_clearance_the_provider_accepts():
    s = good()
    assert prod_guard.problems(s, OFF, {}) == []
    c = prod_guard.require(s, OFF, {})
    p = auth.make_provider(s, None, c)
    assert isinstance(p, auth.LocalDevAuthProvider)
    lax = good(cookie_samesite="lax")
    assert prod_guard.problems(lax, OFF, {}) == []


def test_provider_refuses_prod_without_or_with_a_foreign_clearance():
    s = good()
    with pytest.raises(RuntimeError, match="production check"):
        auth.make_provider(s)
    other = prod_guard.require(good(), OFF, {})
    with pytest.raises(RuntimeError, match="production check"):
        auth.make_provider(s, None, other)  # a clearance for other settings does not count
    with pytest.raises(RuntimeError, match="production check"):
        auth.make_provider(s, None, object())


def test_c1_cookie_samesite_none_refused():
    msg = refused(good(cookie_samesite="none"))
    assert "C1 SAAS_COOKIE_SAMESITE must be strict or lax" in msg and msg.startswith("production start refused")


def test_c1_cookie_attributes_are_checked_on_what_the_code_writes(monkeypatch):
    from starlette.responses import Response

    from medbridge.saas import cookies

    real = Response.set_cookie

    def weak(self, key, value="", **kw):
        kw["httponly"] = False
        return real(self, key, value, **kw)

    monkeypatch.setattr(Response, "set_cookie", weak)
    assert "C1 the refresh cookie is not Secure + HttpOnly" in refused(good())

    def domain(self, key, value="", **kw):
        kw["domain"] = "rsprsai.com"
        return real(self, key, value, **kw)

    monkeypatch.setattr(Response, "set_cookie", domain)
    assert "C1 the session cookies must be host-only" in refused(good())
    assert cookies.REFRESH_PATH == "/api/v2/auth"


@pytest.mark.parametrize(
    "origins",
    [(), ("https://127.0.0.1:8752",), ("http://localhost:5173",), ("https://localhost",), ("https://medbridge",), ("https://[::1]",)],
)
def test_c2_production_host_required(origins):
    try:
        s = good(allowed_origins=origins)
    except ValueError:
        return  # settings already refuse it (e.g. http)
    assert "C2 SAAS_ALLOWED_ORIGINS" in refused(s)


def test_c3_keys_missing_weak_reused_or_dev_defaults():
    dev_totp = base64.b64encode(hashlib.sha256(b"medbridge-dev-only-totp-key").digest()).decode()
    dev_field = base64.b64encode(hashlib.sha256(b"medbridge-dev-only-field-key").digest()).decode()
    typed = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="  # "0123456789abcdef..." (a test key in the repo)
    low = base64.b64encode(bytes([1, 2]) * 16).decode()
    for over, want in [
        ({"totp_key_b64": dev_totp}, "C3 SAAS_TOTP_KEY is a dev, test or low-entropy key"),
        ({"field_key_b64": dev_field}, "C3 SAAS_FIELD_KEY is a dev, test or low-entropy key"),
        ({"field_key_b64": typed}, "C3 SAAS_FIELD_KEY is a dev, test or low-entropy key"),
        ({"totp_key_b64": low}, "C3 SAAS_TOTP_KEY is a dev, test or low-entropy key"),
        ({"totp_key_b64": base64.b64encode(os.urandom(16)).decode()}, "C3 SAAS_TOTP_KEY must decode to 32 bytes"),
    ]:
        with pytest.raises(ValueError, match=want):  # the settings refuse already (migrate refuses too)
            good(**over)
        s = good()
        s2 = dataclasses.replace(s, env="review")  # bypass the settings check to show the guard refuses as well
        assert want in "; ".join(prod_guard.key_problems(dataclasses.replace(s2, **over)))
    for secret, want in [
        ("dev-only-secret-change-me-0123456789abcdef", "set a real SAAS_JWT_SECRET"),  # the older settings rule
        ("test-secret-" + "x" * 40, "a dev, test or example value"),
        ("review-test-secret-" + "s" * 40, "a dev, test or example value"),
        ("ab" * 20, "too little variety"),
        ("short", "at least 32 characters"),
    ]:
        with pytest.raises(ValueError, match=want):
            good(jwt_secret=secret)
    k = _k()
    with pytest.raises(ValueError, match="different keys"):
        good(totp_key_b64=k, field_key_b64=k)
    with pytest.raises(ValueError, match="SAAS_JWT_SECRET must differ from SAAS_FIELD_KEY"):
        good(jwt_secret=k, field_key_b64=k)
    with pytest.raises(ValueError, match="SAAS_FIELD_KEY"):
        good(field_key_b64="")


def test_c4_rate_limits_must_be_on(monkeypatch):
    monkeypatch.setitem(auth.M10_LIMITS, "pw_login_email", (0, 900))
    assert "C4 rate limit pw_login_email" in refused(good())
    monkeypatch.delitem(auth.LIMITS, "totp_user")
    assert "C4 rate limit totp_user is missing" in refused(good())


def test_c4_limiter_replaced_or_client_ip_forgeable(monkeypatch):
    def no_limit(self, cur, kind, key):
        return None

    monkeypatch.setattr(auth.LocalDevAuthProvider, "_limit", no_limit)
    assert "C4 the rate limiter was replaced" in refused(good())
    monkeypatch.undo()
    assert "C4 SAAS_TRUSTED_PROXIES 0.0.0.0/0" in refused(good(client_ip=ClientIp(trusted=("0.0.0.0/0",), header="true-client-ip")))
    assert "C4 SAAS_CLIENT_IP_HEADER needs SAAS_TRUSTED_PROXIES" in refused(good(client_ip=ClientIp(trusted=(), header="true-client-ip")))


def test_c5_password_policy_and_length_cap(monkeypatch):
    from medbridge.saas import accounts

    monkeypatch.setattr(accounts, "password_problem", lambda pw, email: None if len(pw) >= 8 else "short")
    assert "C5 the password policy accepts" in refused(good())
    monkeypatch.undo()
    monkeypatch.setattr(accounts, "password_problem", lambda pw, email: "never")
    assert "C5 the password policy refuses a long passphrase" in refused(good())
    monkeypatch.undo()
    f = accounts.PasswordLogin.model_fields["password"]
    monkeypatch.setattr(f, "metadata", [])
    assert "C5 PasswordLogin.password has no 128-character cap" in refused(good())


def test_c6_step_up_and_session_limits(monkeypatch):
    from medbridge.saas import stepup

    assert "C6 the step-up window" in refused(good(step_up_window_s=3600))
    assert "C6 sessions must end" in refused(good(session_max_s=48 * 3600, session_idle_s=1800))
    monkeypatch.setattr(stepup, "FACTOR_METHODS", ("email_code", "totp", "passkey", "password"))
    assert "C6 a password or Google sign-in alone" in refused(good())


@pytest.mark.parametrize("key", prod_guard.DEV_ONLY_ENV)
def test_c7_c8_dev_review_and_seed_settings_refused(key):
    assert f"{key} must not be set on production" in refused(good(), env={key: "x" * 48})


def test_c7_mock_adapters_and_capture_refused():
    assert "C7 the mock email or payment adapter" in refused(good(email_adapter="mock"))
    assert "C7 SAAS_EMAIL_SENDER=capture" in refused(good(), dataclasses.replace(OFF, email_sender="capture"))


def test_c9_registration_off_unless_the_owner_approved():
    for reg in ("invite", "public"):
        assert "C9 SAAS_FLAG_PUBLIC_REGISTRATION" in refused(good(), dataclasses.replace(OFF, registration=reg, email_sender="resend"))
    ok = dataclasses.replace(OFF, registration="invite", email_sender="resend", registration_approval="owner 2027-01-05 message")
    assert prod_guard.problems(good(), ok, {}) == []
    assert flags.Flags().registration == "off"  # the default


def test_every_problem_is_named_at_once():
    msg = refused(good(cookie_samesite="none", step_up_window_s=5), env={"REVIEW_BOOTSTRAP_TOKEN": "t" * 48})
    assert msg.count("; ") >= 2 and "C1" in msg and "C6" in msg and "C7" in msg


def test_require_is_for_prod_local_only():
    with pytest.raises(prod_guard.ProdStartRefused, match="for SAAS_ENV=prod"):
        prod_guard.require(dataclasses.replace(good(), env="review"), OFF, {})
    with pytest.raises(prod_guard.ProdStartRefused, match="not 'supabase'"):
        prod_guard.require(dataclasses.replace(good(), auth_provider="supabase"), OFF, {})


def test_supabase_stub_untouched():
    with pytest.raises(RuntimeError, match="not activated"):
        auth.make_provider(dataclasses.replace(good(), auth_provider="supabase"))


def test_verification_flag_is_production_only(monkeypatch):
    monkeypatch.setenv("PROD_VERIFICATION_ACCOUNTS", "on")
    assert flags.load("prod").verification_accounts is True
    for env in ("dev", "test", "review", "demo"):
        with pytest.raises(flags.FlagError, match="production only"):
            flags.load(env)
    monkeypatch.setenv("PROD_VERIFICATION_ACCOUNTS", "maybe")
    with pytest.raises(flags.FlagError):
        flags.load("prod")
    monkeypatch.delenv("PROD_VERIFICATION_ACCOUNTS")
    assert flags.load("prod").verification_accounts is False
