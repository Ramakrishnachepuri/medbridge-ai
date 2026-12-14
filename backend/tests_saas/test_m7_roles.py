"""M7 owner requirement 1 (m7/USER-FEEDBACK-2026-12-13.md): a doctor never gets clinic admin
(tenant_admin) automatically. Joining a clinic by invitation grants exactly the invited role; the only
doctor who is also an admin in the seed is the solo practice owner (Dr Kiran, tenant d1), on purpose.
Runs on a superuser and on the non-superuser owner, like the rest of tests_saas."""

from __future__ import annotations

import pathlib
import re

from .conftest import T, U

ROOT = pathlib.Path(__file__).resolve().parents[2]
GOPAL = "10000000-0000-0000-0000-00000000000d"  # Dr Gopal (synthetic), db/seed/0001_synthetic.sql


def roles_of(owner, user_id: str) -> set[tuple[str, str]]:
    rows = owner.execute("SELECT tenant_id::text, role_code::text FROM mb.memberships WHERE user_id = %s", (user_id,)).fetchall()
    return {(t, r) for t, r in rows}


def user_id(owner, email: str) -> str:
    return owner.execute("SELECT id::text FROM mb.users WHERE email = %s", (email,)).fetchone()[0]


def test_new_doctor_joining_a_clinic_by_invitation_gets_doctor_only(client, login, owner):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    r = admin.post("/api/v2/admin/members/invite", {"email": "m7.new.doctor@example.test", "role": "doctor"})
    assert r.status_code == 201, r.text
    doc = login("m7.new.doctor@example.test")
    inv = doc.get("/api/v2/me/invitations").json()["items"]
    assert len(inv) == 1 and inv[0]["role"] == "doctor"
    a = doc.post(f"/api/v2/me/invitations/{inv[0]['id']}/accept")
    assert a.status_code == 200 and a.json()["role"] == "doctor"
    uid = user_id(owner, "m7.new.doctor@example.test")
    got = roles_of(owner, uid)
    assert (T["clinic"], "doctor") in got
    assert not any(r == "tenant_admin" for _, r in got), got
    me = login("m7.new.doctor@example.test").get("/api/v2/me").json()
    assert "admin" not in me["workspaces"], me["workspaces"]
    assert all(m["role"] != "tenant_admin" for m in me["memberships"])


def test_existing_doctor_joining_another_clinic_gets_no_admin_role(client, login, owner):
    """Dr Gopal (doctor at Synthetic Group Clinic, no admin role) joins Synthetic City Clinic by
    invitation from its clinic admin: he becomes a doctor there, never an admin, in any organisation."""
    gopal = GOPAL
    before = roles_of(owner, gopal)
    assert before == {(T["orgclinic"], "doctor")}
    admin = login("clinicadmin", T["clinic"], mfa=True)
    r = admin.post("/api/v2/admin/members/invite", {"email": "gopal.doctor@example.test", "role": "doctor"})
    assert r.status_code == 201, r.text
    doc = login("gopal.doctor@example.test", T["orgclinic"], mfa=True)  # a doctor already: two-step sign-in in his own clinic
    r = doc.get("/api/v2/me/invitations")
    assert r.status_code == 200, r.text
    inv = [i for i in r.json()["items"] if i["tenant_id"] == T["clinic"]]
    assert len(inv) == 1 and inv[0]["role"] == "doctor"
    assert doc.post(f"/api/v2/me/invitations/{inv[0]['id']}/accept").status_code == 200
    after = roles_of(owner, gopal)
    assert after - before == {(T["clinic"], "doctor")}
    assert not any(r == "tenant_admin" for _, r in after), after


def test_only_the_solo_practice_owner_is_both_doctor_and_admin_in_the_seed(owner):
    rows = owner.execute(
        "SELECT d.user_id::text, d.tenant_id::text, t.kind::text FROM mb.memberships d JOIN mb.memberships a"
        " ON a.user_id = d.user_id AND a.tenant_id = d.tenant_id AND a.role_code = 'tenant_admin'"
        " JOIN mb.tenants t ON t.id = d.tenant_id WHERE d.role_code = 'doctor'"
    ).fetchall()
    assert rows == [(U["kiran"], T["solo"], "independent_doctor")], rows


def test_no_code_path_inserts_a_tenant_admin_membership_by_itself():
    """Static guard: every membership insert in the migrations and the backend takes its role from an
    invitation (the role the admin chose) or is the self sign-up 'patient' row; none writes a literal
    'tenant_admin'. Seeds are excluded (they model the solo owner on purpose)."""
    files = sorted((ROOT / "db" / "migrations").glob("*.sql")) + sorted((ROOT / "backend" / "medbridge").rglob("*.py"))
    inserts = []
    for f in files:
        text = f.read_text(encoding="utf-8")
        for m in re.finditer(r"INSERT INTO (?:mb\.)?memberships\b[^;]*", text, flags=re.IGNORECASE):
            inserts.append((f.name, m.group(0)))
    assert inserts, "expected at least the invitation accept and the patient sign-up inserts"
    for name, stmt in inserts:
        assert "tenant_admin" not in stmt, (name, stmt)
        assert "inv.role_code" in stmt or "'patient'" in stmt, (name, stmt)
