"""M15 (migration 0056): a clinic application is approved by two different platform admins. The first records a
first approval (no clinic, no role); the same admin cannot give the second; a different admin approves. The
database itself refuses a one-admin clinic approval (the call the code at 14f479f and ab2e503 makes), so a code
rollback can never approve a clinic with one admin. Synthetic data only."""

from __future__ import annotations

import psycopg
import pytest

from .conftest import Session, T, U, as_user
from .m10_support import m10  # noqa: F401
from .test_m12_applications import ON, clinic


def test_two_different_platform_admins_approve_a_clinic(m10, owner):  # noqa: F811
    c = m10(**ON)
    assert c.post("/api/v2/applications/clinic", json=clinic("two.admin.clinic@example.test")).status_code == 202
    p1 = Session(c, "padmin1", T["platform"]).mfa()
    aid = p1.get("/api/v2/admin/applications").json()["items"][0]["id"]
    first = p1.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"})
    assert first.status_code == 200 and first.json()["next"] == "second_admin_needed", first.text
    row = p1.get("/api/v2/admin/applications").json()["items"][0]
    assert row["status"] == "pending" and row["first_approval"]["by_me"] is True
    assert owner.execute("SELECT count(*) FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id WHERE u.email = 'two.admin.clinic@example.test'").fetchone()[0] == 0
    again = p1.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"})
    assert again.status_code == 422 and "different platform admin" in again.json()["message"], again.text
    assert owner.execute("SELECT status FROM mb.onboarding_applications WHERE id = %s", (aid,)).fetchone()[0] == "pending"
    p2 = Session(c, "padmin2", T["platform"]).mfa()
    assert p2.get("/api/v2/admin/applications").json()["items"][0]["first_approval"]["by_me"] is False
    d = p2.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"})
    assert d.status_code == 200 and d.json()["status"] == "approved" and d.json()["role"] == "tenant_admin", d.text
    audit = owner.execute("SELECT action FROM mb.audit_log WHERE entity_id = %s AND action LIKE 'application.%%' AND outcome = 'success' ORDER BY id", (aid,)).fetchall()
    assert [a[0] for a in audit if a[0] in ("application.first_approve", "application.approve")] == ["application.first_approve", "application.approve"]


def test_the_database_refuses_a_one_admin_clinic_approval(m10, owner):  # noqa: F811
    c = m10(**ON)
    assert c.post("/api/v2/applications/clinic", json=clinic("one.admin.clinic@example.test")).status_code == 202
    aid = owner.execute("SELECT id::text FROM mb.onboarding_applications WHERE email = 'one.admin.clinic@example.test'").fetchone()[0]
    as_user(owner, U["padmin1"], T["platform"], "aal2")
    owner.execute("SELECT set_config('app.step_up', 'on', false)")
    with pytest.raises(psycopg.errors.RaiseException, match="two platform admins"):
        owner.execute("SELECT mb.application_approve(%s, NULL, true)", (aid,))
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT status FROM mb.onboarding_applications WHERE id = %s", (aid,)).fetchone()[0] == "pending"
    assert not owner.execute("SELECT has_table_privilege('mb_app', 'mb.onboarding_application_approvals', 'SELECT')").fetchone()[0]


def test_the_first_approvals_table_is_a_platform_tenant_table_reached_only_by_definer_functions(m10, owner):  # noqa: F811
    """onboarding_application_approvals follows onboarding_applications (0052) and onboarding_drafts (0054): a
    tenant_id that is the platform tenant (NOT NULL, default platform_tenant(), written explicitly by
    application_first_approve), RLS enabled and forced, no privilege for any API role and no policy except the
    mb_definer one that apply_definer_exemptions() adds for the definer functions."""
    col = owner.execute(
        "SELECT is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'mb' AND table_name = 'onboarding_application_approvals' AND column_name = 'tenant_id'"
    ).fetchone()
    assert col == ("NO", "platform_tenant()"), col
    rls = owner.execute("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'mb.onboarding_application_approvals'::regclass").fetchone()
    assert rls == (True, True)
    policies = owner.execute("SELECT policyname, roles::text FROM pg_policies WHERE schemaname = 'mb' AND tablename = 'onboarding_application_approvals'").fetchall()
    assert policies == [("zz_definer_all", "{mb_definer}")], policies
    for role in ("mb_app", "mb_ai", "mb_job", "mb_auth", "mb_api"):
        for priv in ("SELECT", "INSERT", "UPDATE", "DELETE"):
            assert not owner.execute("SELECT has_table_privilege(%s, 'mb.onboarding_application_approvals', %s)", (role, priv)).fetchone()[0], (role, priv)
    c = m10(**ON)
    assert c.post("/api/v2/applications/clinic", json=clinic("tenant.row.clinic@example.test")).status_code == 202
    p1 = Session(c, "padmin1", T["platform"]).mfa()
    aid = p1.get("/api/v2/admin/applications").json()["items"][0]["id"]
    assert p1.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"}).json()["next"] == "second_admin_needed"
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT tenant_id::text FROM mb.onboarding_application_approvals WHERE application_id = %s", (aid,)).fetchone()[0] == T["platform"]
