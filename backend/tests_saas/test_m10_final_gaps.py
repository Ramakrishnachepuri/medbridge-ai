"""M10 final, GAPS track (migration 0035): the six API gaps of OPEN-ITEMS-TRACKER.md items 1 to 6.

1 clinic Home no-show and open counts, 2 cancel reason, 3 the patient refuses emergency access (audited,
platform admins see it), 4 clinic-level doctor pause, 5 Doctor checks Waiting / Done, 6 doctor My hours.
Every test checks the other clinic (tenant) cannot see or change it. Synthetic data only."""

from __future__ import annotations

import uuid

import psycopg
import pytest

from .conftest import P, T, U, as_user

FARAH_C1 = "40000000-0000-0000-0000-0000000000c1"
KIRAN_D1 = "40000000-0000-0000-0000-0000000000d1"
GOPAL = "40000000-0000-0000-0000-0000000000e3"
APPT_ASHA = "13000000-0000-0000-0000-000000000001"
APPT_RAVI = "13000000-0000-0000-0000-000000000002"
REASON = "Synthetic emergency drill for testing access"


def key() -> dict:
    return {"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]}


def appt_day(owner, aid: str):
    return owner.execute("SELECT (s.starts_at AT TIME ZONE 'Asia/Kolkata')::date FROM mb.appointments a JOIN mb.slots s ON s.id = a.slot_id WHERE a.id = %s", (aid,)).fetchone()[0]


def move_to_today(owner, aid: str, minutes_ago: int) -> None:
    """Puts a seeded visit at a time today in the clinic's zone (past by `minutes_ago`)."""
    owner.execute("RESET ROLE")
    owner.execute(
        "UPDATE mb.slots s SET starts_at = now() - make_interval(mins => %s), ends_at = now() - make_interval(mins => %s) + interval '20 minutes'"
        " FROM mb.appointments a WHERE a.slot_id = s.id AND a.id = %s",
        (minutes_ago, minutes_ago, aid),
    )


def on_clinic_day(owner, aid: str) -> bool:
    """Whether a visit starts on today's calendar day in its clinic's zone (as tenant_tz picks it), by the database clock."""
    owner.execute("RESET ROLE")
    return owner.execute(
        "SELECT (s.starts_at AT TIME ZONE z.tz)::date = (now() AT TIME ZONE z.tz)::date"
        " FROM mb.slots s JOIN mb.appointments a ON a.slot_id = s.id CROSS JOIN LATERAL (SELECT coalesce((SELECT c.timezone FROM mb.clinics c"
        " WHERE c.tenant_id = a.tenant_id AND c.status = 'active' ORDER BY c.created_at, c.id LIMIT 1), 'Asia/Kolkata') AS tz) z WHERE a.id = %s",
        (aid,),
    ).fetchone()[0]


@pytest.fixture
def clinic_zone(owner):
    """The clinic's zone for a test that reads "today" more than once: Asia/Kolkata, unless local midnight there is
    less than 3 hours away, then America/Chicago (10.5 or 11.5 hours behind, so 09:30 to 16:30 there). No clock is
    moved and nothing waits; the clinic day simply cannot roll over during the test, so every read sees the same day
    (CI #384 crossed 00:00 India time between two dashboard reads of one test)."""
    owner.execute("RESET ROLE")
    hour = owner.execute("SELECT extract(hour FROM now() AT TIME ZONE 'Asia/Kolkata')::int").fetchone()[0]
    zone = "Asia/Kolkata" if 3 <= hour < 21 else "America/Chicago"
    old = owner.execute("SELECT id, timezone FROM mb.clinics WHERE tenant_id = %s", (T["clinic"],)).fetchall()
    owner.execute("UPDATE mb.clinics SET timezone = %s WHERE tenant_id = %s", (zone, T["clinic"]))
    yield zone
    owner.execute("RESET ROLE")
    for cid, tz in old:
        owner.execute("UPDATE mb.clinics SET timezone = %s WHERE id = %s", (tz, cid))


# ---------------------------------------------------------------- 1. clinic Home counts
def test_clinic_home_counts_no_shows_and_open_times_today(login, owner, clinic_zone):
    adm = login("clinicadmin", T["clinic"], mfa=True)
    o = adm.get("/api/v2/admin/overview").json()
    assert o["no_show_today"] == 0 and isinstance(o["open_today"], int) and o["doctors_paused"] == 0
    # a visit started 30 minutes ago: inside today, since the clinic's zone is at least 3 hours past midnight (clinic_zone)
    move_to_today(owner, APPT_ASHA, 30)
    assert on_clinic_day(owner, APPT_ASHA)
    assert adm.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "no_show"}).status_code == 200
    o2 = adm.get("/api/v2/admin/overview").json()
    assert o2["no_show_today"] == 1
    # open times left today: an open future slot today counts, a past one does not
    owner.execute("RESET ROLE")
    owner.execute(
        "INSERT INTO mb.slots (tenant_id, doctor_id, clinic_id, starts_at, ends_at, mode, status)"
        " SELECT tenant_id, doctor_id, clinic_id, now() + interval '1 minute', now() + interval '21 minutes', mode, 'open' FROM mb.slots WHERE id = '12000000-0000-0000-0000-000000000001'"
    )
    assert owner.execute("SELECT ((now() + interval '1 minute') AT TIME ZONE %s)::date = (now() AT TIME ZONE %s)::date", (clinic_zone, clinic_zone)).fetchone()[0]
    assert adm.get("/api/v2/admin/overview").json()["open_today"] == o2["open_today"] + 1
    # the other organisation's Home does not count this clinic's no-show; the platform has no clinic day
    org = login("orgadmin", T["orgclinic"], mfa=True).get("/api/v2/admin/overview").json()
    assert org["no_show_today"] == 0
    plat = login("padmin1", mfa=True).get("/api/v2/admin/overview").json()
    assert plat["no_show_today"] is None and plat["open_today"] is None and plat["doctors_paused"] is None


