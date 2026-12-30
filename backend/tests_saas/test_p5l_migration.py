"""P5.L migration 0060 up and down: the down path (db/rollback/0060_p5l_records_library.down.sql) puts the schema back
exactly as it was before 0060 (tables, columns, checks, indexes, functions, triggers, policies, grants), refuses while
the library holds anything unless told to discard, and 0060 applies again afterwards. Table count before and after."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

import psycopg
import pytest

from medbridge.saas import migrate
from medbridge.saas.settings import MIGRATIONS_DIR

from .conftest import ADMIN_URL, _drop_database, _url
from .p5l_helpers import flag_on, pdf, up  # noqa: F401 - flag_on is a fixture

ROOT = Path(__file__).resolve().parents[2]
DOWN = (ROOT / "db/rollback/0060_p5l_records_library.down.sql").read_text()
UP_FILE = MIGRATIONS_DIR / "0060_p5l_records_library.sql"
VERSION = "migrations/0060_p5l_records_library.sql"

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
    name = "mb_p5l_mig_" + uuid.uuid4().hex[:10]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name}")
    yield _url(name)
    _drop_database(name)


def _apply_before_0060(url: str) -> None:
    """Every migration before 0060, applied and recorded the way migrate.py does it."""
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        conn.execute(
            "CREATE SCHEMA IF NOT EXISTS mb_meta; CREATE TABLE IF NOT EXISTS mb_meta.schema_migrations (version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
        )
        for f in sorted(MIGRATIONS_DIR.glob("*.sql")):
            if f.name >= "0060":
                break
            body = f.read_text(encoding="utf-8")
            with conn.transaction():
                conn.execute(body)
                conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (f"migrations/{f.name}", hashlib.sha256(body.encode()).hexdigest()))


def _apply_0060(url: str) -> list[str]:
    """0060 alone, applied and recorded the way migrate.py does it (later migrations of other milestones, such as
    Message a Doctor 0062, stay out of this schema comparison)."""
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        body = UP_FILE.read_text(encoding="utf-8")
        with conn.transaction():
            conn.execute(body)
            conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (VERSION, hashlib.sha256(body.encode()).hexdigest()))
    return [VERSION]


def _down(url: str, discard: bool = False) -> None:
    with psycopg.connect(url) as conn:  # one transaction, like psql -1
        if discard:
            conn.execute("SET LOCAL mb.p5l_down = 'discard'")
        conn.execute(DOWN)


def test_up_then_down_restores_the_schema_exactly_and_up_applies_again(blank_db):
    _apply_before_0060(blank_db)
    with psycopg.connect(blank_db, autocommit=True) as c:
        before, n_before = _snap(c), _tables(c)
    applied = _apply_0060(blank_db)
    assert applied == [VERSION]
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _tables(c) == n_before + 2  # only the two planned tables
        mid = _snap(c)
    assert {"mb.record_folders:r:truetrue", "mb.document_blobs:r:truetrue"} <= {t.lower() for t in mid["tables"] - before["tables"]}
    _down(blank_db)
    with psycopg.connect(blank_db, autocommit=True) as c:
        after = _snap(c)
        assert _tables(c) == n_before
        assert c.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = %s", (VERSION,)).fetchone()[0] == 0
        assert c.execute("SELECT 'records_sharing' = ANY(enum_range(NULL::mb.consent_purpose)::text[])").fetchone()[0] is True  # kept (documented)
    for k in SNAPSHOT:
        assert after[k] == before[k], (k, sorted(after[k] ^ before[k])[:10])
    assert _apply_0060(blank_db) == [VERSION]
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _snap(c) == mid


def test_down_refuses_while_the_library_holds_files_unless_told_to_discard(flag_on, login, db_url, owner):  # noqa: F811
    asha = login("asha")
    assert up(asha, pdf("keep me")).status_code == 201
    with pytest.raises(psycopg.errors.RaiseException, match="p5l down refused: the library holds 1 files"):
        _down(db_url)
    assert owner.execute("SELECT count(*) FROM mb.documents WHERE storage_backend IS NOT NULL").fetchone()[0] == 1  # nothing changed
    _down(db_url, discard=True)
    cols = owner.execute("SELECT count(*) FROM information_schema.columns WHERE table_schema = 'mb' AND table_name = 'documents' AND column_name = 'storage_backend'").fetchone()[0]
    assert cols == 0
    assert migrate.apply(db_url) == [VERSION]
    assert owner.execute("SELECT count(*) FROM mb.document_blobs").fetchone()[0] == 0


def test_the_up_file_holds_only_the_two_planned_tables():
    body = UP_FILE.read_text()
    assert body.count("CREATE TABLE ") == 2 and "CREATE TABLE record_folders" in body and "CREATE TABLE document_blobs" in body


def test_both_new_tables_carry_the_platform_tenant(flag_on, login, owner):  # noqa: F811
    """Every tenant table has tenant_id (test_schema_rls); the encrypted originals belong to the platform tenant, like
    the library documents that point to them."""
    for table in ("record_folders", "document_blobs"):
        row = owner.execute(
            "SELECT is_nullable, column_default FROM information_schema.columns WHERE table_schema = 'mb' AND table_name = %s AND column_name = 'tenant_id'",
            (table,),
        ).fetchone()
        assert row is not None and row[0] == "NO" and "platform_tenant()" in row[1], table
    asha = login("asha")
    doc = up(asha, pdf("tenant check")).json()
    pt = owner.execute("SELECT mb.platform_tenant()").fetchone()[0]
    blob = owner.execute("SELECT b.tenant_id FROM mb.document_blobs b JOIN mb.documents d ON d.object_key = 'pgs:' || b.id::text WHERE d.id = %s", (doc["id"],)).fetchone()
    assert blob is not None and blob[0] == pt
