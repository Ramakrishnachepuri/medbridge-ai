"""M9 security review: cross-tenant isolation checked generically on EVERY row-level-secured table.

test_schema_rls.py checks a fixed list of clinical areas with exact counts. This file closes the gap
for tables added later (M4 clinic admin 0013, M5 patient/family 0014, M6 outbox 0015, and any future
table): the list of tables is read from the live catalog, not written by hand, so a new table without
a correct policy fails here automatically. Migration 0016 adds no table (requests are audit rows).

Invariants:
1. A signed-in user with no membership, grant or patient record (the seed "stranger") sees no row of
   any tenant table, whatever organisation they claim, at either assurance level.
2. Staff of one clinic (clinic admin, front desk) never see an operational row whose tenant_id is
   another clinic or practice (solo practice, organisation, organisation clinic).
3. Staff of one clinic cannot insert a row carrying another clinic's tenant_id into any table where
   they can insert into their own (write side of 2), checked on the M4 tables.
"""

from __future__ import annotations

import psycopg
import pytest

from .conftest import T, U, as_user

# Reference data readable by everyone by design (no tenant data in it).
REFERENCE = {"roles", "permissions", "role_permissions", "plans", "plan_features", "feature_flags", "medicine_catalog", "consent_notices", "medicine_interactions"}
# Public by design for any signed-in user: the tenants list and the public directory of verified clinics
# and doctors (no patient data). Filled from the first run's evidence below; anything else must be empty.
# What any signed-in person may see by design (evidence: first run, stranger on platform aal1 saw exactly
# these): their own user row, their own membership, the organisation of that membership, and the public
# directory (listed doctors and their open times) that booking needs. Each is checked row by row below.
STRANGER_VISIBLE = {"users", "memberships", "tenants"}  # doctors and slots: public rows only (PUBLIC_ROWS), since 0018
# M9 finding SEC-M9-03 is fixed by migration 0018: the rules that trusted tenant_id = ctx_tenant() alone
# (clinics, clinic_doctors, schedules, clinic_settings, tenant_subscriptions, and the same branch in
# schedule_exceptions, doctors, slots, flag_overrides) now also need an active membership, so a stranger
# claiming an organisation sees none of its rows at all (tests_saas/test_m9_membership_rls.py has the rest).
# The public directory: verified doctors and open times are readable across organisations by design.
PUBLIC_ROWS = {"doctors": "status = 'verified'", "slots": "status = 'open'", "flag_overrides": "tenant_id IS NULL"}
# M9 revoke (0024): tables the API role has no privilege on at all (stronger than seeing no rows). Each is
# listed by name and asserted to be unreadable, so a table can only be here on purpose.
NO_API_ACCESS = {
    "revocation_records",
    "onboarding_drafts",
    "onboarding_documents",
    "onboarding_application_approvals",
    "admin_record_state",
    "admin_account_deletions",
    "record_folders",
    "document_blobs",
    "message_threads",
    "messages",
    "credit_accounts",
    "credit_journal",
    "credit_entries",
    "credit_lots",
    "pricing_versions",
    "user_subscriptions",
    "promo_codes",
    "promo_redemptions",
    "audit_anchors",
    "named_testers",
}  # M13 0054/0055, M15 0056, P4.2 0058, P4.3 0059, P5.L 0060, Message a Doctor 0062, P5.C 0064/0065, P5.S 0068, named testers 0071: reached only through definer functions
OTHER_CLINICS = [T["solo"], T["org"], T["orgclinic"]]


def _rls_tables(owner) -> list[str]:
    rows = owner.execute(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'mb' AND c.relkind = 'r' AND c.relrowsecurity ORDER BY 1"
    ).fetchall()
    return [r[0] for r in rows if r[0] not in REFERENCE]


def _has_tenant_id(owner, table: str) -> bool:
    return bool(owner.execute("SELECT 1 FROM information_schema.columns WHERE table_schema='mb' AND table_name=%s AND column_name='tenant_id'", (table,)).fetchone())


