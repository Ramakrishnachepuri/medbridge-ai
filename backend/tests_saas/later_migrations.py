"""saas-int integration support (synthetic schema only): a milestone's migration round-trip test was written when its
migration was the newest. On saas-int, migrations of other milestones numbered after it are applied too (0060 P5.L,
0061 P5.1, 0062 MaD, 0063 P5.2, 0064 to 0066 P5.C, 0067 P5.4, 0068 P5.S, 0069 P5.V,
0070 GAPS, 0071 named testers, 0072 message thread age on the India day). take_off() removes those, newest first, each with its own down
script (db/rollback or db/down, the same scripts int/MIGRATION-CHAIN.md lists), so the round trip runs on the schema
the test was written for, with every assertion unchanged; put_back() applies them again, oldest first, and records
them the way migrate.py does."""

from __future__ import annotations

import hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = ROOT / "db" / "migrations"


def _down_script(f: Path) -> Path:
    for d in ("db/rollback", "db/down"):
        p = ROOT / d / f"{f.stem}.down.sql"
        if p.exists():
            return p
    # one down script for a run of migrations, named NNNN_MMMM_<what>.down.sql (P5.C db/rollback/0064_0066_p5c_credits
    # .down.sql): it takes off every migration numbered NNNN to MMMM in one go
    for d in ("db/rollback", "db/down"):
        for p in sorted((ROOT / d).glob("[0-9][0-9][0-9][0-9]_[0-9][0-9][0-9][0-9]_*.down.sql")):
            if p.name[:4] <= f.name[:4] <= p.name[5:9]:
                return p
    raise AssertionError(f"no down script for {f.name}")


def later_than(number: str) -> list[Path]:
    """Applied migration files numbered after `number` (four digits), oldest first."""
    return sorted(f for f in MIGRATIONS.glob("*.sql") if f.name[:4].isdigit() and f.name[:4] > number)


def take_off(conn, number: str) -> list[Path]:
    """Take off every migration numbered after `number`, newest first, with its own down script (autocommit conn)."""
    files = [f for f in later_than(number) if conn.execute("SELECT 1 FROM mb_meta.schema_migrations WHERE version = %s", (f"migrations/{f.name}",)).fetchone()]
    for f in reversed(files):
        # a run's shared down script (P5.C 0064 to 0066) already took this one off at the newest of the run
        if conn.execute("SELECT 1 FROM mb_meta.schema_migrations WHERE version = %s", (f"migrations/{f.name}",)).fetchone():
            conn.execute(_down_script(f).read_text(encoding="utf-8"))
        assert conn.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = %s", (f"migrations/{f.name}",)).fetchone()[0] == 0, f.name
    return files


def put_back(conn, files: list[Path]) -> None:
    """Apply the taken-off migrations again, oldest first, recorded the way migrate.py does it."""
    for f in files:
        body = f.read_text(encoding="utf-8")
        with conn.transaction():
            conn.execute(body)
            conn.execute(
                "INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s) ON CONFLICT (version) DO NOTHING",
                (f"migrations/{f.name}", hashlib.sha256(body.encode()).hexdigest()),
            )
