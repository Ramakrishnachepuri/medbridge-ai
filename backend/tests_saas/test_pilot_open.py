"""Open pilot (owner, 2026-12-27; widened 14:10 CST): SAAS_FLAG_OPEN_PILOT on the production-shaped app (SAAS_ENV=prod,
invite pilot on, registration off, a fake Resend and a fake Google), synthetic @example.test addresses only.

Anyone (no allow-list) may create a patient account with Continue with Google or email + password and the emailed
code, and doctors and clinics may apply with Google or email (no role). Limits: open sign-ups in total and per India
day (patients and applicants together, pilot-list accounts apart), the required end time, a per-IP limit and the
optional Turnstile check. Every open account is a real pilot account: notice first, AI off. Staff invitations stay
allow-list only. The platform admin sees how each account joined."""

from __future__ import annotations

import re
import threading
import time
from datetime import UTC, datetime, timedelta

import httpx
import psycopg
import pytest

from medbridge.saas import clinical_ai
from medbridge.saas import flags as flags_mod
from medbridge.saas import open_pilot as op
from medbridge.saas.pilot import NOTICE_VERSION

from .access_support import PLATFORM, make_platform_admin, prod_client, sign_in_and_enrol
from .m10_support import GOOD_PW
from .test_m12_google_prod import GOOGLE_ON, RealGoogleFake, cookie_from, google
from .test_m15_pilot import KEYS, LISTED, RESEND, _code
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

OPEN_KEYS = (*KEYS, "SAAS_FLAG_OPEN_PILOT", "SAAS_OPEN_PILOT_MAX_ACCOUNTS", "SAAS_OPEN_PILOT_DAILY_MAX", "SAAS_TURNSTILE_SECRET")
ADMIN = "open.pilot.admin@example.test"
TS_SECRET = "1x0000000000000000000000000000000AA"  # Cloudflare's published always-pass TEST secret, never a real one


def _at(days: float) -> str:
    return (datetime.now(UTC) + timedelta(days=days)).isoformat()


def _open(**extra) -> dict:
    return {
        **RESEND,
        **GOOGLE_ON,
        "SAAS_FLAG_INVITE_PILOT": "on",
        "SAAS_PILOT_ALLOWED_EMAILS": LISTED,
        "SAAS_PILOT_UNTIL": _at(29),
        "SAAS_FLAG_OPEN_PILOT": "on",
        **extra,
    }


def _clear(monkeypatch):
    for k in OPEN_KEYS:
        monkeypatch.delenv(k, raising=False)


def _client(monkeypatch, **extra):
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_open(**extra))
    g = RealGoogleFake()
    c.app.state.google_verifier.transport = g.transport()
    c.app.state.google_oidc.transport = g.transport()
    return c, box, g


def _bearer(r) -> dict:
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _email_signup(c, box, email: str, intent: str = "", **extra):
    body = {"email": email, "password": GOOD_PW, "display_name": "Open Person", "accept_terms": True, **({"intent": intent} if intent else {}), **extra}
    r = c.post("/api/v2/auth/register/start", json=body)
    if r.status_code != 202:
        return r
    return c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box.last(email))})


def _google_apply(c, g, intent: str, **claims):
    r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, "intent": intent})
    assert r.status_code == 200, r.text
    bind = cookie_from(r, "mb_goidc")
    code, state = g.authorize(r.json()["auth_url"], **claims)
    return c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"})


def _row(url: str, email: str):
    with _db(url) as conn:
        return conn.execute(
            "SELECT u.is_synthetic, a.kind, (SELECT array_agg(m.role_code::text) FROM mb.memberships m WHERE m.user_id = u.id),"
            " (SELECT t.bucket FROM mb_auth.attempts t WHERE t.bucket LIKE 'open_pilot_account:%%' || u.id::text)"
            " FROM mb.users u LEFT JOIN mb_auth.pilot_accounts a ON a.user_id = u.id WHERE u.email = %s",
            (email,),
        ).fetchone()


def _audits(url: str, action: str) -> list[tuple]:
    with _db(url) as conn:
        return conn.execute("SELECT outcome::text, details FROM mb.audit_log WHERE action = %s ORDER BY id", (action,)).fetchall()


# ------------------------------------------------------------------ flags


