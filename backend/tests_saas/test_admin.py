"""M4 Clinic and Admin workspace: members and invitations, clinics, doctor verification (K1-K3), schedules
and slots, front desk queue (D4), plan and refunds (L2), analytics (aggregates only), audit viewer,
break-glass oversight (K5), feature flags (L3-L5), tenants, entitlements (L1) and tenant isolation.
Runs on a superuser and on the non-superuser owner (CI job saas-backend-nonsuperuser)."""

from __future__ import annotations

import csv
import io
import json
import uuid

import psycopg
import pytest

from .conftest import P, T, U, as_user

U2 = {**U, "padmin2": "10000000-0000-0000-0000-00000000000a", "billing": "10000000-0000-0000-0000-00000000000e", "gopal": "10000000-0000-0000-0000-00000000000d"}
GOPAL_DOC = "40000000-0000-0000-0000-0000000000e3"
FARAH_C1 = "40000000-0000-0000-0000-0000000000c1"
CLINIC_C1 = "11000000-0000-0000-0000-0000000000c1"
APPT_ASHA = "13000000-0000-0000-0000-000000000001"
APPT_RAVI = "13000000-0000-0000-0000-000000000002"
PAY_C1 = "15000000-0000-0000-0000-000000000001"
SEED_INVITE = "16000000-0000-0000-0000-000000000001"
REQUIRED = ["nmr_search", "smc_certificate", "govt_id", "degree", "telemedicine_course", "blacklist_check"]
PATIENT_IDS = set(P.values())


def outbox(client, email):
    r = client.get("/api/v2/dev/outbox", params={"email": email})
    return r.json() if r.status_code == 200 else None


def db_as(owner, who: str, tenant: str, step_up: bool = False):
    as_user(owner, U2[who], T[tenant], "aal2")
    owner.execute("SELECT set_config('app.step_up', %s, false)", ("on" if step_up else "off",))


def sqlfn(owner, sql: str, *params):
    return owner.execute(f"SELECT {sql}", params).fetchone()[0]


# ---------------------------------------------------------------- schema and walls
NEW_TABLES = ["member_invitations", "clinic_settings", "schedule_exceptions", "appointment_checkins", "payment_refunds"]


def test_new_tables_have_forced_rls_tenant_id_and_no_api_writes(owner):
    for t in NEW_TABLES:
        rls, forced = owner.execute("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = %s::regclass", (f"mb.{t}",)).fetchone()
        assert rls and forced, t
        assert owner.execute("SELECT count(*) FROM information_schema.columns WHERE table_schema='mb' AND table_name=%s AND column_name='tenant_id'", (t,)).fetchone()[0] == 1
        for priv in ("INSERT", "UPDATE", "DELETE"):
            assert owner.execute("SELECT has_table_privilege('mb_app', %s, %s)", (f"mb.{t}", priv)).fetchone()[0] is False, (t, priv)


@pytest.mark.parametrize(
    "who,stmt",
    [
        (
            "clinicadmin",
            "INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES ('00000000-0000-0000-0000-0000000000c1', '10000000-0000-0000-0000-00000000000c', 'front_desk')",
        ),
        ("clinicadmin", "UPDATE mb.memberships SET status = 'suspended' WHERE user_id = '10000000-0000-0000-0000-000000000008'"),
        ("clinicadmin", "UPDATE mb.doctors SET registration_number = 'X-1' WHERE id = '40000000-0000-0000-0000-0000000000c1'"),
        (
            "clinicadmin",
            "INSERT INTO mb.schedules (tenant_id, doctor_id, weekday, start_local, end_local, slot_minutes, modes) VALUES ('00000000-0000-0000-0000-0000000000c1', '40000000-0000-0000-0000-0000000000c1', 2, '09:00', '10:00', 20, '{video}')",
        ),
        ("frontdesk", "UPDATE mb.appointments SET status = 'no_show' WHERE id = '13000000-0000-0000-0000-000000000001'"),
        ("farah", "UPDATE mb.doctors SET registration_number = 'X-2' WHERE id = '40000000-0000-0000-0000-0000000000c1'"),
    ],
)
def test_api_role_cannot_bypass_admin_actions_with_raw_writes(owner, who, stmt):
    db_as(owner, who, "clinic", step_up=True)
    with pytest.raises((psycopg.errors.RaiseException, psycopg.errors.InsufficientPrivilege)):
        owner.execute(stmt)


def test_platform_admin_raw_flag_and_check_writes_are_refused(owner):
    db_as(owner, "padmin1", "platform", step_up=True)
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute("INSERT INTO mb.flag_overrides (flag_key, environment, value) VALUES ('scribe.enabled', 'test', 'true')")
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute(
            "INSERT INTO mb.doctor_verifications (tenant_id, doctor_id, check_kind, result, checked_by, checked_at) VALUES (%s, %s, 'telemedicine_course', 'pass', %s, now())",
            (T["platform"], GOPAL_DOC, U2["padmin2"]),
        )


def test_membership_shape_holds_for_every_role(owner):
    owner.execute("RESET ROLE")
    with pytest.raises(psycopg.errors.RaiseException, match="platform roles"):
        owner.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'platform_admin')", (T["clinic"], U["stranger"]))
    with pytest.raises(psycopg.errors.RaiseException, match="patients and family"):
        owner.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'patient')", (T["clinic"], U["stranger"]))
    with pytest.raises(psycopg.errors.RaiseException, match="keeps its tenant"):
        owner.execute("UPDATE mb.memberships SET role_code = 'tenant_admin' WHERE user_id = %s AND tenant_id = %s", (U["frontdesk"], T["clinic"]))


def test_admin_functions_refuse_without_two_step_sign_in(owner):
    as_user(owner, U["clinicadmin"], T["clinic"], "aal1")
    with pytest.raises(psycopg.errors.RaiseException, match="two-step"):
        owner.execute("SELECT mb.adm_members()")


def test_only_the_api_role_may_call_admin_functions(owner):
    for role in ("mb_ai", "mb_job", "mb_auth"):
        assert owner.execute("SELECT has_function_privilege(%s, 'mb.adm_invite(text, text, text)', 'EXECUTE')", (role,)).fetchone()[0] is False, role