def test_catalog_lists_the_later_tables(owner):
    tables = set(_rls_tables(owner))
    for t in ("member_invitations", "clinic_settings", "schedule_exceptions", "appointment_checkins", "payment_refunds", "notification_outbox"):
        assert t in tables, f"{t} must be row-level secured"


@pytest.mark.parametrize("tenant", ["platform", "clinic", "solo", "orgclinic"])
@pytest.mark.parametrize("aal", ["aal1", "aal2"])
def test_stranger_sees_no_tenant_rows_anywhere(owner, tenant, aal):
    tables = _rls_tables(owner)
    seen = {}
    for t in tables:
        owner.execute("RESET ROLE")
        if t in NO_API_ACCESS:
            assert not owner.execute("SELECT has_table_privilege('mb_app', %s, 'SELECT')", (f"mb.{t}",)).fetchone()[0], t
            as_user(owner, U["stranger"], T[tenant], aal)
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                with owner.transaction():
                    owner.execute(f"SELECT count(*) FROM mb.{t}")
            continue
        as_user(owner, U["stranger"], T[tenant], aal)
        public = f" WHERE NOT ({PUBLIC_ROWS[t]})" if t in PUBLIC_ROWS else ""
        n = owner.execute(f"SELECT count(*) FROM mb.{t}{public}").fetchone()[0]
        if n and t not in STRANGER_VISIBLE:
            seen[t] = n
    as_user(owner, U["stranger"], T[tenant], aal)
    own = {
        "users": owner.execute("SELECT count(*) FROM mb.users WHERE id <> %s", (U["stranger"],)).fetchone()[0],
        "memberships": owner.execute("SELECT count(*) FROM mb.memberships WHERE user_id <> %s", (U["stranger"],)).fetchone()[0],
        "tenants": owner.execute("SELECT count(*) FROM mb.tenants WHERE id <> %s", (T["platform"],)).fetchone()[0],
    }
    owner.execute("RESET ROLE")
    assert seen == {}, f"stranger claiming {tenant} ({aal}) sees rows in {seen}"
    assert own == {"users": 0, "memberships": 0, "tenants": 0}, f"stranger sees other people's identity rows: {own}"


@pytest.mark.parametrize("who", ["clinicadmin", "frontdesk"])
def test_clinic_staff_never_see_another_clinics_rows(owner, who):
    leaks = {}
    for t in _rls_tables(owner):
        if t in {"users", "tenants"} or not _has_tenant_id(owner, t):
            continue
        owner.execute("RESET ROLE")
        as_user(owner, U[who], T["clinic"], "aal2")
        public = f" AND NOT ({PUBLIC_ROWS[t]})" if t in PUBLIC_ROWS else ""
        n = owner.execute(f"SELECT count(*) FROM mb.{t} WHERE tenant_id = ANY(%s::uuid[]){public}", (OTHER_CLINICS,)).fetchone()[0]
        if n:
            leaks[t] = n
    owner.execute("RESET ROLE")
    assert leaks == {}, f"{who} at the clinic sees other organisations' rows: {leaks}"


@pytest.mark.parametrize(
    "stmt",
    [
        "INSERT INTO mb.clinic_settings (tenant_id) VALUES (%s)",
        "INSERT INTO mb.schedule_exceptions (tenant_id) VALUES (%s)",
        "INSERT INTO mb.member_invitations (tenant_id) VALUES (%s)",
        "INSERT INTO mb.notification_outbox (tenant_id) VALUES (%s)",
    ],
)
def test_clinic_admin_cannot_write_into_another_clinic(owner, stmt):
    as_user(owner, U["clinicadmin"], T["clinic"], "aal2")
    with pytest.raises((psycopg.errors.InsufficientPrivilege, psycopg.errors.NotNullViolation, psycopg.errors.CheckViolation, psycopg.errors.RaiseException)) as e:
        owner.execute(stmt, (T["solo"],))
    owner.execute("RESET ROLE")
    # a NOT NULL / CHECK error would mean the row got past the policy check order; require RLS or a privilege refusal
    assert isinstance(e.value, psycopg.errors.InsufficientPrivilege), f"{stmt}: {type(e.value).__name__}: {e.value}"
