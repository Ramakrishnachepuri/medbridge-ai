"""Pilot email code sign-in (owner, 2026-12-27 14:25 CST): SAAS_FLAG_EMAIL_CODE_SIGNIN on the production-shaped app
(SAAS_ENV=prod, invite pilot on, a fake Resend), synthetic @example.test addresses only.

Every sign-in (password or Google) in all five workspaces needs a 6-digit code emailed to the account; an
authenticator works instead (optional, staff are not made to enrol one). A verified email code gives aal2 and mfa_at;
a step-up may be confirmed with an emailed code within the unchanged 5-minute window. Code rules (10 minutes, single
use, 5 wrong tries, 60 seconds between codes, 3 per address per 15 minutes), the email budget (90 a day with 15 kept
for staff codes, monthly guard 2,700), platform admin locked to the existing accounts, and access rules unchanged."""

from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime, timedelta

import pytest

from medbridge.saas import flags as flags_mod
from medbridge.saas import totp
from medbridge.saas.pilot import NOTICE_VERSION
from medbridge.saas.review import hash_password

from .access_support import PLATFORM, prod_client
from .m10_support import GOOD_PW
from .test_m12_google_prod import CLINIC, GOOGLE_ON, RealGoogleFake, cookie_from
from .test_m15_pilot import KEYS, RESEND
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

PAT, FAM, DOC, CADM, PADM, PADM2 = (f"code.{k}@example.test" for k in ("patient", "family", "doctor", "clinicadmin", "padmin", "padmin2"))
NEW = "code.newcomer@example.test"
ALL_KEYS = (
    *KEYS,
    "SAAS_FLAG_OPEN_PILOT",
    "SAAS_OPEN_PILOT_MAX_ACCOUNTS",
    "SAAS_OPEN_PILOT_DAILY_MAX",
    "SAAS_TURNSTILE_SECRET",
    "SAAS_FLAG_EMAIL_CODE_SIGNIN",
    "SAAS_EMAIL_DAILY_BUDGET",
    "SAAS_EMAIL_STAFF_RESERVE",
    "SAAS_EMAIL_MONTHLY_GUARD",
    "SAAS_EMAIL_MONTHLY_CAP",
)


def _env(**extra) -> dict:
    return {
        **RESEND,
        **GOOGLE_ON,
        "SAAS_FLAG_INVITE_PILOT": "on",
        "SAAS_PILOT_ALLOWED_EMAILS": "code.listed@example.test",
        "SAAS_FLAG_EMAIL_CODE_SIGNIN": "on",
        **extra,
    }


def _client(monkeypatch, **extra):
    for k in ALL_KEYS:
        monkeypatch.delenv(k, raising=False)
    c, box = prod_client(monkeypatch, **_env(**extra))
    g = RealGoogleFake()
    c.app.state.google_verifier.transport = g.transport()
    c.app.state.google_oidc.transport = g.transport()
    return c, box, g


def _person(url: str, email: str, role: str | None, tenant: str = PLATFORM) -> str:
    """A real account with a password and no authenticator, with one role (or none)."""
    uid = str(uuid.uuid4())
    with _db(url, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")
        if tenant == CLINIC:
            conn.execute(
                "INSERT INTO mb.tenants (id, kind, name, slug, is_synthetic) VALUES (%s, 'clinic', 'Code test clinic', 'code-test', false) ON CONFLICT DO NOTHING", (CLINIC,)
            )
        conn.execute("INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, %s, 'Code Person', false)", (uid, f"local:{uid}", email))
        if role:
            conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, %s)", (tenant, uid, role))
        conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'staff_reset')", (uid, hash_password(GOOD_PW)))
    return uid


def _code(box, email: str) -> str:
    return re.search(r"\b(\d{6})\b", box.last(email)).group(1)


def _first(c, email: str):
    r = c.post("/api/v2/auth/password/login", json={"email": email, "password": GOOD_PW})
    assert r.status_code == 200, r.text
    return r.json()