# ---------------------------------------------------------------- members and invitations
def test_invite_accept_and_doctor_cannot_see_patients_until_verified(client, login, owner):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    r = admin.post("/api/v2/admin/members/invite", {"email": "New.Doctor@example.test", "role": "doctor"})
    assert r.status_code == 201, r.text
    inv = r.json()
    assert inv["email"] == "new.doctor@example.test" and inv["email_sent"] is True
    mail = outbox(client, "new.doctor@example.test")
    assert mail and "Synthetic City Clinic" in mail["text"] and "Invitations" in mail["text"] and "http" not in mail["text"]
    # the invitee signs up with that email, sees and accepts the invitation
    doc = login("new.doctor@example.test")
    mine = doc.get("/api/v2/me/invitations").json()["items"]
    assert [i["id"] for i in mine] == [inv["id"]]
    assert login("stranger").post(f"/api/v2/me/invitations/{inv['id']}/accept").status_code == 404
    a = doc.post(f"/api/v2/me/invitations/{inv['id']}/accept")
    assert a.status_code == 200 and a.json()["role"] == "doctor"
    assert doc.post(f"/api/v2/me/invitations/{inv['id']}/accept").status_code == 404
    # doctor rows start as applied; a grant does nothing until verification
    did, st = owner.execute("SELECT id::text, status::text FROM mb.doctors WHERE tenant_id = %s AND display_name = 'new.doctor'", (T["clinic"],)).fetchone()
    assert st == "applied"
    new_uid = owner.execute("SELECT id::text FROM mb.users WHERE email = 'new.doctor@example.test'").fetchone()[0]
    owner.execute(
        "INSERT INTO mb.access_grants (tenant_id, patient_id, grantee_user_id, grantee_role, source, consent_id, scopes, valid_from, valid_until, status)"
        " VALUES (%s, %s, %s, 'doctor', 'referral', '30000000-0000-0000-0000-000000000003', '{demographics,reports}', now() - interval '1 hour', now() + interval '1 day', 'active')",
        (T["clinic"], P["asha"], new_uid),
    )
    doc = login("new.doctor@example.test", T["clinic"], mfa=True)
    assert doc.get(f"/api/v2/patients/{P['asha']}/reports").status_code in (403, 404)
    as_user(owner, new_uid, T["clinic"], "aal2")
    assert owner.execute("SELECT mb.has_grant(%s, 'reports')", (P["asha"],)).fetchone()[0] is False
    owner.execute("RESET ROLE")
    # the clinic fills in the registration, sends for review; two platform admins verify
    assert (
        admin.c.put(f"/api/v2/admin/doctors/{did}/profile", json={"council": "NMC", "registration_number": "R-1"}, headers=admin.h()).status_code == 409
    )  # synthetic orgs: SYNTH only
    assert (
        admin.c.put(
            f"/api/v2/admin/doctors/{did}/profile",
            json={"council": "SYNTH", "registration_number": "SYN-NEW1", "specialties": ["General Medicine"], "clinic_ids": [CLINIC_C1]},
            headers=admin.h(),
        ).status_code
        == 200
    )
    assert admin.post(f"/api/v2/admin/doctors/{did}/submit").status_code == 200
    p1, p2 = login("padmin1", mfa=True), login("padmin2", mfa=True)
    for k in REQUIRED:
        rr = p1.post(f"/api/v2/admin/doctors/{did}/verification-checks", {"check_kind": k, "result": "pass", "source_url": "https://example.test/synthetic/check"})
        assert rr.status_code == 201, rr.text
    assert p1.post(f"/api/v2/admin/doctors/{did}/verify").status_code == 409  # K2: the checker cannot be the second reviewer
    assert p2.post(f"/api/v2/admin/doctors/{did}/verify").status_code == 200
    assert doc.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 200
    acts = {
        r[0]
        for r in owner.execute(
            "SELECT action FROM mb.audit_log WHERE action IN ('member.invite','member.invite_email','member.invite_accept','doctor.profile','doctor.submit','doctor.check','doctor.verify')"
        )
    }
    assert acts == {"member.invite", "member.invite_email", "member.invite_accept", "doctor.profile", "doctor.submit", "doctor.check", "doctor.verify"}


def test_invite_rules_platform_roles_seats_duplicates_and_synthetic_email(login, owner):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    assert admin.post("/api/v2/admin/members/invite", {"email": "x1@example.test", "role": "platform_admin"}).status_code == 403
    assert admin.post("/api/v2/admin/members/invite", {"email": "x1@example.test", "role": "patient"}).status_code == 409
    assert admin.post("/api/v2/admin/members/invite", {"email": "x1@example.test", "role": "tenant_admin", "scope": "subtree"}).status_code == 409
    assert admin.post("/api/v2/admin/members/invite", {"email": "real.person@gmail.com", "role": "front_desk"}).status_code == 422
    assert admin.post("/api/v2/admin/members/invite", {"email": "new.frontdesk@example.test", "role": "front_desk"}).status_code == 409  # seed invite still open
    assert admin.post("/api/v2/admin/members/invite", {"email": "front.desk@example.test", "role": "front_desk"}).status_code == 409  # already a member
    # doctor_solo plan: one doctor seat, already used by Dr Kiran
    kiran = login("kiran", T["solo"], mfa=True)
    r = kiran.post("/api/v2/admin/members/invite", {"email": "second.doctor@example.test", "role": "doctor"})
    assert r.status_code == 403 and r.json()["error"] == "entitlement_missing"
    # front desk has no tenant.manage
    fd = login("frontdesk", T["clinic"], mfa=True)
    assert fd.post("/api/v2/admin/members/invite", {"email": "x2@example.test", "role": "front_desk"}).status_code == 403
    assert fd.get("/api/v2/admin/members").status_code == 403
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'member.invite' AND outcome = 'denied'").fetchone()[0] >= 5
    # revoke the seeded invitation; it cannot be accepted afterwards
    assert admin.post(f"/api/v2/admin/invitations/{SEED_INVITE}/revoke").status_code == 200
    nf = login("new.frontdesk@example.test")
    assert nf.get("/api/v2/me/invitations").json()["items"] == []
    assert nf.post(f"/api/v2/me/invitations/{SEED_INVITE}/accept").status_code == 404


def test_expired_invitation_cannot_be_accepted(login, owner):
    owner.execute("UPDATE mb.member_invitations SET expires_at = created_at + interval '1 second', created_at = created_at - interval '1 day' WHERE id = %s", (SEED_INVITE,))
    nf = login("new.frontdesk@example.test")
    assert nf.post(f"/api/v2/me/invitations/{SEED_INVITE}/accept").status_code == 409
    assert owner.execute("SELECT status::text FROM mb.member_invitations WHERE id = %s", (SEED_INVITE,)).fetchone()[0] in ("invited", "expired")
    assert (
        owner.execute(
            "SELECT count(*) FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id WHERE u.email = 'new.frontdesk@example.test' AND m.tenant_id = %s", (T["clinic"],)
        ).fetchone()[0]
        == 0
    )


