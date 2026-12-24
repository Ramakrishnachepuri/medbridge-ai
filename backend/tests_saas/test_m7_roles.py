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
# Every migration that defines application_approve(), the platform admin approval that inserts the applicant's
# membership. Each one is exempt from the literal-role guard above only because it is held, file by file, to the
# approval guards below (test_every_application_approve_definition_*), and the newest one is the live body.
APPLICATION_APPROVE_MIGRATIONS = ("0052_m12_onboarding_applications.sql", "0056_m15_pilot_and_two_admin_clinic.sql")
MEMBERSHIP_INSERT = "INSERT INTO memberships (tenant_id, user_id, role_code, scope, invited_by) VALUES (tid, uid, v_role, 'tenant', ctx_user()) RETURNING id INTO mid"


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
        if name in ("verification.py", "bootstrap.py") or name in APPLICATION_APPROVE_MIGRATIONS:
            continue  # owner-run production CLIs (D5; the first platform admin) and the platform admin approval (0052, replaced by 0056), each held to its own rules below
        assert "tenant_admin" not in stmt, (name, stmt)
        assert "inv.role_code" in stmt or "'patient'" in stmt, (name, stmt)


def test_the_only_other_membership_insert_is_the_owner_run_verification_clinic():
    """M10 final (prod track D5, off by default): verification.py's one membership insert is not an API code
    path. It runs only in the owner's one-time CLI `create` (SAAS_ENV=prod, typed confirmation), for the six
    fixed synthetic accounts, inside the verification tenant (patient and family on the platform tenant, as
    the schema keeps them), and never with a platform role. No HTTP route of verification.py inserts a row."""
    from medbridge.saas import verification as v

    text = (ROOT / "backend" / "medbridge" / "saas" / "verification.py").read_text(encoding="utf-8")
    stmts = re.findall(r"INSERT INTO (?:mb\.)?memberships\b[^;]*", text, flags=re.IGNORECASE)
    assert len(stmts) == 1 and "a.role" in stmts[0] and "PERSON_TENANT.get(a.role, TENANT)" in stmts[0]
    create_src = text[text.index("def create(") : text.index("\ndef ", text.index("def create(") + 1)]
    assert "INSERT INTO mb.memberships" in create_src and 'if s.env != "prod"' in create_src
    http_part = text[text.index("# ---------------------------------------------------------------- HTTP") :]
    assert "INSERT INTO mb.memberships" not in http_part
    roles = {a.role for a in v.ACCOUNTS}
    assert roles == {"patient", "family_member", "doctor", "tenant_admin", "front_desk", None}
    assert not any(r and r.startswith("platform") for r in roles)
    assert all(a.email.endswith("@example.test") for a in v.ACCOUNTS)


def test_the_bootstrap_membership_insert_is_the_one_time_first_platform_admin():
    """M10 final (access track), widened in M14 for the owner-approved second admin: bootstrap.py has exactly two
    membership inserts, both owner-run, production-only, typed-confirmation CLIs with no HTTP route. `create-owner`
    inserts one 'platform_admin' row only after it checked that no platform admin exists; `add-platform-admin`
    inserts one only after it checked, under a table lock, that exactly one exists. Never tenant_admin."""
    text = (ROOT / "backend" / "medbridge" / "saas" / "bootstrap.py").read_text(encoding="utf-8")
    stmts = re.findall(r"INSERT INTO (?:mb\.)?memberships \([^)]*\) VALUES \([^)]*\)", text, flags=re.IGNORECASE)
    assert stmts == ["INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'platform_admin')"] * 2, stmts
    assert len(re.findall(r"INSERT INTO (?:mb\.)?memberships", text, flags=re.IGNORECASE)) == 2
    create_src = text[text.index("def create_owner(") : text.index("\ndef ", text.index("def create_owner(") + 1)]
    assert create_src.count("INSERT INTO mb.memberships") == 1 and create_src.index("platform admin already exists") < create_src.index("INSERT INTO mb.memberships")
    add_src = text[text.index("def add_platform_admin(") : text.index("\ndef ", text.index("def add_platform_admin(") + 1)]
    assert add_src.count("INSERT INTO mb.memberships") == 1
    assert add_src.index("LOCK TABLE mb.memberships") < add_src.index("exactly one platform admin exists") < add_src.index("INSERT INTO mb.memberships")
    assert "@example.test" in add_src and "already has an account" in add_src
    assert 'CONFIRM_ADD = "add a second platform admin"' in text and "a.confirm != CONFIRM_ADD" in text
    assert 'if s.env != "prod"' in text and "CONFIRM" in text and "APIRouter" not in text and "@app." not in text


