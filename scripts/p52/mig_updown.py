"""Local check (P5.2): every migration up, 0063 down, up again, on a throwaway PostgreSQL. Prints table counts."""
import sys
from pathlib import Path

import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from medbridge.saas import migrate  # noqa: E402

ADMIN = sys.argv[1]
DB = "p52_mig"
ROOT = Path(__file__).resolve().parents[2]
with psycopg.connect(ADMIN, autocommit=True) as c:
    c.execute(f"DROP DATABASE IF EXISTS {DB}")
    c.execute(f"CREATE DATABASE {DB}")
url = ADMIN.rsplit("/", 1)[0] + "/" + DB


def tables() -> tuple[int, bool]:
    with psycopg.connect(url) as c:
        n = c.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb','mb_auth','mb_meta')").fetchone()[0]
        g = c.execute("SELECT to_regclass('mb.guidance_sessions') IS NOT NULL").fetchone()[0]
        return n, g


applied = migrate.apply(url, seed=True)
print("up", len(applied), "files; last", applied[-1] if applied else None, "tables", tables())
with psycopg.connect(url, autocommit=True) as c:
    c.execute((ROOT / "db/down/0063_p52_guidance_sessions.down.sql").read_text())
print("down tables", tables())
again = migrate.apply(url, seed=False)
print("up again", again, "tables", tables())
