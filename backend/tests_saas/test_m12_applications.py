"""M12 UI/UX release: "Work with Us" (doctor) and "Partner with Us" (clinic) applications (applications.py,
migration 0052). Flags off by default (routes 404); a stored application is always pending and gives no account,
membership or role; only a platform admin with a two-step session reads or decides one, with a fresh
authenticator code; approval is never automatic and Google sign-in alone never gives a staff role. RLS forced on
the new table, rate limits on the public routes, CSRF (JSON only, no foreign Origin), duplicates stored once,
nothing about the applicant in the logs. Synthetic @example.test data only."""

from __future__ import annotations

import logging

import psycopg
import pytest

from .conftest import EMAIL, Session, T, U, as_user
from .m10_support import FLAGS_ON, GOOD_PW, FakeIssuer, Tokens, captured, google_signin, m10, register, stale  # noqa: F401

ON = {**FLAGS_ON, "SAAS_FLAG_DOCTOR_APPLICATIONS": "on", "SAAS_FLAG_CLINIC_APPLICATIONS": "on"}
STAFF = {"doctor", "tenant_admin", "platform_admin", "platform_support", "auditor", "front_desk", "doctor_assistant", "billing_admin"}


def doctor(email: str = "dr.applicant@example.test", **over) -> dict:
    return {
        "full_name": "Dr Applicanta Synthetica",
        "email": email,
        "mobile": "+91 90000 00001",
        "qualification": "MBBS, MD (synthetic)",
        "specialization": "General medicine",
        "council": "Synthetic Medical Council",
        "registration_number": "SYN-REG-0001",
        "years_experience": 7,
        "practice_name": "Synthetic Care Clinic",
        "city": "Hyderabad",
        "country": "India",
        "consultation_type": "both",
        "accept_terms": True,
        **over,
    }


def clinic(email: str = "clinic.applicant@example.test", **over) -> dict:
    return {
        "clinic_name": "Synthetic Partner Clinic",
        "contact_person": "Partnera Synthetica",
        "email": email,
        "mobile": "+91 90000 00002",
        "address": "1 Example Road",
        "city": "Vijayawada",
        "country": "India",
        "doctors_count": 4,
        "message": "We would like to know more.",
        "accept_terms": True,
        **over,
    }


def admin(c) -> Session:
    return Session(c, "padmin1", T["platform"]).mfa()


def test_flags_off_by_default_no_routes_and_options_say_so(m10):  # noqa: F811
    c = m10(**FLAGS_ON)
    assert c.get("/api/v2/auth/options").json()["applications"] == {"doctor": False, "clinic": False}
    assert c.post("/api/v2/applications/doctor", json=doctor()).status_code == 404
    assert c.post("/api/v2/applications/clinic", json=clinic()).status_code == 404
    s = admin(c)
    assert s.get("/api/v2/admin/applications").status_code == 404
    on = m10(**ON)
    assert on.get("/api/v2/auth/options").json()["applications"] == {"doctor": True, "clinic": True}


def test_doctor_and_clinic_applications_are_stored_pending_once_and_give_no_account(m10, owner, caplog):  # noqa: F811
    c = m10(**ON)
    with caplog.at_level(logging.DEBUG):
        r = c.post("/api/v2/applications/doctor", json=doctor())
        assert r.status_code == 202, r.text
        again = c.post("/api/v2/applications/doctor", json=doctor(full_name="Someone Else"))
        assert again.status_code == 202 and again.json() == r.json()  # same answer, nothing new stored
        k = c.post("/api/v2/applications/clinic", json=clinic())
        assert k.status_code == 202, k.text
    rows = owner.execute("SELECT kind, email, status, reviewed_by, details->>'full_name' FROM mb.onboarding_applications ORDER BY kind").fetchall()
    assert rows == [("clinic", "clinic.applicant@example.test", "pending", None, None), ("doctor", "dr.applicant@example.test", "pending", None, "Dr Applicanta Synthetica")]
    # no account, no membership for either address
    assert owner.execute("SELECT count(*) FROM mb.users WHERE email IN ('dr.applicant@example.test', 'clinic.applicant@example.test')").fetchone()[0] == 0
    # the audit rows keep the kind only; nothing about the applicant reaches the logs
    audit = owner.execute("SELECT action, details::text FROM mb.audit_log WHERE action LIKE 'application.%' ORDER BY id").fetchall()
    assert [a for a, _ in audit] == ["application.doctor.submit", "application.doctor.submit", "application.clinic.submit"]
    for _, d in audit:
        assert "example.test" not in d and "Synthetica" not in d and "SYN-REG" not in d
    for rec in caplog.records:
        msg = rec.getMessage()
        assert "applicant@example.test" not in msg and "Synthetica" not in msg and "90000" not in msg and "SYN-REG" not in msg


