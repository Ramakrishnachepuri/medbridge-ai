"""M3 backup safeguards stay whole after M4 (migration 0013 adds five RLS tables).

scripts/review-backup-role.sql gives the read-only login mb_backup a SELECT grant on every MedBridge
table plus one SELECT-only policy (zz_backup_read, TO mb_backup, USING (true)) on every RLS table, and
scripts/review-export.sh refuses to export when any table is not covered. These tests run the real
script against the fully migrated and seeded schema, on a superuser and on a non-superuser
CREATEROLE owner (the CI non-superuser job), and prove:

* every RLS table, including the M4 ones, gets exactly the backup policy and nothing else changes;
* the export guard query from scripts/review-export.sh finds nothing missing;
* mb_backup reads every row of the M4 tables, cannot write them (even in a read-write transaction)
  and cannot run any adm_* function;
* the API role mb_app gains nothing (tenant isolation on the M4 tables is unchanged).

The live round trip (pg_dump, restore, identical counts, TLS only) is the CI job backup-roundtrip.
"""

from __future__ import annotations

import re
import secrets
from pathlib import Path

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from .conftest import T, U, as_user

ROOT = Path(__file__).resolve().parents[2]
ROLE_SQL = (ROOT / "scripts" / "review-backup-role.sql").read_text()
EXPORT_SH = (ROOT / "scripts" / "review-export.sh").read_text()
M4_TABLES = ["member_invitations", "clinic_settings", "schedule_exceptions", "appointment_checkins", "payment_refunds"]
# Rows the synthetic seed (db/seed/0003_admin.sql) puts in the M4 tables.
M4_SEEDED = {"member_invitations": 1, "clinic_settings": 2}


def _guard_sql() -> str:
    """The coverage guard query of scripts/review-export.sh, taken from the script itself so the two
    can never drift apart; psql's :'d' variable becomes the literal backup role name."""
    m = re.search(r'missing="\$\(psql .*?<<\'SQL\'\n(.*?)\nSQL\n', EXPORT_SH, re.S)
    assert m, "coverage guard query not found in scripts/review-export.sh"
    return m.group(1).replace(":'d'", "'mb_backup'")


@pytest.fixture
def backup(db_url, dba):
    """Runs scripts/review-backup-role.sql as the owner (twice: it is idempotent), sets a throwaway
    password and yields a connection as mb_backup. The role is cluster-wide on the test server, so the
    login is switched off again afterwards (its grants and policies go with the per-test database)."""
    dba.execute(ROLE_SQL)
    dba.execute(ROLE_SQL)
    pw = "t-" + secrets.token_hex(16)
    dba.execute(f"ALTER ROLE mb_backup PASSWORD '{pw}'")
    info = conninfo_to_dict(db_url)
    info.update(user="mb_backup", password=pw)
    try:
        with psycopg.connect(make_conninfo(**info), autocommit=True) as c:
            yield c
    finally:
        dba.execute("ALTER ROLE mb_backup NOLOGIN PASSWORD NULL")


def _rls_tables(conn) -> list[tuple[str, str]]:
    return conn.execute(
        "SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace"
        " WHERE c.relkind IN ('r','p') AND c.relrowsecurity AND n.nspname IN ('mb','mb_auth','mb_meta') ORDER BY 1, 2"
    ).fetchall()


def test_every_rls_table_including_m4_gets_only_the_backup_read_policy(backup, owner):
    tables = _rls_tables(owner)
    assert {("mb", t) for t in M4_TABLES} <= set(tables)
    pol = {
        (s, t): (roles, cmd, permissive, qual)
        for s, t, roles, cmd, permissive, qual in owner.execute(
            "SELECT schemaname, tablename, roles::text, cmd, permissive, qual FROM pg_policies WHERE policyname = 'zz_backup_read'"
        ).fetchall()
    }
    for key in tables:
        assert pol.get(key) == ("{mb_backup}", "SELECT", "PERMISSIVE", "true"), key
    assert set(pol) == set(tables)
    forced = owner.execute(
        "SELECT bool_and(c.relforcerowsecurity) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'mb' AND c.relname = ANY(%s)",
        (M4_TABLES,),
    ).fetchone()[0]
    assert forced is True


def test_export_guard_finds_no_uncovered_table(backup, owner):
    assert owner.execute(_guard_sql()).fetchone()[0] is None


