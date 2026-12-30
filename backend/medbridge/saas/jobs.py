"""GAPS (c), row 10.16: a free scheduler for the retention jobs, behind SAAS_FLAG_JOB_SCHEDULER (pinned off in
render.production.yaml) and never on production (SAAS_ENV=prod is refused whatever the flag says).

Nothing here runs inside the API and nothing runs on its own. The runner is this command, started by hand or by the
GitHub Actions workflow `.github/workflows/review-jobs.yml` against the REVIEW stack only (repository variable
REVIEW_JOB_SCHEDULER must be `on`; GitHub runs a schedule only from the default branch, so the file does nothing on
a feature branch):

    python -m medbridge.saas.jobs list       every registered job, and whether it can run on this database
    python -m medbridge.saas.jobs run-due    run every available job once (one JSON line per job, counts only)

Each job runs through the job role `mb_job` (SECURITY DEFINER entry points only) in its own transaction, under the
same advisory lock its admin button uses, and leaves one audit row `job.run` (outcome success, denied when the job is
not available on this database, error when it failed), so a run can be checked afterwards. The database URL needs a
login that may SET ROLE mb_job (the owner creates one for the review stack; the API login mb_api is not a member).

Registered jobs, by name (a job whose entry point is not in this database is reported `unavailable`; it is not a
failure and it is not skipped silently; it is picked up by name once the module that brings it is merged):

    retention_sweep        0021 rights_retention_sweep through 0070 job_retention_sweep() (P4.3 button's sweep)
    account_deletion_due   GAPS (d): real-user deletions whose grace period has ended (0070); also needs
                           SAAS_FLAG_ACCOUNT_DELETION on and is never run on the review site
    rec_purge_due          P5.L records library bin purge, mb.rec_purge_due(limit) (migration of saas-p5-l)
    audit_anchor           P5.S audit anchor, mb.audit_anchor_take(ref) plus medbridge.saas.security_jobs and the
                           owner-held SAAS_AUDIT_ANCHOR_KEY and SAAS_AUDIT_ANCHOR_FILE (saas-p5-s)
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import os
import sys
from collections.abc import Callable
from dataclasses import dataclass

from .db import tx


class JobsRefused(Exception):
    pass


@dataclass(frozen=True)
class Job:
    name: str
    source: str
    entry: str  # regprocedure that must exist in the database
    run: Callable[[str], dict]
    extra: Callable[[], str | None] = lambda: None  # a reason it cannot run here, other than the database


def _one(url: str, sql: str, args: tuple = ()) -> dict:
    with tx("mb_job", url=url) as cur:
        cur.execute(sql, args)
        return cur.fetchone()["r"]


def _anchor(url: str) -> dict:
    from . import audit_anchor, security_jobs  # type: ignore[attr-defined]  # saas-p5-s

    return security_jobs.take_anchor(url, os.environ["SAAS_AUDIT_ANCHOR_FILE"], audit_anchor.key_from_env())


def _anchor_extra() -> str | None:
    if importlib.util.find_spec("medbridge.saas.security_jobs") is None:
        return "module medbridge.saas.security_jobs is not in this build"
    if not os.environ.get("SAAS_AUDIT_ANCHOR_KEY") or not os.environ.get("SAAS_AUDIT_ANCHOR_FILE"):
        return "SAAS_AUDIT_ANCHOR_KEY and SAAS_AUDIT_ANCHOR_FILE are not set"
    return None


def registry(flags, env: str) -> list[Job]:
    def deletion_extra() -> str | None:
        if not flags.account_deletion:
            return "SAAS_FLAG_ACCOUNT_DELETION is off"
        if env == "review":
            return "account deletion is never run on the review site"
        return None

    return [
        Job("retention_sweep", "P4.3 / 0021", "mb.job_retention_sweep()", lambda u: _one(u, "SELECT mb.job_retention_sweep() AS r")),
        Job("account_deletion_due", "GAPS (d) / 0070", "mb.job_account_deletion_due(integer)", lambda u: _one(u, "SELECT mb.job_account_deletion_due(20) AS r"), deletion_extra),
        Job("rec_purge_due", "P5.L", "mb.rec_purge_due(integer)", lambda u: _one(u, "SELECT mb.rec_purge_due(200) AS r")),
        Job("audit_anchor", "P5.S", "mb.audit_anchor_take(text)", _anchor, _anchor_extra),
    ]


def availability(url: str, jobs: list[Job]) -> dict[str, str | None]:
    """name -> None when it can run here, else the reason (plain words, no values)."""
    out: dict[str, str | None] = {}
    with tx("mb_job", url=url) as cur:
        for j in jobs:
            cur.execute("SELECT to_regprocedure(%s) IS NOT NULL AS ok", (j.entry,))
            out[j.name] = None if cur.fetchone()["ok"] else f"{j.entry} is not in this database"
    for j in jobs:
        if out[j.name] is None:
            out[j.name] = j.extra()
    return out


def _record(url: str, name: str, outcome: str, details: dict) -> None:
    with tx("mb_job", url=url) as cur:
        cur.execute("SELECT mb.job_record(%s, %s, %s::jsonb)", (name, outcome, json.dumps(details)))


def guard(flags, env: str) -> None:
    if env == "prod":
        raise JobsRefused("refused: the job runner never runs on production (review stack only)")
    if not flags.job_scheduler:
        raise JobsRefused("refused: SAAS_FLAG_JOB_SCHEDULER is off")


def run_due(url: str, flags, env: str, only: str | None = None) -> list[dict]:
    guard(flags, env)
    jobs = [j for j in registry(flags, env) if only in (None, j.name)]
    if not jobs:
        raise JobsRefused("refused: no such job")
    why = availability(url, jobs)
    results: list[dict] = []
    for j in jobs:
        if why[j.name]:
            _record(url, j.name, "denied", {"result": "unavailable", "source": j.source})
            results.append({"job": j.name, "source": j.source, "result": "unavailable", "reason": why[j.name]})
            continue
        try:
            counts = j.run(url)
        except Exception as e:  # noqa: BLE001 - one job's failure is recorded and the others still run
            _record(url, j.name, "error", {"result": "error", "source": j.source, "error": type(e).__name__})
            results.append({"job": j.name, "source": j.source, "result": "error", "error": type(e).__name__})
            continue
        _record(url, j.name, "success", {"result": "ran", "source": j.source, "counts": counts})
        results.append({"job": j.name, "source": j.source, "result": "ran", "counts": counts})
    return results


def main(argv: list[str] | None = None) -> int:
    from . import flags as m10_flags
    from .settings import get_saas_settings

    ap = argparse.ArgumentParser(prog="jobs")
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("list")
    r = sub.add_parser("run-due")
    r.add_argument("--only", default=None)
    ns = ap.parse_args(argv)
    s = get_saas_settings()
    f = m10_flags.load(s.env)
    try:
        if ns.cmd == "list":
            guard(f, s.env)
            jobs = registry(f, s.env)
            why = availability(s.database_url, jobs)
            for j in jobs:
                print(json.dumps({"job": j.name, "source": j.source, "available": why[j.name] is None, "reason": why[j.name]}))
            return 0
        results = run_due(s.database_url, f, s.env, ns.only)
    except JobsRefused as e:
        print(str(e), file=sys.stderr)
        return 2
    for x in results:
        print(json.dumps(x, default=str))
    return 1 if any(x["result"] == "error" for x in results) else 0


if __name__ == "__main__":
    raise SystemExit(main())
