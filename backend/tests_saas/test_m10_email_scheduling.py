"""M10 Phase 3: the email sender (Resend over HTTPS with a fake Resend, the capture adapter, the free-tier
daily counter, the no-health-details template rule), Join consultation, the optional Google Calendar + Meet
sync against a fake Google (neutral event, no attendees, sendUpdates=none, least-privilege scopes, busy
times), neutral booking notices, what "Delete my data" keeps (O3), the account-close purge and the database
walls on the new tables. Synthetic data only."""

from __future__ import annotations

import json
import logging
import uuid

import httpx
import psycopg
import pytest

from medbridge.saas import flags as flags_mod
from medbridge.saas import mailer as mailer_mod
from medbridge.saas.integrations import gcal

from .conftest import EMAIL, P, Session, T, U, as_user
from .m10_support import FLAGS_ON, captured, m10, register  # noqa: F401

SLOT_K = "12000000-0000-0000-0000-000000000620"  # seed 0004: Dr Kiran, online
SLOT_A = "12000000-0000-0000-0000-000000000510"  # seed 0004: Dr Farah, in clinic
KIRAN_D1 = "40000000-0000-0000-0000-0000000000d1"
NEW_AUTH_TABLES = [
    "passwords", "email_tokens", "login_flows", "known_devices", "recoveries", "email_quota", "google_identities", "google_nonces",
    "google_link_tickets", "webauthn_credentials", "webauthn_challenges", "gcal_connections", "gcal_states", "gcal_events",
]  # fmt: skip


def key() -> dict:
    return {"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]}


# ---------------------------------------------------------------- email sender
def resend_env(monkeypatch, **extra):
    for k in FLAGS_ON:
        monkeypatch.delenv(k, raising=False)
    monkeypatch.setenv("SAAS_EMAIL_SENDER", "resend")
    monkeypatch.setenv("RESEND_API_KEY", "re_test_SECRET_value_123")
    monkeypatch.setenv("SAAS_EMAIL_FROM", "MedBridge <no-reply@mail.medbridge.example.test>")
    monkeypatch.setenv("SAAS_APP_BASE_URL", "https://app.example.test")
    for k, v in extra.items():
        monkeypatch.setenv(k, v)
    return flags_mod.load("test")


def test_resend_adapter_sends_only_the_code_and_never_logs_the_key(db_url, monkeypatch, caplog):
    seen = []

    def handle(req: httpx.Request) -> httpx.Response:
        seen.append(req)
        return httpx.Response(200, json={"id": "email_123"})

    m = mailer_mod.Mailer(resend_env(monkeypatch), "test", transport=httpx.MockTransport(handle))
    caplog.set_level(logging.DEBUG)
    mid = m.send("asha.patient@example.test", "login_code", {"code": "123456", "minutes": 10})
    assert mid == "email_123"
    req = seen[0]
    assert str(req.url) == "https://api.resend.com/emails" and req.headers["authorization"] == "Bearer re_test_SECRET_value_123"
    body = json.loads(req.content)
    assert body["from"] == "MedBridge <no-reply@mail.medbridge.example.test>" and body["to"] == ["asha.patient@example.test"]
    assert "123456" in body["text"] and "Powered by" not in body["text"] and "RSPRS" not in body["text"]
    assert "re_test_SECRET_value_123" not in repr(m) and "re_test_SECRET_value_123" not in caplog.text


def test_resend_limits_and_failures_answer_email_busy(db_url, monkeypatch, caplog):
    m = mailer_mod.Mailer(resend_env(monkeypatch), "test", transport=httpx.MockTransport(lambda r: httpx.Response(429, json={"message": "slow down"})))
    with pytest.raises(mailer_mod.EmailUnavailable) as e:
        m.send("asha.patient@example.test", "login_code", {"code": "123456", "minutes": 10})
    assert e.value.code == "email_busy"

    def boom(req):
        raise httpx.ConnectError("no route", request=req)

    m2 = mailer_mod.Mailer(resend_env(monkeypatch), "test", transport=httpx.MockTransport(boom))
    with pytest.raises(mailer_mod.EmailUnavailable) as e:
        m2.send("asha.patient@example.test", "login_code", {"code": "123456", "minutes": 10})
    assert e.value.code == "email_failed" and "re_test_SECRET" not in caplog.text


def test_daily_cap_stops_sending_and_notices_leave_room_for_sign_in_mail(db_url, monkeypatch):
    f = resend_env(monkeypatch, SAAS_EMAIL_DAILY_CAP="3", SAAS_EMAIL_AUTH_RESERVE="2")
    m = mailer_mod.Mailer(f, "test", transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"id": "x"})))
    notice = {"kind": "booked", "when": "18 Dec 2026, 10:30 IST", "link": "https://app.example.test/patient.html"}
    m.send("asha.patient@example.test", "appointment_update", notice, "notice")
    with pytest.raises(mailer_mod.EmailUnavailable):
        m.send("asha.patient@example.test", "appointment_update", notice, "notice")  # 1 + reserve 2 = cap
    m.send("asha.patient@example.test", "login_code", {"code": "111111", "minutes": 10})
    m.send("asha.patient@example.test", "login_code", {"code": "222222", "minutes": 10})
    with pytest.raises(mailer_mod.EmailUnavailable) as e:
        m.send("asha.patient@example.test", "login_code", {"code": "333333", "minutes": 10})
    assert e.value.code == "email_busy" and m.remaining_today() == 0