def _signin(c, box, email: str) -> dict:
    """Password, then the emailed code: an aal2 session."""
    step = _first(c, email)
    assert step["step"] == "verify" and "email_code" in step["methods"] and step["reasons"] == ["email_code_signin"], step
    sent = c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
    assert sent.status_code == 200, sent.text
    assert sent.json()["resend_after"] == 60 and sent.json()["expires_in"] == 600
    r = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": _code(box, email)})
    assert r.status_code == 200, r.text
    assert r.json()["aal"] == "aal2" and r.json()["mfa"] == "done"
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _audit(url: str, action: str) -> list:
    with _db(url) as conn:
        return conn.execute("SELECT outcome::text, details FROM mb.audit_log WHERE action = %s ORDER BY id", (action,)).fetchall()


def _quota(url: str, today: int) -> None:
    with _db(url, autocommit=True) as conn:
        conn.execute(
            "INSERT INTO mb_auth.email_quota (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date, %s) ON CONFLICT (day) DO UPDATE SET sent = EXCLUDED.sent",
            (today,),
        )


def _sent_today(url: str) -> int:
    with _db(url) as conn:
        r = conn.execute("SELECT sent FROM mb_auth.email_quota WHERE day = (now() AT TIME ZONE 'UTC')::date").fetchone()
        return r[0] if r else 0


# ------------------------------------------------------------------ flags


def test_flag_rules(monkeypatch):
    for k in ALL_KEYS:
        monkeypatch.delenv(k, raising=False)
    f = flags_mod.load("prod")
    assert f.email_code_signin is False and f.public_view()["email_code_signin"] is False and not f.platform_admin_locked
    monkeypatch.setenv("SAAS_FLAG_EMAIL_CODE_SIGNIN", "on")
    with pytest.raises(flags_mod.FlagError, match="production only"):
        flags_mod.load("test")
    with pytest.raises(flags_mod.FlagError, match="SAAS_FLAG_INVITE_PILOT=on"):
        flags_mod.load("prod")
    for k, v in {**RESEND, "SAAS_FLAG_INVITE_PILOT": "on", "SAAS_PILOT_ALLOWED_EMAILS": PAT}.items():
        monkeypatch.setenv(k, v)
    f = flags_mod.load("prod")
    assert f.email_code_signin and f.platform_admin_locked and f.public_view()["email_code_signin"] is True
    assert (f.email_daily_budget, f.email_staff_reserve, f.email_monthly_guard, f.email_monthly_cap) == (90, 15, 2700, 3000)
    for key, bad, needle in (
        ("SAAS_EMAIL_DAILY_BUDGET", "101", "SAAS_EMAIL_DAILY_BUDGET"),
        ("SAAS_EMAIL_STAFF_RESERVE", "51", "SAAS_EMAIL_STAFF_RESERVE"),
        ("SAAS_EMAIL_MONTHLY_GUARD", "3001", "SAAS_EMAIL_MONTHLY_GUARD"),
    ):
        monkeypatch.setenv(key, bad)
        with pytest.raises(flags_mod.FlagError, match=needle):
            flags_mod.load("prod")
        monkeypatch.delenv(key)
    monkeypatch.setenv("SAAS_EMAIL_DAILY_BUDGET", "10")
    monkeypatch.setenv("SAAS_EMAIL_STAFF_RESERVE", "10")
    with pytest.raises(flags_mod.FlagError, match="smaller than"):
        flags_mod.load("prod")
    monkeypatch.delenv("SAAS_EMAIL_DAILY_BUDGET")
    monkeypatch.delenv("SAAS_EMAIL_STAFF_RESERVE")
    monkeypatch.setenv("SAAS_EMAIL_MONTHLY_CAP", "2000")
    with pytest.raises(flags_mod.FlagError, match="not be more than SAAS_EMAIL_MONTHLY_CAP"):
        flags_mod.load("prod")


def test_pinned_off_in_the_production_blueprint():
    from pathlib import Path

    yaml = (Path(__file__).resolve().parents[2] / "render.production.yaml").read_text()
    assert re.search(r"- key: SAAS_FLAG_EMAIL_CODE_SIGNIN\n\s+value: \"off\"", yaml)
    for k in ("SAAS_EMAIL_DAILY_BUDGET", "SAAS_EMAIL_STAFF_RESERVE", "SAAS_EMAIL_MONTHLY_GUARD"):
        assert re.search(rf"- key: {k}\n\s+sync: false", yaml), k


