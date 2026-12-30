"""Message a Doctor migration 0062 up and down: the down path (db/rollback/0062_mad_message_a_doctor.down.sql) puts the
schema back exactly as it was before 0062 (tables, columns, checks, indexes, functions, triggers, policies, grants),
refuses while messaging holds anything unless told to discard, and 0062 applies again afterwards. Table count before
and after (two new tables)."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

import psycopg
import pytest

from medbridge.saas import migrate
from medbridge.saas.settings import MIGRATIONS_DIR

from .conftest import ADMIN_URL, _drop_database, _url
from .mad_helpers import FARAH_C1, doctor, enable, flag_on, open_thread, send  # noqa: F401 - flag_on is a fixture
from .test_p5l_migration import SNAPSHOT

ROOT = Path(__file__).resolve().parents[2]
DOWN = (ROOT / "db/rollback/0062_mad_message_a_doctor.down.sql").read_text()
UP_FILE = MIGRATIONS_DIR / "0062_mad_message_a_doctor.sql"
VERSION = "migrations/0062_mad_message_a_doctor.sql"


def _snap(conn) -> dict[str, set[str]]:
    return {k: {r[0] for r in conn.execute(q)} for k, q in SNAPSHOT.items()}


def _tables(conn) -> int:
    return conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb','mb_auth','mb_meta')").fetchone()[0]


@pytest.fixture
def blank_db(template_db, monkeypatch):
    monkeypatch.setenv("SAAS_ENV", "test")
    name = "mb_mad_mig_" + uuid.uuid4().hex[:10]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name}")
    yield _url(name)
    _drop_database(name)


def _apply_before_0062(url: str) -> None:
    """Every migration before 0062, applied and recorded the way migrate.py does it."""
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        conn.execute(
            "CREATE SCHEMA IF NOT EXISTS mb_meta; CREATE TABLE IF NOT EXISTS mb_meta.schema_migrations (version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
        )
        for f in sorted(MIGRATIONS_DIR.glob("*.sql")):
            if f.name >= "0062":
                break
            body = f.read_text(encoding="utf-8")
            with conn.transaction():
                conn.execute(body)
                conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (f"migrations/{f.name}", hashlib.sha256(body.encode()).hexdigest()))


def _apply_0062(url: str) -> list[str]:
    """0062 alone, applied and recorded the way migrate.py does it (later migrations of other milestones, such as
    0063, 0064 to 0066 (P5.C), 0067 and 0069 on saas-int, stay out of this schema comparison)."""
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        body = UP_FILE.read_text(encoding="utf-8")
        with conn.transaction():
            conn.execute(body)
            conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (VERSION, hashlib.sha256(body.encode()).hexdigest()))
    return [VERSION]


def _down(url: str, discard: bool = False) -> None:
    with psycopg.connect(url) as conn:  # one transaction, like psql -1
        if discard:
            conn.execute("SET LOCAL mb.mad_down = 'discard'")
        conn.execute(DOWN)


def test_up_then_down_restores_the_schema_exactly_and_up_applies_again(blank_db):
    _apply_before_0062(blank_db)
    with psycopg.connect(blank_db, autocommit=True) as c:
        before, n_before = _snap(c), _tables(c)
    applied = _apply_0062(blank_db)
    assert applied == [VERSION]
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _tables(c) == n_before + 2  # only the two planned tables
        mid = _snap(c)
    assert {"mb.message_threads:r:truetrue", "mb.messages:r:truetrue"} <= {t.lower() for t in mid["tables"] - before["tables"]}
    _down(blank_db)
    with psycopg.connect(blank_db, autocommit=True) as c:
        after = _snap(c)
        assert _tables(c) == n_before
        assert c.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = %s", (VERSION,)).fetchone()[0] == 0
        assert c.execute("SELECT 'messaging' = ANY(enum_range(NULL::mb.consent_purpose)::text[])").fetchone()[0] is True  # kept (documented)
    for k in SNAPSHOT:
        assert after[k] == before[k], (k, sorted(after[k] ^ before[k])[:10])
    assert _apply_0062(blank_db) == [VERSION]
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _snap(c) == mid


def test_down_refuses_while_messaging_holds_data_unless_told_to_discard(flag_on, login, db_url, owner):  # noqa: F811
    enable(doctor(login, "farah"))
    asha = login("asha")
    t = open_thread(asha, FARAH_C1).json()
    assert send(asha, t["id"], "keep me").status_code == 201
    with pytest.raises(psycopg.errors.RaiseException, match="mad down refused: messaging holds 1 conversations"):
        _down(db_url)
    assert owner.execute("SELECT count(*) FROM mb.messages").fetchone()[0] == 1  # nothing changed
    _down(db_url, discard=True)
    cols = owner.execute("SELECT count(*) FROM information_schema.columns WHERE table_schema = 'mb' AND table_name = 'doctors' AND column_name = 'accepts_messages'").fetchone()[0]
    assert cols == 0
    assert migrate.apply(db_url) == [VERSION]
    assert owner.execute("SELECT count(*) FROM mb.message_threads").fetchone()[0] == 0


def test_the_up_file_holds_only_the_two_planned_tables():
    body = UP_FILE.read_text()
    assert body.count("CREATE TABLE ") == 2 and "CREATE TABLE message_threads" in body and "CREATE TABLE messages" in body