def test_monthly_cap(db_url, monkeypatch, owner):
    f = resend_env(monkeypatch, SAAS_EMAIL_MONTHLY_CAP="5")
    owner.execute("INSERT INTO mb_auth.email_quota (day, sent) VALUES ((now() AT TIME ZONE 'UTC')::date - 0, 5) ON CONFLICT (day) DO UPDATE SET sent = 5")
    m = mailer_mod.Mailer(f, "test", transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"id": "x"})))
    with pytest.raises(mailer_mod.EmailUnavailable):
        m.send("asha.patient@example.test", "login_code", {"code": "111111", "minutes": 10})


def test_templates_take_only_their_fixed_parameters():
    with pytest.raises(mailer_mod.EmailUnavailable):
        mailer_mod.render("login_code", {"code": "123456", "minutes": 10, "doctor": "Dr Farah"})
    with pytest.raises(mailer_mod.EmailUnavailable):
        mailer_mod.render("account_changed", {"what": "your diabetes record was viewed"})
    with pytest.raises(mailer_mod.EmailUnavailable):
        mailer_mod.render("appointment_update", {"kind": "cardiology follow-up", "when": "today", "link": "https://a.example.test/"})
    with pytest.raises(mailer_mod.EmailUnavailable):
        mailer_mod.render("login_code", {"code": "12345a", "minutes": 10})
    for name, (subject, body) in mailer_mod.TEMPLATES.items():
        assert "MedBridge" in subject + body and "Powered by" not in subject + body and "RSPRS" not in subject + body, name


def test_outside_prod_only_synthetic_addresses(db_url, monkeypatch):
    m = mailer_mod.Mailer(resend_env(monkeypatch), "test", transport=httpx.MockTransport(lambda r: httpx.Response(200, json={"id": "x"})))
    with pytest.raises(mailer_mod.EmailUnavailable) as e:
        m.send("someone@gmail.com", "login_code", {"code": "123456", "minutes": 10})
    assert e.value.code == "synthetic_only"


# ---------------------------------------------------------------- join consultation
def _kiran_tenant(owner) -> str:
    return owner.execute("SELECT tenant_id::text FROM mb.doctors WHERE id = %s", (KIRAN_D1,)).fetchone()[0]