# ---------------- M7 phase 2: a regular doctor (Dr Farah) never reaches anything admin ----------------
ADMIN_READS = (
    "/api/v2/admin/overview",
    "/api/v2/admin/members",
    "/api/v2/admin/clinics",
    "/api/v2/admin/schedules",
    "/api/v2/admin/queue",
    "/api/v2/admin/subscription",
    "/api/v2/admin/billing/payments",
    "/api/v2/admin/doctors",
    "/api/v2/admin/analytics",
    "/api/v2/admin/flags",
    "/api/v2/admin/feature-requests",
    "/api/v2/admin/break-glass",
    "/api/v2/admin/tenants",
)


def test_regular_doctor_has_no_admin_workspace_and_every_admin_api_is_403(login):
    farah = login("farah", T["clinic"], mfa=True)
    me = farah.get("/api/v2/me").json()
    assert sorted(me["workspaces"]) == ["doctor"], me["workspaces"]
    assert {m["role"] for m in me["memberships"]} == {"doctor"}
    for tenant in (T["clinic"], T["orgclinic"], T["platform"]):
        for path in ADMIN_READS:
            r = farah.get(path, tenant=tenant)
            assert r.status_code == 403, (tenant, path, r.status_code, r.text)
        r = farah.get("/api/v2/workspaces/admin", tenant=tenant)
        assert r.status_code == 403, (tenant, r.text)
        # Since M1 (0003 role_permissions) every doctor may read their OWN activity rows (audit.read 'own');
        # that is not admin access: in any organisation the answer holds only rows Dr Farah made herself.
        r = farah.get("/api/v2/admin/audit", tenant=tenant)
        assert r.status_code in (200, 403), (tenant, r.status_code, r.text)
        if r.status_code == 200:
            assert {row["actor_user_id"] for row in r.json()["items"]} <= {U["farah"]}, (tenant, r.text)
    for path, body in (
        ("/api/v2/admin/members/invite", {"email": "x.m7@example.test", "role": "front_desk"}),
        ("/api/v2/admin/feature-requests", {"key": "scribe.enabled", "wanted": "off", "note": ""}),
    ):
        r = farah.post(path, body, tenant=T["clinic"])
        assert r.status_code == 403, (path, r.text)


def test_solo_owner_opens_both_workspaces_and_only_in_his_own_practice(login):
    kiran = login("kiran", T["solo"], mfa=True)
    me = kiran.get("/api/v2/me").json()
    assert sorted(me["workspaces"]) == ["admin", "doctor"], me["workspaces"]
    assert kiran.get("/api/v2/admin/overview").status_code == 200
    assert kiran.get("/api/v2/workspaces/doctor").status_code == 200
    # his admin role is for his own practice only
    assert kiran.get("/api/v2/admin/overview", tenant=T["clinic"]).status_code == 403
    assert kiran.get("/api/v2/admin/overview", tenant=T["platform"]).status_code == 403


