"""Hardening item 5 / backlog S5 (migration 0010): the schema works the same on a superuser owner and
on a non-superuser CREATEROLE owner (Render Postgres). These checks hold on both."""

from __future__ import annotations

import psycopg

from medbridge.saas import migrate


def test_every_security_definer_function_is_owned_by_mb_definer(owner):
    wrong = owner.execute(
        "SELECT p.oid::regprocedure::text, pg_get_userbyid(p.proowner) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace"
        " WHERE p.prosecdef AND n.nspname IN ('mb','mb_auth') AND pg_get_userbyid(p.proowner) <> 'mb_definer'"
    ).fetchall()
    assert wrong == []
    assert owner.execute("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE p.prosecdef AND n.nspname IN ('mb','mb_auth')").fetchone()[0] >= 20


def test_every_rls_table_has_the_definer_policy_and_only_for_mb_definer(owner):
    rows = owner.execute(
        "SELECT n.nspname, c.relname, c.relforcerowsecurity, (SELECT array_agg(p.roles::text) FROM pg_policies p WHERE p.schemaname = n.nspname AND p.tablename = c.relname AND p.policyname = 'zz_definer_all')"
        " FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind IN ('r','p') AND c.relrowsecurity AND n.nspname IN ('mb','mb_auth')"
    ).fetchall()
    assert len(rows) >= 30
    for schema, table, forced, roles in rows:
        assert forced, f"{schema}.{table} must keep FORCE RLS"
        assert roles == ["{mb_definer}"], f"{schema}.{table}: {roles}"


def test_owner_run_views_belong_to_mb_definer(owner):
    bad = owner.execute(
        "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.relkind = 'v' AND n.nspname IN ('mb','mb_auth')"
        " AND NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'], false) AND pg_get_userbyid(c.relowner) <> 'mb_definer'"
    ).fetchall()
    assert bad == []


def test_mb_definer_is_a_plain_nologin_role(owner):
    r = owner.execute("SELECT rolcanlogin, rolsuper, rolbypassrls, rolcreaterole FROM pg_roles WHERE rolname = 'mb_definer'").fetchone()
    assert r == (False, False, False, False)


def test_login_owner_can_set_role_to_every_api_role_but_does_not_inherit_them(dba):
    me = dba.execute("SELECT current_user").fetchone()[0]
    su = dba.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()[0]
    for role in ("mb_app", "mb_ai", "mb_job", "mb_auth", "mb_api", "mb_definer"):
        dba.execute(f"SET ROLE {role}")
        dba.execute("RESET ROLE")
        if not su:
            m = dba.execute("SELECT m.inherit_option, m.set_option FROM pg_auth_members m WHERE m.roleid = %s::regrole AND m.member = %s::regrole", (role, me)).fetchall()
            assert (False, True) in m, role


def test_exemptions_are_idempotent(db_url, owner):
    before = owner.execute("SELECT count(*) FROM pg_policies WHERE policyname = 'zz_definer_all'").fetchone()[0]
    with psycopg.connect(db_url, autocommit=True) as c:
        c.execute("SELECT mb_meta.apply_definer_exemptions()")
        c.execute("SELECT mb_meta.apply_definer_exemptions()")
    assert owner.execute("SELECT count(*) FROM pg_policies WHERE policyname = 'zz_definer_all'").fetchone()[0] == before
    assert migrate.apply(db_url, seed=True) == []


def test_plain_owner_without_a_role_sees_no_tenant_rows(dba):
    """Fail-closed: a session that forgot SET ROLE runs as the owner, and FORCE RLS shows it nothing
    (on a superuser owner this is the documented exception: superusers bypass RLS)."""
    su = dba.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()[0]
    n = dba.execute("SELECT count(*) FROM mb.patients").fetchone()[0]
    assert n == (3 if su else 0)  # a superuser bypasses RLS by design; a non-superuser owner sees nothing