def test_members_list_and_suspend_rules(login, owner):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    body = admin.get("/api/v2/admin/members").json()
    roles = {(m["display_name"], m["role"]) for m in body["members"]}
    assert ("Front desk (synthetic)", "front_desk") in roles and ("Dr Farah (synthetic)", "doctor") in roles
    assert all(m["role"] not in ("patient", "family_member") for m in body["members"])
    me = next(m for m in body["members"] if m["is_me"])
    assert admin.post(f"/api/v2/admin/members/{me['membership_id']}/status", {"status": "suspended"}).status_code == 409  # not yourself
    farah = next(m for m in body["members"] if m["role"] == "doctor")
    fs = login("farah", T["clinic"], mfa=True)
    assert fs.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 200
    assert admin.post(f"/api/v2/admin/members/{farah['membership_id']}/status", {"status": "suspended"}).json()["changed"] is True
    assert fs.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 403  # suspended: no longer a member
    assert admin.post(f"/api/v2/admin/members/{farah['membership_id']}/status", {"status": "active"}).status_code == 200
    assert fs.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 200
    # another tenant's membership looks like it does not exist
    other = owner.execute("SELECT id::text FROM mb.memberships WHERE tenant_id = %s LIMIT 1", (T["solo"],)).fetchone()[0]
    assert admin.post(f"/api/v2/admin/members/{other}/status", {"status": "suspended"}).status_code == 404


def test_last_admin_cannot_be_suspended(owner):
    owner.execute("RESET ROLE")
    owner.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'tenant_admin')", (T["orgclinic"], U2["billing"]))
    db_as(owner, "orgadmin", "orgclinic")
    only = owner.execute("SELECT id FROM mb.memberships WHERE tenant_id = %s AND role_code = 'tenant_admin'", (T["orgclinic"],)).fetchone()[0]
    with pytest.raises(psycopg.errors.RaiseException, match="at least one other active admin"):
        sqlfn(owner, "mb.adm_member_set_status(%s, 'suspended')", only)
    db_as(owner, "padmin1", "platform", step_up=True)
    mid = owner.execute("SELECT id FROM mb.memberships WHERE user_id = %s AND role_code = 'platform_admin'", (U2["padmin2"],)).fetchone()[0]
    assert sqlfn(owner, "mb.adm_member_set_status(%s, 'suspended')", mid)["changed"] is True
    db_as(owner, "padmin2", "platform", step_up=True)
    with pytest.raises(psycopg.errors.RaiseException):  # padmin2 is suspended now: no role at all
        sqlfn(owner, "mb.adm_members()")
    db_as(owner, "padmin1", "platform", step_up=True)
    mine = owner.execute("SELECT id FROM mb.memberships WHERE user_id = %s AND role_code = 'platform_admin'", (U["padmin1"],)).fetchone()[0]
    with pytest.raises(psycopg.errors.RaiseException, match="your own"):
        sqlfn(owner, "mb.adm_member_set_status(%s, 'suspended')", mine)


def test_org_admin_manages_child_clinic_members_and_schedules_but_no_clinical_read(login):
    s = login("orgadmin", T["orgclinic"], mfa=True)
    names = {m["display_name"] for m in s.get("/api/v2/admin/members").json()["members"]}
    assert names == {"Dr Farah (synthetic)", "Dr Gopal (synthetic)"}
    assert s.post("/api/v2/admin/members/invite", {"email": "group.desk@example.test", "role": "front_desk"}).status_code == 201
    assert s.get("/api/v2/admin/schedules").status_code == 200
    assert s.get(f"/api/v2/patients/{P['asha']}/reports").status_code in (403, 404)
    assert s.get("/api/v2/admin/members", tenant=T["clinic"]).status_code == 403  # not a member there


# ---------------------------------------------------------------- doctor verification
def test_k1_k2_k3_verification_rules(login, owner):
    p1, p2 = login("padmin1", mfa=True), login("padmin2", mfa=True)
    r = p2.post(f"/api/v2/admin/doctors/{GOPAL_DOC}/verify")
    assert r.status_code == 409 and "2 check(s)" in r.json()["message"]  # K1
    checks = p1.get(f"/api/v2/admin/doctors/{GOPAL_DOC}/checks").json()
    assert checks["complete"] is False and len(checks["checks"]) == 4
    assert (
        p1.post(
            f"/api/v2/admin/doctors/{GOPAL_DOC}/verification-checks", {"check_kind": "telemedicine_course", "result": "pass", "source_url": "http://insecure.example.test"}
        ).status_code
        == 409
    )
    assert p1.post(f"/api/v2/admin/doctors/{GOPAL_DOC}/verification-checks", {"check_kind": "telemedicine_course", "result": "pass"}).status_code == 201
    assert p2.post(f"/api/v2/admin/doctors/{GOPAL_DOC}/verification-checks", {"check_kind": "blacklist_check", "result": "pass"}).status_code == 201
    r = p2.post(f"/api/v2/admin/doctors/{GOPAL_DOC}/verify")
    assert r.status_code == 409 and "second reviewer" in r.json()["message"]  # K2: p2 recorded one of the checks
    assert p1.post(f"/api/v2/admin/doctors/{GOPAL_DOC}/verify").status_code == 409  # p1 recorded the rest
    # a newer passing check by p1 replaces p2's: now p2 has recorded none of the latest checks
    assert p1.post(f"/api/v2/admin/doctors/{GOPAL_DOC}/verification-checks", {"check_kind": "blacklist_check", "result": "pass"}).status_code == 201
    assert p2.post(f"/api/v2/admin/doctors/{GOPAL_DOC}/verify").json()["status"] == "verified"
    assert owner.execute("SELECT status::text, recheck_due_on IS NOT NULL FROM mb.doctors WHERE id = %s", (GOPAL_DOC,)).fetchone() == ("verified", True)
    # recorded checks are immutable
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute("UPDATE mb.doctor_verifications SET result = 'fail' WHERE doctor_id = %s", (GOPAL_DOC,))
    # suspend needs a reason; the suspended doctor loses access at once
    assert p2.post(f"/api/v2/admin/doctors/{GOPAL_DOC}/status", {"status": "suspended", "reason": "short"}).status_code == 409
    assert p2.post(f"/api/v2/admin/doctors/{GOPAL_DOC}/status", {"status": "suspended", "reason": "Synthetic complaint review drill"}).status_code == 200


