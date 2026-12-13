"""Schema, migrations and the RLS matrix (acceptance C4, D1, D2, C1, C2, D4, M1, M2, F3)."""

from __future__ import annotations

import hashlib
from pathlib import Path

import psycopg
import pytest

from medbridge.saas import migrate

from .conftest import P, T, U, as_user

ROOT = Path(__file__).resolve().parents[2]
REFERENCE = {"roles", "permissions", "role_permissions", "plans", "plan_features", "feature_flags", "medicine_catalog", "consent_notices", "medicine_interactions"}


def test_every_tenant_table_has_forced_rls_and_tenant_id(owner):
    rows = owner.execute(
        "SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'mb' AND c.relkind = 'r'"
    ).fetchall()
    assert len(rows) >= 40
    for name, rls, forced in rows:
        if name in REFERENCE:
            continue
        assert rls and forced, f"{name} must have RLS enabled and forced"
        cols = {r[0] for r in owner.execute("SELECT column_name FROM information_schema.columns WHERE table_schema='mb' AND table_name=%s", (name,))}
        if name not in ("users", "tenants"):  # global identities and the tenants themselves
            assert "tenant_id" in cols, f"{name} lacks tenant_id"


def test_app_roles_do_not_own_tables_or_bypass_rls(owner):
    for role in ("mb_app", "mb_ai", "mb_job", "mb_auth", "mb_api"):
        r = owner.execute("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = %s", (role,)).fetchone()
        assert r == (False, False), role
        assert owner.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb','mb_auth') AND tableowner = %s", (role,)).fetchone()[0] == 0


def test_mb_app_cannot_read_auth_schema(owner):
    as_user(owner, U["asha"], T["platform"])
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("SELECT * FROM mb_auth.sessions")


def test_migrations_are_versioned_idempotent_and_refuse_drift(db_url, tmp_path, monkeypatch):
    assert migrate.apply(db_url, seed=True) == []  # already applied in the template
    with psycopg.connect(db_url, autocommit=True) as c:
        versions = [r[0] for r in c.execute("SELECT version FROM mb_meta.schema_migrations ORDER BY version")]
        assert versions == sorted(versions) and "migrations/0003_rbac_consent_guards.sql" in versions
        body = (ROOT / "db/migrations/0001_core_schema.sql").read_text()
        assert (
            c.execute("SELECT checksum FROM mb_meta.schema_migrations WHERE version = 'migrations/0001_core_schema.sql'").fetchone()[0] == hashlib.sha256(body.encode()).hexdigest()
        )
        c.execute("UPDATE mb_meta.schema_migrations SET checksum = 'x' WHERE version = 'migrations/0002_auth.sql'")
    with pytest.raises(RuntimeError, match="changed after it was applied"):
        migrate.apply(db_url)


def test_design_smoke_suite_passes(owner):
    """rls-smoke.sql from the design pack, made automatic (it seeds its own rows in other ids)."""
    sql = (ROOT / "db/tests/rls_smoke.sql").read_text()
    owner.execute("RESET ROLE")
    owner.execute(sql)