def test_flag_rules(monkeypatch):
    _clear(monkeypatch)
    f = flags_mod.load("prod")
    assert f.open_pilot is False and f.open_pilot_on is False and f.public_view()["open_pilot"] is False  # off by default
    for k, v in RESEND.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setenv("SAAS_FLAG_OPEN_PILOT", "on")
    with pytest.raises(flags_mod.FlagError, match="production only"):
        flags_mod.load("test")
    with pytest.raises(flags_mod.FlagError, match="SAAS_FLAG_INVITE_PILOT=on"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_FLAG_INVITE_PILOT", "on")
    monkeypatch.setenv("SAAS_PILOT_ALLOWED_EMAILS", LISTED)
    with pytest.raises(flags_mod.FlagError, match="needs SAAS_PILOT_UNTIL"):
        flags_mod.load("prod")  # the end time is required with the open pilot
    monkeypatch.setenv("SAAS_PILOT_UNTIL", _at(31))
    with pytest.raises(flags_mod.FlagError, match="more than 30 days"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_PILOT_UNTIL", _at(-0.01))
    f = flags_mod.load("prod")  # a passed end time never stops the API from starting: the open pilot is closed
    assert f.open_pilot and not f.pilot_open and not f.open_pilot_on and f.public_view()["open_pilot"] is False
    assert not f.open_signup("anyone@example.test", "patient") and not f.open_signup("anyone@example.test", "applicant")
    assert not f.patient_signup_allows("anyone@example.test") and not f.onboarding_allows("anyone@example.test")
    monkeypatch.setenv("SAAS_PILOT_UNTIL", _at(29.9))
    f = flags_mod.load("prod")
    assert f.open_pilot_on and f.open_pilot_max == 100 and f.open_pilot_daily_max == 20 and f.turnstile is False
    assert f.patient_signup_allows("anyone@example.test") and f.onboarding_allows("anyone@example.test")
    assert f.open_signup("anyone@example.test", "patient") and f.open_signup("anyone@example.test", "applicant")
    assert not f.open_signup("anyone@example.test", "staff") and not f.open_signup(LISTED, "patient")  # staff and the list apart
    view = f.public_view()
    assert view["open_pilot"] is True and view["open_pilot_until"] and view["turnstile"] is False and view["invite_pilot"] is True
    assert view["registration"] == "off" and view["patient_onboarding"] is False and LISTED not in str(view)
    for key, bad in (("SAAS_OPEN_PILOT_MAX_ACCOUNTS", "0"), ("SAAS_OPEN_PILOT_MAX_ACCOUNTS", "1001"), ("SAAS_OPEN_PILOT_DAILY_MAX", "101"), ("SAAS_OPEN_PILOT_DAILY_MAX", "x")):
        monkeypatch.setenv(key, bad)
        with pytest.raises(flags_mod.FlagError, match=key):
            flags_mod.load("prod")
        monkeypatch.delenv(key)
    monkeypatch.setenv("SAAS_OPEN_PILOT_MAX_ACCOUNTS", "150")
    monkeypatch.setenv("SAAS_OPEN_PILOT_DAILY_MAX", "10")
    f = flags_mod.load("prod")
    assert (f.open_pilot_max, f.open_pilot_daily_max) == (150, 10)  # owner may adjust
    monkeypatch.setenv("SAAS_TURNSTILE_SECRET", "bad secret!")
    with pytest.raises(flags_mod.FlagError, match="SAAS_TURNSTILE_SECRET"):
        flags_mod.load("prod")
    monkeypatch.setenv("SAAS_TURNSTILE_SECRET", TS_SECRET)
    f = flags_mod.load("prod")
    assert f.turnstile and f.public_view()["turnstile"] is True and TS_SECRET not in repr(f) and TS_SECRET not in str(f.public_view())
    # the open flag off: exactly the invite pilot (any address but the list is refused)
    monkeypatch.setenv("SAAS_FLAG_OPEN_PILOT", "off")
    f = flags_mod.load("prod")
    assert not f.open_pilot_on and not f.patient_signup_allows("anyone@example.test") and not f.onboarding_allows("anyone@example.test")
    assert f.public_view()["open_pilot"] is False and f.public_view()["turnstile"] is False


def test_open_pilot_is_pinned_off_in_the_production_blueprint():
    from pathlib import Path

    yaml = (Path(__file__).resolve().parents[2] / "render.production.yaml").read_text()
    assert re.search(r"- key: SAAS_FLAG_OPEN_PILOT\n\s+value: \"off\"", yaml)
    for k in ("SAAS_OPEN_PILOT_MAX_ACCOUNTS", "SAAS_OPEN_PILOT_DAILY_MAX", "SAAS_TURNSTILE_SECRET"):
        assert re.search(rf"- key: {k}\n\s+sync: false", yaml), k


# ------------------------------------------------------------------ sign-up paths


def test_anyone_creates_a_patient_by_email_or_google_a_real_pilot_account_with_the_notice_first_and_ai_off(prod_db, monkeypatch):  # noqa: F811
    calls = []

    def never(*a, **k):
        calls.append(a)
        raise AssertionError("no AI provider may be called for a real account")

    monkeypatch.setattr(clinical_ai, "ask", never)
    c, box, g = _client(monkeypatch)
    try:
        opts = c.get("/api/v2/auth/options").json()
        assert opts["open_pilot"] is True and opts["invite_pilot"] is True and opts["registration"] == "off"
        r = _email_signup(c, box, "open.email.patient@example.test")
        assert r.status_code == 201, r.text
        h = _bearer(r)
        assert _row(prod_db, "open.email.patient@example.test")[:3] == (False, "patient", ["patient"])
        assert _row(prod_db, "open.email.patient@example.test")[3].startswith("open_pilot_account:email:")
        r = google(c, g, sub="open-g-1", email="open.google.patient@example.test", name="Google Patient")
        assert r.status_code == 201, r.text
        assert _row(prod_db, "open.google.patient@example.test")[:3] == (False, "patient", ["patient"])
        assert _row(prod_db, "open.google.patient@example.test")[3].startswith("open_pilot_account:google:")
        # the notice comes first, in its new version
        assert c.get("/api/v2/patient/emergency", headers=h).json()["error"] == "pilot_notice_required"
        assert c.post("/api/v2/me/pilot/accept", json={"version": "pilot-2026-12-24"}, headers=h).status_code == 409
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=h).status_code == 200
        assert c.get("/api/v2/patient/emergency", headers=h).status_code == 200
        # AI stays off: nothing is sent to any AI service
        out = c.post("/api/v2/patient/ask", json={"question": "What is diabetes?", "language": "en"}, headers=h).json()
        assert out["kind"] == "pilot_unavailable" and out["ai_used"] is False
        assert calls == []
        ok = [d for o, d in _audits(prod_db, "pilot.open_signup") if o == "success"]
        assert sorted(d["via"] for d in ok) == ["email", "google"] and {d["kind"] for d in ok} == {"patient"}
    finally:
        c.__exit__(None, None, None)


def test_doctors_and_clinics_apply_with_google_or_email_with_no_role(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        r = _google_apply(c, g, "doctor", sub="open-doc-1", email="open.doctor.google@example.test", name="Dr Open")
        assert r.status_code == 201, r.text
        r = _email_signup(c, box, "open.clinic.email@example.test", intent="clinic")
        assert r.status_code == 201, r.text
        h = _bearer(r)
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=h).status_code == 200
        assert c.get("/api/v2/me", headers=h).json()["memberships"] == []  # no role, never a patient
        for email, via in (("open.doctor.google@example.test", "google"), ("open.clinic.email@example.test", "email")):
            syn, kind, roles, mark = _row(prod_db, email)
            assert (syn, kind, roles) == (False, "applicant", None) and mark.startswith(f"open_pilot_account:{via}:")
        # the application goes to the platform admin; nothing gives a role by itself
        sub = c.put("/api/v2/onboarding/clinic", json={"details": {"clinic_name": "Open Clinic (synthetic)"}}, headers=h)
        assert sub.status_code == 200, sub.text
    finally:
        c.__exit__(None, None, None)


def test_staff_invitations_stay_allow_list_only(prod_db, monkeypatch):  # noqa: F811
    c, _box, _g = _client(monkeypatch)
    try:
        make_platform_admin(prod_db, ADMIN)
        ah = {"Authorization": sign_in_and_enrol(c, ADMIN)["Authorization"], "X-MB-Tenant": PLATFORM}
        r = c.post("/api/v2/admin/members/invite", json={"email": "open.staff@example.test", "role": "auditor"}, headers=ah)
        assert r.status_code == 422 and r.json()["error"] == "pilot_not_listed", r.text
        # a Google sign-up never takes an invitation's role, and no platform admin role ever comes from sign-up
        r = google(c, _g, sub="open-g-staff", email="open.staff@example.test", name="Staff")
        assert r.status_code == 201
        assert _row(prod_db, "open.staff@example.test")[2] == ["patient"]
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ limits


def test_total_and_daily_limits_count_patients_and_applicants_together_and_the_list_apart(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch, SAAS_OPEN_PILOT_MAX_ACCOUNTS="3", SAAS_OPEN_PILOT_DAILY_MAX="2")
    try:
        assert _email_signup(c, box, "cap.one@example.test").status_code == 201
        assert _google_apply(c, g, "clinic", sub="cap-2", email="cap.two@example.test", name="Clinic Two").status_code == 201
        # today's two places are taken: refused before any code is emailed, and at the Google step
        sent = len(box.sent)
        r = c.post("/api/v2/auth/register/start", json={"email": "cap.three@example.test", "password": GOOD_PW, "accept_terms": True})
        assert r.status_code == 429 and r.json()["error"] == "open_pilot_today_full", r.text
        assert len(box.sent) == sent
        r = google(c, g, sub="cap-3", email="cap.three@example.test", name="Three")
        assert r.status_code == 429 and r.json()["error"] == "open_pilot_today_full", r.text
        # an address on the pilot list is counted apart and still gets in
        assert _email_signup(c, box, LISTED).status_code == 201
        with _db(prod_db, autocommit=True) as conn:  # yesterday in India: move both open accounts back one day
            conn.execute("UPDATE mb_auth.pilot_accounts SET added_at = added_at - interval '1 day'")
        assert google(c, g, sub="cap-3b", email="cap.three@example.test", name="Three").status_code == 201
        r = google(c, g, sub="cap-4", email="cap.four@example.test", name="Four")
        assert r.status_code == 429 and r.json()["error"] == "open_pilot_full", r.text  # 3 in total
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email IN ('cap.four@example.test', 'cap.three@example.test')").fetchone()[0] == 1
        denied = [d["reason"] for o, d in _audits(prod_db, "pilot.open_signup") if o == "denied"]
        assert denied == ["open_pilot_today_full", "open_pilot_today_full", "open_pilot_full"]
    finally:
        c.__exit__(None, None, None)


def test_the_india_day_starts_at_midnight_ist(prod_db, monkeypatch):  # noqa: F811
    """The daily count is the Asia/Kolkata calendar day: an account added just before 00:00 IST is yesterday's."""
    c, box, _g = _client(monkeypatch)
    try:
        assert _email_signup(c, box, "day.one@example.test").status_code == 201
        with _db(prod_db, autocommit=True) as conn:
            start = conn.execute("SELECT date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'").fetchone()[0]
            conn.execute("UPDATE mb_auth.pilot_accounts SET added_at = %s - interval '1 second'", (start,))
            with conn.cursor(row_factory=psycopg.rows.dict_row) as cur:
                assert op.counts(cur) == {"total": 1, "today": 0}
                conn.execute("UPDATE mb_auth.pilot_accounts SET added_at = %s", (start,))
                assert op.counts(cur) == {"total": 1, "today": 1}
        assert start.utcoffset() is not None
    finally:
        c.__exit__(None, None, None)


def test_two_sign_ups_at_once_are_counted_one_after_the_other(prod_db, monkeypatch):  # noqa: F811
    """The limits are read under one advisory lock: while it is held, a sign-up waits instead of reading a stale count."""
    c, _box, g = _client(monkeypatch, SAAS_OPEN_PILOT_MAX_ACCOUNTS="1")
    try:
        done: list = []
        holder = _db(prod_db)
        holder.execute("SELECT pg_advisory_xact_lock(%s)", (op.LOCK_KEY,))
        holder.execute("INSERT INTO mb_auth.attempts (bucket) VALUES ('open_pilot_account:google:00000000-0000-0000-0000-000000000000')")
        t = threading.Thread(target=lambda: done.append(google(c, g, sub="race-1", email="race.one@example.test", name="Race")))
        t.start()
        time.sleep(1.5)
        assert done == []  # waiting on the lock
        holder.rollback()  # the other sign-up did not finish: nothing was added
        holder.close()
        t.join(30)
        assert done and done[0].status_code == 201, done
        r = google(c, g, sub="race-2", email="race.two@example.test", name="Race 2")
        assert r.status_code == 429 and r.json()["error"] == "open_pilot_full"
    finally:
        c.__exit__(None, None, None)


def test_per_ip_limit_on_open_accounts(prod_db, monkeypatch):  # noqa: F811
    c, _box, g = _client(monkeypatch)
    try:
        for i in range(5):
            assert google(c, g, sub=f"ip-{i}", email=f"ip.{i}@example.test", name="Ip").status_code == 201
        r = google(c, g, sub="ip-6", email="ip.6@example.test", name="Ip")
        assert r.status_code == 429 and r.json()["error"] == "rate_limited", r.text
        assert [d["reason"] for o, d in _audits(prod_db, "pilot.open_signup") if o == "denied"] == ["ip_limit"]
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email = 'ip.6@example.test'").fetchone()[0] == 0
    finally:
        c.__exit__(None, None, None)


def test_the_end_time_closes_open_sign_up_while_running(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        r = c.post("/api/v2/auth/register/start", json={"email": "late@example.test", "password": GOOD_PW, "accept_terms": True})
        assert r.status_code == 202
        object.__setattr__(c.app.state.flags, "pilot_until", time.time() - 1)  # the end time passes
        opts = c.get("/api/v2/auth/options").json()
        assert opts["open_pilot"] is False and opts["invite_pilot"] is False
        late = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box.last("late@example.test"))})
        assert late.status_code == 404
        r = google(c, g, sub="late-g", email="late.google@example.test", name="Late")
        assert r.status_code == 403 and r.json()["error"] == "open_pilot_closed", r.text
        r = _email_signup(c, box, "late.email@example.test", intent="doctor")  # email sign-up: the same clear answer
        assert r.status_code == 403 and r.json()["error"] == "open_pilot_closed", r.text
        assert r.json()["message"] == op.TEXT["open_pilot_closed"]
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email LIKE 'late%%'").fetchone()[0] == 0
        denied = [d for o, d in _audits(prod_db, "pilot.open_signup") if o == "denied"]
        assert [d["reason"] for d in denied] == ["open_pilot_closed", "open_pilot_closed"] and [d["kind"] for d in denied] == ["patient", "applicant"]
    finally:
        c.__exit__(None, None, None)


