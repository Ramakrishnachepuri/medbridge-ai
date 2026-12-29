"""P5.S job entry points (rows 10.11, 10.12, 10.16). Run by the owner or a scheduler; nothing here runs inside the
API, and nothing runs on its own: Render Free has no cron jobs, so until a scheduler is approved the owner runs these
by hand (docs/security/INCIDENT-RESPONSE.md section 6 lists the routine). Each command uses SAAS_DATABASE_URL and
works through the job role ``mb_job`` (SECURITY DEFINER functions only); output is one JSON object, counts only.

    python -m medbridge.saas.security_jobs anchor --file PATH     audit anchor: record it, append it signed to PATH
    python -m medbridge.saas.security_jobs retention [--limit N]  purge bin files whose 30 days passed (rec_purge_due)
    python -m medbridge.saas.security_jobs check [--hours H]      security signals against thresholds (alerts)

``anchor`` needs SAAS_AUDIT_ANCHOR_KEY (owner-held, at least 32 characters; never stored in the database) and
refuses before touching the database when it is missing. Exit code 0 when the job succeeded and, for ``check``, no
alert was raised; 1 otherwise.
"""

from __future__ import annotations

import argparse
import json
import sys

from . import audit_anchor, security_check
from .db import tx


def take_anchor(db_url: str, path: str, key: bytes) -> dict:
    ref = "file:" + "".join(ch for ch in path.rsplit("/", 1)[-1] if ch.isalnum() or ch in "._-")[:100]
    with tx("mb_job", url=db_url) as cur:
        cur.execute("SELECT mb.audit_anchor_take(%s) AS a", (ref,))
        a = cur.fetchone()["a"]
    return audit_anchor.append(path, a, key)


def retention(db_url: str, limit: int = 200) -> dict:
    with tx("mb_job", url=db_url) as cur:
        cur.execute("SELECT mb.rec_purge_due(%s) AS r", (limit,))
        return cur.fetchone()["r"]


def main(argv: list[str] | None = None) -> int:
    from .settings import get_saas_settings

    ap = argparse.ArgumentParser(prog="security_jobs")
    sub = ap.add_subparsers(dest="cmd", required=True)
    a = sub.add_parser("anchor")
    a.add_argument("--file", required=True)
    r = sub.add_parser("retention")
    r.add_argument("--limit", type=int, default=200)
    c = sub.add_parser("check")
    c.add_argument("--hours", type=int, default=24)
    c.add_argument("--no-chain", action="store_true")
    ns = ap.parse_args(argv)
    if ns.cmd == "anchor":
        key = audit_anchor.key_from_env()  # refuses before any database work
        s = get_saas_settings()
        out, ok = take_anchor(s.database_url, ns.file, key), True
    elif ns.cmd == "retention":
        s = get_saas_settings()
        out, ok = retention(s.database_url, ns.limit), True
    else:
        s = get_saas_settings()
        out = security_check.run(s.database_url, s.env, ns.hours, verify_chain=not ns.no_chain)
        ok = out["ok"]
    print(json.dumps(out, default=str, sort_keys=True))
    return 0 if ok else 1


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