def test_k3_verified_needs_platform_admin_and_complete_checks_at_db_level(owner):
    db_as(owner, "clinicadmin", "clinic", step_up=True)
    with pytest.raises(psycopg.errors.RaiseException):
        sqlfn(owner, "mb.adm_verify_doctor(%s)", GOPAL_DOC)
    owner.execute("RESET ROLE")
    # even the table owner acting for a platform admin cannot skip the checks
    owner.execute("SELECT set_config('app.user_id', %s, false), set_config('app.tenant_id', %s, false)", (U["padmin1"], T["platform"]))
    with pytest.raises(psycopg.errors.RaiseException, match="incomplete"):
        owner.execute("UPDATE mb.doctors SET status = 'verified', verified_at = now() WHERE id = %s", (GOPAL_DOC,))


def test_verify_needs_fresh_step_up_in_the_database(owner):
    db_as(owner, "padmin2", "platform", step_up=False)
    with pytest.raises(psycopg.errors.RaiseException, match="step_up_required"):
        sqlfn(owner, "mb.adm_verify_doctor(%s)", GOPAL_DOC)


def test_tenant_admin_sees_only_own_doctors_platform_sees_all(login):
    ca = login("clinicadmin", T["clinic"], mfa=True)
    c1 = ca.get("/api/v2/admin/doctors").json()["items"]
    assert {d["display_name"] for d in c1} == {"Dr Farah (synthetic)"} and all(d["tenant_id"] == T["clinic"] for d in c1)
    allp = login("padmin1", mfa=True).get("/api/v2/admin/doctors", params={"status": "under_review"}).json()["items"]
    assert [d["id"] for d in allp] == [GOPAL_DOC] and allp[0]["checks_passed"] == 4 and allp[0]["checks_required"] == 6
    assert ca.get(f"/api/v2/admin/doctors/{GOPAL_DOC}/checks").status_code == 404


# ---------------------------------------------------------------- clinics, schedules, slots
def test_clinic_settings_validation_and_isolation(login, owner):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    good = {
        "name": "Synthetic Annexe",
        "city": "Warangal",
        "state_code": "TG",
        "opening_hours": {"1": ["09:00", "13:00"]},
        "default_fee_paise": 30000,
        "modes": ["video", "in_person"],
        "token_prefix": "W",
    }
    r = admin.post("/api/v2/admin/clinics", good)
    assert r.status_code == 201
    cid = r.json()["id"]
    for bad in (
        {"opening_hours": {"1": ["13:00", "09:00"]}},
        {"opening_hours": {"8": ["09:00", "10:00"]}},
        {"state_code": "Telangana"},
        {"timezone": "Europe/London"},
        {"modes": []},
        {"token_prefix": "A1"},
        {"front_desk_phone": "12345"},
    ):
        assert admin.c.put(f"/api/v2/admin/clinics/{cid}", json={**good, **bad}, headers=admin.h()).status_code in (409, 422), bad
    items = admin.get("/api/v2/admin/clinics").json()["items"]
    assert {c["name"] for c in items} == {"Synthetic City Clinic", "Synthetic Annexe"}
    other = login("orgadmin", T["orgclinic"], mfa=True)
    assert other.c.put(f"/api/v2/admin/clinics/{cid}", json=good, headers=other.h()).status_code == 404
    assert {c["name"] for c in other.get("/api/v2/admin/clinics").json()["items"]} == {"Synthetic Group Clinic"}
    assert login("frontdesk", T["clinic"], mfa=True).post("/api/v2/admin/clinics", good).status_code == 403


def test_schedules_overlap_generate_exceptions_and_unverified_doctors(login, owner):
    fd = login("frontdesk", T["clinic"], mfa=True)
    base = {"doctor_id": FARAH_C1, "clinic_id": CLINIC_C1, "weekday": 2, "start_local": "10:00", "end_local": "11:00", "slot_minutes": 20, "modes": ["video"], "fee_paise": 50000}
    r = fd.post("/api/v2/admin/schedules", base)
    assert r.status_code == 201
    sid = r.json()["id"]
    assert fd.post("/api/v2/admin/schedules", {**base, "start_local": "10:40", "end_local": "12:00"}).status_code == 409  # overlap
    assert fd.post("/api/v2/admin/schedules", {**base, "weekday": 4, "end_local": "09:00"}).status_code == 409
    assert fd.post("/api/v2/admin/schedules", {**base, "weekday": 4, "slot_minutes": 7}).status_code == 409
    assert fd.post("/api/v2/admin/schedules", {**base, "weekday": 4, "modes": ["in_person"], "clinic_id": None}).status_code == 409
    # two Tuesdays x three 20-minute slots, minus any that would overlap a seeded slot of Dr Farah
    expected = owner.execute(
        "SELECT count(*) FROM generate_series(1, 14) i CROSS JOIN (VALUES (600), (620), (640)) m(mins),"
        " LATERAL (SELECT ((now() AT TIME ZONE 'Asia/Kolkata')::date + i + make_interval(mins => m.mins)) AT TIME ZONE 'Asia/Kolkata' AS a) x"
        " WHERE extract(isodow FROM (now() AT TIME ZONE 'Asia/Kolkata')::date + i) = 2"
        " AND NOT EXISTS (SELECT 1 FROM mb.slots s WHERE s.doctor_id = %s AND s.starts_at < x.a + interval '20 minutes' AND x.a < s.ends_at)",
        (FARAH_C1,),
    ).fetchone()[0]
    assert expected >= 4
    gen = fd.post("/api/v2/admin/schedules/generate", {"weeks": 2, "schedule_id": sid}).json()
    assert gen["created"] == expected
    assert fd.post("/api/v2/admin/schedules/generate", {"weeks": 2, "schedule_id": sid}).json()["created"] == 0  # idempotent
    tuesdays = owner.execute("SELECT DISTINCT (starts_at AT TIME ZONE 'Asia/Kolkata')::date FROM mb.slots WHERE schedule_id = %s ORDER BY 1", (sid,)).fetchall()
    assert len(tuesdays) == 2 and all(d[0].isoweekday() == 2 for d in tuesdays)
    times = sorted({str(t[0]) for t in owner.execute("SELECT (starts_at AT TIME ZONE 'Asia/Kolkata')::time FROM mb.slots WHERE schedule_id = %s", (sid,))})
    assert set(times) <= {"10:00:00", "10:20:00", "10:40:00"} and len(times) >= 2
    # a day off is skipped by the next generation
    later = owner.execute(
        "SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date + 7 * 3 + ((2 - extract(isodow FROM (now() AT TIME ZONE 'Asia/Kolkata')::date)::int + 7) % 7)"
    ).fetchone()[0]
    assert fd.post("/api/v2/admin/schedules/exceptions", {"on_date": str(later), "reason": "Holiday (synthetic)", "doctor_id": FARAH_C1}).status_code == 201
    assert fd.post("/api/v2/admin/schedules/exceptions", {"on_date": str(later), "reason": "Holiday (synthetic)", "doctor_id": FARAH_C1}).status_code == 409
    assert fd.post("/api/v2/admin/schedules/generate", {"weeks": 4, "schedule_id": sid}).json()["created"] == 3  # weeks 3 and 4, minus the day off
    # Dr Gopal is under review: his schedule makes no slots
    org = login("orgadmin", T["orgclinic"], mfa=True)
    g = org.post("/api/v2/admin/schedules/generate", {"weeks": 1}).json()
    assert g["skipped_doctors"] == ["Dr Gopal (synthetic)"] and g["created"] == 0
    # block and reopen a slot; another tenant cannot touch it
    slot = owner.execute("SELECT id::text FROM mb.slots WHERE schedule_id = %s ORDER BY starts_at LIMIT 1", (sid,)).fetchone()[0]
    assert fd.post(f"/api/v2/admin/slots/{slot}/block", {"blocked": True}).status_code == 200
    assert fd.post(f"/api/v2/admin/slots/{slot}/block", {"blocked": True}).status_code == 409
    assert org.post(f"/api/v2/admin/slots/{slot}/block", {"blocked": False}).status_code == 409
    assert fd.post(f"/api/v2/admin/slots/{slot}/block", {"blocked": False}).status_code == 200
    assert login("billing.admin@example.test", T["clinic"], mfa=True).post("/api/v2/admin/schedules", base).status_code == 403