def test_export_guard_names_a_new_rls_table_without_the_policy(backup, dba, owner):
    """The guard is what catches a future migration that adds a table without re-running the script."""
    dba.execute("CREATE TABLE mb.zz_m4_probe (i int); ALTER TABLE mb.zz_m4_probe ENABLE ROW LEVEL SECURITY")
    dba.execute("GRANT SELECT ON mb.zz_m4_probe TO mb_backup")
    assert owner.execute(_guard_sql()).fetchone()[0] == "mb.zz_m4_probe"
    dba.execute(ROLE_SQL)  # the documented fix: run the role script again
    assert owner.execute(_guard_sql()).fetchone()[0] is None


def test_backup_login_reads_every_m4_row(backup, owner):
    owner.execute("SET search_path = mb, public")
    for t in M4_TABLES:
        mine = backup.execute(f"SELECT count(*) FROM mb.{t}").fetchone()[0]
        full = owner.execute(f"SELECT count(*) FROM mb.{t}").fetchone()[0]
        assert mine == full == M4_SEEDED.get(t, 0), t


@pytest.mark.parametrize(
    "q",
    [
        "INSERT INTO mb.payment_refunds DEFAULT VALUES",
        "UPDATE mb.clinic_settings SET token_prefix = token_prefix",
        "DELETE FROM mb.member_invitations",
        "TRUNCATE mb.appointment_checkins",
        "INSERT INTO mb.schedule_exceptions DEFAULT VALUES",
        "SELECT mb.adm_overview()",
        "SELECT mb.adm_invite('x@example.test', 'front_desk')",
        "SELECT mb.adm_refund_begin('15000000-0000-0000-0000-000000000001', 100, 'k', 'r')",
        "SELECT mb.accept_invitation('16000000-0000-0000-0000-000000000001')",
        "SET ROLE mb_definer",
        "SET ROLE mb_app",
    ],
)
def test_backup_login_cannot_write_or_act_on_m4(backup, q):
    backup.execute("SET default_transaction_read_only = off")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with backup.transaction():
            backup.execute("SET TRANSACTION READ WRITE")
            backup.execute(q)


def test_api_role_gains_nothing_from_the_backup_policies(backup, owner):
    """mb_app in a tenant with no M4 data still sees none of the City Clinic's M4 rows."""
    as_user(owner, U["stranger"], T["platform"])
    try:
        for t in M4_TABLES:
            assert owner.execute(f"SELECT count(*) FROM mb.{t}").fetchone()[0] == 0, t
    finally:
        owner.execute("RESET ROLE")


# ---------------- M6 (migration 0015): the notification outbox ----------------
M6_TABLES = ["notification_outbox"]


def test_m6_outbox_table_gets_the_backup_policy_and_stays_forced(backup, owner):
    for t in M6_TABLES:
        pol = owner.execute(
            "SELECT roles::text, cmd, permissive, qual FROM pg_policies WHERE schemaname = 'mb' AND tablename = %s AND policyname = 'zz_backup_read'", (t,)
        ).fetchone()
        assert pol == ("{mb_backup}", "SELECT", "PERMISSIVE", "true"), t
        assert owner.execute("SELECT relforcerowsecurity FROM pg_class WHERE oid = %s::regclass", (f"mb.{t}",)).fetchone()[0] is True
    assert owner.execute(_guard_sql()).fetchone()[0] is None


def test_backup_login_reads_every_m6_row(backup, owner):
    owner.execute(
        "INSERT INTO mb.notification_outbox (tenant_id, channel, recipient_user_id, template, subject, body, provider) VALUES (%s, 'in_app', %s, 'test_notice', 's', 'b', 'outbox')",
        (T["platform"], U["asha"]),
    )
    for t in M6_TABLES:
        assert backup.execute(f"SELECT count(*) FROM mb.{t}").fetchone()[0] == owner.execute(f"SELECT count(*) FROM mb.{t}").fetchone()[0] == 1


@pytest.mark.parametrize(
    "q",
    [
        "INSERT INTO mb.notification_outbox DEFAULT VALUES",
        "UPDATE mb.notification_outbox SET status = 'read'",
        "DELETE FROM mb.notification_outbox",
        "SELECT mb.ntf_enqueue_email('x@example.test', 'email', 's', 'b', 'outbox', true)",
        "SELECT mb.ntf_mark_read('16000000-0000-0000-0000-000000000001')",
        "SELECT mb.int_appointment_calendar('13000000-0000-0000-0000-000000000001')",
    ],
)
def test_backup_login_cannot_write_or_act_on_m6(backup, q):
    backup.execute("SET default_transaction_read_only = off")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with backup.transaction():
            backup.execute("SET TRANSACTION READ WRITE")
            backup.execute(q)
