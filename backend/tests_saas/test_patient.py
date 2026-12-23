"""M5 Patient and Family workspace: records and reports, consents (give and withdraw), access history with
emergency (break-glass) notices, doctors with access, the public doctor directory (K4), booking (J1, J2),
cancelling and rebooking (including a slot the clinic cancelled), family and caregiver links with consent
(E1-E5), the scoped family summary, and Ask MedBridge with the privacy guard (no personal question reaches
any AI). Runs on a superuser and on the non-superuser owner (CI job saas-backend-nonsuperuser)."""

from __future__ import annotations

import json
import threading
import uuid

import pytest

from medbridge.saas import patient as patient_mod

from .conftest import P, T, U, as_user

FARAH_C1 = "40000000-0000-0000-0000-0000000000c1"
KIRAN_D1 = "40000000-0000-0000-0000-0000000000d1"
GOPAL = "40000000-0000-0000-0000-0000000000e3"
APPT_ASHA = "13000000-0000-0000-0000-000000000001"
SLOT_A = "12000000-0000-0000-0000-000000000510"  # seed 0004: Dr Farah, open, tomorrow 15:00 IST
SLOT_B = "12000000-0000-0000-0000-000000000511"
SLOT_K = "12000000-0000-0000-0000-000000000620"  # Dr Kiran, online
LINK_MEENA_ASHA = "31000000-0000-0000-0000-000000000001"