# ---------------------------------------------------------------- front desk
def asha_day(owner):
    return owner.execute(
        "SELECT (s.starts_at AT TIME ZONE 'Asia/Kolkata')::date FROM mb.appointments a JOIN mb.slots s ON s.id = a.slot_id WHERE a.id = %s", (APPT_ASHA,)
    ).fetchone()[0]


def test_queue_has_no_patient_data_and_check_in_gives_tokens(login, owner):
    fd = login("frontdesk", T["clinic"], mfa=True)
    q = fd.get("/api/v2/admin/queue", params={"day": str(asha_day(owner))}).json()
    row = next(i for i in q["items"] if i["id"] == APPT_ASHA)
    # M10 final (gap 2): cancel_reason is a fixed code of the clinic's cancel, never the patient's visit reason
    assert set(row) == {
        "id",
        "starts_at",
        "ends_at",
        "doctor_name",
        "mode",
        "kind",
        "status",
        "token",
        "checked_in_at",
        "can_check_in",
        "can_no_show",
        "can_cancel",
        "cancel_reason",
    }
    assert all(i["cancel_reason"] in (None, "doctor_unavailable", "clinic_closed", "patient_asked", "emergency", "other") for i in q["items"])
    assert (
        not any(pid in json.dumps(q) for pid in PATIENT_IDS)
        and "reason" not in json.dumps(q).lower().replace('"cancel_reason"', "")
        and "synthetic)" not in json.dumps(q).replace("Dr Farah (synthetic)", "")
    )
    r = fd.post(f"/api/v2/admin/appointments/{APPT_ASHA}/check-in")
    assert r.status_code == 200 and r.json()["token"] == "C-1"
    assert fd.post(f"/api/v2/admin/appointments/{APPT_ASHA}/check-in").status_code == 409
    assert owner.execute("SELECT status::text FROM mb.appointments WHERE id = %s", (APPT_ASHA,)).fetchone()[0] == "checked_in"
    # the patient sees the check-in in their access history (transparency)
    hist = login("asha").get(f"/api/v2/patients/{P['asha']}/access-history").json()["items"]
    assert any(h["action"] == "appointment.check_in" for h in hist)
    # no-show only after the start time
    assert fd.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "no_show"}).status_code == 409
    # another tenant's appointment is invisible
    assert fd.post(f"/api/v2/admin/appointments/{APPT_RAVI}/check-in").status_code == 404
    assert login("billing.admin@example.test", T["clinic"], mfa=True).get("/api/v2/admin/queue").status_code == 403


def test_clinic_cancellation_ends_the_doctors_appointment_access(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    assert farah.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 200
    admin = login("clinicadmin", T["clinic"], mfa=True)
    r = admin.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "cancelled_by_clinic"})
    assert r.status_code == 200 and r.json()["grants_ended"] == 1
    assert farah.get(f"/api/v2/patients/{P['asha']}/reports").status_code == 404
    assert admin.post(f"/api/v2/admin/appointments/{APPT_ASHA}/status", {"status": "checked_in"}).status_code == 409
    # M5: a future slot the clinic cancels is freed for rebooking (M4 kept it blocked)
    assert owner.execute("SELECT status::text FROM mb.slots WHERE id = '12000000-0000-0000-0000-000000000001'").fetchone()[0] == "open"