# ---------------------------------------------------------------- 2. cancel reason
def test_clinic_cancel_stores_a_reason_code_shown_to_the_desk_and_the_patient(login, owner):
    fd = login("frontdesk", T["clinic"], mfa=True)
    # only the fixed codes, never free text (no health detail is stored)
    r = fd.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "cancelled_by_clinic", "reason": "Asha has diabetes"})
    assert r.status_code == 409 and owner.execute("SELECT status::text FROM mb.appointments WHERE id = %s", (APPT_ASHA,)).fetchone()[0] != "cancelled_by_clinic"
    # a reason is only for a cancel
    assert fd.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "no_show", "reason": "other"}).status_code == 409
    r = fd.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "cancelled_by_clinic", "reason": "doctor_unavailable"})
    assert r.status_code == 200 and r.json()["cancel_reason"] == "doctor_unavailable"
    q = fd.get("/api/v2/admin/queue", params={"day": str(appt_day(owner, APPT_ASHA))}).json()
    assert next(i for i in q["items"] if i["id"] == APPT_ASHA)["cancel_reason"] == "doctor_unavailable"
    mine = login("asha").get(f"/api/v2/patient/{P['asha']}/appointments").json()["items"]
    assert next(a for a in mine if a["id"] == APPT_ASHA)["cancel_reason"] == "doctor_unavailable"
    row = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'appointment.cancelled_by_clinic' AND entity_id = %s", (APPT_ASHA,)).fetchone()[0]
    assert row["reason"] == "doctor_unavailable"
    # the database refuses a reason on a visit that is not cancelled by the clinic
    owner.execute("RESET ROLE")
    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute("UPDATE mb.appointments SET cancel_reason = 'other' WHERE id = %s", (APPT_RAVI,))


def test_cancel_without_reason_still_works_and_other_clinic_cannot_cancel(login, owner):
    adm = login("clinicadmin", T["clinic"], mfa=True)
    # another tenant's visit is not found, with or without a reason
    assert adm.post(f"/api/v2/admin/appointments/{APPT_RAVI}/status", {"status": "cancelled_by_clinic", "reason": "other"}).status_code == 404
    r = adm.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "cancelled_by_clinic"})
    assert r.status_code == 200 and r.json()["cancel_reason"] is None
    assert owner.execute("SELECT cancel_reason FROM mb.appointments WHERE id = %s", (APPT_ASHA,)).fetchone()[0] is None


# ---------------------------------------------------------------- 3. refuse emergency access
def bg_request(login) -> tuple:
    a, b = login("padmin1", mfa=True), login("padmin2", mfa=True)
    bid = a.post("/api/v2/break-glass", {"patient_id": P["asha"], "reason": REASON}).json()["id"]
    return a, b, bid