AREAS = [
    "patients",
    "reports",
    "patient_medications",
    "appointments",
    "consents",
    "family_links",
    "access_grants",
    "clinical_notes",
    "prescriptions",
    "encounters",
    "v_appointments_admin",
    "care_plan_items",  # M2 tables from here
    "patient_allergies",
    "recording_consents",
    "scribe_transcripts",
    "patient_problems",
    "patient_vitals",
    "encounter_attachments",
]
# persona -> (user, tenant, aal, expected row counts per AREAS). Derived from architecture.md 6.2 and the seed.
# M2 seed adds Ravi's earlier signed consultation with Dr Kiran (1 encounter, 1 signed note, 2 care plan items),
# one current medicine for Ravi and one allergy for Asha; doctors see them only inside their grant and scopes.
MATRIX = {
    "patient asha": ("asha", "platform", "aal1", [1, 1, 1, 1, 3, 1, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0]),
    "patient ravi": ("ravi", "platform", "aal1", [1, 1, 1, 1, 1, 0, 1, 1, 0, 1, 0, 2, 0, 0, 0, 1, 2, 0]),
    "family meena (view_summary, view_reports, view_appointments)": ("meena", "platform", "aal1", [2, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0]),
    "doctor farah in clinic (grant)": ("farah", "clinic", "aal2", [1, 1, 1, 1, 1, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0]),
    "doctor farah in org clinic (no grant there)": ("farah", "orgclinic", "aal2", [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    "doctor kiran solo (grant, no medicines scope)": ("kiran", "solo", "aal2", [1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 2, 0, 0, 0, 1, 2, 0]),
    "clinic admin": ("clinicadmin", "clinic", "aal2", [0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]),
    "org admin subtree in child clinic": ("orgadmin", "orgclinic", "aal2", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    "front desk": ("frontdesk", "clinic", "aal2", [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0]),
    "platform admin, no break-glass": ("padmin1", "platform", "aal2", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0]),
    "auditor": ("auditor", "platform", "aal2", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    "stranger": ("stranger", "platform", "aal1", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    "stranger claiming the clinic tenant": ("stranger", "clinic", "aal2", [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
}


@pytest.mark.parametrize("persona", list(MATRIX))
def test_rls_matrix(owner, persona):
    who, tenant, aal, expected = MATRIX[persona]
    as_user(owner, U[who], T[tenant], aal)
    got = [owner.execute(f"SELECT count(*) FROM mb.{t}").fetchone()[0] for t in AREAS]
    assert dict(zip(AREAS, got)) == dict(zip(AREAS, expected))


def test_admin_view_has_no_clinical_columns(owner):
    cols = {r[0] for r in owner.execute("SELECT column_name FROM information_schema.columns WHERE table_schema='mb' AND table_name='v_appointments_admin'")}
    assert not cols & {"patient_id", "reason_enc", "video_ref_enc", "booked_by_user_id"}


def test_cross_tenant_write_is_refused(owner):
    as_user(owner, U["kiran"], T["solo"], "aal2")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("INSERT INTO mb.clinics (tenant_id, name, city, state_code) VALUES (%s, 'x', 'x', 'TG')", (T["clinic"],))


def test_doctor_cannot_self_grant_access(owner):
    """Security fix vs design: quoting another tenant's consent id no longer creates a grant."""
    as_user(owner, U["kiran"], T["solo"], "aal2")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute(
            "INSERT INTO mb.access_grants (tenant_id, patient_id, grantee_user_id, grantee_role, source, consent_id, scopes, valid_from, valid_until, status)"
            " VALUES (%s, %s, %s, 'doctor', 'ongoing_care', '30000000-0000-0000-0000-000000000004', '{reports}', now(), now() + interval '1 day', 'active')",
            (T["solo"], P["asha"], U["kiran"]),
        )


def test_grant_window_is_capped_at_181_days(owner):
    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute(
            "INSERT INTO mb.access_grants (tenant_id, patient_id, grantee_user_id, grantee_role, source, consent_id, scopes, valid_from, valid_until)"
            " VALUES (%s, %s, %s, 'doctor', 'ongoing_care', '30000000-0000-0000-0000-000000000003', '{reports}', now(), now() + interval '182 days')",
            (T["clinic"], P["asha"], U["farah"]),
        )


@pytest.mark.parametrize("stmt", ["UPDATE mb.audit_log SET action = 'x'", "DELETE FROM mb.audit_log", "TRUNCATE mb.audit_log"])
@pytest.mark.parametrize("role", ["superuser", "mb_app"])
def test_audit_log_is_append_only(owner, stmt, role):
    owner.execute("INSERT INTO mb.audit_log (tenant_id, action, entity_type) VALUES (%s, 'test.event', 'test')", (T["platform"],))
    if role == "mb_app":
        as_user(owner, U["padmin1"], T["platform"], "aal2")
    with pytest.raises((psycopg.errors.RaiseException, psycopg.errors.InsufficientPrivilege)):
        owner.execute(stmt)


def test_audit_chain_verifies(owner):
    """M2: rows now use hash v2 (migration 0006 covers every column). The independent verifier
    recomputes v2 in Python and v1 with the M1 formula, and checks every link."""
    from medbridge.saas.audit_verify import verify

    for i in range(3):
        owner.execute("INSERT INTO mb.audit_log (tenant_id, action, entity_type, details) VALUES (%s, 'test.event', 'test', %s::jsonb)", (T["platform"], f'{{"i": {i}}}'))
    res = verify(owner)
    assert res["ok"] and res["rows"] >= 3, res