def test_a_restart_after_the_end_time_starts_the_api_with_the_open_pilot_closed(prod_db, monkeypatch):  # noqa: F811
    # A free Render service restarts after sleeping: an elapsed SAAS_PILOT_UNTIL must not take the API down.
    c, box, g = _client(monkeypatch, SAAS_PILOT_UNTIL=_at(-1))
    try:
        assert c.get("/api/v2/health").status_code == 200
        opts = c.get("/api/v2/auth/options").json()
        assert opts["open_pilot"] is False and opts["invite_pilot"] is False and opts["open_pilot_until"] is None
        r = _email_signup(c, box, "after.end@example.test")
        assert r.status_code == 403 and r.json()["error"] == "open_pilot_closed", r.text
        r = google(c, g, sub="after-end-g", email="after.end.google@example.test", name="After End")
        assert r.status_code == 403 and r.json()["error"] == "open_pilot_closed", r.text
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email LIKE 'after.end%%'").fetchone()[0] == 0
        assert [d["reason"] for o, d in _audits(prod_db, "pilot.open_signup") if o == "denied"] == ["open_pilot_closed", "open_pilot_closed"]
    finally:
        c.__exit__(None, None, None)


def test_pilot_accounts_accept_the_notice_before_any_application_route(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        for email, kind in (("open.notice.doctor@example.test", "doctor"), (LISTED, "clinic")):  # open, then the pilot list
            r = _email_signup(c, box, email, intent=kind)
            assert r.status_code == 201, r.text
            h = _bearer(r)
            assert c.get("/api/v2/me/pilot", headers=h).json()["notice_required"] is True
            refused = (
                c.get("/api/v2/onboarding", headers=h),
                c.put(f"/api/v2/onboarding/{kind}", json={"details": {}}, headers=h),
                c.post(f"/api/v2/onboarding/{kind}/submit", json={"accept_terms": True}, headers=h),
                c.get(f"/api/v2/onboarding/{kind}/documents", headers=h),
                c.post(f"/api/v2/onboarding/{kind}/documents", content=b"%PDF-1.4 x", headers={**h, "Content-Type": "application/pdf"}),
                c.get("/api/v2/onboarding/documents/00000000-0000-0000-0000-000000000000", headers=h),
                c.delete("/api/v2/onboarding/documents/00000000-0000-0000-0000-000000000000", headers=h),
            )
            for r in refused:
                assert r.status_code == 403 and r.json()["error"] == "pilot_notice_required", r.text
            assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=h).status_code == 200
            assert c.get("/api/v2/onboarding", headers=h).status_code == 200
            assert c.get(f"/api/v2/onboarding/{kind}/documents", headers=h).status_code == 200
    finally:
        c.__exit__(None, None, None)