def test_patient_refuses_a_waiting_request_and_it_can_never_be_approved(login, owner):
    a, b, bid = bg_request(login)
    asha = login("asha")
    assert asha.get(f"/api/v2/patient/{P['asha']}/home").json()["emergency_waiting"] == 1
    em = asha.get(f"/api/v2/patient/{P['asha']}/access-history").json()["emergency"]
    row = next(e for e in em if e["id"] == bid)
    assert row["state"] == "waiting" and row["can_refuse"] is True and row["reason"] == REASON
    # a family member cannot refuse for the person, and cannot even learn the request exists
    assert login("meena").post(f"/api/v2/patient/emergency-access/{bid}/refuse").status_code == 404
    r = asha.post(f"/api/v2/patient/emergency-access/{bid}/refuse")
    assert r.status_code == 200 and r.json()["state"] == "refused" and r.json()["was"] == "awaiting_approval"
    assert asha.post(f"/api/v2/patient/emergency-access/{bid}/refuse").status_code == 409
    assert asha.get(f"/api/v2/patient/{P['asha']}/home").json()["emergency_waiting"] == 0
    # the second admin cannot approve it (API and database)
    r = b.post(f"/api/v2/break-glass/{bid}/approve")
    assert r.status_code == 409 and r.json()["error"] == "refused_by_patient"
    owner.execute("RESET ROLE")
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute(
            "UPDATE mb.break_glass_sessions SET approver_user_id = '10000000-0000-0000-0000-00000000000a', approved_at = now(), expires_at = now() + interval '10 minutes' WHERE id = %s",
            (bid,),
        )
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute("UPDATE mb.break_glass_sessions SET refused_at = NULL, refused_by_user_id = NULL WHERE id = %s", (bid,))
    # platform admins see the refusal; it is audited; the waiting count drops
    lst = a.get("/api/v2/admin/break-glass").json()["items"]
    assert next(x for x in lst if x["id"] == bid)["state"] == "refused" and next(x for x in lst if x["id"] == bid)["refused_at"]
    assert a.get("/api/v2/admin/overview").json()["break_glass_waiting"] == 0
    aud = a.get("/api/v2/admin/audit", params={"action": "break_glass.refused"}).json()["items"]
    assert any(x["entity_id"] == bid and x["patient_id"] == P["asha"] for x in aud)
    denied = a.get("/api/v2/admin/audit", params={"action": "break_glass.approve", "outcome": "denied"}).json()["items"]
    assert any(x["entity_id"] == bid for x in denied)
    # nothing opens with it
    assert a.get(f"/api/v2/patients/{P['asha']}/reports", headers={"X-MB-Break-Glass": bid}).status_code == 404


def test_patient_refusal_ends_an_open_session_at_once_and_it_goes_to_review(login, owner):
    a, b, bid = bg_request(login)
    assert b.post(f"/api/v2/break-glass/{bid}/approve").status_code == 200
    assert a.get(f"/api/v2/patients/{P['asha']}/reports", headers={"X-MB-Break-Glass": bid}).status_code == 200
    asha = login("asha")
    r = asha.post(f"/api/v2/patient/emergency-access/{bid}/refuse")
    assert r.status_code == 200 and r.json()["was"] == "active"
    assert a.get(f"/api/v2/patients/{P['asha']}/reports", headers={"X-MB-Break-Glass": bid}).status_code == 404
    row = next(x for x in a.get("/api/v2/admin/break-glass").json()["items"] if x["id"] == bid)
    assert row["state"] == "refused" and row["reads"] >= 1
    # the reads made while it was open still get the second admin's review, and the patient is told
    assert next(x for x in b.get("/api/v2/admin/break-glass").json()["items"] if x["id"] == bid)["can_review"] is True
    assert b.post(f"/api/v2/admin/break-glass/{bid}/review").status_code == 200
    em = next(e for e in asha.get(f"/api/v2/patient/{P['asha']}/access-history").json()["emergency"] if e["id"] == bid)
    assert em["state"] == "reviewed" and em["refused_at"] and em["can_refuse"] is False
    assert asha.post(f"/api/v2/patient/emergency-access/{bid}/refuse").status_code == 409


def test_another_patient_cannot_refuse_or_see_the_request(login):
    _, _, bid = bg_request(login)
    ravi = login("ravi")
    assert ravi.post(f"/api/v2/patient/emergency-access/{bid}/refuse").status_code == 404
    assert all(e["id"] != bid for e in ravi.get(f"/api/v2/patient/{P['ravi']}/access-history").json()["emergency"])
    assert ravi.get(f"/api/v2/patient/{P['ravi']}/home").json()["emergency_waiting"] == 0
    assert ravi.post(f"/api/v2/patient/emergency-access/{uuid.uuid4()}/refuse").status_code == 404
    # a family member's home never carries the count
    assert login("meena").get(f"/api/v2/patient/{P['asha']}/home").json().get("emergency_waiting") is None


