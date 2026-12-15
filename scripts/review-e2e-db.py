"""Review e2e only: per-test database isolation for frontend/e2e-review (M9 test isolation).

    python scripts/review-e2e-db.py snapshot   # once, in global-setup, after the five accounts are enrolled
    python scripts/review-e2e-db.py restore    # before EVERY test (e2e-review/fixtures.ts, auto fixture)
    python scripts/review-e2e-db.py seeded-at  # once, in global-setup: when the synthetic seed ran (read only)

snapshot copies the freshly migrated, seeded, bootstrapped and enrolled review database
(SAAS_DATABASE_URL) to <db>_pristine with CREATE DATABASE ... TEMPLATE. restore drops the test database
(WITH (FORCE): a request left running by a failed test is cut off too) and creates it again from
<db>_pristine. Everything a test can change lives in that database: appointments, slots, consents,
grants, sessions, TOTP last-used steps and the sign-in rate-limit buckets (auth.py _limit, shared
through the database). So a test that fails half-way, or one that books and never cancels, or one that
uses up an account's 5-per-5-minutes sign-in budget, leaves nothing for the next test. The limit itself
is untouched.

This is a test-harness script, not part of the API: no HTTP route reaches it, it is in no build, and it
refuses to run unless
  * REVIEW_E2E_ADMIN_URL is set (a maintenance login that may CREATE/DROP DATABASE: the throwaway CI
    service's postgres user, or the local throwaway server's), and
  * both URLs point at 127.0.0.1 / localhost, and
  * the database name contains "e2e" (review_e2e), so it can never touch a real review or production DB.
The API keeps using the Render-like non-superuser owner in SAAS_DATABASE_URL; the API opens a new
connection per transaction (saas/db.py, no pool), so it simply connects to the new copy.
Synthetic data only.
"""

from __future__ import annotations

import os
import sys
import time
from datetime import UTC
from urllib.parse import urlparse

import psycopg
from psycopg import sql

LOCAL = {"127.0.0.1", "localhost", "::1"}


def _fail(msg: str) -> None:
    print(f"review-e2e-db: {msg}", file=sys.stderr)
    sys.exit(2)


def _target() -> tuple[str, str]:
    app = os.environ.get("SAAS_DATABASE_URL", "")
    admin = os.environ.get("REVIEW_E2E_ADMIN_URL", "")
    if not app or not admin:
        _fail("set SAAS_DATABASE_URL and REVIEW_E2E_ADMIN_URL (review e2e only)")
    a, m = urlparse(app), urlparse(admin)
    if a.hostname not in LOCAL or m.hostname not in LOCAL or (a.port or 5432) != (m.port or 5432):
        _fail("refused: both URLs must be the same local throwaway PostgreSQL server")
    db = a.path.lstrip("/")
    if "e2e" not in db or not db.replace("_", "").isalnum():
        _fail(f"refused: {db!r} is not an e2e database")
    return admin, db


def _drop_connections(c, db: str) -> None:
    c.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = %s AND pid <> pg_backend_pid()", (db,))


def snapshot() -> None:
    admin, db = _target()
    pristine = db + "_pristine"
    with psycopg.connect(admin, autocommit=True) as c:
        owner = c.execute("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = %s", (db,)).fetchone()
        if not owner:
            _fail(f"no database {db}")
        c.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(pristine)))
        for i in range(50):  # the template must have no other session; the API holds none between requests
            _drop_connections(c, db)
            try:
                c.execute(sql.SQL("CREATE DATABASE {} TEMPLATE {} OWNER {}").format(sql.Identifier(pristine), sql.Identifier(db), sql.Identifier(owner[0])))
                break
            except psycopg.errors.ObjectInUse:
                if i == 49:
                    raise
                time.sleep(0.1)
        # nobody may connect to the snapshot itself (it stays an exact copy)
        c.execute(sql.SQL("ALTER DATABASE {} WITH ALLOW_CONNECTIONS false").format(sql.Identifier(pristine)))
    print(f"snapshot {db} -> {pristine}")


def restore() -> None:
    admin, db = _target()
    pristine = db + "_pristine"
    with psycopg.connect(admin, autocommit=True) as c:
        owner = c.execute("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = %s", (pristine,)).fetchone()
        if not owner:
            _fail(f"no snapshot {pristine}: global-setup takes it after enrolment")
        c.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(db)))
        c.execute(sql.SQL("CREATE DATABASE {} TEMPLATE {} OWNER {}").format(sql.Identifier(db), sql.Identifier(pristine), sql.Identifier(owner[0])))
    print(f"restored {db} from {pristine}")


# The seeded Dr Farah slot (db/seed/0001_synthetic.sql). Its created_at is the seed transaction's now(),
# the clock its starts_at (date_trunc('hour', now()) + interval '2 hours') was computed from.
SEED_FARAH_SLOT_ID = "12000000-0000-0000-0000-000000000001"


def seeded_at() -> None:
    """Print, as ISO 8601 UTC, when the synthetic seed ran (time-of-day RCA, m9/UI2-REPORT.md). Read only:
    the specs compute the clinic queue day of the seeded visit from it with the seed's own rounding
    (frontend/src/demo-env/seedClock.ts), instead of from the time the test happens to run."""
    admin, db = _target()
    u = urlparse(admin)
    with psycopg.connect(u._replace(path="/" + db).geturl(), autocommit=True) as c:
        row = c.execute("SELECT created_at FROM mb.slots WHERE id = %s", (SEED_FARAH_SLOT_ID,)).fetchone()
    if not row:
        _fail("the seeded Dr Farah slot is missing (seed not loaded?)")
    print(row[0].astimezone(UTC).isoformat().replace("+00:00", "Z"))


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "snapshot":
        snapshot()
    elif cmd == "restore":
        restore()
    elif cmd == "seeded-at":
        seeded_at()
    else:
        _fail("usage: review-e2e-db.py snapshot|restore|seeded-at")