def test_optional_turnstile(prod_db, monkeypatch):  # noqa: F811
    seen = []

    def siteverify(req: httpx.Request) -> httpx.Response:
        assert str(req.url) == flags_mod.TURNSTILE_VERIFY_URL
        form = dict(x.split("=", 1) for x in req.content.decode().split("&"))
        seen.append(form["response"])
        return httpx.Response(200, json={"success": form["response"] == "good-token" and form["secret"] == TS_SECRET})

    c, box, g = _client(monkeypatch, SAAS_TURNSTILE_SECRET=TS_SECRET)
    c.app.state.turnstile.transport = httpx.MockTransport(siteverify)
    try:
        assert c.get("/api/v2/auth/options").json()["turnstile"] is True
        r = c.post("/api/v2/auth/google/start", json={"accept_terms": True})
        assert r.status_code == 403 and r.json()["error"] == "turnstile_failed"
        r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, "turnstile": "bad-token"})
        assert r.status_code == 403 and r.json()["error"] == "turnstile_failed"
        assert c.post("/api/v2/auth/google/start", json={"accept_terms": False}).status_code == 200  # signing in needs none
        r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, "turnstile": "good-token"})
        assert r.status_code == 200, r.text
        bind = cookie_from(r, "mb_goidc")
        code, state = g.authorize(r.json()["auth_url"], sub="ts-1", email="ts.google@example.test", name="Ts")
        assert c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"}).status_code == 201
        assert _email_signup(c, box, "ts.email@example.test", turnstile="bad-token").json()["error"] == "turnstile_failed"
        assert _email_signup(c, box, "ts.email@example.test", turnstile="good-token").status_code == 201
        # a network error fails closed
        c.app.state.turnstile.transport = httpx.MockTransport(lambda req: (_ for _ in ()).throw(httpx.ConnectError("down")))
        assert c.post("/api/v2/auth/google/start", json={"accept_terms": True, "turnstile": "good-token"}).json()["error"] == "turnstile_failed"
        assert seen == ["bad-token", "good-token", "bad-token", "good-token"]
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ admin monitoring