# ------------------------------------------------------------------ all five workspaces


def test_sign_in_with_an_emailed_code_in_all_five_workspaces_and_role_permissions_work(prod_db, monkeypatch):  # noqa: F811
    c, box, _g = _client(monkeypatch)
    try:
        _person(prod_db, PAT, "patient")
        _person(prod_db, FAM, "family_member")
        _person(prod_db, DOC, "doctor", CLINIC)
        _person(prod_db, CADM, "tenant_admin", CLINIC)
        _person(prod_db, PADM, "platform_admin")
        expect = {PAT: "patient", FAM: "family", DOC: "doctor", CADM: "admin", PADM: "admin"}
        heads = {}
        for email, ws in expect.items():
            h = _signin(c, box, email)
            me = c.get("/api/v2/me", headers=h).json()
            assert ws in me["workspaces"] and me["aal"] == "aal2", (email, me)
            heads[email] = h
        # staff were never made to enrol an authenticator, and their role permissions work at aal2
        assert c.get("/api/v2/doctor/dashboard", headers={**heads[DOC], "X-MB-Tenant": CLINIC}).status_code == 200
        assert c.get("/api/v2/admin/overview", headers={**heads[CADM], "X-MB-Tenant": CLINIC}).status_code == 200
        assert c.get("/api/v2/admin/overview", headers={**heads[PADM], "X-MB-Tenant": PLATFORM}).status_code == 200
        assert c.get("/api/v2/admin/pilot/accounts", headers=heads[PADM]).status_code == 200
        assert c.get("/api/v2/patient/emergency", headers=heads[PAT]).status_code == 200
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb_auth.totp_factors").fetchone()[0] == 0
            methods = [r[0] for r in conn.execute("SELECT auth_method FROM mb_auth.sessions WHERE aal = 'aal2' AND mfa_at IS NOT NULL ORDER BY created_at").fetchall()]
        assert methods == ["password+email_code"] * 5
        # the code email: the code, its life, no health detail
        mail = box.last(DOC)
        assert "sign-in code" in mail and "10 minutes" in mail
    finally:
        c.__exit__(None, None, None)


def test_register_by_google_and_email_then_sign_in_with_a_code(prod_db, monkeypatch):  # noqa: F811
    until = (datetime.now(UTC) + timedelta(days=20)).isoformat()
    c, box, g = _client(monkeypatch, SAAS_FLAG_OPEN_PILOT="on", SAAS_PILOT_UNTIL=until)
    try:
        # email registration (its own emailed code), then a later sign-in needs a sign-in code
        body = {"email": NEW, "password": GOOD_PW, "display_name": "New Person", "accept_terms": True}
        r = c.post("/api/v2/auth/register/start", json=body)
        ok = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box, NEW)})
        assert ok.status_code == 201, ok.text
        h = _signin(c, box, NEW)
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=h).status_code == 200
        # Google registration (test double): pilot UAT-10, the first session also needs the emailed code
        r = c.post("/api/v2/auth/google/start", json={"accept_terms": True})
        bind = cookie_from(r, "mb_goidc")
        code, state = g.authorize(r.json()["auth_url"], sub="code-g-1", email="code.google@example.test", name="G Person")
        first = c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"})
        assert first.status_code == 200 and first.json()["step"] == "verify" and first.json()["methods"] == ["email_code"], first.text
        assert "access_token" not in first.json()
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": first.json()["flow_id"]}).status_code == 200
        v = c.post("/api/v2/auth/login/verify", json={"flow_id": first.json()["flow_id"], "method": "email_code", "code": _code(box, "code.google@example.test")})
        assert v.status_code == 200 and v.json()["aal"] == "aal2", v.text
        # then a later Continue with Google asks for the emailed code too
        r = c.post("/api/v2/auth/google/start", json={"accept_terms": False})
        bind = cookie_from(r, "mb_goidc")
        code, state = g.authorize(r.json()["auth_url"], sub="code-g-1", email="code.google@example.test", name="G Person")
        step = c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"}).json()
        assert step["step"] == "verify" and step["methods"] == ["email_code"], step
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]}).status_code == 200
        v = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": _code(box, "code.google@example.test")})
        assert v.status_code == 200 and v.json()["aal"] == "aal2", v.text
        # a doctor applicant by email: no role, no workspace until two platform admins approve (unchanged)
        r = c.post("/api/v2/auth/register/start", json={**body, "email": "code.applicant@example.test", "intent": "doctor"})
        ok = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box, "code.applicant@example.test")})
        assert ok.status_code == 201, ok.text
        ah = _signin(c, box, "code.applicant@example.test")
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=ah).status_code == 200
        me = c.get("/api/v2/me", headers=ah).json()
        assert me["memberships"] == [] and me["workspaces"] == []
        assert c.get("/api/v2/doctor/dashboard", headers={**ah, "X-MB-Tenant": CLINIC}).status_code == 403
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ code rules