@pytest.mark.parametrize(
    "over,code",
    [
        ({"email": "real.person@gmail.com"}, "synthetic_only"),
        ({"email": "not-an-email"}, "invalid_email"),
        ({"accept_terms": False}, "terms_required"),
        ({"mobile": "call me"}, "invalid_mobile"),
        ({"full_name": "<script>x</script>"}, "field_invalid"),
        ({"registration_number": "   "}, "field_required"),
    ],
)
def test_doctor_form_checks_its_fields(m10, owner, over, code):  # noqa: F811
    c = m10(**ON)
    r = c.post("/api/v2/applications/doctor", json=doctor(**over))
    assert (r.status_code, r.json()["error"]) == (422, code), r.text
    assert owner.execute("SELECT count(*) FROM mb.onboarding_applications").fetchone()[0] == 0


def test_doctor_form_refuses_a_bad_consultation_type_and_years(m10):  # noqa: F811
    c = m10(**ON)
    assert c.post("/api/v2/applications/doctor", json=doctor(consultation_type="home")).status_code == 422
    assert c.post("/api/v2/applications/doctor", json=doctor(years_experience=-1)).status_code == 422
    assert c.post("/api/v2/applications/clinic", json=clinic(doctors_count=0)).status_code == 422


def test_csrf_only_a_json_body_and_never_a_foreign_origin(m10, owner):  # noqa: F811
    c = m10(**ON)
    form = c.post("/api/v2/applications/doctor", content="full_name=x", headers={"Content-Type": "application/x-www-form-urlencoded"})
    assert form.status_code in (415, 422)
    plain = c.post("/api/v2/applications/clinic", content='{"a":1}', headers={"Content-Type": "text/plain"})
    assert plain.status_code in (415, 422)
    foreign = c.post("/api/v2/applications/doctor", json=doctor(), headers={"Origin": "https://evil.example.test"})
    assert foreign.status_code == 403
    assert owner.execute("SELECT count(*) FROM mb.onboarding_applications").fetchone()[0] == 0


def test_public_routes_are_rate_limited_per_ip(m10, owner):  # noqa: F811
    c = m10(**ON)
    codes = [c.post("/api/v2/applications/doctor", json=doctor(f"rate{i}@example.test")).status_code for i in range(6)]
    assert codes == [202] * 5 + [429]
    assert owner.execute("SELECT count(*) FROM mb.onboarding_applications").fetchone()[0] == 5


def test_only_a_platform_admin_with_two_step_reads_and_decides(m10, owner):  # noqa: F811
    c = m10(**ON)
    assert c.post("/api/v2/applications/doctor", json=doctor()).status_code == 202
    assert c.post("/api/v2/applications/clinic", json=clinic()).status_code == 202
    # signed out, a patient, a doctor, a clinic admin: no
    assert c.get("/api/v2/admin/applications").status_code == 401
    assert Session(c, "asha").get("/api/v2/admin/applications").status_code == 403
    assert Session(c, "kiran", T["clinic"]).mfa().get("/api/v2/admin/applications").status_code == 403
    assert Session(c, "clinicadmin", T["clinic"]).mfa().get("/api/v2/admin/applications").status_code == 403
    # a platform admin before the authenticator step: no
    assert Session(c, "padmin1", T["platform"]).get("/api/v2/admin/applications").status_code == 403
    s = admin(c)
    items = {i["kind"]: i for i in s.get("/api/v2/admin/applications").json()["items"]}
    assert {(k, i["email"], i["status"]) for k, i in items.items()} == {("doctor", "dr.applicant@example.test", "pending"), ("clinic", "clinic.applicant@example.test", "pending")}
    # the platform admin's decisions on clinic applications: a rejection gives nothing and is final
    rj = s.post(f"/api/v2/admin/applications/{items['clinic']['id']}/decision", {"decision": "reject", "note": "Not a clinic (synthetic)"})
    assert rj.status_code == 200 and rj.json()["status"] == "rejected", rj.text
    assert s.post(f"/api/v2/admin/applications/{items['clinic']['id']}/decision", {"decision": "approve"}).status_code == 409
    assert owner.execute("SELECT count(*) FROM mb.member_invitations WHERE email = 'clinic.applicant@example.test'").fetchone()[0] == 0
    assert s.post("/api/v2/admin/applications/not-a-uuid/decision", {"decision": "reject"}).status_code == 404