def test_the_platform_admin_sees_every_pilot_account_how_it_joined_and_the_limits_and_revokes(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h = _bearer(_email_signup(c, box, "mon.email@example.test"))
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=h).status_code == 200
        assert google(c, g, sub="mon-g", email="mon.google@example.test", name="Mon").status_code == 201
        assert _google_apply(c, g, "doctor", sub="mon-d", email="mon.doctor@example.test", name="Dr Mon").status_code == 201
        assert _email_signup(c, box, LISTED).status_code == 201
        make_platform_admin(prod_db, ADMIN)
        ah = {"Authorization": sign_in_and_enrol(c, ADMIN)["Authorization"]}
        body = c.get("/api/v2/admin/pilot/accounts", headers=ah).json()
        rows = {i["email"]: i for i in body["items"]}
        assert {e: (rows[e]["joined"], rows[e]["kind"]) for e in rows} == {
            "mon.email@example.test": ("open_email", "patient"),
            "mon.google@example.test": ("open_google", "patient"),
            "mon.doctor@example.test": ("open_google", "applicant"),
            LISTED: ("allowlist_email", "patient"),
        }
        me = rows["mon.email@example.test"]
        assert me["status"] == "active" and me["notice_current"] is True and me["created_at"] and me["last_sign_in"]
        assert rows["mon.google@example.test"]["notice_current"] is False
        o = body["open_pilot"]
        assert (o["on"], o["total"], o["max"], o["today"], o["daily_max"], o["day_zone"]) == (True, 3, 100, 3, 20, "Asia/Kolkata") and o["ends_at"]
        r = c.post(f"/api/v2/admin/pilot/accounts/{rows['mon.google@example.test']['id']}/revoke", json={"reason": "pilot test"}, headers=ah)
        assert r.status_code == 200, r.text
        assert google(c, g, sub="mon-g", email="mon.google@example.test", name="Mon").json()["error"] == "account_inactive"
        again = {i["email"]: i for i in c.get("/api/v2/admin/pilot/accounts", headers=ah).json()["items"]}
        assert again["mon.google@example.test"]["status"] == "suspended" and again["mon.google@example.test"]["revoked_at"]
        assert c.get("/api/v2/admin/pilot/accounts", headers=ah).json()["open_pilot"]["total"] == 3  # revoked still counts
        # nobody else reads the list
        assert c.get("/api/v2/admin/pilot/accounts", headers=h).status_code == 403
    finally:
        c.__exit__(None, None, None)
