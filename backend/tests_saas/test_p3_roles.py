"""P3 (consolidated assessment 2026-12-28, section 6): one identity, one email, one login, several workspaces.

* an existing patient applies as a doctor and as a clinic with the same account (no second account); approval adds
  the doctor membership to that account; a rejected application and a paused doctor role leave the patient role
  working; /me lists the paused role by name only; no route takes a role from the browser;
* a person with roles in two tenants reaches each tenant only through that tenant's own membership;
* "Add yourself as a doctor of this clinic" (decision 8, recommended option): only the clinic's tenant_admin, in
  that clinic, with the authenticator level and a fresh identity check; one transaction (a refusal leaves nothing);
  the doctor row starts under review for the two-platform-admin verification and shares no patient before it.
Synthetic @example.test data only."""

from __future__ import annotations

from .conftest import EMAIL, P, Session, T, U
from .m10_support import m10  # noqa: F401
from .test_m13_professional_onboarding import CLINIC, DOCTOR, ON

SELF = "/api/v2/admin/members/self-doctor"


def put(s: Session, kind: str, details: dict):
    return s.c.put(f"/api/v2/onboarding/{kind}", json={"details": details}, headers=s.h())


def roles(me: dict) -> list[str]:
    return sorted(m["role"] for m in me["memberships"])


def test_one_account_applies_as_doctor_and_clinic_and_keeps_the_patient_role(m10, owner):  # noqa: F811
    c = m10(**ON)
    asha = Session(c, "asha")
    before = owner.execute("SELECT count(*) FROM mb.users").fetchone()[0]
    # a role in the browser's details is not a field: it is dropped, never a role
    assert put(asha, "doctor", {**DOCTOR, "registration_number": "SYN-P3-0001", "role": "platform_admin"}).status_code == 200
    assert asha.post("/api/v2/onboarding/doctor/submit", {"accept_terms": True}).status_code == 201
    assert put(asha, "clinic", {**CLINIC, "clinic_name": "Synthetic P3 Clinic"}).status_code == 200
    assert asha.post("/api/v2/onboarding/clinic/submit", {"accept_terms": True}).status_code == 201
    # one account, one address: no second user row; the pending applications change no membership
    assert owner.execute("SELECT count(*) FROM mb.users").fetchone()[0] == before
    assert owner.execute("SELECT count(*) FROM mb.users WHERE email = %s", (EMAIL["asha"],)).fetchone()[0] == 1
    me = asha.get("/api/v2/me").json()
    assert roles(me) == ["patient"] and me["suspended_roles"] == [], me
    det = owner.execute("SELECT details FROM mb.onboarding_applications WHERE email = %s AND kind = 'doctor'", (EMAIL["asha"],)).fetchone()[0]
    assert "role" not in det
    apps = {a["kind"]: a["status"] for a in asha.get("/api/v2/onboarding").json()["applications"]}
    assert apps == {"doctor": "pending", "clinic": "pending"}
    # the platform admin approves the doctor and rejects the clinic
    admin = Session(c, "padmin1", T["platform"]).mfa()
    items = {i["kind"]: i["id"] for i in admin.get("/api/v2/admin/applications").json()["items"] if i["email"] == EMAIL["asha"]}
    d = admin.post(f"/api/v2/admin/applications/{items['doctor']}/decision", {"decision": "approve"})
    assert d.status_code == 200 and d.json()["membership"] is True and d.json()["existing_account"] is True, d.text
    rj = admin.post(f"/api/v2/admin/applications/{items['clinic']}/decision", {"decision": "reject", "note": "Synthetic P3 check"})
    assert rj.status_code == 200, rj.text
    tid = d.json()["tenant_id"]
    me = asha.get("/api/v2/me").json()
    assert roles(me) == ["doctor", "patient"] and {"patient", "doctor"} <= set(me["workspaces"]), me
    assert "admin" not in me["workspaces"] and not any(m["role"] in ("tenant_admin", "platform_admin") for m in me["memberships"])
    apps = {a["kind"]: (a["status"], a["doctor_status"]) for a in asha.get("/api/v2/onboarding").json()["applications"]}
    assert apps == {"doctor": ("approved", "under_review"), "clinic": ("rejected", None)}, apps
    # the doctor is still under review: two different platform admins verify; nothing is verified by the approval
    assert owner.execute("SELECT status::text, verified_at FROM mb.doctors WHERE user_id = %s AND tenant_id = %s", (U["asha"], tid)).fetchone() == ("under_review", None)
    # the patient workspace keeps working in its own tenant
    assert asha.get("/api/v2/workspaces/patient", tenant=T["platform"]).status_code in (200, 403)
    # a person with roles in two tenants: no admin data of another clinic, no doctor data of a clinic not theirs
    for path, tenant in (("/api/v2/admin/overview", T["clinic"]), ("/api/v2/admin/members", tid), ("/api/v2/workspaces/doctor", T["clinic"])):
        r = asha.get(path, tenant=tenant)
        assert r.status_code == 403, (path, tenant, r.status_code, r.text)
    # the clinic owns the pause: the doctor role is paused, the patient role is not
    owner.execute("UPDATE mb.memberships SET status = 'suspended' WHERE tenant_id = %s AND user_id = %s AND role_code = 'doctor'", (tid, U["asha"]))
    me = asha.get("/api/v2/me").json()
    assert roles(me) == ["patient"] and "doctor" not in me["workspaces"], me
    assert [r["role"] for r in me["suspended_roles"]] == ["doctor"] and set(me["suspended_roles"][0]) == {"tenant_name", "role"}
    assert asha.get("/api/v2/workspaces/doctor", tenant=tid).status_code == 403
    p = asha.get("/api/v2/workspaces/patient", tenant=T["platform"])
    assert p.status_code == 200, p.text