def test_code_expiry_single_use_and_wrong_code_lockout(prod_db, monkeypatch):  # noqa: F811
    c, box, _g = _client(monkeypatch)
    try:
        _person(prod_db, PAT, "patient")
        # expiry: a code older than 10 minutes does not work
        step = _first(c, PAT)
        c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
        code = _code(box, PAT)
        with _db(prod_db, autocommit=True) as conn:
            conn.execute(
                "UPDATE mb_auth.email_tokens SET created_at = now() - interval '11 minutes', expires_at = now() - interval '1 minute' WHERE flow_id = %s", (step["flow_id"],)
            )
        r = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": code})
        assert r.status_code == 400 and r.json()["error"] == "code_invalid"
        # five wrong tries end the sign-in: the right code no longer works
        step = _first(c, PAT)
        c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
        code = _code(box, PAT)
        wrong = "000000" if code != "000000" else "111111"
        for _ in range(5):
            r = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": wrong})
            assert r.status_code == 400 and r.json()["error"] == "code_invalid"
        r = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": code})
        assert r.status_code == 400 and r.json()["error"] == "code_locked", r.text
        # single use: a used code cannot open a second session
        step = _first(c, PAT)
        c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
        code = _code(box, PAT)
        assert c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": code}).status_code == 200
        r = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": code})
        assert r.status_code == 400 and r.json()["error"] == "flow_invalid"
        # the same neutral answer for an address with no account (no code is sent, nothing is revealed)
        r = c.post("/api/v2/auth/password/login", json={"email": "nobody.here@example.test", "password": GOOD_PW})
        assert r.status_code == 400 and r.json()["error"] == "login_invalid"
        assert not [m for m in box.sent if m["to"] == ["nobody.here@example.test"]]
    finally:
        c.__exit__(None, None, None)


def test_resend_after_60_seconds_and_at_most_3_codes_per_address_in_15_minutes(prod_db, monkeypatch):  # noqa: F811
    c, box, _g = _client(monkeypatch)
    try:
        _person(prod_db, PAT, "patient")
        step = _first(c, PAT)
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]}).status_code == 200
        sent = len([m for m in box.sent if m["to"] == [PAT]])
        # login latency (2026-12-27): a second request inside the 60 seconds while the code is still good is
        # idempotent: success, no second email, no new code (a double press or a retried request)
        r = c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
        assert r.status_code == 200 and r.json()["already_sent"] is True and 0 < r.json()["resend_after"] <= 60, r.text
        assert len([m for m in box.sent if m["to"] == [PAT]]) == sent
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb_auth.email_tokens SET created_at = now() - interval '61 seconds' WHERE flow_id = %s", (step["flow_id"],))
        first = _code(box, PAT)
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]}).status_code == 200
        second = _code(box, PAT)
        # the new code replaces the old one
        if first != second:
            assert c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "email_code", "code": first}).json()["error"] == "code_invalid"
        # a third code in a new sign-in is fine; a fourth in 15 minutes is refused for this address
        step2 = _first(c, PAT)
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": step2["flow_id"]}).status_code == 200
        step3 = _first(c, PAT)
        r = c.post("/api/v2/auth/login/email-code", json={"flow_id": step3["flow_id"]})
        assert r.status_code == 429 and r.json()["error"] == "rate_limited", r.text
        assert len([m for m in box.sent if m["to"] == [PAT]]) == 3
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ email budget


