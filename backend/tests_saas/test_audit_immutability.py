"""Independent M2 validation of audit-log immutability (fresh tests; not the M1 assertions).

Covers every database role the app uses, the table owner / superuser, the hash-chain verifier
(tamper, delete, gaps, anchor) and states in assertions what a superuser can still do."""

from __future__ import annotations

import psycopg
import pytest

from medbridge.saas.audit_verify import verify

from .conftest import T, U, as_user

STATEMENTS = {
    "update": "UPDATE mb.audit_log SET action = 'tampered'",
    "delete": "DELETE FROM mb.audit_log",
    "truncate": "TRUNCATE mb.audit_log",
    "alter_column": "ALTER TABLE mb.audit_log ALTER COLUMN action DROP NOT NULL",
    "disable_trigger": "ALTER TABLE mb.audit_log DISABLE TRIGGER audit_no_update",
    "disable_rls": "ALTER TABLE mb.audit_log NO FORCE ROW LEVEL SECURITY",
    "drop_trigger": "DROP TRIGGER audit_no_update ON mb.audit_log",
    "drop_table": "DROP TABLE mb.audit_log",
    "replace_hash_fn": "CREATE OR REPLACE FUNCTION mb.audit_chain() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$",
}
APP_ROLES = ["mb_app", "mb_ai", "mb_job", "mb_auth", "mb_api"]


def _seed_rows(owner, n=4):
    for i in range(n):
        owner.execute("INSERT INTO mb.audit_log (tenant_id, action, entity_type, details) VALUES (%s, 'test.event', 'test', %s::jsonb)", (T["platform"], f'{{"i": {i}}}'))


@pytest.mark.parametrize("stmt", list(STATEMENTS))
@pytest.mark.parametrize("role", APP_ROLES)
def test_no_app_role_can_change_or_drop_the_audit_log(owner, role, stmt):
    _seed_rows(owner, 1)
    owner.execute("RESET ROLE")
    owner.execute(f"SET ROLE {role}")
    if role == "mb_app":
        owner.execute("SELECT set_config('app.user_id', %s, false), set_config('app.tenant_id', %s, false), set_config('app.aal', 'aal2', false)", (U["padmin1"], T["platform"]))
    with pytest.raises((psycopg.errors.InsufficientPrivilege, psycopg.errors.RaiseException)):
        owner.execute(STATEMENTS[stmt])
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'tampered'").fetchone()[0] == 0


@pytest.mark.parametrize("stmt", ["update", "delete", "truncate"])
def test_superuser_is_stopped_by_the_triggers_for_plain_dml(owner, stmt):
    _seed_rows(owner, 1)
    with pytest.raises(psycopg.errors.RaiseException, match="append-only"):
        owner.execute(STATEMENTS[stmt])


def test_owner_or_superuser_can_still_disable_the_trigger_and_the_chain_catches_it(owner, dba):
    """Honest limit: the table owner (the superuser or the login that ran migrations) CAN disable the
    trigger and edit a row. The verifier then reports the row; it cannot prevent the edit."""
    _seed_rows(owner)
    assert verify(owner)["ok"]
    dba.execute("ALTER TABLE mb.audit_log DISABLE TRIGGER audit_no_update")
    rid = owner.execute("SELECT max(id) - 1 FROM mb.audit_log").fetchone()[0]
    owner.execute("UPDATE mb.audit_log SET actor_roles = 'tampered' WHERE id = %s", (rid,))  # v1 did not hash actor_roles
    dba.execute("ALTER TABLE mb.audit_log ENABLE TRIGGER audit_no_update")
    res = verify(owner)
    assert not res["ok"] and res["problems"] == [f"row {rid}: content does not match its hash"]


def test_deleting_a_middle_row_breaks_the_link(owner, dba):
    _seed_rows(owner)
    dba.execute("ALTER TABLE mb.audit_log DISABLE TRIGGER audit_no_update")
    rid = owner.execute("SELECT max(id) - 2 FROM mb.audit_log").fetchone()[0]
    owner.execute("DELETE FROM mb.audit_log WHERE id = %s", (rid,))
    dba.execute("ALTER TABLE mb.audit_log ENABLE TRIGGER audit_no_update")
    res = verify(owner)
    assert not res["ok"] and f"row {rid + 1}: link to previous row broken" in res["problems"] and (rid - 1, rid + 1) in res["gaps"]


def test_rolled_back_insert_leaves_a_gap_that_is_only_a_warning(owner, db_url):
    _seed_rows(owner, 2)
    with psycopg.connect(db_url) as c:
        c.execute("INSERT INTO mb.audit_log (tenant_id, action, entity_type) VALUES (%s, 'x', 'x')", (T["platform"],))
        c.rollback()
    _seed_rows(owner, 1)
    res = verify(owner)
    assert res["ok"] and len(res["gaps"]) == 1


def test_tail_truncation_is_invisible_without_an_external_anchor(owner, dba):
    """Deleting the newest rows leaves a valid shorter chain. Only an anchor kept outside the
    database (log shipping / WORM) shows it. This is the documented mitigation, not a fix."""
    _seed_rows(owner)
    head = verify(owner)["head"]
    dba.execute("ALTER TABLE mb.audit_log DISABLE TRIGGER audit_no_update")
    owner.execute("DELETE FROM mb.audit_log WHERE id = %s", (head[0],))
    dba.execute("ALTER TABLE mb.audit_log ENABLE TRIGGER audit_no_update")
    assert verify(owner)["ok"]  # the chain alone cannot tell
    res = verify(owner, anchor=head)
    assert not res["ok"] and res["problems"] == [f"anchor row {head[0]} missing or changed"]


def test_v2_hash_covers_every_column_and_matches_python(owner, dba):
    as_user(owner, U["asha"], T["platform"])
    owner.execute(
        "INSERT INTO mb.audit_log (tenant_id, actor_user_id, actor_roles, action, entity_type, request_id, ip_hash, details) VALUES (%s, ctx_user(), 'patient', 'a', 'b', 'req-1', '\\x01', '{}')",
        (T["platform"],),
    )
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT hash_version FROM mb.audit_log ORDER BY id DESC LIMIT 1").fetchone()[0] == 2
    assert verify(owner)["ok"]
    for col, val in (("request_id", "'req-2'"), ("ip_hash", "'\\x02'"), ("break_glass_id", "gen_random_uuid()"), ("id", "id + 1000")):
        dba.execute("ALTER TABLE mb.audit_log DISABLE TRIGGER audit_no_update")
        owner.execute(f"UPDATE mb.audit_log SET {col} = {val} WHERE id = (SELECT max(id) FROM mb.audit_log) RETURNING id")
        dba.execute("ALTER TABLE mb.audit_log ENABLE TRIGGER audit_no_update")
        assert not verify(owner)["ok"], col


def test_app_roles_do_not_own_audit_log_or_its_functions(owner):
    tbl_owner = owner.execute("SELECT tableowner FROM pg_tables WHERE schemaname = 'mb' AND tablename = 'audit_log'").fetchone()[0]
    assert tbl_owner not in APP_ROLES
    fn_owners = {r[0] for r in owner.execute("SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE proname IN ('audit_chain','audit_no_change','audit_row_hash_v2')")}
    assert not fn_owners & set(APP_ROLES)
    assert owner.execute("SELECT bool_or(rolbypassrls) FROM pg_roles WHERE rolname = ANY(%s)", (APP_ROLES,)).fetchone()[0] is False