# ---------------------------------------------------------------- 4. clinic-level doctor pause
def test_clinic_admin_pauses_a_doctor_so_no_new_booking_and_resumes(login, owner, client):
    adm = login("clinicadmin", T["clinic"], mfa=True)
    slots = client.get(f"/api/v2/directory/doctors/{FARAH_C1}/slots").json()["items"]
    assert slots
    r = adm.post(f"/api/v2/admin/doctors/{FARAH_C1}/pause", {"paused": True})
    assert r.status_code == 200 and r.json()["paused"] is True and r.json()["changed"] is True
    assert adm.post(f"/api/v2/admin/doctors/{FARAH_C1}/pause", {"paused": True}).json()["changed"] is False
    d = next(x for x in adm.get("/api/v2/admin/doctors").json()["items"] if x["id"] == FARAH_C1)
    assert d["paused_at"] and d["status"] == "verified"  # the platform's verification is unchanged
    assert adm.get("/api/v2/admin/overview").json()["doctors_paused"] == 1
    # not listed, no times, booking refused; booked visits stay
    assert all(x["id"] != FARAH_C1 for x in client.get("/api/v2/directory/doctors").json()["items"])
    assert client.get(f"/api/v2/directory/doctors/{FARAH_C1}/slots").status_code == 404
    asha = login("asha")
    b = asha.post(f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": slots[0]["id"], "consent": True, "language": "en"}, headers=key())
    assert b.status_code == 404
    assert owner.execute("SELECT status::text FROM mb.appointments WHERE id = %s", (APPT_ASHA,)).fetchone()[0] == "confirmed"
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'doctor.paused' AND entity_id = %s", (FARAH_C1,)).fetchone()[0] == 1
    assert adm.post(f"/api/v2/admin/doctors/{FARAH_C1}/pause", {"paused": False}).json()["paused"] is False
    assert any(x["id"] == FARAH_C1 for x in client.get("/api/v2/directory/doctors").json()["items"])
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'doctor.resumed' AND entity_id = %s", (FARAH_C1,)).fetchone()[0] == 1


def test_only_the_doctors_own_clinic_admin_can_pause(login, owner):
    # another organisation's admin: not found; the front desk and the doctor: forbidden; the platform: forbidden
    assert login("orgadmin", T["orgclinic"], mfa=True).post(f"/api/v2/admin/doctors/{FARAH_C1}/pause", {"paused": True}).status_code == 404
    assert login("clinicadmin", T["clinic"], mfa=True).post(f"/api/v2/admin/doctors/{KIRAN_D1}/pause", {"paused": True}).status_code == 404
    assert login("frontdesk", T["clinic"], mfa=True).post(f"/api/v2/admin/doctors/{FARAH_C1}/pause", {"paused": True}).status_code == 403
    assert login("padmin1", mfa=True).post(f"/api/v2/admin/doctors/{FARAH_C1}/pause", {"paused": True}).status_code == 403
    assert owner.execute("SELECT paused_at FROM mb.doctors WHERE id = %s", (FARAH_C1,)).fetchone()[0] is None
    # the API role cannot write the column directly, only through adm_doctor_pause
    as_user(owner, U["clinicadmin"], T["clinic"], "aal2")
    with pytest.raises((psycopg.errors.RaiseException, psycopg.errors.InsufficientPrivilege)):
        owner.execute("UPDATE mb.doctors SET paused_at = now(), paused_by_user_id = %s WHERE id = %s", (U["clinicadmin"], FARAH_C1))
    owner.execute("RESET ROLE")


# ---------------------------------------------------------------- 5. Doctor checks Waiting / Done
def test_doctor_checks_waiting_and_done_lists(login):
    p = login("padmin1", mfa=True)
    every = p.get("/api/v2/admin/doctors").json()["items"]
    waiting = p.get("/api/v2/admin/doctors", params={"stage": "waiting"}).json()["items"]
    done = p.get("/api/v2/admin/doctors", params={"stage": "done"}).json()["items"]
    assert {d["status"] for d in waiting} <= {"applied", "under_review"} and {d["status"] for d in done} <= {"verified", "suspended", "rejected"}
    assert len(waiting) + len(done) == len(every) and any(d["id"] == GOPAL for d in waiting) and any(d["id"] == FARAH_C1 for d in done)
    assert p.get("/api/v2/admin/doctors", params={"stage": "later"}).status_code == 422
    # a clinic sees only its own doctors in either list
    own = login("clinicadmin", T["clinic"], mfa=True).get("/api/v2/admin/doctors", params={"stage": "done"}).json()["items"]
    assert {d["tenant_id"] for d in own} == {T["clinic"]}


def test_doctor_today_lists_waiting_and_done_visits_of_today_only(login, owner, clinic_zone):
    """Gap 5 as OPEN-ITEMS-TRACKER words it (the doctor's day): the dashboard carries today's own visits with
    their status, so Today splits them into still waiting and done. Another doctor never sees them."""
    farah = login("farah", T["clinic"], mfa=True)
    before = farah.get("/api/v2/doctor/dashboard").json()["today"]
    assert all(set(v) == {"id", "patient_id", "status", "mode", "kind", "starts_at"} for v in before)
    # the seeded visit (the clinic's hour + 2 hours) is part of today exactly when it falls on the clinic's day
    # (CI #229 at 00:17 India time: it does; the old check expected it outside today before 00:45)
    assert (APPT_ASHA in {v["id"] for v in before}) is on_clinic_day(owner, APPT_ASHA)
    # 30 minutes ago is inside today: the clinic's zone is at least 3 hours past midnight (clinic_zone), so the day
    # cannot roll over between the reads below (CI #384 crossed 00:00 India time between them)
    move_to_today(owner, APPT_ASHA, 30)
    assert on_clinic_day(owner, APPT_ASHA)
    today = {v["id"]: v for v in farah.get("/api/v2/doctor/dashboard").json()["today"]}
    assert APPT_ASHA in today and today[APPT_ASHA]["status"] == "confirmed" and today[APPT_ASHA]["patient_id"] == P["asha"]
    adm = login("clinicadmin", T["clinic"], mfa=True)
    assert adm.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "no_show"}).status_code == 200
    after = {v["id"]: v for v in farah.get("/api/v2/doctor/dashboard").json()["today"]}
    assert APPT_ASHA in after and after[APPT_ASHA]["status"] == "no_show"
    # a cancelled visit is not part of the day; another doctor (other clinic) never sees Farah's visits
    kiran = login("kiran", T["solo"], mfa=True).get("/api/v2/doctor/dashboard").json()["today"]
    assert APPT_ASHA not in {v["id"] for v in kiran}
    assert all(v["status"] in ("confirmed", "checked_in", "in_progress", "completed", "no_show") for v in [*after.values(), *kiran])