def test_budget_shared_pool_reserve_for_staff_and_monthly_guard(prod_db, monkeypatch):  # noqa: F811
    c, box, _g = _client(monkeypatch, SAAS_EMAIL_DAILY_BUDGET="6", SAAS_EMAIL_STAFF_RESERVE="2", SAAS_EMAIL_MONTHLY_GUARD="50")
    try:
        _person(prod_db, PAT, "patient")
        _person(prod_db, PADM, "platform_admin")
        _person(prod_db, DOC, "doctor", CLINIC)
        _quota(prod_db, 4)  # the shared pool (6 - 2) is spent today
        step = _first(c, PAT)
        r = c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
        assert r.status_code == 503 and r.json()["error"] == "codes_used_up", r.text
        assert "used up for today" in r.json()["message"]
        r = c.post("/api/v2/auth/register/start", json={"email": "code.more@example.test", "password": GOOD_PW, "accept_terms": True})
        assert r.status_code == 503 and r.json()["error"] == "codes_used_up", r.text  # no code is emailed either
        # the reserve still works for the platform admin and staff sign-in codes
        h = _signin(c, box, PADM)
        assert _sent_today(prod_db) == 5
        _signin(c, box, DOC)
        assert _sent_today(prod_db) == 6
        # the reserve is spent too: staff codes stop, the authenticator still works (see backup test)
        step = _first(c, PADM)
        assert c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]}).json()["error"] == "codes_used_up"
        reasons = [d["reason"] for o, d in _audit(prod_db, "email.budget_refused")]
        assert reasons == ["daily_shared", "daily_reserve"]
        # the admin sees today's and this month's email use
        e = c.get("/api/v2/admin/pilot/accounts", headers=h).json()["email"]
        assert (e["budget"], e["today"], e["daily_budget"], e["shared_left"], e["reserve_left"], e["monthly_guard"]) == (True, 6, 6, 0, 0, 50)
        # monthly guard: every other email stops at the guard while the staff reserve goes on to the monthly cap
        _quota(prod_db, 0)
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb_auth.email_quota SET sent = 50 WHERE day = (now() AT TIME ZONE 'UTC')::date")
        object.__setattr__(c.app.state.flags, "email_daily_budget", 100)
        object.__setattr__(c.app.state.flags, "email_staff_reserve", 2)
        step = _first(c, PAT)
        r = c.post("/api/v2/auth/login/email-code", json={"flow_id": step["flow_id"]})
        assert r.status_code == 503 and r.json()["error"] == "codes_used_up"
        assert _audit(prod_db, "email.budget_refused")[-1][1]["reason"] == "monthly_guard"
        _signin(c, box, DOC)  # the staff reserve is under the monthly cap (3,000)
    finally:
        c.__exit__(None, None, None)


def test_every_email_counts_including_invitations(prod_db, monkeypatch):  # noqa: F811
    c, box, _g = _client(monkeypatch, SAAS_PILOT_ALLOWED_EMAILS="code.listed@example.test,code.staff@example.test")
    try:
        _person(prod_db, PADM, "platform_admin")
        h = {**_signin(c, box, PADM), "X-MB-Tenant": PLATFORM}
        before = _sent_today(prod_db)
        r = c.post("/api/v2/admin/members/invite", json={"email": "code.staff@example.test", "role": "auditor"}, headers=h)
        assert r.status_code == 201, r.text
        assert _sent_today(prod_db) == before + 1
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ authenticator backup and step-up


def test_authenticator_is_an_optional_backup(prod_db, monkeypatch):  # noqa: F811
    c, box, _g = _client(monkeypatch)
    try:
        _person(prod_db, DOC, "doctor", CLINIC)
        h = _signin(c, box, DOC)
        secret = c.post("/api/v2/auth/mfa/enrol", headers=h).json()["secret"]  # optional, no step-up for the first factor
        assert c.post("/api/v2/auth/mfa/verify", json={"code": totp.code_at(secret, totp.current_step())}, headers=h).status_code == 200
        step = _first(c, DOC)
        assert step["methods"] == ["totp", "email_code"], step
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb_auth.totp_factors SET last_used_step = 0")
        r = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "totp", "code": totp.code_at(secret, totp.current_step())})
        assert r.status_code == 200 and r.json()["aal"] == "aal2", r.text
        # the shared pool spent: the authenticator still signs in, with no email
        _quota(prod_db, 90)
        n = len(box.sent)
        step = _first(c, DOC)
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb_auth.totp_factors SET last_used_step = 0")
        r = c.post("/api/v2/auth/login/verify", json={"flow_id": step["flow_id"], "method": "totp", "code": totp.code_at(secret, totp.current_step())})
        assert r.status_code == 200 and len(box.sent) == n
    finally:
        c.__exit__(None, None, None)