def key() -> dict:
    return {"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]}


def book(s, pid, slot, **extra):
    body = {"slot_id": slot, "consent": True, "language": "en", **{k: v for k, v in extra.items() if k != "headers"}}
    return s.post(f"/api/v2/patient/{pid}/appointments", body, headers=extra.get("headers") or key())


# ---------------------------------------------------------------- walls
def test_functions_are_definer_owned_and_callable_only_by_the_api_role(owner):
    rows = owner.execute(
        "SELECT p.proname, p.prosecdef, pg_get_userbyid(p.proowner), has_function_privilege('mb_app', p.oid, 'EXECUTE'), has_function_privilege('mb_ai', p.oid, 'EXECUTE')"
        " FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND (p.proname LIKE 'pt\\_%' OR p.proname LIKE 'fam\\_%')"
    ).fetchall()
    assert len(rows) >= 25
    for name, secdef, own, app_ok, ai_ok in rows:
        if secdef:
            assert own == "mb_definer", name
        assert app_ok and not ai_ok, name
    # one live appointment per slot (the old UNIQUE (slot_id) is gone, so a cancelled slot can be booked again)
    assert owner.execute("SELECT count(*) FROM pg_constraint WHERE conname = 'appointments_slot_id_key'").fetchone()[0] == 0
    assert owner.execute("SELECT indexdef FROM pg_indexes WHERE indexname = 'appointments_one_live_per_slot'").fetchone()[0].count("cancelled_by_clinic") == 1


def test_stranger_and_staff_see_nothing(login):
    s = login("stranger")
    for path in ("home", "records", "consents", "grants", "family", "access-history", "appointments"):
        r = s.get(f"/api/v2/patient/{P['asha']}/{path}")
        assert r.status_code == 404, path
        assert "Asha" not in r.text
    assert s.post(f"/api/v2/patient/{P['asha']}/reports", {"report_date": "2026-12-01", "values": [{"name": "x", "value_text": "1"}]}).status_code == 404
    assert book(s, P["asha"], SLOT_A).status_code == 404
    # a doctor with an active grant still uses the doctor workspace, not the patient one
    farah = login("farah", T["clinic"], mfa=True)
    assert farah.get(f"/api/v2/patient/{P['asha']}/records").status_code == 403  # the patient workspace is on the platform tenant
    assert farah.get(f"/api/v2/patient/{P['asha']}/records", tenant=T["platform"]).json()["error"] == "not_a_member"
    r = login("padmin1", mfa=True).get(f"/api/v2/patient/{P['asha']}/records")  # platform admin: no clinical read here
    assert r.status_code == 403 and r.json()["error"] == "no_workspace_access"


# ---------------------------------------------------------------- home, records, reports
def test_patient_home_and_records(login, owner):
    asha = login("asha")
    prof = asha.get("/api/v2/patient/profiles").json()["items"]
    assert [p["name"] for p in prof] == ["Asha (synthetic)"] and prof[0]["in_india"] is True
    h = asha.get(f"/api/v2/patient/{P['asha']}/home").json()
    assert h["relation"] == "owner" and h["name"] == "Asha (synthetic)" and h["reports"] == 1 and h["emergency_notices"] == 0
    assert h["next_appointment"]["doctor_name"] == "Dr Farah (synthetic)"
    rec = asha.get(f"/api/v2/patient/{P['asha']}/records").json()
    vals = {v["name"]: v for v in rec["reports"][0]["values"]}
    assert vals["HbA1c (synthetic)"]["flag"] == "high" and vals["HbA1c (synthetic)"]["ref_high"] == 5.6
    assert vals["Haemoglobin (synthetic)"]["unreadable"] is True and vals["Haemoglobin (synthetic)"]["value"] is None
    assert [m["name_as_written"] for m in rec["medicines"]] == ["Metformin 500 mg (synthetic)"]
    assert rec["prescriptions"] == []  # only signed prescriptions, and Asha has none yet


def test_add_report_keeps_unreadable_values_empty_and_flags_from_the_reports_range(login, owner):
    asha = login("asha")
    body = {
        "report_date": "2026-12-10",
        "lab_name": "Synthetic Lab",
        "values": [
            {"name": "TSH (synthetic)", "value_text": "6.1", "unit": "mIU/L", "ref_low": 0.4, "ref_high": 4.0},
            {"name": "Vitamin D (synthetic)", "value_text": "", "unit": "ng/mL", "unreadable": True},
            {"name": "Glucose (synthetic)", "value_text": "<70", "unit": "mg/dL", "ref_low": 70, "ref_high": 100},
        ],
    }
    r = asha.post(f"/api/v2/patient/{P['asha']}/reports", body)
    assert r.status_code == 201 and r.json()["values"] == 3
    rows = {
        n: (f, v, u, prov)
        for n, f, v, u, prov in owner.execute("SELECT name, flag, value, unreadable, provenance::text FROM mb.report_values WHERE report_id = %s", (r.json()["id"],)).fetchall()
    }
    assert rows["TSH (synthetic)"][0] == "high" and rows["Vitamin D (synthetic)"][1:3] == (None, True) and rows["Glucose (synthetic)"][0] == "normal"
    assert {x[3] for x in rows.values()} == {"human"}
    assert owner.execute("SELECT source FROM mb.reports WHERE id = %s", (r.json()["id"],)).fetchone()[0] == "manual"
    bad = {**body, "values": [{"name": "X", "value_text": ""}]}
    assert asha.post(f"/api/v2/patient/{P['asha']}/reports", bad).json()["message"].startswith("Type the value, or mark it unreadable")
    future = asha.post(f"/api/v2/patient/{P['asha']}/reports", {**body, "report_date": "2030-01-01"})
    assert future.status_code == 409 and "today or earlier" in future.json()["message"]
    # medicines: as written
    m = asha.post(f"/api/v2/patient/{P['asha']}/medicines", {"name": "Vitamin B12 (synthetic)", "schedule": "One tablet after lunch"})
    assert m.status_code == 201
    assert owner.execute("SELECT schedule_text FROM mb.patient_medications WHERE id = %s", (m.json()["id"],)).fetchone()[0] == "One tablet after lunch"


# ---------------------------------------------------------------- consents
def test_consent_give_and_withdraw_with_cascade(login, owner):
    asha = login("asha")
    items = asha.get(f"/api/v2/patient/{P['asha']}/consents").json()["items"]
    store = next(c for c in items if c["purpose"] == "health_record_storage")
    fam = next(c for c in items if c["purpose"] == "family_sharing")
    assert fam["used_by"] == 1 and fam["title"] == "Sharing with a family member"
    assert asha.post(f"/api/v2/patient/{P['asha']}/consents", {"purpose": "health_record_storage"}).status_code == 409  # already given
    assert asha.post(f"/api/v2/patient/consents/{store['id']}/withdraw").status_code == 200
    assert asha.post(f"/api/v2/patient/consents/{store['id']}/withdraw").status_code == 409
    r = asha.post(f"/api/v2/patient/{P['asha']}/consents", {"purpose": "health_record_storage", "language": "te"})
    assert r.status_code == 201
    lang, ver = owner.execute("SELECT language::text, notice_version FROM mb.consents WHERE id = %s", (r.json()["id"],)).fetchone()
    assert lang == "te" and ver >= "2026-12-r1"  # the newest Telugu notice (marked AI-written in 0012)
    assert asha.post(f"/api/v2/patient/{P['asha']}/consents", {"purpose": "family_sharing"}).status_code == 409  # given by inviting instead
    # E5: withdrawing the family consent ends the family member's access at once
    meena = login("meena")
    assert meena.get(f"/api/v2/patient/{P['asha']}/records").status_code == 200
    assert asha.post(f"/api/v2/patient/consents/{fam['id']}/withdraw").status_code == 200
    assert meena.get(f"/api/v2/patient/{P['asha']}/records").status_code == 404
    assert owner.execute("SELECT status::text FROM mb.family_links WHERE id = %s", (LINK_MEENA_ASHA,)).fetchone()[0] == "revoked"
    # someone else's consent cannot be withdrawn
    assert login("ravi").post(f"/api/v2/patient/consents/{store['id']}/withdraw").status_code == 404


# ---------------------------------------------------------------- access history (M3, K5 notice)
def emergency_review(login, pid: str) -> str:
    """K5 end to end: request, second-admin approval, one audited read, end, review by the other admin."""
    a1, a2 = login("padmin1", mfa=True), login("padmin2", mfa=True)
    bid = a1.post("/api/v2/break-glass", {"patient_id": pid, "reason": "Synthetic drill: check a possible wrong report upload"}).json()["id"]
    assert a2.post(f"/api/v2/break-glass/{bid}/approve").status_code == 200
    assert a1.get(f"/api/v2/patients/{pid}/reports", headers={"X-MB-Break-Glass": bid}).status_code == 200
    assert a1.post(f"/api/v2/admin/break-glass/{bid}/end").status_code == 200
    assert a2.post(f"/api/v2/admin/break-glass/{bid}/review").status_code == 200
    return bid


def test_access_history_shows_reads_by_others_and_the_emergency_notice(login, owner):
    bid = emergency_review(login, P["asha"])
    farah = login("farah", T["clinic"], mfa=True)
    assert farah.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 200
    login("meena").get(f"/api/v2/patient/{P['asha']}/records")
    asha = login("asha")
    asha.get(f"/api/v2/patient/{P['asha']}/records")  # her own read is not listed
    h = asha.get(f"/api/v2/patient/{P['asha']}/access-history").json()
    kinds = {(e["action"], e["actor_kind"]) for e in h["events"]}
    assert ("reports.read", "doctor") in kinds and ("family.records.read", "family") in kinds and ("break_glass.read", "emergency") in kinds
    assert ("break_glass.patient_notified", "emergency") in kinds
    doc = next(e for e in h["events"] if e["action"] == "reports.read")
    assert doc["actor_name"] == "Dr Farah (synthetic)" and doc["organisation"] == "Synthetic City Clinic"
    assert next(e for e in h["events"] if e["actor_kind"] == "family")["relationship"] == "daughter"
    assert not any(e["action"] == "records.read" for e in h["events"])
    bg = h["emergency"]
    assert len(bg) == 1 and bg[0]["id"] == bid and bg[0]["state"] == "reviewed" and bg[0]["reads"] == 1 and bg[0]["notified_at"]
    assert asha.get(f"/api/v2/patient/{P['asha']}/home").json()["emergency_notices"] == 1
    # nobody else's history: Ravi's history has none of Asha's events
    r = login("ravi").get(f"/api/v2/patient/{P['ravi']}/access-history").json()
    assert all(e["action"] != "family.records.read" for e in r["events"]) and r["emergency"] == []
    assert login("meena").get(f"/api/v2/patient/{P['asha']}/access-history").status_code == 403  # family cannot read the audit trail


def test_new_break_glass_session_appears_for_the_patient(login, owner):
    a1, a2 = login("padmin1", mfa=True), login("padmin2", mfa=True)
    bid = a1.post("/api/v2/break-glass", {"patient_id": P["ravi"], "reason": "Synthetic drill: check a wrong upload for Ravi"}).json()["id"]
    # not approved: no access happened. M10 final (gap 3): the waiting request is listed so Ravi can refuse it
    waiting = login("ravi").get(f"/api/v2/patient/{P['ravi']}/access-history").json()
    assert [(e["id"], e["state"], e["reads"]) for e in waiting["emergency"]] == [(bid, "waiting", 0)]
    assert not any(e["action"] == "break_glass.read" for e in waiting["events"])
    assert a2.post(f"/api/v2/break-glass/{bid}/approve").status_code == 200
    a1.get(f"/api/v2/patients/{P['ravi']}/reports", headers={"X-MB-Break-Glass": bid})
    h = login("ravi").get(f"/api/v2/patient/{P['ravi']}/access-history").json()
    assert h["emergency"][0]["state"] == "active" and h["emergency"][0]["reads"] == 1
    assert any(e["actor_kind"] == "emergency" and e["action"] == "break_glass.read" for e in h["events"])


# ---------------------------------------------------------------- doctors with access (F4)
def test_patient_revokes_a_doctor_and_the_doctor_loses_access(login):
    asha = login("asha")
    g = [x for x in asha.get(f"/api/v2/patient/{P['asha']}/grants").json()["items"] if x["state"] == "active"]
    assert g and g[0]["doctor_name"] == "Dr Farah (synthetic)" and "reports" in g[0]["scopes"]
    farah = login("farah", T["clinic"], mfa=True)
    assert farah.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 200
    assert asha.post(f"/api/v2/patient/grants/{g[0]['id']}/revoke").status_code == 200
    assert farah.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 404
    assert asha.post(f"/api/v2/patient/grants/{g[0]['id']}/revoke").status_code == 409
    assert login("meena").post(f"/api/v2/patient/grants/{g[0]['id']}/revoke").status_code == 404


# ---------------------------------------------------------------- directory (K4)
def test_directory_is_public_and_lists_only_verified_doctors_for_the_environment(client, owner):
    r = client.get("/api/v2/directory/doctors")
    assert r.status_code == 200
    body = r.json()
    names = sorted((i["display_name"], i["organisation"]) for i in body["items"])
    assert names == [("Dr Farah (synthetic)", "Synthetic City Clinic"), ("Dr Farah (synthetic)", "Synthetic Group Clinic"), ("Dr Kiran (synthetic)", "Synthetic Solo Practice")]
    assert all(i["synthetic"] and i["label"] == "synthetic_verified" and i["bookable"] for i in body["items"])
    assert body["drafts"] == [] and body["synthetic_only"] is True  # drafts only in the demo environment
    assert not any(i["id"] == GOPAL for i in body["items"])  # under review: not listed
    assert [i["display_name"] for i in client.get("/api/v2/directory/doctors", params={"language": "te"}).json()["items"]] == ["Dr Kiran (synthetic)"]
    assert len(client.get(f"/api/v2/directory/doctors/{FARAH_C1}/slots").json()["items"]) >= 10
    assert client.get(f"/api/v2/directory/doctors/{GOPAL}/slots").status_code == 404
    # production: only verified doctors of real organisations; synthetic ones never appear
    as_user(owner, U["asha"], T["platform"])
    assert owner.execute("SELECT jsonb_array_length(mb.pt_directory('prod'))").fetchone()[0] == 0
    owner.execute("RESET ROLE")
    # set-up as an owner-run script, with no signed-in person left in the session: 0053's insert guard refuses a
    # verified doctors row from any request context (app.user_id set), which as_user() above left behind
    owner.execute("SELECT set_config('app.user_id', '', false), set_config('app.tenant_id', '', false)")
    tid, uid, did = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    owner.execute("INSERT INTO mb.tenants (id, kind, name, slug, is_synthetic) VALUES (%s, 'clinic', 'Real Test Clinic', %s, false)", (tid, "real-" + tid[:8]))
    owner.execute(
        "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, %s, 'Dr Real Test', false)", (uid, "local:" + uid, uid[:8] + "@real.invalid")
    )
    owner.execute(
        "INSERT INTO mb.doctors (id, tenant_id, user_id, display_name, council, registration_number, status, verified_at, is_synthetic) VALUES (%s, %s, %s, 'Dr Real Test', 'NMC', %s, 'verified', now(), false)",
        (did, tid, uid, "T-" + did[:6]),
    )
    as_user(owner, U["asha"], T["platform"])
    prod = owner.execute("SELECT mb.pt_directory('prod')").fetchone()[0]
    assert [d["display_name"] for d in prod] == ["Dr Real Test"] and prod[0]["label"] == "verified"
    assert "Dr Real Test" not in json.dumps(owner.execute("SELECT mb.pt_directory('test')").fetchone()[0])


def test_demo_directory_adds_the_six_labelled_draft_profiles(monkeypatch):
    drafts = patient_mod.draft_profiles()
    assert [d["name"] for d in drafts] == ["Dr. Shiva Prasad", "Dr. Soujanya", "Dr. Pranathi", "Dr. Shathragna", "Dr. Anudeep", "Dr. Karthik"]
    assert all(set(d) <= {"id", "name", "qualifications", "title", "years", "languages", "specialty"} for d in drafts)  # no fees, cities or registration numbers invented
    assert patient_mod.DRAFT_LABEL == "Draft profile, pending verification"


# ---------------------------------------------------------------- booking (J1, J2, E4)
def test_booking_creates_a_confirmed_visit_consent_and_time_bound_grant(login, owner):
    asha = login("asha")
    r = book(asha, P["asha"], SLOT_A, reason="Synthetic: sugar follow-up", share_medicines=False)
    assert r.status_code == 201, r.text
    a = r.json()
    assert a["status"] == "confirmed" and a["doctor_name"] == "Dr Farah (synthetic)" and a["booked_by"] == "me" and a["fee_paise"] == 50000
    cid, reason = owner.execute("SELECT consent_id, reason_enc FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()
    assert b"sugar" not in bytes(reason)  # sealed at rest
    purpose, by = owner.execute("SELECT purpose::text, given_by_user_id::text FROM mb.consents WHERE id = %s", (cid,)).fetchone()
    assert purpose == "telemedicine_consult" and by == U["asha"]
    scopes, until, ends = owner.execute(
        "SELECT g.scopes, g.valid_until, s.ends_at FROM mb.access_grants g JOIN mb.appointments a ON a.id = g.appointment_id JOIN mb.slots s ON s.id = a.slot_id WHERE a.id = %s",
        (a["id"],),
    ).fetchone()
    assert "medicines" not in scopes and "reports" in scopes and (until - ends).days == 3
    assert owner.execute("SELECT status::text FROM mb.slots WHERE id = %s", (SLOT_A,)).fetchone()[0] == "booked"
    assert book(asha, P["asha"], SLOT_A).status_code == 409  # taken
    no_consent = book(asha, P["asha"], SLOT_B, consent=False)
    assert no_consent.status_code == 403 and no_consent.json()["error"] == "consent_required"
    assert asha.post(f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": SLOT_B, "consent": True}).status_code == 400  # no Idempotency-Key
    appts = asha.get(f"/api/v2/patient/{P['asha']}/appointments").json()["items"]
    assert {x["id"] for x in appts} >= {a["id"], APPT_ASHA}


def test_j2_same_key_same_body_returns_the_same_booking_and_different_body_is_409(login):
    asha = login("asha")
    h = key()
    first = book(asha, P["asha"], SLOT_A, headers=h)
    again = book(asha, P["asha"], SLOT_A, headers=h)
    assert first.status_code == 201 and again.status_code == 201 and again.json()["id"] == first.json()["id"] and again.json()["replayed"] is True
    other = book(asha, P["asha"], SLOT_B, headers=h)
    assert other.status_code == 409 and "different booking" in other.json()["message"]


def test_j1_two_people_booking_one_slot_at_once_exactly_one_wins(login):
    asha, ravi = login("asha"), login("ravi")
    results: list[int] = []
    barrier = threading.Barrier(2)

    def go(s, pid):
        barrier.wait()
        results.append(book(s, pid, SLOT_K).status_code)

    ts = [threading.Thread(target=go, args=(asha, P["asha"])), threading.Thread(target=go, args=(ravi, P["ravi"]))]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert sorted(results) == [201, 409]


def test_e4_caregiver_booking_records_their_consent_and_needs_the_patient_in_india(login, owner):
    meena = login("meena")
    r = book(meena, P["asha"], SLOT_B)
    assert r.status_code == 201 and r.json()["booked_by"] == "me"
    cid = owner.execute("SELECT consent_id FROM mb.appointments WHERE id = %s", (r.json()["id"],)).fetchone()[0]
    assert owner.execute("SELECT given_by_user_id::text FROM mb.consents WHERE id = %s", (cid,)).fetchone()[0] == U["meena"]
    assert login("asha").get(f"/api/v2/patient/{P['asha']}/appointments").json()["items"][0]["booked_by"] in ("family", "me")
    owner.execute("UPDATE mb.patients SET in_india = false WHERE id = %s", (P["asha"],))
    away = book(meena, P["asha"], "12000000-0000-0000-0000-000000000512")
    assert away.status_code == 409 and "in India" in away.json()["message"]


# ---------------------------------------------------------------- cancel and rebook
def test_patient_cancel_frees_the_slot_and_ends_the_doctors_access(login, owner):
    asha = login("asha")
    a = book(asha, P["asha"], SLOT_A).json()
    r = asha.post(f"/api/v2/patient/appointments/{a['id']}/cancel")
    assert r.status_code == 200 and r.json()["grants_ended"] == 1
    assert owner.execute("SELECT status::text FROM mb.slots WHERE id = %s", (SLOT_A,)).fetchone()[0] == "open"
    assert asha.post(f"/api/v2/patient/appointments/{a['id']}/cancel").status_code == 409
    again = book(login("ravi"), P["ravi"], SLOT_A)  # the freed slot can be booked by someone else
    assert again.status_code == 201


def test_clinic_cancellation_frees_the_slot_and_the_patient_rebooks(login, owner):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    r = admin.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "cancelled_by_clinic"})
    assert r.status_code == 200 and r.json()["slot_freed"] is True
    seed_slot = "12000000-0000-0000-0000-000000000001"
    assert owner.execute("SELECT status::text FROM mb.slots WHERE id = %s", (seed_slot,)).fetchone()[0] == "open"
    asha = login("asha")
    old = next(x for x in asha.get(f"/api/v2/patient/{P['asha']}/appointments").json()["items"] if x["id"] == APPT_ASHA)
    assert old["status"] == "cancelled_by_clinic" and old["can_rebook"] is True and old["can_cancel"] is False
    # a different clinic is refused; the same clinic works and points back at the cancelled visit
    other = asha.post(f"/api/v2/patient/appointments/{APPT_ASHA}/rebook", {"slot_id": SLOT_K, "consent": True}, headers=key())
    assert other.status_code == 409 and "same clinic" in other.json()["message"]
    new = asha.post(f"/api/v2/patient/appointments/{APPT_ASHA}/rebook", {"slot_id": SLOT_B, "consent": True}, headers=key())
    assert new.status_code == 201, new.text
    assert new.json()["rebooked_from"] == APPT_ASHA and new.json()["status"] == "confirmed"
    assert asha.post(f"/api/v2/patient/appointments/{APPT_ASHA}/rebook", {"slot_id": SLOT_A, "consent": True}, headers=key()).status_code == 409  # once
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'appointment.rebook' AND patient_id = %s", (P["asha"],)).fetchone()[0] == 1
    # the freed seed slot is open again for anyone
    assert book(login("ravi"), P["ravi"], seed_slot).status_code == 201


def test_moving_a_confirmed_visit(login, owner):
    asha = login("asha")
    a = book(asha, P["asha"], SLOT_A).json()
    moved = asha.post(f"/api/v2/patient/appointments/{a['id']}/rebook", {"slot_id": SLOT_B, "consent": True}, headers=key())
    assert moved.status_code == 201
    assert owner.execute("SELECT status::text FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()[0] == "cancelled_by_patient"
    assert owner.execute("SELECT status::text FROM mb.slots WHERE id = %s", (SLOT_A,)).fetchone()[0] == "open"


# ---------------------------------------------------------------- family and caregivers (E1-E3)
def test_e1_invite_stays_invited_until_accepted_and_needs_the_patients_consent(login, owner):
    ravi = login("ravi")
    r = ravi.post(
        f"/api/v2/patient/{P['ravi']}/family/invite", {"email": "asha.patient@example.test", "relationship": "aunt", "scopes": ["view_summary", "view_reports"], "is_nri": False}
    )
    assert r.status_code == 201 and r.json()["status"] == "invited"
    lid = r.json()["id"]
    asha = login("asha")
    assert asha.get(f"/api/v2/patient/{P['ravi']}/records").status_code == 404  # invited is not active
    people = asha.get("/api/v2/family/people").json()["items"]
    inv = next(p for p in people if p["id"] == lid)
    assert inv["status"] == "invited" and inv["name"] is None  # no name before accepting
    assert asha.post(f"/api/v2/family/links/{lid}/accept").status_code == 200
    rec = asha.get(f"/api/v2/patient/{P['ravi']}/records").json()
    assert rec["relation"] == "family" and rec["reports"] is not None and rec["medicines"] is None and rec["prescriptions"] is None
    assert next(p for p in asha.get("/api/v2/family/people").json()["items"] if p["id"] == lid)["name"] == "Ravi (synthetic)"
    assert ravi.post(f"/api/v2/patient/{P['ravi']}/family/invite", {"email": "nobody@example.test", "relationship": "friend", "scopes": ["view_summary"]}).status_code == 409
    assert (
        ravi.post(f"/api/v2/patient/{P['ravi']}/family/invite", {"email": "asha.patient@example.test", "relationship": "aunt", "scopes": ["view_summary"]}).status_code == 409
    )  # already linked
    # the member cannot accept twice or accept someone else's invite
    assert asha.post(f"/api/v2/family/links/{lid}/accept").status_code == 404
    assert login("stranger").post(f"/api/v2/family/links/{lid}/accept").status_code == 404


def test_e2_e3_scoped_family_view_and_scope_changes_work_at_once(login, owner):
    meena = login("meena")
    rec = meena.get(f"/api/v2/patient/{P['asha']}/records").json()
    assert sorted(rec["my_scopes"]) == ["book_appointments", "view_appointments", "view_reports", "view_summary"]
    assert rec["reports"] and rec["medicines"] is None and rec["prescriptions"] is None
    home = meena.get(f"/api/v2/patient/{P['asha']}/home").json()
    assert home["name"] == "Asha (synthetic)" and home["medicines"] is None and home["active_consents"] is None and home["emergency_notices"] is None
    assert meena.post(f"/api/v2/patient/{P['asha']}/medicines", {"name": "X tablet", "schedule": "daily"}).status_code == 403
    assert meena.post(f"/api/v2/patient/{P['asha']}/reports", {"report_date": "2026-12-01", "values": [{"name": "x", "value_text": "1"}]}).status_code == 403
    assert meena.get(f"/api/v2/patients/{P['asha']}/medicines").status_code == 403  # the M1 route agrees (E2)
    asha = login("asha")
    assert asha.post(f"/api/v2/patient/family/{LINK_MEENA_ASHA}/scopes", {"scopes": ["view_summary"]}).status_code == 200
    after = meena.get(f"/api/v2/patient/{P['asha']}/records").json()
    assert after["reports"] is None and after["my_scopes"] == ["view_summary"]
    assert book(meena, P["asha"], SLOT_A).status_code == 403  # booking no longer shared
    assert meena.post(f"/api/v2/patient/family/{LINK_MEENA_ASHA}/scopes", {"scopes": ["view_summary", "view_reports"]}).status_code == 404  # a member cannot widen
    # the patient sees the change, then removes the person; the member's next request is refused
    links = asha.get(f"/api/v2/patient/{P['asha']}/family").json()["items"]
    assert links[0]["scopes"] == ["view_summary"] and links[0]["consent_live"] is True and links[0]["member_name"] == "Meena (synthetic family member)"
    assert asha.post(f"/api/v2/patient/family/{LINK_MEENA_ASHA}/revoke").status_code == 200
    assert meena.get(f"/api/v2/patient/{P['asha']}/home").status_code == 404


def test_family_member_can_leave_and_decline(login, owner):
    ravi = login("ravi")
    inv = ravi.post(f"/api/v2/patient/{P['ravi']}/family/invite", {"email": "meena.family@example.test", "relationship": "cousin", "scopes": ["view_summary"]}).json()["id"]
    meena = login("meena")
    assert [p["status"] for p in meena.get("/api/v2/family/people").json()["items"]] == ["active", "invited"]  # active first
    assert meena.post(f"/api/v2/patient/family/{inv}/revoke").status_code == 200  # decline the invitation
    assert meena.post(f"/api/v2/patient/family/{LINK_MEENA_ASHA}/revoke").status_code == 200  # leave
    assert meena.get("/api/v2/family/people").json()["items"] == []
    acts = {r[0] for r in owner.execute("SELECT action FROM mb.audit_log WHERE actor_user_id = %s", (U["meena"],)).fetchall()}
    assert "family.leave" in acts


def test_family_summary_reads_are_in_the_patients_history(login):
    login("meena").get(f"/api/v2/patient/{P['asha']}/home")
    ev = login("asha").get(f"/api/v2/patient/{P['asha']}/access-history").json()["events"]
    assert any(e["action"] == "family.summary.read" and e["actor_kind"] == "family" for e in ev)


# ---------------------------------------------------------------- Ask MedBridge with the privacy guard (I4, I5, P1)
@pytest.mark.parametrize(
    "q",
    [
        "My HbA1c is 7.2, is that bad?",
        "my sugar came 180 today what to do",
        "నా షుగర్ 180 వచ్చింది",
        "मेरा शुगर 180 है",
        "I am Lakshmi, call me on 9876543210 about thyroid",
    ],
)
def test_private_questions_never_reach_any_ai(login, owner, monkeypatch, q):
    def boom(*a, **k):
        raise AssertionError("a private question reached the assistant")

    monkeypatch.setattr(patient_mod.clinical_ai, "ask", boom)
    before = owner.execute("SELECT count(*) FROM mb.ai_runs").fetchone()[0]
    r = login("asha").post("/api/v2/patient/ask", {"question": q, "language": "en"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["private"] is True and body["ai_used"] is False and body["citations"] == [] and "no AI saw it" in body["answer"]
    assert owner.execute("SELECT count(*) FROM mb.ai_runs").fetchone()[0] == before
    d = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'assistant.ask_private' ORDER BY id DESC LIMIT 1").fetchone()[0]
    assert d == {"kind": "private", "ai_used": False}  # the question itself is never stored


def test_general_question_gets_a_cited_library_answer_and_a_non_personal_run(login, owner):
    r = login("asha").post("/api/v2/patient/ask", {"question": "What is HbA1c and why is it tested?", "language": "en"})
    body = r.json()
    assert body["ai_used"] is True and body["private"] is False
    assert body["kind"] in ("library", "not_covered")
    if body["kind"] == "library":
        assert body["citations"] and all(c["url"].startswith("https://medlineplus.gov/") for c in body["citations"])
    lane, purpose = owner.execute("SELECT lane::text, purpose::text FROM mb.ai_runs ORDER BY created_at DESC LIMIT 1").fetchone()
    assert lane == "non_personal" and purpose == "ask"


def test_emergency_and_out_of_scope_questions(login):
    asha = login("asha")
    e = asha.post("/api/v2/patient/ask", {"question": "I have severe chest pain right now", "language": "en"}).json()
    assert e["kind"] == "emergency" and "108" in e["answer"] and e["ai_used"] is False
    te = asha.post("/api/v2/patient/ask", {"question": "I have severe chest pain right now", "language": "te"}).json()
    assert "108" in te["answer"] and te["language_note"] == "AI-written, not medically or legally reviewed"
    d = asha.post("/api/v2/patient/ask", {"question": "What dose of paracetamol should I take?", "language": "en"}).json()
    assert d["kind"] in ("refusal", "private") and d["ai_used"] is False
    assert login("farah", T["clinic"], mfa=True).post("/api/v2/patient/ask", {"question": "What is HbA1c?"}).status_code == 403


def test_refusals_are_audited_as_denied(login, owner):
    login("meena").post(f"/api/v2/patient/{P['asha']}/medicines", {"name": "X tablet", "schedule": "daily"})
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'medicine.add' AND outcome = 'denied' AND actor_user_id = %s", (U["meena"],)).fetchone()[0] == 1