# ---------------------------------------------------------------- 6. doctor My hours
def test_doctor_my_hours_is_own_and_read_only(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    h = farah.get("/api/v2/doctor/my-hours")
    assert h.status_code == 200, h.text
    h = h.json()
    assert h["doctor_id"] == FARAH_C1 and h["timezone"] == "Asia/Kolkata" and isinstance(h["weekly"], list) and h["paused_at"] is None
    assert h["open_times"] >= 1 and h["next_open"]
    assert all(set(w) >= {"weekday", "start_local", "end_local", "slot_minutes", "modes"} for w in h["weekly"])
    # a day off for the whole clinic and one for the doctor both show; another doctor's does not
    adm = login("clinicadmin", T["clinic"], mfa=True)
    day = owner.execute("SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date + 20)::text").fetchone()[0]
    assert adm.post("/api/v2/admin/schedules/exceptions", {"on_date": day, "reason": "Clinic holiday"}).status_code == 201
    offs = farah.get("/api/v2/doctor/my-hours").json()["days_off"]
    assert any(o["on_date"] == day and o["whole_clinic"] for o in offs)
    ks = login("kiran", T["solo"], mfa=True)
    kiran = ks.get("/api/v2/doctor/my-hours").json()
    assert kiran["doctor_id"] == KIRAN_D1 and all(o["on_date"] != day for o in kiran["days_off"])
    # paused shows to the doctor
    adm.post(f"/api/v2/admin/doctors/{FARAH_C1}/pause", {"paused": True})
    assert farah.get("/api/v2/doctor/my-hours").json()["paused_at"]
    # not a doctor, or a doctor at a clinic they do not belong to
    assert adm.get("/api/v2/doctor/my-hours").status_code == 403
    assert ks.get("/api/v2/doctor/my-hours", tenant=T["clinic"]).status_code in (403, 404)
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'doctor.hours_read'").fetchone()[0] >= 2


def test_new_functions_are_definer_owned_and_only_for_the_api_role(owner):
    rows = owner.execute(
        "SELECT p.proname, pg_get_userbyid(p.proowner), has_function_privilege('mb_app', p.oid, 'EXECUTE'), has_function_privilege('mb_ai', p.oid, 'EXECUTE')"
        " FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb'"
        " AND p.proname IN ('adm_doctor_pause','pt_emergency_refuse','pt_emergency_waiting','dr_my_hours','adm_set_appointment_status')"
    ).fetchall()
    assert len(rows) == 6
    for name, own, app_ok, ai_ok in rows:
        assert own == "mb_definer" and app_ok and not ai_ok, name
