"""Review e2e only: per-test database isolation for frontend/e2e-review (M9 test isolation).

    python scripts/review-e2e-db.py snapshot   # once, in global-setup, after the five accounts are enrolled
    python scripts/review-e2e-db.py restore    # before EVERY test (e2e-review/fixtures.ts, auto fixture)
    python scripts/review-e2e-db.py sessions <email> idle|absolute|revoke|stale   # M9 DEC-7 (session.spec.ts)

sessions moves one account's live sessions past the idle window (their refresh tokens become 31 minutes
old) or past the absolute limit (expires_at in the past), or revokes them, so the session e2e can check
that a reload then signs the person out, without waiting 30 minutes or changing any limit. stale moves
the last code entry of those sessions (mfa_at, auth_at, reauth_at) 6 minutes back, past the 5-minute fresh identity
window, so "Sign out on other devices" must go through the confirm step; the window itself is unchanged.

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


def sessions(email: str, what: str) -> None:
    admin, db = _target()
    sets = {
        "idle": "UPDATE mb_auth.refresh_tokens t SET created_at = now() - interval '31 minutes' FROM mb_auth.sessions s, mb.users u"
        " WHERE s.id = t.session_id AND u.id = s.user_id AND u.email = %s AND s.revoked_at IS NULL",
        "absolute": "UPDATE mb_auth.sessions s SET expires_at = now() - interval '1 second' FROM mb.users u WHERE u.id = s.user_id AND u.email = %s AND s.revoked_at IS NULL",
        "revoke": "UPDATE mb_auth.sessions s SET revoked_at = now() FROM mb.users u WHERE u.id = s.user_id AND u.email = %s AND s.revoked_at IS NULL",
        # M10 Phase 2a: the sign-in step's own time (auth_at, 0029) moves back with mfa_at, so FR-19 step-up applies too
        "stale": "UPDATE mb_auth.sessions s SET mfa_at = s.mfa_at - interval '6 minutes', auth_at = s.auth_at - interval '6 minutes', reauth_at = NULL FROM mb.users u"
        " WHERE u.id = s.user_id AND u.email = %s AND s.revoked_at IS NULL AND s.mfa_at IS NOT NULL",
    }
    if what not in sets or not email.endswith("@example.test"):
        _fail("usage: review-e2e-db.py sessions <synthetic @example.test email> idle|absolute|revoke|stale")
    url = admin.rsplit("/", 1)[0] + "/" + db
    with psycopg.connect(url, autocommit=True) as c:
        n = c.execute(sets[what], (email,)).rowcount
    if n < 1:
        _fail(f"no live session of {email} to change")
    print(f"sessions {what}: {n}")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "snapshot":
        snapshot()
    elif cmd == "restore":
        restore()
    elif cmd == "sessions" and len(sys.argv) == 4:
        sessions(sys.argv[2], sys.argv[3])
    else:
        _fail("usage: review-e2e-db.py snapshot|restore|sessions <email> idle|absolute|revoke")