def _book(asha, slot: str):
    r = asha.post(f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": slot, "consent": True, "language": "en"}, headers=key())
    assert r.status_code == 201, r.text
    return r.json()


def _connect_calendar(c, kiran, tenant):
    start = c.post("/api/v2/integrations/google-calendar/connect", headers=kiran.h(tenant))
    assert start.status_code == 200, start.text
    url = start.json()["auth_url"]
    assert "calendar.freebusy" in url and "calendar.app.created" in url and "code_challenge_method=S256" in url and "calendar.events" not in url
    state = url.split("state=", 1)[1].split("&", 1)[0]
    r = c.post("/api/v2/integrations/google-calendar/callback", json={"code": "good-code", "state": state}, headers=kiran.h(tenant))
    assert r.status_code == 200, r.text
    return state


def test_join_shows_the_link_only_near_the_start_and_only_to_the_people_of_the_visit(m10, owner):  # noqa: F811
    c = m10()
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    _connect_calendar(c, kiran, tenant)
    asha = Session(c, "asha")
    a = _book(asha, SLOT_K)
    j = asha.get(f"/api/v2/appointments/{a['id']}/join").json()
    assert j["provider"] == "google_meet" and j["mode"] == "video" and j["link_status"] == "ready"
    assert j["can_join_now"] is False and j["join_url"] is None  # not near the start yet
    owner.execute("UPDATE mb.slots SET starts_at = now() + interval '5 minutes', ends_at = now() + interval '25 minutes' WHERE id = %s", (SLOT_K,))
    j = asha.get(f"/api/v2/appointments/{a['id']}/join").json()
    assert j["can_join_now"] is True and j["join_url"] == "https://meet.google.com/abc-defg-hij"
    doc = kiran.get(f"/api/v2/appointments/{a['id']}/join", tenant=tenant)
    assert doc.status_code == 200 and doc.json()["join_url"] == j["join_url"]
    # stored sealed, not in clear
    ref = owner.execute("SELECT video_provider, video_ref_enc FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()
    assert ref[0] == "google_meet" and b"meet.google.com" not in bytes(ref[1])
    # strangers, other patients and another clinic's doctor learn nothing
    for who, t in (("ravi", None), ("stranger", None), ("farah", T["clinic"])):
        s = Session(c, who, tenant=t)
        if who == "farah":
            s.mfa()
        assert s.get(f"/api/v2/appointments/{a['id']}/join").status_code == 404, who
    # a doctor still at aal1 is asked for the second step
    k1 = Session(c, "kiran", tenant=tenant)
    assert k1.get(f"/api/v2/appointments/{a['id']}/join").json()["error"] == "mfa_required"


def test_calendar_event_is_neutral_has_no_attendees_and_google_sends_nothing(m10, owner):  # noqa: F811
    c = m10()
    fake = c.app_ref.state.gcal_fake
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    _connect_calendar(c, kiran, tenant)
    stored = owner.execute("SELECT refresh_token_enc, scopes FROM mb_auth.gcal_connections WHERE user_id = %s", (U["kiran"],)).fetchone()
    assert b"rt-secret-1" not in bytes(stored[0]) and sorted(stored[1]) == sorted(gcal.SCOPES)
    asha = Session(c, "asha")
    a = _book(asha, SLOT_K)
    ev_req = [r for r in fake.requests if r["method"] in ("PUT", "POST") and "/events" in r["path"]][-1]
    body = json.loads(ev_req["body"])
    assert body["summary"] == "MedBridge appointment" and body["attendees"] == [] and body["visibility"] == "private"
    # the doctor's own MedBridge page, never the site root (the frozen v1.1.1 app on production)
    assert body["description"].startswith("Join from MedBridge: https://app.example.test/doctor.html"), body["description"]
    assert "/#/" not in body["description"]
    assert body["conferenceData"]["createRequest"]["conferenceSolutionKey"]["type"] == "hangoutsMeet"
    assert ev_req["query"]["sendUpdates"] == ["none"] and ev_req["query"]["conferenceDataVersion"] == ["1"]
    text = json.dumps(body).lower()
    for word in ("asha", "farah", "kiran", "sugar", "patient", "reason", "@example.test", "powered by", "rsprs"):
        assert word not in text, word
    # cancelling removes the event (and still tells nobody through Google)
    assert asha.post(f"/api/v2/patient/appointments/{a['id']}/cancel").status_code == 200
    dele = [r for r in fake.requests if r["method"] == "DELETE"]
    assert dele and dele[-1]["query"]["sendUpdates"] == ["none"]
    assert owner.execute("SELECT status FROM mb_auth.gcal_events WHERE appointment_id = %s", (a["id"],)).fetchone()[0] == "cancelled"


def test_busy_times_hide_slots_and_refuse_a_booking(m10, owner):  # noqa: F811
    c = m10()
    fake = c.app_ref.state.gcal_fake
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    _connect_calendar(c, kiran, tenant)
    s, e = owner.execute("SELECT starts_at, ends_at FROM mb.slots WHERE id = %s", (SLOT_K,)).fetchone()
    fake.busy = [(s.isoformat(), e.isoformat())]
    listed = {x["id"] for x in c.get(f"/api/v2/directory/doctors/{KIRAN_D1}/slots").json()["items"]}
    assert SLOT_K not in listed
    asha = Session(c, "asha")
    r = asha.post(f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": SLOT_K, "consent": True}, headers=key())
    assert r.status_code == 409 and r.json()["error"] == "slot_busy"
    fake.busy = []
    assert SLOT_K in {x["id"] for x in c.get(f"/api/v2/directory/doctors/{KIRAN_D1}/slots").json()["items"]}


def test_calendar_connect_refuses_wrong_state_reuse_and_extra_scopes(m10, owner):  # noqa: F811
    c = m10()
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    state = _connect_calendar(c, kiran, tenant)
    assert c.post("/api/v2/integrations/google-calendar/callback", json={"code": "good-code", "state": state}, headers=kiran.h(tenant)).status_code == 400
    assert c.post("/api/v2/integrations/google-calendar/callback", json={"code": "good-code", "state": "made-up"}, headers=kiran.h(tenant)).status_code == 400
    c.app_ref.state.gcal_fake.granted_scopes = gcal.SCOPES + ("https://www.googleapis.com/auth/calendar",)
    url = c.post("/api/v2/integrations/google-calendar/connect", headers=kiran.h(tenant)).json()["auth_url"]
    st = url.split("state=", 1)[1].split("&", 1)[0]
    assert c.post("/api/v2/integrations/google-calendar/callback", json={"code": "good-code", "state": st}, headers=kiran.h(tenant)).status_code == 400
    # patients and other staff cannot connect a calendar
    assert Session(c, "asha").post("/api/v2/integrations/google-calendar/connect").status_code == 403
    # disconnect revokes at Google and purges the token
    assert c.post("/api/v2/integrations/google-calendar/disconnect", headers=kiran.h(tenant)).json() == {"connected": False}
    assert owner.execute("SELECT count(*) FROM mb_auth.gcal_connections WHERE user_id = %s", (U["kiran"],)).fetchone()[0] == 0
    assert "rt-secret-1" in c.app_ref.state.gcal_fake.revoked


def test_a_google_outage_never_fails_a_booking(m10, owner):  # noqa: F811
    c = m10()
    tenant = _kiran_tenant(owner)
    kiran = Session(c, "kiran", tenant=tenant).mfa()
    _connect_calendar(c, kiran, tenant)
    c.app_ref.state.scheduling.cal.transport = httpx.MockTransport(lambda r: httpx.Response(500, json={}))
    asha = Session(c, "asha")
    a = _book(asha, SLOT_K)
    assert a["status"] == "confirmed"
    assert asha.get(f"/api/v2/appointments/{a['id']}/join").json()["provider"] in ("native", "google_meet")


def test_with_the_calendar_flag_off_booking_is_unchanged(m10, owner):  # noqa: F811
    c = m10(SAAS_EMAIL_SENDER="none")
    asha = Session(c, "asha")
    a = _book(asha, SLOT_K)
    row = owner.execute("SELECT video_provider, video_ref_enc FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()
    assert row == (None, None)
    assert owner.execute("SELECT count(*) FROM mb_auth.gcal_events").fetchone()[0] == 0
    assert asha.get(f"/api/v2/appointments/{a['id']}/join").json()["provider"] == "native"
    assert c.get("/api/v2/integrations/google-calendar", headers=asha.h()).status_code == 404


def test_booking_and_cancel_send_a_neutral_notice(m10):  # noqa: F811
    c = m10()
    asha = Session(c, "asha")
    a = _book(asha, SLOT_A)
    m = captured(c, EMAIL["asha"])
    assert m["template"] == "appointment_update" and m["params"]["kind"] == "booked" and "IST" in m["params"]["when"]
    assert m["params"]["link"] == "https://app.example.test/patient.html"  # the patient's page, never the site root
    for word in ("Farah", "Dr", "clinic", "reason", "sugar"):
        assert word not in m["text"], word
    asha.post(f"/api/v2/patient/appointments/{a['id']}/cancel")
    assert captured(c, EMAIL["asha"])["params"]["kind"] == "cancelled"


# ---------------------------------------------------------------- delete my data (O3)
def test_deletion_exceptions_are_listed_for_the_ui(m10):  # noqa: F811
    c = m10()
    asha = Session(c, "asha")
    r = asha.get("/api/v2/patient/data-rights/exceptions")
    assert r.status_code == 200 and r.json()["immediate"] is True
    keys = {e["key"] for e in r.json()["exceptions"]}
    assert {"clinic_kept_records", "report_attached_to_visit", "prescription_medicines", "doctor_readings", "legal_hold", "activity_log", "backups"} == keys
    assert "legal advice" in r.json()["note"]
    assert c.get("/api/v2/patient/data-rights/exceptions").status_code == 401


def test_a_new_account_deletes_at_once_and_closing_it_purges_every_m10_record(m10, owner):  # noqa: F811
    from .m10_support import SoftAuthenticator, add_passkey

    c = m10()
    email = "close.me@example.test"
    t = register(c, email)
    add_passkey(c, t, SoftAuthenticator())
    uid = owner.execute("SELECT id FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    owner.execute("INSERT INTO mb_auth.google_identities (sub, user_id, email) VALUES ('close-sub', %s, %s)", (uid, email))
    # reauth: no authenticator, so a new code to the account's email (dev mailbox of the M9 path)
    r = t.post("/api/v2/auth/reauth/start")
    code = c.get("/api/v2/dev/mailbox", params={"email": email}).json()["code"]
    assert t.post("/api/v2/auth/reauth/verify", {"challenge_id": r.json()["challenge_id"], "code": code}).status_code == 200
    # an empty new account has nothing to delete; with a profile, the delete happens at once
    assert t.post("/api/v2/patient/erase-all", {"confirm_text": "DELETE"}).status_code == 409
    assert t.post("/api/v2/patient/profiles", {"kind": "self", "name": "Close Me (synthetic)", "age": 40}).status_code == 201
    assert len(t.get("/api/v2/patient/profiles").json()["items"]) == 1
    assert t.post("/api/v2/patient/erase-all", {"confirm_text": "DELETE"}).status_code == 200
    assert t.get("/api/v2/patient/profiles").json()["items"] == []
    closed = t.post("/api/v2/account/close", {"confirm_text": "DELETE"})
    assert closed.status_code == 200, closed.text
    for table, col in (("passwords", "user_id"), ("webauthn_credentials", "user_id"), ("google_identities", "user_id"), ("known_devices", "user_id"), ("email_tokens", "user_id")):
        assert owner.execute(f"SELECT count(*) FROM mb_auth.{table} WHERE {col} = %s", (uid,)).fetchone()[0] == 0, table
    assert owner.execute("SELECT count(*) FROM mb_auth.email_tokens WHERE email = %s", (email,)).fetchone()[0] == 0


# ---------------------------------------------------------------- database walls
def test_the_api_role_cannot_read_any_new_auth_table(owner):
    as_user(owner, U["asha"], T["platform"])
    for t in NEW_AUTH_TABLES:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            owner.execute(f"SELECT 1 FROM mb_auth.{t} LIMIT 1")
    owner.execute("RESET ROLE")


def test_only_the_auth_role_may_write_the_video_columns(owner):
    owner.execute("RESET ROLE")
    for fn in ("mb.appt_video_set(uuid,text,bytea)", "mb.appt_sync_facts(uuid)", "mb.slot_sync_facts(uuid)", "mb.doctor_user_of(uuid)"):
        app_ok, auth_ok = owner.execute(f"SELECT has_function_privilege('mb_app', '{fn}', 'EXECUTE'), has_function_privilege('mb_auth', '{fn}', 'EXECUTE')").fetchone()
        assert (app_ok, auth_ok) == (False, True), fn
    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute("UPDATE mb.appointments SET video_provider = 'zoom' WHERE id = (SELECT id FROM mb.appointments LIMIT 1)")


def test_new_definer_functions_are_owned_by_the_definer(owner):
    rows = owner.execute(
        "SELECT p.proname, pg_get_userbyid(p.proowner) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace"
        " WHERE p.prosecdef AND p.proname IN ('appt_video_set','appt_sync_facts','slot_sync_facts','doctor_user_of','m10_purge_closed_account')"
    ).fetchall()
    assert len(rows) == 5 and all(o == "mb_definer" for _, o in rows), rows