# ---------------- M7 phase 2: "Features on your plan" > Request a change (tracker #7) ----------------
def test_clinic_admin_requests_a_feature_change_which_changes_nothing_and_is_logged(login, owner):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    before = owner.execute("SELECT count(*) FROM mb.flag_overrides").fetchone()[0]
    r = admin.post("/api/v2/admin/feature-requests", {"key": "scribe.enabled", "wanted": "off", "note": "Synthetic: our doctors prefer typing"})
    assert r.status_code == 201, r.text
    assert r.json() == {"ok": True, "key": "scribe.enabled", "wanted": "off"}
    assert owner.execute("SELECT count(*) FROM mb.flag_overrides").fetchone()[0] == before  # nothing changed
    row = owner.execute(
        "SELECT tenant_id::text, actor_user_id::text, entity_id, details, outcome FROM mb.audit_log WHERE action = 'feature.change_requested' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    assert row[0] == T["clinic"] and row[1] == U["clinicadmin"] and row[2] == "scribe.enabled" and row[4] == "success"
    assert row[3]["wanted"] == "off" and row[3]["note"] == "Synthetic: our doctors prefer typing"
    mine = admin.get("/api/v2/admin/feature-requests").json()["items"]
    assert [(i["key"], i["wanted"], i["by_me"]) for i in mine] == [("scribe.enabled", "off", True)]
    # the platform admins see it, with the clinic's name; another clinic's admin does not
    p = login("padmin1", T["platform"], mfa=True)
    seen = p.get("/api/v2/admin/feature-requests").json()["items"]
    assert any(i["tenant_name"] == "Synthetic City Clinic" and i["key"] == "scribe.enabled" for i in seen)
    org = login("orgadmin", T["org"], mfa=True)
    assert org.get("/api/v2/admin/feature-requests").json()["items"] == []


def test_feature_requests_are_limited_and_checked(login):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    bad = [
        {"key": "adapter.payment", "wanted": "on", "note": ""},  # developer settings cannot be asked for
        {"key": "demo.role_switcher", "wanted": "on", "note": ""},
        {"key": "no.such.flag", "wanted": "on", "note": ""},
    ]
    for body in bad:
        r = admin.post("/api/v2/admin/feature-requests", body)
        assert r.status_code == 404, (body, r.text)
    assert admin.post("/api/v2/admin/feature-requests", {"key": "scribe.enabled", "wanted": "maybe"}).status_code == 422
    assert admin.post("/api/v2/admin/feature-requests", {"key": "scribe.enabled", "wanted": "on", "note": "x" * 301}).status_code == 422
    for _ in range(5):
        assert admin.post("/api/v2/admin/feature-requests", {"key": "family.nri", "wanted": "on"}).status_code == 201
    r = admin.post("/api/v2/admin/feature-requests", {"key": "family.nri", "wanted": "on"})
    assert r.status_code == 409 and "5 requests" in r.json()["message"], r.text
    # front desk (no flags.manage) and the platform organisation cannot send one
    desk = login("frontdesk", T["clinic"], mfa=True)
    assert desk.post("/api/v2/admin/feature-requests", {"key": "scribe.enabled", "wanted": "off"}).status_code == 403
    p = login("padmin1", T["platform"], mfa=True)
    r = p.post("/api/v2/admin/feature-requests", {"key": "scribe.enabled", "wanted": "off"})
    assert r.status_code == 409 and "clinic" in r.json()["message"], r.text


def test_the_m12_application_approval_is_the_only_other_membership_insert_and_needs_a_platform_admin():
    """M12 (migration 0052): application_approve() inserts one membership, with the role the application asked for
    ('doctor' for Work with Us, 'tenant_admin' for Partner with Us), only on the tenant it creates in the same
    transaction, and only after the platform admin check, a two-step session, a fresh authenticator code and a
    pending application. It never gives a platform role. Without an account it makes an invitation instead."""
    text = (ROOT / "db" / "migrations" / "0052_m12_onboarding_applications.sql").read_text(encoding="utf-8")
    stmts = re.findall(r"INSERT INTO (?:mb\.)?memberships\b[^;]*", text, flags=re.IGNORECASE)
    assert stmts == ["INSERT INTO memberships (tenant_id, user_id, role_code, scope, invited_by) VALUES (tid, uid, v_role, 'tenant', ctx_user()) RETURNING id INTO mid"], stmts
    start = text.index("CREATE OR REPLACE FUNCTION application_approve(")
    fn = text[start : text.index("END $$;", start)]
    ins = fn.index("INSERT INTO memberships")
    for guard in (
        "PERFORM adm_platform();",
        "IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION",
        "PERFORM adm_step_up();",
        "IF a.status <> 'pending' THEN RAISE EXCEPTION",
        "tid := (adm_tenant_create(",
    ):
        assert guard in fn and fn.index(guard) < ins, guard
    assert re.findall(r"v_role := '([a-z_]+)';", fn) == ["doctor", "tenant_admin"]


def _application_approve_body(migration: str) -> tuple[str, str]:
    text = (ROOT / "db" / "migrations" / migration).read_text(encoding="utf-8")
    start = text.index("CREATE OR REPLACE FUNCTION application_approve(")
    return text, text[start : text.index("END $$;", start)]


def _assert_platform_approval_guards(migration: str) -> str:
    """The 0052 guards, for one migration's application_approve(): the only membership insert of the whole file is
    the one inside that function, and it comes after the platform admin check, a two-step session, a fresh
    authenticator code, a pending application and the tenant created in the same transaction; v_role is only ever
    'doctor' or 'tenant_admin' (never a platform role)."""
    text, fn = _application_approve_body(migration)
    stmts = re.findall(r"INSERT INTO (?:mb\.)?memberships\b[^;]*", text, flags=re.IGNORECASE)
    assert stmts == [MEMBERSHIP_INSERT], (migration, stmts)
    assert re.findall(r"INSERT INTO (?:mb\.)?memberships\b[^;]*", fn, flags=re.IGNORECASE) == [MEMBERSHIP_INSERT], migration
    ins = fn.index("INSERT INTO memberships")
    for guard in (
        "PERFORM adm_platform();",
        "IF ctx_aal() <> 'aal2' THEN RAISE EXCEPTION",
        "PERFORM adm_step_up();",
        "IF a.status <> 'pending' THEN RAISE EXCEPTION",
        "tid := (adm_tenant_create(",
    ):
        assert guard in fn and fn.index(guard) < ins, (migration, guard)
    assert re.findall(r"v_role := '([a-z_]+)';", fn) == ["doctor", "tenant_admin"], migration
    assert re.findall(r"v_role\s*:=\s*([^;]*);", fn) == ["'doctor'", "'tenant_admin'"], migration  # no other assignment
    assert not re.search(r"\bINTO\s+(?:\w+\s*,\s*)*v_role\b", fn, flags=re.IGNORECASE), migration
    assert "platform_admin" not in fn and "platform_auditor" not in fn, migration
    return fn


def test_every_application_approve_definition_is_listed_and_exempt_only_with_its_guards():
    """The exemption list is exactly the migrations that define application_approve(); a later migration that
    replaces it fails here until it is added to the list (and so to the guard tests)."""
    defining = sorted(f.name for f in (ROOT / "db" / "migrations").glob("*.sql") if "FUNCTION application_approve(" in f.read_text(encoding="utf-8"))
    assert defining == sorted(APPLICATION_APPROVE_MIGRATIONS), defining
    for f in sorted((ROOT / "db" / "migrations").glob("*.sql")):
        if f.name not in APPLICATION_APPROVE_MIGRATIONS:
            continue
        _assert_platform_approval_guards(f.name)


def test_the_m15_application_approval_keeps_every_0052_guard_and_needs_a_different_first_admin_for_a_clinic():
    """M15 (migration 0056) replaces application_approve(). It keeps every 0052 guard before the one membership
    insert, and for a clinic (the branch that sets v_role 'tenant_admin') it refuses, before the tenant, the
    membership and the invitation are created, unless a first approval exists (application_first_approve) and was
    given by a DIFFERENT platform admin. The doctor branch has no such check (doctors get two-admin verification,
    0053) and is otherwise as in 0052."""
    fn = _assert_platform_approval_guards("0056_m15_pilot_and_two_admin_clinic.sql")
    ins = fn.index("INSERT INTO memberships")
    else_at = fn.index("  ELSE\n")
    clinic = fn[else_at : fn.index("  END IF;\n  IF length(nm)", else_at)]
    first = "SELECT approved_by INTO first_by FROM onboarding_application_approvals WHERE application_id = p_id AND tenant_id = platform_tenant();"
    missing = "IF first_by IS NULL THEN\n      RAISE EXCEPTION 'refused:"
    same = "IF first_by = ctx_user() THEN\n      RAISE EXCEPTION 'refused:"
    for guard in (first, missing, same):
        assert guard in clinic, guard
        assert fn.index(guard) < fn.index("v_role := 'tenant_admin';") < fn.index("tid := (adm_tenant_create(") < ins, guard
        assert fn.index(guard) < fn.index("INSERT INTO member_invitations"), guard
    assert clinic.index(first) < clinic.index(missing) < clinic.index(same) < clinic.index("v_role := 'tenant_admin';")
    doctor = fn[fn.index("IF a.kind = 'doctor' THEN") : else_at]
    assert "v_role := 'doctor';" in doctor and "first_by" not in doctor
    # the 0052 body is unchanged apart from the clinic check and the audit field naming the first admin
    _, old = _application_approve_body("0052_m12_onboarding_applications.sql")
    new_wo_check = fn.replace(clinic[clinic.index("    -- M15") : clinic.index("    v_role := 'tenant_admin';")], "")
    norm = lambda b: re.sub(r"\s+", " ", b.replace("; first_by UUID", "").replace(", 'first_approved_by', first_by", ""))  # noqa: E731
    assert norm(new_wo_check) == norm(old)


def test_the_live_application_approve_is_the_0056_body(owner):
    """The database runs the newest definition (0056): its source equals the 0056 function body, so the guard
    tests above check the code that actually runs, and the 0052 test checks the history it replaced."""
    _, fn = _application_approve_body("0056_m15_pilot_and_two_admin_clinic.sql")
    body = fn[fn.index("AS $$") + len("AS $$") :]
    live = owner.execute("SELECT p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND p.proname = 'application_approve'").fetchall()
    assert len(live) == 1
    assert live[0][0].strip() == (body + "END").strip()