def test_approved_doctor_without_an_account_gets_in_by_itself_under_review_and_behind_the_authenticator(m10, owner):  # noqa: F811
    c = m10(**ON)
    email = "dr.new@example.test"
    assert c.post("/api/v2/applications/doctor", json=doctor(email)).status_code == 202
    s = admin(c)
    aid = s.get("/api/v2/admin/applications").json()["items"][0]["id"]
    r = s.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve", "note": "Registration checked (synthetic)"})
    assert r.status_code == 200, r.text
    d = r.json()
    assert (d["status"], d["role"], d["membership"], d["invitation"], d["next"]) == ("approved", "doctor", False, True, "invitation_created_email_sent")
    tid = d["tenant_id"]
    assert owner.execute("SELECT kind::text, is_synthetic FROM mb.tenants WHERE id = %s", (tid,)).fetchone() == ("independent_doctor", True)
    assert owner.execute("SELECT status, reviewed_by::text, granted_role FROM mb.onboarding_applications WHERE id = %s", (aid,)).fetchone() == ("approved", U["padmin1"], "doctor")
    assert s.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "reject"}).status_code == 409
    # the applicant follows the emailed staff link: creates the account (email code), accepts, and waits for the
    # two-reviewer verification (0053: approval alone never verifies a doctor)
    mail = captured(c, email)
    assert mail["template"] == "application_approved" and "/admin.html#/create?t=" in mail["params"]["link"]
    token = mail["params"]["link"].split("t=", 1)[1]
    start = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW, "invite": token})
    assert start.status_code == 202, start.text
    v = c.post("/api/v2/auth/register/verify", json={"flow_id": start.json()["flow_id"], "code": captured(c, email)["params"]["code"]})
    assert v.status_code == 201, v.text
    t = Tokens(c, v, email)
    items = t.get("/api/v2/me/invitations").json()["items"]
    assert [(i["role"], i["tenant_id"]) for i in items] == [("doctor", tid)]
    assert t.post(f"/api/v2/me/invitations/{items[0]['id']}/accept").status_code == 200
    uid = owner.execute("SELECT id::text FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    assert owner.execute("SELECT role_code FROM mb.memberships WHERE user_id = %s", (uid,)).fetchall() == [("doctor",)]
    assert owner.execute("SELECT status::text, council, registration_number FROM mb.doctors WHERE user_id = %s", (uid,)).fetchone() == (
        "under_review",
        "Synthetic Medical Council",
        "SYN-REG-0001",
    )
    # the next sign-in must set up the authenticator before anything clinical
    login = c.post("/api/v2/auth/password/login", json={"email": email, "password": GOOD_PW})
    assert login.status_code == 200, login.text
    nxt = Tokens(c, login, email)
    assert nxt.data["mfa"] == "enrol_required"
    blocked = nxt.get("/api/v2/admin/overview", tenant=tid)
    assert blocked.status_code == 403 and blocked.json()["error"] == "mfa_required", blocked.text


def test_approved_clinic_for_an_existing_account_gets_the_clinic_admin_role_at_once(m10, owner):  # noqa: F811
    c = m10(**ON)
    email = "clinic.owner@example.test"
    register(c, email)  # a person who already made their own (patient) account
    assert c.post("/api/v2/applications/clinic", json=clinic(email)).status_code == 202
    s = admin(c)
    aid = s.get("/api/v2/admin/applications").json()["items"][0]["id"]
    # M15 (0056): a clinic needs two different platform admins; the first approval gives nothing yet
    first = s.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"}).json()
    assert (first["status"], first["first_approval"], first["next"]) == ("pending", True, "second_admin_needed")
    s2 = Session(c, "padmin2", T["platform"]).mfa()
    d = s2.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"}).json()
    assert (d["role"], d["membership"], d["invitation"], d["existing_account"], d["next"]) == ("tenant_admin", True, False, True, "membership_active_email_sent")
    assert captured(c, email)["template"] == "application_approved_existing"
    uid = owner.execute("SELECT id::text FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    rows = owner.execute("SELECT role_code, tenant_id::text FROM mb.memberships WHERE user_id = %s AND status = 'active' ORDER BY role_code", (uid,)).fetchall()
    assert ("tenant_admin", d["tenant_id"]) in rows and not [r for r in rows if r[0] in ("platform_admin", "doctor")]
    assert owner.execute("SELECT kind::text, name FROM mb.tenants WHERE id = %s", (d["tenant_id"],)).fetchone() == ("clinic", "Synthetic Partner Clinic")


def test_a_second_doctor_with_the_same_registration_number_is_not_approved(m10, owner):  # noqa: F811
    c = m10(**ON)
    assert c.post("/api/v2/applications/doctor", json=doctor("one@example.test")).status_code == 202
    assert c.post("/api/v2/applications/doctor", json=doctor("two@example.test")).status_code == 202
    s = admin(c)
    by = {i["email"]: i["id"] for i in s.get("/api/v2/admin/applications").json()["items"]}
    assert s.post(f"/api/v2/admin/applications/{by['one@example.test']}/decision", {"decision": "approve"}).status_code == 200
    # the first doctor's row exists only after they accept; simulate an existing doctor with that number
    owner.execute("UPDATE mb.doctors SET council = 'Synthetic Medical Council', registration_number = 'SYN-REG-0001' WHERE user_id = %s", (U["kiran"],))
    r = s.post(f"/api/v2/admin/applications/{by['two@example.test']}/decision", {"decision": "approve"})
    assert r.status_code == 422 and "registration number" in r.json()["message"], r.text
    assert owner.execute("SELECT status FROM mb.onboarding_applications WHERE email = 'two@example.test'").fetchone()[0] == "pending"


def test_a_decision_needs_a_fresh_authenticator_code(m10, owner):  # noqa: F811
    c = m10(**ON)
    assert c.post("/api/v2/applications/clinic", json=clinic()).status_code == 202
    s = admin(c)
    aid = s.get("/api/v2/admin/applications").json()["items"][0]["id"]
    stale(owner, EMAIL["padmin1"])  # the authenticator step is older than the step-up window
    for decision in ("reject", "approve"):
        r = s.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": decision})
        assert r.status_code == 403 and "step_up_required" in r.text, decision
    assert owner.execute("SELECT status FROM mb.onboarding_applications WHERE id = %s", (aid,)).fetchone()[0] == "pending"


def test_google_sign_in_alone_never_gives_a_staff_role_even_after_approval(m10, owner):  # noqa: F811
    c = m10(**ON)
    issuer = FakeIssuer()
    c.app_ref.state.google_verifier.transport = issuer.transport()
    assert c.post("/api/v2/applications/doctor", json=doctor("g.doctor@example.test")).status_code == 202
    s = admin(c)
    aid = s.get("/api/v2/admin/applications").json()["items"][0]["id"]
    assert s.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"}).status_code == 200
    r = google_signin(c, issuer, sub="m12-555", email="g.doctor@example.test", roles=["doctor", "platform_admin"])
    Tokens(c, r)
    uid = owner.execute("SELECT user_id::text FROM mb_auth.google_identities WHERE sub = 'm12-555'").fetchone()[0]
    roles = set(owner.execute("SELECT coalesce(array_agg(role_code), '{}') FROM mb.memberships WHERE user_id = %s", (uid,)).fetchone()[0])
    assert not roles & STAFF, roles


# ---------------------------------------------------------------- database rules (RLS forced, trigger)
def _seed(owner) -> str:
    owner.execute("INSERT INTO mb.onboarding_applications (id, kind, email, details) VALUES (gen_random_uuid(), 'doctor', 'rls@example.test', '{}'::jsonb)")
    return owner.execute("SELECT id::text FROM mb.onboarding_applications WHERE email = 'rls@example.test'").fetchone()[0]


def test_rls_is_forced_and_only_platform_admins_with_aal2_read(owner):
    r = owner.execute("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'mb.onboarding_applications'::regclass").fetchone()
    assert r == (True, True)
    _seed(owner)
    for who, tenant, aal in [("asha", T["platform"], "aal2"), ("kiran", T["clinic"], "aal2"), ("clinicadmin", T["clinic"], "aal2"), ("padmin1", T["platform"], "aal1")]:
        as_user(owner, U[who], tenant, aal)
        assert owner.execute("SELECT count(*) FROM mb.onboarding_applications").fetchone()[0] == 0, who
        assert owner.execute("UPDATE mb.onboarding_applications SET status = 'approved', reviewed_by = ctx_user(), reviewed_at = now()").rowcount == 0, who
    as_user(owner, U["padmin1"], T["platform"], "aal2")
    assert owner.execute("SELECT count(*) FROM mb.onboarding_applications").fetchone()[0] == 1
    owner.execute("RESET ROLE")


def test_api_role_cannot_insert_or_delete_and_auth_role_cannot_read_or_self_approve(owner):
    aid = _seed(owner)
    as_user(owner, U["padmin1"], T["platform"], "aal2")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("INSERT INTO mb.onboarding_applications (id, kind, email, details) VALUES (gen_random_uuid(), 'doctor', 'x@example.test', '{}')")
    owner.execute("RESET ROLE")
    as_user(owner, U["padmin1"], T["platform"], "aal2")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("DELETE FROM mb.onboarding_applications WHERE id = %s", (aid,))
    owner.execute("RESET ROLE")
    owner.execute("SET ROLE mb_auth")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("SELECT * FROM mb.onboarding_applications")
    owner.execute("RESET ROLE")
    owner.execute("SET ROLE mb_auth")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute(
            "INSERT INTO mb.onboarding_applications (id, kind, email, details, status, reviewed_by, reviewed_at) VALUES (gen_random_uuid(), 'doctor', 'self@example.test', '{}', 'approved', %s, now())",
            (U["padmin1"],),
        )
    owner.execute("RESET ROLE")


def test_a_decision_records_who_and_is_final_and_the_applicant_words_never_change(owner):
    aid = _seed(owner)
    as_user(owner, U["padmin1"], T["platform"], "aal2")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):  # someone else's name as the reviewer: refused
        owner.execute("UPDATE mb.onboarding_applications SET status = 'approved', reviewed_by = %s, reviewed_at = now() WHERE id = %s", (U["padmin2"], aid))
    owner.execute("RESET ROLE")
    as_user(owner, U["padmin1"], T["platform"], "aal2")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):  # the applicant's own words are not editable (no column grant)
        owner.execute("UPDATE mb.onboarding_applications SET email = 'changed@example.test' WHERE id = %s", (aid,))
    owner.execute("RESET ROLE")
    as_user(owner, U["padmin1"], T["platform"], "aal2")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):  # approval only through application_approve()
        owner.execute("UPDATE mb.onboarding_applications SET status = 'approved', reviewed_by = ctx_user(), reviewed_at = now() WHERE id = %s", (aid,))
    owner.execute("RESET ROLE")
    as_user(owner, U["padmin1"], T["platform"], "aal1")
    owner.execute("SELECT set_config('app.step_up', 'on', false)")
    with pytest.raises(psycopg.errors.RaiseException):  # application_approve() needs aal2
        owner.execute("SELECT mb.application_approve(%s, NULL, true)", (aid,))
    owner.execute("RESET ROLE")
    as_user(owner, U["padmin1"], T["platform"], "aal2")
    owner.execute("SELECT set_config('app.step_up', 'off', false)")
    with pytest.raises(psycopg.errors.RaiseException):  # and a fresh authenticator code
        owner.execute("SELECT mb.application_approve(%s, NULL, true)", (aid,))
    owner.execute("RESET ROLE")
    as_user(owner, U["clinicadmin"], T["platform"], "aal2")
    owner.execute("SELECT set_config('app.step_up', 'on', false)")
    with pytest.raises(psycopg.errors.RaiseException):  # never anyone but a platform admin
        owner.execute("SELECT mb.application_approve(%s, NULL, true)", (aid,))
    owner.execute("RESET ROLE")
    as_user(owner, U["padmin1"], T["platform"], "aal2")
    assert owner.execute("UPDATE mb.onboarding_applications SET status = 'rejected', reviewed_by = ctx_user(), reviewed_at = now() WHERE id = %s", (aid,)).rowcount == 1
    # decided rows are out of reach of the update policy (pending only), and the trigger refuses even the owner
    assert owner.execute("UPDATE mb.onboarding_applications SET status = 'rejected', reviewed_by = ctx_user(), reviewed_at = now() WHERE id = %s", (aid,)).rowcount == 0
    owner.execute("RESET ROLE")
    with pytest.raises(psycopg.errors.RaiseException):
        owner.execute("UPDATE mb.onboarding_applications SET status = 'rejected' WHERE id = %s", (aid,))
