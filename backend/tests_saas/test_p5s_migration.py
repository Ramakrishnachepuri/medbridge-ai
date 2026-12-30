"""P5.S migration 0068 up and down: one new table (audit_anchors) and four functions; the down path
(db/rollback/0068_p5s_audit_anchors.down.sql) puts the schema back exactly as it was before 0068, refuses while an
anchor exists unless told to discard, keeps the 'audit.anchor' audit rows, and 0068 applies again afterwards."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

import psycopg
import pytest

from medbridge.saas import migrate, security_jobs
from medbridge.saas.settings import MIGRATIONS_DIR

from .conftest import ADMIN_URL, T, _drop_database, _url
from .test_p5l_migration import SNAPSHOT

ROOT = Path(__file__).resolve().parents[2]
DOWN = (ROOT / "db/rollback/0068_p5s_audit_anchors.down.sql").read_text()
FILE = "0068_p5s_audit_anchors.sql"
VERSION = f"migrations/{FILE}"
KEY = b"synthetic-anchor-key-for-tests-only-0123456789"


def _snap(conn) -> dict[str, set[str]]:
    return {k: {r[0] for r in conn.execute(q)} for k, q in SNAPSHOT.items()}


def _tables(conn) -> int:
    return conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb','mb_auth','mb_meta')").fetchone()[0]


@pytest.fixture
def blank_db(template_db, monkeypatch):
    monkeypatch.setenv("SAAS_ENV", "test")
    name = "mb_p5s_mig_" + uuid.uuid4().hex[:10]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name}")
    yield _url(name)
    _drop_database(name)


def _apply_before_0068(url: str) -> None:
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        conn.execute(
            "CREATE SCHEMA IF NOT EXISTS mb_meta; CREATE TABLE IF NOT EXISTS mb_meta.schema_migrations (version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
        )
        for f in sorted(MIGRATIONS_DIR.glob("*.sql")):
            if f.name >= "0068":
                break
            body = f.read_text(encoding="utf-8")
            with conn.transaction():
                conn.execute(body)
                conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (f"migrations/{f.name}", hashlib.sha256(body.encode()).hexdigest()))


def _apply_0068(url: str) -> list[str]:
    """0068 alone, applied and recorded the way migrate.py does it (saas-int: later migrations of other milestones, P5.V
    0069 and GAPS 0070, stay out of this schema comparison, as P5.S's own 0068 stays out of test_p5c_migration)."""
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        body = (MIGRATIONS_DIR / FILE).read_text(encoding="utf-8")
        with conn.transaction():
            conn.execute(body)
            conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (VERSION, hashlib.sha256(body.encode()).hexdigest()))
    return [VERSION]


def _down(url: str, discard: bool = False) -> None:
    with psycopg.connect(url) as conn:  # one transaction, like psql -1
        if discard:
            conn.execute("SET LOCAL mb.p5s_down = 'discard'")
        conn.execute(DOWN)


def test_up_then_down_restores_the_schema_exactly_and_up_applies_again(blank_db):
    _apply_before_0068(blank_db)
    with psycopg.connect(blank_db, autocommit=True) as c:
        before, n_before = _snap(c), _tables(c)
    assert _apply_0068(blank_db) == [VERSION]
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _tables(c) == n_before + 1  # only audit_anchors
        mid = _snap(c)
    assert "mb.audit_anchors:r:truetrue" in mid["tables"] - before["tables"]
    _down(blank_db)
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _tables(c) == n_before
        assert c.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = %s", (VERSION,)).fetchone()[0] == 0
        after = _snap(c)
    for k in before:
        assert after[k] == before[k], (k, sorted(after[k] ^ before[k])[:10])
    assert _apply_0068(blank_db) == [VERSION]
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _snap(c) == mid


def test_down_refuses_while_an_anchor_exists_unless_told_to_discard(db_url, owner, tmp_path):
    owner.execute("INSERT INTO mb.audit_log (tenant_id, action, entity_type) VALUES (%s, 'test.event', 'test')", (T["platform"],))
    security_jobs.take_anchor(db_url, str(tmp_path / "a.jsonl"), KEY)
    with pytest.raises(psycopg.errors.RaiseException, match="p5s down refused: audit_anchors holds 1 anchors"):
        _down(db_url)
    assert owner.execute("SELECT count(*) FROM mb.audit_anchors").fetchone()[0] == 1  # nothing changed
    _down(db_url, discard=True)
    assert owner.execute("SELECT to_regclass('mb.audit_anchors') IS NULL").fetchone()[0] is True
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'audit.anchor'").fetchone()[0] == 1  # kept
    assert migrate.apply(db_url) == [VERSION]
    assert owner.execute("SELECT count(*) FROM mb.audit_anchors").fetchone()[0] == 0


def test_the_up_file_holds_only_the_one_planned_table():
    body = (MIGRATIONS_DIR / FILE).read_text()
    made = [line.split("CREATE TABLE ")[1].split(" ")[0] for line in body.splitlines() if line.startswith("CREATE TABLE ")]
    assert made == ["audit_anchors"]
