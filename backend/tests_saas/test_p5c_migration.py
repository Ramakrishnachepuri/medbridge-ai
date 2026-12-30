"""P5.C migrations 0064 to 0066 up and down: the down path (db/rollback/0064_0066_p5c_credits.down.sql) puts the schema
back exactly as it was before 0064 (tables, columns, checks, indexes, functions, triggers, policies, grants) and the
reference rows it added are gone, refuses while the ledger holds anything unless told to discard, and 0064 to 0066
apply again afterwards. Table count before and after: eight new tables."""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

import psycopg
import pytest

from medbridge.saas import migrate
from medbridge.saas.settings import MIGRATIONS_DIR

from .conftest import ADMIN_URL, _drop_database, _url
from .p5c_helpers import balance, credits_on  # noqa: F401 - fixtures
from .test_p5l_migration import SNAPSHOT

ROOT = Path(__file__).resolve().parents[2]
DOWN = (ROOT / "db/rollback/0064_0066_p5c_credits.down.sql").read_text()
FILES = ("0064_p5c_credits_ledger.sql", "0065_p5c_plans_pricing_promos.sql", "0066_p5c_payments_purpose.sql")
VERSIONS = [f"migrations/{f}" for f in FILES]
NEW = {"credit_accounts", "credit_journal", "credit_entries", "credit_lots", "pricing_versions", "user_subscriptions", "promo_codes", "promo_redemptions"}
REFERENCE = {
    "plans": "SELECT code FROM mb.plans",
    "plan_features": "SELECT plan_code || ':' || feature_key FROM mb.plan_features",
    "permissions": "SELECT code FROM mb.permissions",
    "role_permissions": "SELECT role_code || ':' || permission_code FROM mb.role_permissions",
}


def _snap(conn) -> dict[str, set[str]]:
    return {k: {r[0] for r in conn.execute(q)} for k, q in {**SNAPSHOT, **REFERENCE}.items()}


def _tables(conn) -> int:
    return conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb','mb_auth','mb_meta')").fetchone()[0]


@pytest.fixture
def blank_db(template_db, monkeypatch):
    monkeypatch.setenv("SAAS_ENV", "test")
    name = "mb_p5c_mig_" + uuid.uuid4().hex[:10]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name}")
    yield _url(name)
    _drop_database(name)


def _apply_before_0064(url: str) -> None:
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        conn.execute(
            "CREATE SCHEMA IF NOT EXISTS mb_meta; CREATE TABLE IF NOT EXISTS mb_meta.schema_migrations (version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
        )
        for f in sorted(MIGRATIONS_DIR.glob("*.sql")):
            if f.name >= "0064":
                break
            body = f.read_text(encoding="utf-8")
            with conn.transaction():
                conn.execute(body)
                conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (f"migrations/{f.name}", hashlib.sha256(body.encode()).hexdigest()))


def _apply_p5c(url: str) -> list[str]:
    """0064 to 0066 alone, applied and recorded the way migrate.py does it (later migrations of other milestones, such
    as P5.S 0068, stay out of this schema comparison, as P5.C's own migrations stay out of test_mad_migration)."""
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        for f in FILES:
            body = (MIGRATIONS_DIR / f).read_text(encoding="utf-8")
            with conn.transaction():
                conn.execute(body)
                conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (f"migrations/{f}", hashlib.sha256(body.encode()).hexdigest()))
    return VERSIONS


def _down(url: str, discard: bool = False) -> None:
    with psycopg.connect(url) as conn:  # one transaction, like psql -1
        if discard:
            conn.execute("SET LOCAL mb.p5c_down = 'discard'")
        conn.execute(DOWN)


def test_up_then_down_restores_the_schema_exactly_and_up_applies_again(blank_db):
    _apply_before_0064(blank_db)
    with psycopg.connect(blank_db, autocommit=True) as c:
        before, n_before = _snap(c), _tables(c)
    assert _apply_p5c(blank_db) == VERSIONS
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _tables(c) == n_before + 8  # only the eight planned tables
        mid = _snap(c)
    assert {f"mb.{t}:r:truetrue" for t in NEW} <= mid["tables"] - before["tables"]
    _down(blank_db)
    with psycopg.connect(blank_db, autocommit=True) as c:
        after = _snap(c)
        assert _tables(c) == n_before
        assert c.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = ANY(%s)", (VERSIONS,)).fetchone()[0] == 0
    for k in before:
        assert after[k] == before[k], (k, sorted(after[k] ^ before[k])[:10])
    assert _apply_p5c(blank_db) == VERSIONS
    with psycopg.connect(blank_db, autocommit=True) as c:
        assert _snap(c) == mid


def test_down_refuses_while_the_ledger_holds_data_unless_told_to_discard(credits_on, login, db_url, owner):  # noqa: F811
    balance(login("asha"))  # registration credits and the allowance: two movements
    with pytest.raises(psycopg.errors.RaiseException, match="p5c down refused: the ledger holds 2 movements"):
        _down(db_url)
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.credit_journal").fetchone()[0] == 2  # nothing changed
    _down(db_url, discard=True)
    assert owner.execute("SELECT to_regclass('mb.credit_journal') IS NULL").fetchone()[0] is True
    nullable = owner.execute(
        "SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'mb' AND table_name = 'payments' AND column_name = 'appointment_id'"
    ).fetchone()[0]
    assert nullable == "NO"
    assert migrate.apply(db_url) == VERSIONS
    assert owner.execute("SELECT count(*) FROM mb.credit_journal").fetchone()[0] == 0


def test_the_up_files_hold_only_the_eight_planned_tables():
    bodies = [(MIGRATIONS_DIR / f).read_text() for f in FILES]
    made = [line.split("CREATE TABLE ")[1].split(" ")[0] for b in bodies for line in b.splitlines() if line.startswith("CREATE TABLE ")]
    assert set(made) == NEW and len(made) == 8
    assert "CREATE TABLE" not in bodies[2]  # 0066 changes payments only