def test_a_clinic_admin_adds_themself_as_a_doctor_of_their_clinic(m10, owner):  # noqa: F811
    c = m10(**ON)
    body = {"council": "SYNTH", "registration_number": "SYN-P3-SELF"}

    def doctor_rows() -> int:
        return owner.execute("SELECT count(*) FROM mb.memberships WHERE tenant_id = %s AND user_id = %s AND role_code = 'doctor'", (T["clinic"], U["clinicadmin"])).fetchone()[0]

    # the authenticator level first
    plain = Session(c, "clinicadmin", T["clinic"])
    r = plain.post(SELF, body)
    assert r.status_code == 403 and r.json()["error"] == "mfa_required", r.text
    a = Session(c, "clinicadmin", T["clinic"]).mfa()
    # a fresh identity check: an older one is refused and nothing changes
    owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '6 minutes' WHERE user_id = %s", (U["clinicadmin"],))
    r = a.post(SELF, body)
    assert r.status_code == 403 and r.json()["error"] == "step_up_required", r.text
    assert doctor_rows() == 0
    a.reauth()
    # registration details are needed; a synthetic clinic takes the council SYNTH only, and a refusal rolls back
    assert a.post(SELF, {"council": "", "registration_number": ""}).status_code == 422
    bad = a.post(SELF, {"council": "Synthetic Medical Council", "registration_number": "SYN-P3-SELF"})
    assert bad.status_code in (409, 422), bad.text
    assert doctor_rows() == 0
    assert (
        owner.execute("SELECT count(*) FROM mb.member_invitations WHERE tenant_id = %s AND email = %s AND status = 'invited'", (T["clinic"], EMAIL["clinicadmin"])).fetchone()[0]
        == 0
    )
    # the shortcut: a doctor membership in this clinic, the doctor row under review, the role from the session only
    ok = a.post(SELF, {**body, "role": "platform_admin", "tenant_id": T["platform"]})
    assert ok.status_code == 201 and ok.json()["status"] == "under_review" and ok.json()["tenant_id"] == T["clinic"], ok.text
    assert doctor_rows() == 1
    me = a.get("/api/v2/me").json()
    assert sorted(m["role"] for m in me["memberships"] if m["tenant_id"] == T["clinic"]) == ["doctor", "tenant_admin"], me
    assert not any(m["role"] == "platform_admin" for m in me["memberships"]) and "doctor" in me["workspaces"]
    row = owner.execute(
        "SELECT status::text, verified_at, council, registration_number FROM mb.doctors WHERE tenant_id = %s AND user_id = %s", (T["clinic"], U["clinicadmin"])
    ).fetchone()
    assert row == ("under_review", None, "SYNTH", "SYN-P3-SELF"), row
    acts = [x[0] for x in owner.execute("SELECT action FROM mb.audit_log WHERE actor_user_id = %s AND outcome = 'success' ORDER BY id", (U["clinicadmin"],)).fetchall()]
    for want in ("member.invite", "member.invite_accept", "doctor.profile", "doctor.submit", "member.self_doctor"):
        assert want in acts, (want, acts)
    # no invitation email to oneself: the invitation is accepted in the same step
    assert owner.execute("SELECT status::text FROM mb.member_invitations WHERE tenant_id = %s AND email = %s", (T["clinic"], EMAIL["clinicadmin"])).fetchone()[0] == "accepted"
    # not verified, so no patient is shared with this doctor yet
    r = a.get(f"/api/v2/patients/{P['ravi']}/reports", tenant=T["clinic"])
    assert r.status_code in (403, 404), r.text
    # twice: refused, still one doctor role
    again = a.post(SELF, body)
    assert again.status_code in (409, 422) and "already" in again.json()["message"], again.text
    assert doctor_rows() == 1
    # only a clinic admin, only in their own clinic, never on the platform tenant
    other = a.post(SELF, body, tenant=T["orgclinic"])
    assert other.status_code == 403, other.text
    farah = Session(c, "farah", T["clinic"]).mfa()
    assert farah.post(SELF, body).status_code == 403
    padmin = Session(c, "padmin1", T["platform"]).mfa()
    assert padmin.post(SELF, body).status_code == 403
    asha = Session(c, "asha", T["platform"])
    assert asha.post(SELF, body).status_code == 403
    assert owner.execute("SELECT count(*) FROM mb.memberships WHERE role_code = 'doctor' AND user_id IN (%s, %s)", (U["padmin1"], U["asha"])).fetchone()[0] == 0