def test_concurrent_check_ins_get_distinct_tokens(db_url, owner):
    """Two front desk check-ins on one day never share a token (advisory lock + unique index)."""
    owner.execute("RESET ROLE")
    slot2 = str(uuid.uuid4())
    owner.execute(
        "INSERT INTO mb.slots (id, tenant_id, doctor_id, clinic_id, starts_at, ends_at, mode, status) SELECT %s, tenant_id, doctor_id, clinic_id, starts_at + interval '20 minutes', ends_at + interval '20 minutes', mode, 'booked' FROM mb.slots WHERE id = '12000000-0000-0000-0000-000000000001'",
        (slot2,),
    )
    appt2 = str(uuid.uuid4())
    owner.execute(
        "INSERT INTO mb.appointments (id, tenant_id, patient_id, doctor_id, slot_id, booked_by_user_id, kind, mode, status, consent_id, idempotency_key)"
        " SELECT %s, tenant_id, patient_id, doctor_id, %s, booked_by_user_id, 'first', mode, 'confirmed', consent_id, 'test-conc' FROM mb.appointments WHERE id = %s",
        (appt2, slot2, APPT_ASHA),
    )
    import threading

    out: list = []
    opts = {} if owner.execute("SELECT rolsuper FROM pg_roles WHERE rolname = session_user").fetchone()[0] else {"options": "-c role=mb_definer"}

    def go(appt):
        with psycopg.connect(db_url, **opts) as c:
            c.execute("SET ROLE mb_app")
            c.execute("SELECT set_config('app.user_id', %s, true), set_config('app.tenant_id', %s, true), set_config('app.aal', 'aal2', true)", (U["frontdesk"], T["clinic"]))
            out.append(c.execute("SELECT mb.adm_check_in(%s)", (appt,)).fetchone()[0]["token"])

    ts = [threading.Thread(target=go, args=(a,)) for a in (APPT_ASHA, appt2)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert sorted(out) == ["C-1", "C-2"]


# ---------------------------------------------------------------- plan, payments, refunds
def test_subscription_has_no_checkout_and_shows_placeholder_limits(login):
    r = login("clinicadmin", T["clinic"], mfa=True).get("/api/v2/admin/subscription").json()
    assert r["billing_active"] is False and r["checkout"] is None and r["plan_code"] == "clinic_std"
    feats = {f["key"]: f for f in r["features"]}
    assert feats["doctor_seats"]["limit"] == 20 and feats["scribe"]["enabled"] is True and r["usage"]["doctor_seats"] == 1
    e2 = login("orgadmin", T["orgclinic"], mfa=True).get("/api/v2/admin/subscription").json()
    assert e2["plan_code"] == "pilot_free" and {f["key"]: f["enabled"] for f in e2["features"]}["scribe"] is False


def test_payments_show_provider_references_only(login):
    items = login("billing.admin@example.test", T["clinic"], mfa=True).get("/api/v2/admin/billing/payments").json()["items"]
    assert [p["id"] for p in items] == [PAY_C1]
    p = items[0]
    assert p["provider_order_id"] == "order_mock_seed1" and p["test_mode"] is True and p["amount_paise"] == 50000
    blob = json.dumps(items)
    assert not any(pid in blob for pid in PATIENT_IDS) and U["meena"] not in blob and "payer" not in blob
    assert login("frontdesk", T["clinic"], mfa=True).get("/api/v2/admin/billing/payments").status_code == 403


def test_refund_step_up_idempotency_limits_and_roles(login, owner):
    b = login("billing.admin@example.test", T["clinic"], mfa=True)
    path = f"/api/v2/admin/payments/{PAY_C1}/refund"
    assert b.post(path, {"amount_paise": 10000, "reason": "Synthetic goodwill refund"}).status_code == 422  # no Idempotency-Key
    r = b.post(path, {"amount_paise": 10000, "reason": "Synthetic goodwill refund"}, headers={"Idempotency-Key": "refund-key-0001"})
    assert r.status_code == 200, r.text
    first = r.json()
    assert first["status"] == "processed" and first["provider_refund_id"].startswith("rfnd_mock_")
    again = b.post(path, {"amount_paise": 10000, "reason": "Synthetic goodwill refund"}, headers={"Idempotency-Key": "refund-key-0001"}).json()
    assert again["id"] == first["id"] and again.get("replay") is True
    assert b.post(path, {"amount_paise": 20000, "reason": "Different body"}, headers={"Idempotency-Key": "refund-key-0001"}).status_code == 409
    assert b.post(path, {"amount_paise": 40001, "reason": "Too much refund"}, headers={"Idempotency-Key": "refund-key-0002"}).status_code == 409
    assert owner.execute("SELECT status::text FROM mb.payments WHERE id = %s", (PAY_C1,)).fetchone()[0] == "partially_refunded"
    assert b.post(path, {"amount_paise": 40000, "reason": "Rest of the refund"}, headers={"Idempotency-Key": "refund-key-0003"}).json()["status"] == "processed"
    assert owner.execute("SELECT status::text FROM mb.payments WHERE id = %s", (PAY_C1,)).fetchone()[0] == "refunded"
    assert owner.execute("SELECT count(*) FROM mb.payment_refunds WHERE payment_id = %s", (PAY_C1,)).fetchone()[0] == 2
    # a clinic admin has no refund permission; another tenant's billing cannot see this payment
    adm = login("clinicadmin", T["clinic"], mfa=True)
    assert adm.post(path, {"amount_paise": 100, "reason": "Not allowed here"}, headers={"Idempotency-Key": "refund-key-0004"}).status_code == 403
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'payment.refund' AND outcome = 'success'").fetchone()[0] == 2


def test_refund_needs_step_up_in_the_database(owner):
    db_as(owner, "billing", "clinic", step_up=False)
    with pytest.raises(psycopg.errors.RaiseException, match="step_up_required"):
        sqlfn(owner, "mb.adm_refund_begin(%s, 100, 'refund-key-0009', 'Synthetic reason')", PAY_C1)


# ---------------------------------------------------------------- analytics and audit
def test_analytics_aggregates_only_with_small_cell_suppression(login):
    ca = login("clinicadmin", T["clinic"], mfa=True)
    r = ca.get("/api/v2/admin/analytics", params={"days": 30})
    assert r.status_code == 200
    a = r.json()
    assert a["appointments_by_status"] == {"confirmed": "<5"} and a["appointments_by_mode"] == {"video": "<5"}
    assert a["median_minutes_to_signed_note"] is None and "needs 5" in a["median_note"]
    blob = json.dumps(a)
    assert not any(pid in blob for pid in PATIENT_IDS) and "Asha" not in blob
    assert login("frontdesk", T["clinic"], mfa=True).get("/api/v2/admin/analytics").status_code == 403
    assert ca.get("/api/v2/admin/analytics", params={"days": 999}).status_code == 409


def test_analytics_shows_exact_counts_from_five(owner, login):
    owner.execute("RESET ROLE")
    for i in range(5):
        sid = str(uuid.uuid4())
        owner.execute(
            "INSERT INTO mb.slots (id, tenant_id, doctor_id, clinic_id, starts_at, ends_at, mode, status) VALUES (%s, %s, %s, %s, now() - interval '1 day' - %s * interval '1 hour', now() - interval '1 day' - %s * interval '1 hour' + interval '20 minutes', 'video', 'booked')",
            (sid, T["clinic"], FARAH_C1, CLINIC_C1, i, i),
        )
        owner.execute(
            "INSERT INTO mb.appointments (tenant_id, patient_id, doctor_id, slot_id, booked_by_user_id, kind, mode, status, consent_id, idempotency_key) VALUES (%s, %s, %s, %s, %s, 'first', 'video', 'completed', '30000000-0000-0000-0000-000000000003', %s)",
            (T["clinic"], P["asha"], FARAH_C1, sid, U["asha"], f"an-{i}"),
        )
    a = login("clinicadmin", T["clinic"], mfa=True).get("/api/v2/admin/analytics").json()
    assert a["appointments_by_status"] == {"completed": 5, "confirmed": "<5"} and a["appointments_by_mode"] == {"video": 6}


def test_audit_viewer_scoping_filters_export_and_self_audit(login, owner):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    admin.get("/api/v2/admin/members")
    login("kiran", T["solo"], mfa=True).get("/api/v2/workspaces/admin")
    rows = admin.get("/api/v2/admin/audit").json()["items"]
    assert rows and all(r["tenant_id"] == T["clinic"] or r["actor_user_id"] == U["clinicadmin"] for r in rows)
    assert not any(r["tenant_id"] == T["solo"] for r in rows)
    only = admin.get("/api/v2/admin/audit", params={"action": "workspace"}).json()["items"]
    assert all(r["action"].startswith("workspace.") for r in only)
    assert admin.get("/api/v2/admin/audit", params={"action": "DROP TABLE"}).status_code == 409
    assert admin.get("/api/v2/admin/audit", params={"actor": "not-a-uuid"}).status_code == 404
    aud = login("auditor", T["platform"], mfa=True)
    everyone = aud.get("/api/v2/admin/audit", params={"limit": 500}).json()["items"]
    assert any(r["tenant_id"] == T["solo"] for r in everyone)
    assert login("frontdesk", T["clinic"], mfa=True).get("/api/v2/admin/audit").status_code == 403
    # CSV export: header, rows, formulas neutralised
    owner.execute(
        "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id) VALUES (%s, %s, 'test.event', 'x', '=HYPERLINK(1)')", (T["clinic"], U["clinicadmin"])
    )
    r = admin.get("/api/v2/admin/audit/export")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/csv")
    data = list(csv.reader(io.StringIO(r.text)))
    assert data[0][0] == "id" and len(data) > 2
    assert any(row[8] == "'=HYPERLINK(1)" for row in data[1:])
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action IN ('audit.read','audit.export') AND actor_user_id = %s", (U["clinicadmin"],)).fetchone()[0] >= 4
    # chain verification: platform admin and auditor only
    assert aud.get("/api/v2/admin/audit/verify").json()["ok"] is True
    assert admin.get("/api/v2/admin/audit/verify").status_code == 403


# ---------------------------------------------------------------- break-glass oversight
def test_break_glass_review_by_second_admin_tells_the_patient(login, owner):
    a, b = login("padmin1", mfa=True), login("padmin2", mfa=True)
    bid = a.post("/api/v2/break-glass", {"patient_id": P["asha"], "reason": "Synthetic emergency drill for testing access"}).json()["id"]
    lst = a.get("/api/v2/admin/break-glass").json()["items"]
    assert lst[0]["id"] == bid and lst[0]["state"] == "awaiting_approval" and lst[0]["mine"] is True
    assert b.post(f"/api/v2/break-glass/{bid}/approve").status_code == 200
    assert a.get(f"/api/v2/patients/{P['asha']}/reports", headers={"X-MB-Break-Glass": bid}).status_code == 200
    assert b.post(f"/api/v2/admin/break-glass/{bid}/review").status_code == 409  # still active
    assert a.post(f"/api/v2/admin/break-glass/{bid}/end").status_code == 200
    assert a.get(f"/api/v2/patients/{P['asha']}/reports", headers={"X-MB-Break-Glass": bid}).status_code == 404  # ended
    assert a.post(f"/api/v2/admin/break-glass/{bid}/review").status_code == 409  # not the requester
    r = b.post(f"/api/v2/admin/break-glass/{bid}/review")
    assert r.status_code == 200 and r.json()["audited_events"] >= 1
    assert b.post(f"/api/v2/admin/break-glass/{bid}/review").status_code == 409
    hist = login("asha").get(f"/api/v2/patients/{P['asha']}/access-history").json()["items"]
    assert any(h["action"] == "break_glass.patient_notified" for h in hist)
    assert login("clinicadmin", T["clinic"], mfa=True).get("/api/v2/admin/break-glass").status_code == 403
    assert owner.execute("SELECT patient_notified_at IS NOT NULL FROM mb.break_glass_sessions WHERE id = %s", (bid,)).fetchone()[0] is True


# ---------------------------------------------------------------- flags
def test_flags_platform_step_up_tenant_scope_and_adapter_rules(login, owner):
    adm = login("clinicadmin", T["clinic"], mfa=True)
    view = adm.get("/api/v2/admin/flags").json()
    assert view["editable"] is False and {i["key"] for i in view["items"]} >= {"adapter.payment", "scribe.enabled"}
    assert adm.c.put("/api/v2/admin/flags/scribe.enabled", json={"value": True}, headers=adm.h()).status_code == 403
    p = login("padmin1", mfa=True)
    put = lambda key, body: p.c.put(f"/api/v2/admin/flags/{key}", json=body, headers=p.h())  # noqa: E731
    assert put("scribe.enabled", {"value": True, "tenant_id": T["clinic"]}).status_code == 200
    eff = {i["key"]: i["effective"] for i in adm.get("/api/v2/admin/flags").json()["items"]}
    other = {i["key"]: i["effective"] for i in login("orgadmin", T["orgclinic"], mfa=True).get("/api/v2/admin/flags").json()["items"]}
    assert eff["scribe.enabled"] is True and other["scribe.enabled"] is False  # L3
    assert put("adapter.payment", {"value": "razorpay_live"}).status_code == 409  # live only in prod
    assert put("adapter.payment", {"value": "stripe"}).status_code == 409  # unknown name
    assert put("adapter.payment", {"value": True}).status_code == 409
    assert put("scribe.enabled", {"value": "yes"}).status_code == 409
    assert put("demo.role_switcher", {"value": True}).status_code == 409  # demo only
    assert put("no.such.flag", {"value": True}).status_code == 404
    assert put("adapter.payment", {"value": "razorpay_test"}).status_code == 200
    d = p.c.delete("/api/v2/admin/flags/adapter.payment", headers=p.h())
    assert d.status_code == 200
    rows = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'flag.set' AND outcome = 'success' ORDER BY id").fetchall()
    assert [r[0]["to"] for r in rows] == [True, "razorpay_test"]  # L4: every change audited


def test_m17_uat09_email_sending_is_a_read_only_status_not_the_obsolete_flag(login):
    """M17 UAT-09: adapter.email (migration 0001, read by no code) is not listed and cannot be set or cleared;
    the list carries the real sender status (SAAS_EMAIL_SENDER on or off, the sender domain only, no key)."""
    from medbridge.saas.admin import email_sending_status

    p = login("padmin1", mfa=True)
    view = p.get("/api/v2/admin/flags").json()
    assert "adapter.email" not in {i["key"] for i in view["items"]} and "adapter.payment" in {i["key"] for i in view["items"]}
    st = view["email_sending"]
    assert set(st) == {"sender", "on", "domain"} and st["sender"] in ("none", "resend", "capture")
    assert not any("key" in k.lower() or "re_" in str(v) for k, v in st.items())
    assert p.c.put("/api/v2/admin/flags/adapter.email", json={"value": "resend"}, headers=p.h()).status_code == 404
    assert p.c.delete("/api/v2/admin/flags/adapter.email", headers=p.h()).status_code == 404
    assert email_sending_status("resend", "MedBridge <no-reply@mail.example.com>") == {"sender": "resend", "on": True, "domain": "mail.example.com"}
    assert email_sending_status("none", "") == {"sender": "none", "on": False, "domain": None}
    assert email_sending_status("capture", "MedBridge <no-reply@example.test>")["on"] is False


def test_flag_value_rules_hold_in_the_database_for_every_role(owner):
    owner.execute("RESET ROLE")
    with pytest.raises(psycopg.errors.RaiseException, match="live adapter"):
        owner.execute("""INSERT INTO mb.flag_overrides (flag_key, environment, value) VALUES ('adapter.esign', 'demo', '"esign_live"')""")
    with pytest.raises(psycopg.errors.RaiseException, match="mock adapters"):
        owner.execute("""INSERT INTO mb.flag_overrides (flag_key, environment, value) VALUES ('adapter.payment', 'demo', '"razorpay_test"')""")
    owner.execute("""INSERT INTO mb.flag_overrides (flag_key, environment, value) VALUES ('adapter.payment', 'prod', '"razorpay_live"')""")


# ---------------------------------------------------------------- tenants and entitlements
def test_platform_admin_creates_and_suspends_tenants(login, owner):
    p = login("padmin1", mfa=True)
    r = p.post("/api/v2/admin/tenants", {"kind": "clinic", "name": "Synthetic New Clinic", "slug": "synthetic-new", "parent_id": T["org"]})
    assert r.status_code == 201 and r.json()["plan"] == "pilot_free"
    tid = r.json()["id"]
    assert owner.execute("SELECT is_synthetic, parent_tenant_id::text FROM mb.tenants WHERE id = %s", (tid,)).fetchone() == (True, T["org"])
    assert p.post("/api/v2/admin/tenants", {"kind": "clinic", "name": "Duplicate", "slug": "synthetic-new"}).status_code == 409
    assert p.post("/api/v2/admin/tenants", {"kind": "platform", "name": "Nope", "slug": "nope-x"}).status_code == 422
    assert any(t["id"] == tid for t in p.get("/api/v2/admin/tenants").json()["items"])
    assert login("clinicadmin", T["clinic"], mfa=True).get("/api/v2/admin/tenants").status_code == 403
    # suspending the City Clinic closes it to its members at both walls
    fd = login("frontdesk", T["clinic"], mfa=True)
    assert p.post(f"/api/v2/admin/tenants/{T['clinic']}/status", {"status": "suspended"}).status_code == 200
    r = fd.get("/api/v2/admin/queue")
    assert r.status_code == 403 and r.json()["error"] == "tenant_suspended"
    as_user(owner, U["frontdesk"], T["clinic"], "aal2")
    assert owner.execute("SELECT mb.has_role('front_desk')").fetchone()[0] is False
    owner.execute("RESET ROLE")
    assert p.post(f"/api/v2/admin/tenants/{T['platform']}/status", {"status": "suspended"}).status_code == 404
    assert p.post(f"/api/v2/admin/tenants/{T['clinic']}/status", {"status": "active"}).status_code == 200
    assert fd.get("/api/v2/admin/queue").status_code == 200


def test_l1_scribe_not_in_plan_returns_entitlement_missing(login, owner):
    owner.execute(
        "INSERT INTO mb.access_grants (tenant_id, patient_id, grantee_user_id, grantee_role, source, consent_id, scopes, valid_from, valid_until, status)"
        " VALUES (%s, %s, %s, 'doctor', 'referral', '30000000-0000-0000-0000-000000000003', '{demographics,notes}', now() - interval '1 hour', now() + interval '1 day', 'active')",
        (T["orgclinic"], P["asha"], U["farah"]),
    )
    farah = login("farah", T["orgclinic"], mfa=True)
    r = farah.post("/api/v2/encounters", {"patient_id": P["asha"], "mode": "video"})
    assert r.status_code == 201, r.text
    eid = r.json()["id"]
    assert farah.post(f"/api/v2/encounters/{eid}/recording-consent", {"language": "en", "patient_said_yes": True}).status_code == 201
    r = farah.post(f"/api/v2/encounters/{eid}/transcript", {"script_id": "fever-en"})
    assert r.status_code == 403 and r.json()["error"] == "entitlement_missing" and "plan" in r.json()["message"]
    assert owner.execute("SELECT count(*) FROM mb.scribe_transcripts WHERE encounter_id = %s", (eid,)).fetchone()[0] == 0


def test_overview_counts_without_patient_data(login):
    o = login("clinicadmin", T["clinic"], mfa=True).get("/api/v2/admin/overview").json()
    assert o["tenant"]["name"] == "Synthetic City Clinic" and o["platform"] is False and o["open_invites"] == 1 and o["doctors"] == {"verified": 1}
    assert not any(pid in json.dumps(o) for pid in PATIENT_IDS)
    po = login("padmin1", mfa=True).get("/api/v2/admin/overview").json()
    assert po["platform"] is True and po["tenants"] == 4 and po["doctors"]["under_review"] == 1