def test_step_up_with_an_emailed_code_and_the_unchanged_5_minute_window(prod_db, monkeypatch):  # noqa: F811
    until = (datetime.now(UTC) + timedelta(days=20)).isoformat()
    c, box, g = _client(monkeypatch, SAAS_FLAG_OPEN_PILOT="on", SAAS_PILOT_UNTIL=until)
    try:
        r = c.post("/api/v2/auth/register/start", json={"email": NEW, "password": GOOD_PW, "accept_terms": True})
        assert c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box, NEW)}).status_code == 201
        _person(prod_db, PADM, "platform_admin")
        h = _signin(c, box, PADM)
        rows = c.get("/api/v2/admin/pilot/accounts", headers=h).json()["items"]
        uid = next(i["id"] for i in rows if i["email"] == NEW)

        def age(minutes: float) -> None:
            with _db(prod_db, autocommit=True) as conn:
                conn.execute(
                    "UPDATE mb_auth.sessions SET mfa_at = now() - make_interval(secs => %s), auth_at = now() - make_interval(secs => %s), reauth_at = NULL"
                    " WHERE user_id = (SELECT id FROM mb.users WHERE email = %s)",
                    (minutes * 60, minutes * 60, PADM),
                )

        age(6)  # past the 5-minute window: the action asks for a fresh check
        r = c.post(f"/api/v2/admin/pilot/accounts/{uid}/revoke", json={"reason": "x"}, headers=h)
        assert r.status_code == 403 and r.json()["error"] == "step_up_required", r.text
        s = c.post("/api/v2/auth/stepup/email-code", headers=h)
        assert s.status_code == 200 and s.json()["method"] == "email_code", s.text
        again = c.post("/api/v2/auth/stepup/email-code", headers=h).json()  # idempotent inside the 60 seconds
        assert again["already_sent"] is True and again["method"] == "email_code", again
        for _ in range(5):
            bad = c.post("/api/v2/auth/stepup/email-verify", json={"code": "000000" if _code(box, PADM) != "000000" else "111111"}, headers=h)
            assert bad.json().get("error") == "code_invalid", bad.text
        assert c.post("/api/v2/auth/stepup/email-verify", json={"code": _code(box, PADM)}, headers=h).json()["error"] == "code_locked"
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb_auth.email_tokens SET created_at = now() - interval '61 seconds' WHERE (extra->>'stepup') = 'true'")
        assert c.post("/api/v2/auth/stepup/email-code", headers=h).status_code == 200
        v = c.post("/api/v2/auth/stepup/email-verify", json={"code": _code(box, PADM)}, headers=h)
        assert v.status_code == 200 and v.json()["fresh_for_s"] == 300, v.text
        assert c.post(f"/api/v2/admin/pilot/accounts/{uid}/revoke", json={"reason": "x"}, headers=h).status_code == 200
        # within 5 minutes the check holds; after it, it does not (the window is unchanged)
        age(4.5)
        assert c.post("/api/v2/admin/pilot/accounts/00000000-0000-0000-0000-00000000beef/revoke", json={}, headers=h).status_code == 404
        age(5.5)
        assert c.post("/api/v2/admin/pilot/accounts/00000000-0000-0000-0000-00000000beef/revoke", json={}, headers=h).json()["error"] == "step_up_required"
        # a patient's own check (/auth/reauth) also goes by an emailed code through the real sender
        _person(prod_db, PAT, "patient")
        pat = _signin(c, box, PAT)
        with _db(prod_db, autocommit=True) as conn:
            conn.execute(
                "UPDATE mb_auth.sessions SET mfa_at = now() - interval '6 minutes', auth_at = now() - interval '6 minutes' WHERE user_id = (SELECT id FROM mb.users WHERE email = %s)",
                (PAT,),
            )
        st = c.post("/api/v2/auth/reauth/start", headers=pat)
        assert st.status_code == 200 and st.json()["method"] == "email_code", st.text
        assert c.post("/api/v2/auth/reauth/verify", json={"challenge_id": st.json()["challenge_id"], "code": _code(box, PAT)}, headers=pat).status_code == 200
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ who may do what


