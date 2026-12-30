"""P5.1 migration 0061 up and down (saas-int integration): the down script db/rollback/0061_p51_document_analyses.down.sql
(the down path of ROLLBACK-P51.md, committed with the repo's other down scripts) puts the schema back exactly as it was
before 0061 (tables, columns, checks, indexes, functions, triggers, policies, grants), removes the 0061 ledger row, and
0061 applies again afterwards. Table count before and after. Synthetic schema only, no rows."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

import psycopg
import pytest

from medbridge.saas.settings import MIGRATIONS_DIR

from .conftest import ADMIN_URL, _drop_database, _url

ROOT = Path(__file__).resolve().parents[2]
DOWN_FILE = ROOT / "db/rollback/0061_p51_document_analyses.down.sql"
UP_FILE = MIGRATIONS_DIR / "0061_p51_document_analyses.sql"
VERSION = "migrations/0061_p51_document_analyses.sql"
FUNCS = ("doc_analysis_document", "doc_analysis_start", "doc_analysis_finish", "doc_analysis_row", "doc_analysis_get", "doc_analyses_for_document", "doc_analysis_confirm")

SNAPSHOT = {
    "tables": "SELECT n.nspname || '.' || c.relname || ':' || c.relkind::text || ':' || c.relrowsecurity || c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('mb','mb_auth','mb_meta') AND c.relkind IN ('r','p','v','S')",
    "columns": "SELECT table_schema || '.' || table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '') FROM information_schema.columns WHERE table_schema IN ('mb','mb_auth','mb_meta')",
    "constraints": "SELECT conrelid::regclass::text || ':' || conname || ':' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace IN (SELECT oid FROM pg_namespace WHERE nspname IN ('mb','mb_auth'))",
    "indexes": "SELECT schemaname || '.' || indexname || ':' || indexdef FROM pg_indexes WHERE schemaname IN ('mb','mb_auth','mb_meta')",
    "functions": "SELECT p.oid::regprocedure::text || ':' || md5(p.prosrc) || ':' || p.prosecdef || ':' || pg_get_userbyid(p.proowner) || ':' || coalesce(array_to_string(p.proacl, ','), '') FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('mb','mb_auth','mb_meta')",
    "triggers": "SELECT tgrelid::regclass::text || ':' || tgname FROM pg_trigger WHERE NOT tgisinternal AND tgrelid IN (SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('mb','mb_auth'))",
    "policies": "SELECT schemaname || '.' || tablename || ':' || policyname || ':' || roles::text || ':' || cmd || ':' || coalesce(qual, '') || ':' || coalesce(with_check, '') FROM pg_policies WHERE schemaname IN ('mb','mb_auth')",
    "grants": "SELECT table_schema || '.' || table_name || ':' || grantee || ':' || privilege_type FROM information_schema.role_table_grants WHERE table_schema IN ('mb','mb_auth','mb_meta')",
}


def _snap(conn) -> dict[str, set[str]]:
    return {k: {r[0] for r in conn.execute(q)} for k, q in SNAPSHOT.items()}


def _tables(conn) -> int:
    return conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb','mb_auth','mb_meta')").fetchone()[0]


@pytest.fixture
def blank_db(template_db, monkeypatch):
    monkeypatch.setenv("SAAS_ENV", "test")
    name = "mb_p51_down_" + uuid.uuid4().hex[:10]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name}")
    yield _url(name)
    _drop_database(name)


def _apply(url: str, files) -> None:
    """The given migrations, applied and recorded the way migrate.py does it."""
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        conn.execute(
            "CREATE SCHEMA IF NOT EXISTS mb_meta; CREATE TABLE IF NOT EXISTS mb_meta.schema_migrations (version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
        )
        for f in files:
            body = f.read_text(encoding="utf-8")
            with conn.transaction():
                conn.execute(body)
                conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (f"migrations/{f.name}", hashlib.sha256(body.encode()).hexdigest()))


def _down(url: str) -> None:
    # the script holds its own BEGIN and COMMIT (as ROLLBACK-P51.md gives it), run like psql -f
    with psycopg.connect(url, autocommit=True) as conn:
        conn.execute(DOWN_FILE.read_text(encoding="utf-8"))


def test_the_down_script_is_the_rollback_plan_and_is_not_a_migration():
    assert DOWN_FILE.is_file()
    assert not (MIGRATIONS_DIR / DOWN_FILE.name).exists()
    sql = DOWN_FILE.read_text(encoding="utf-8")
    assert sql.count("BEGIN;") == 1 and sql.rstrip().endswith("COMMIT;")
    for f in FUNCS:
        assert f in sql, f
    assert "DROP TABLE IF EXISTS document_analyses;" in sql
    assert f"DELETE FROM mb_meta.schema_migrations WHERE version = '{VERSION}';" in sql
    assert "\u2013" not in sql and "\u2014" not in sql


def test_up_then_down_restores_the_schema_exactly_and_up_applies_again(blank_db):
    _apply(blank_db, [f for f in sorted(MIGRATIONS_DIR.glob("*.sql")) if f.name < "0061"])
    with psycopg.connect(blank_db, autocommit=True) as c:
        before, n_before = _snap(c), _tables(c)
    _apply(blank_db, [UP_FILE])
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _tables(c) == n_before + 1  # only document_analyses
        mid = _snap(c)
        assert c.execute("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND p.proname = ANY(%s)", (list(FUNCS),)).fetchone()[
            0
        ] == len(FUNCS)
    assert {t.lower() for t in mid["tables"] - before["tables"]} == {"mb.document_analyses:r:truetrue"}
    _down(blank_db)
    with psycopg.connect(blank_db, autocommit=True) as c:
        after = _snap(c)
        assert _tables(c) == n_before
        assert c.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = %s", (VERSION,)).fetchone()[0] == 0
        assert (
            c.execute("SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND p.proname = ANY(%s)", (list(FUNCS),)).fetchone()[0]
            == 0
        )
    for k in SNAPSHOT:
        assert after[k] == before[k], (k, sorted(after[k] ^ before[k])[:10])
    _apply(blank_db, [UP_FILE])
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _snap(c) == mid
