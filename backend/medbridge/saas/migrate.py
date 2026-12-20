"""Versioned migrations: db/migrations/NNNN_name.sql, applied once each in a transaction.

python -m medbridge.saas.migrate [--seed] [--reset]   (uses SAAS_DATABASE_URL)
A changed file that was already applied is refused (checksum drift).
"""

from __future__ import annotations

import argparse
import hashlib
import os
import sys
from datetime import datetime

import psycopg

from . import fieldcrypt, prod_guard
from .settings import MIGRATIONS_DIR, SEED_DIR, SaasSettings, get_saas_settings


def _files(d):
    return sorted(p for p in d.glob("*.sql") if p.name[:4].isdigit())


def _seed_as_definer(conn) -> bool:
    """On a non-superuser owner (Render), FORCE RLS applies to the owner, so the synthetic seed runs as
    mb_definer, the NOLOGIN role whose zz_definer_all policies reproduce the old superuser behaviour
    (0010, backlog S5). A superuser (CI, local) seeds as itself, as before."""
    su = conn.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()[0]
    has = conn.execute("SELECT 1 FROM pg_roles WHERE rolname = 'mb_definer'").fetchone()
    return bool(has) and not su


def seed_clock(raw: str | None) -> datetime | None:
    """M9-TZ: the one moment every relative time in the synthetic seed comes from (mb.seed_now(), 0027).
    MB_SEED_NOW lets a test harness fix it (ISO 8601 WITH an offset, e.g. 2026-12-15T16:45:00Z); a time
    without a zone is refused, because its moment would depend on the machine's zone."""
    if not raw:
        return None
    at = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
    if at.tzinfo is None or at.utcoffset() is None:
        raise ValueError("MB_SEED_NOW needs a zone offset (for example 2026-12-15T16:45:00Z)")
    return at


def apply(url: str, seed: bool = False, reset: bool = False, settings: SaasSettings | None = None, seed_now: datetime | None = None) -> list[str]:
    applied: list[str] = []
    st = settings or get_saas_settings()
    if seed and st.env == "prod":
        raise RuntimeError("production never loads the synthetic seed (--seed refused with SAAS_ENV=prod)")
    if st.env == "prod":
        # C10 (prod_guard): never Neon's default neondb_owner on neondb, never a role that bypasses FORCE RLS,
        # always the owner of the database the migrations go into. Checked before anything is created.
        prod_guard.require_database_role(url)
    seed_now = seed_now or seed_clock(os.environ.get("MB_SEED_NOW"))
    with psycopg.connect(url, autocommit=True, options="-c TimeZone=UTC") as conn:
        if seed:
            # One seed clock for every seed file (each runs in its own transaction, so its own now()).
            at = seed_now or conn.execute("SELECT now()").fetchone()[0]
            conn.execute("SELECT set_config('mb.seed_now', %s, false)", (at.isoformat(),))
        if reset:
            conn.execute("DROP SCHEMA IF EXISTS mb CASCADE; DROP SCHEMA IF EXISTS mb_auth CASCADE; DROP SCHEMA IF EXISTS mb_meta CASCADE")
        conn.execute(
            "CREATE SCHEMA IF NOT EXISTS mb_meta; CREATE TABLE IF NOT EXISTS mb_meta.schema_migrations (version TEXT PRIMARY KEY, checksum TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())"
        )
        done = {r[0]: r[1] for r in conn.execute("SELECT version, checksum FROM mb_meta.schema_migrations")}
        files = _files(MIGRATIONS_DIR) + (_files(SEED_DIR) if seed else [])
        for f in files:
            version = f"{f.parent.name}/{f.name}"
            body = f.read_text(encoding="utf-8")
            digest = hashlib.sha256(body.encode()).hexdigest()
            if version in done:
                if done[version] != digest:
                    raise RuntimeError(f"migration {version} changed after it was applied")
                continue
            # Seeds: mb_seal(...) calls become ciphertext here (S6). The checksum stays on the file
            # as written, so it does not depend on the key.
            run = fieldcrypt.seal_seed_sql(st, body) if f.parent == SEED_DIR else body
            with conn.transaction():
                as_definer = f.parent == SEED_DIR and _seed_as_definer(conn)
                if as_definer:
                    conn.execute("SET LOCAL ROLE mb_definer")
                conn.execute(run)
                if as_definer:
                    conn.execute("RESET ROLE")
                conn.execute("INSERT INTO mb_meta.schema_migrations (version, checksum) VALUES (%s, %s)", (version, digest))
            applied.append(version)
    return applied


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--seed", action="store_true", help="also load the synthetic seed")
    ap.add_argument("--reset", action="store_true", help="drop the SaaS schemas first (dev/test only)")
    a = ap.parse_args(argv)
    s = get_saas_settings()
    if a.reset and s.env not in ("dev", "test"):
        print("--reset is only allowed in dev or test", file=sys.stderr)
        return 2
    if a.seed and s.env == "prod":
        print("--seed is refused with SAAS_ENV=prod: production never loads the synthetic seed", file=sys.stderr)
        return 2
    try:
        applied = apply(s.database_url, seed=a.seed, reset=a.reset)
    except prod_guard.ProdStartRefused as e:
        print(str(e), file=sys.stderr)
        return 2
    for v in applied:
        print("applied", v)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