def test_no_platform_admin_by_sign_up_invitation_or_google_and_access_stays_by_role(prod_db, monkeypatch):  # noqa: F811
    until = (datetime.now(UTC) + timedelta(days=20)).isoformat()
    c, box, g = _client(monkeypatch, SAAS_FLAG_OPEN_PILOT="on", SAAS_PILOT_UNTIL=until)
    try:
        _person(prod_db, PADM, "platform_admin")
        padm2 = _person(prod_db, PADM2, None)
        h = {**_signin(c, box, PADM), "X-MB-Tenant": PLATFORM}
        r = c.post("/api/v2/admin/members/invite", json={"email": PADM2, "role": "platform_admin"}, headers=h)
        assert r.status_code == 403 and r.json()["error"] == "platform_admin_locked", r.text
        # an invitation made some other way still cannot be accepted
        with _db(prod_db, autocommit=True) as conn:
            pid = conn.execute(
                "INSERT INTO mb.member_invitations (tenant_id, email, role_code, scope, invited_by) VALUES (%s, %s, 'platform_admin', 'tenant', (SELECT id FROM mb.users WHERE email = %s)) RETURNING id",
                (PLATFORM, PADM2, PADM),
            ).fetchone()[0]
        h2 = _signin(c, box, PADM2)
        r = c.post(f"/api/v2/me/invitations/{pid}/accept", headers=h2)
        assert r.status_code == 403 and r.json()["error"] == "platform_admin_locked", r.text
        # open sign-up (email, Google, Apply with Google) never gives a role beyond patient, never family, never admin
        body = {"email": NEW, "password": GOOD_PW, "accept_terms": True}
        r = c.post("/api/v2/auth/register/start", json=body)
        c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box, NEW)})
        for sub, email, intent in (("np-1", "code.g1@example.test", ""), ("np-2", "code.g2@example.test", "clinic")):
            r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, **({"intent": intent} if intent else {})})
            bind = cookie_from(r, "mb_goidc")
            code, state = g.authorize(r.json()["auth_url"], sub=sub, email=email, name="X")
            # pilot UAT-10: the new Google account is made, and its first session waits for the emailed code
            step = c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"})
            assert step.status_code == 200 and step.json()["step"] == "verify" and step.json()["methods"] == ["email_code"], step.text
        with _db(prod_db) as conn:
            admins = sorted(r[0] for r in conn.execute("SELECT u.email FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id WHERE m.role_code = 'platform_admin'").fetchall())
            roles = dict(
                conn.execute(
                    "SELECT u.email, coalesce(string_agg(m.role_code::text, ','), '') FROM mb.users u LEFT JOIN mb.memberships m ON m.user_id = u.id"
                    " WHERE u.email IN (%s, 'code.g1@example.test', 'code.g2@example.test') GROUP BY u.email",
                    (NEW,),
                ).fetchall()
            )
        assert admins == [PADM] and padm2
        assert roles == {NEW: "patient", "code.g1@example.test": "patient", "code.g2@example.test": ""}
        # a patient cannot open the doctor, clinic or platform admin workspaces
        ph = _signin(c, box, NEW)
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=ph).status_code == 200
        assert c.get("/api/v2/me", headers=ph).json()["workspaces"] == ["patient"]
        assert c.get("/api/v2/doctor/dashboard", headers={**ph, "X-MB-Tenant": CLINIC}).status_code == 403
        assert c.get("/api/v2/admin/overview", headers={**ph, "X-MB-Tenant": PLATFORM}).status_code == 403
        assert c.get("/api/v2/admin/pilot/accounts", headers=ph).status_code == 403
        # family access only through a patient's family-sharing invitation: sign-up never gives it
        assert "family" not in c.get("/api/v2/me", headers=ph).json()["workspaces"]
    finally:
        c.__exit__(None, None, None)
