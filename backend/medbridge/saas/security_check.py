"""P5.S row 10.12: monitoring and alerts for the security signals, $0 (no paid monitoring service).

``run(db_url, env)`` reads counts only (``mb.sec_signal_counts``, 0068, job role; no person, no content), checks the
audit chain (``audit_verify``) and compares each signal with its threshold. Each alert is one short code with a
number, sent through the ``ErrorReporter`` adapter (``SAAS_MONITORING_ADAPTER``: ``noop`` by default, ``log`` writes
one scrubbed line; ``sentry`` needs paid activation) and returned for the job's output. Nothing here changes data.

Thresholds (environment, whole numbers; defaults in brackets):

* ``SAAS_ALERT_DENIED_PER_DAY`` [200]: refused actions in the audit log in the window (probing, IDOR attempts);
* ``SAAS_ALERT_QUARANTINE_PER_DAY`` [5]: uploads held for a safety check in the window;
* ``SAAS_ALERT_SIGNIN_LIMITER_PER_DAY`` [500]: rows the sign-in limiter wrote in the window (brute force);
* storage: the platform alert level of the blob store (``SAAS_BLOB_ALERT_MB``, D21: 300 MB of 400 MB);
* ``SAAS_ALERT_ANCHOR_MAX_AGE_HOURS`` [26]: the newest audit anchor is older than this, or there is none;
* any audit chain problem is always an alert.

    python -m medbridge.saas.security_jobs check [--hours 24]
"""

from __future__ import annotations

import os
import re

import psycopg

from . import audit_verify
from .db import tx
from .providers import blob_store

DEFAULTS = {"SAAS_ALERT_DENIED_PER_DAY": 200, "SAAS_ALERT_QUARANTINE_PER_DAY": 5, "SAAS_ALERT_SIGNIN_LIMITER_PER_DAY": 500, "SAAS_ALERT_ANCHOR_MAX_AGE_HOURS": 26}


def thresholds(env: dict | None = None) -> dict[str, int]:
    e = env if env is not None else os.environ
    out = {}
    for k, d in DEFAULTS.items():
        raw = str(e.get(k, "")).strip()
        if raw and (not re.fullmatch(r"\d{1,9}", raw) or int(raw) <= 0):
            raise ValueError(f"{k} must be a whole number above 0")
        out[k] = int(raw) if raw else d
    return out


def evaluate(counts: dict, chain: dict | None, th: dict[str, int], storage_alert_bytes: int) -> list[dict]:
    """Pure: counts and chain result in, alerts out (code, value, threshold)."""
    scale = max(1, int(counts.get("hours", 24))) / 24.0  # per-day thresholds scaled to the window
    alerts: list[dict] = []

    def over(code: str, value, limit) -> None:
        alerts.append({"code": code, "value": value, "threshold": limit})

    lim = round(th["SAAS_ALERT_DENIED_PER_DAY"] * scale)
    if counts.get("denied_total", 0) > lim:
        over("denied_actions_high", counts["denied_total"], lim)
    lim = round(th["SAAS_ALERT_QUARANTINE_PER_DAY"] * scale)
    if counts.get("quarantined_new", 0) > lim:
        over("quarantine_high", counts["quarantined_new"], lim)
    lim = round(th["SAAS_ALERT_SIGNIN_LIMITER_PER_DAY"] * scale)
    if counts.get("signin_limiter_rows", 0) > lim:
        over("signin_attempts_high", counts["signin_limiter_rows"], lim)
    if counts.get("storage_bytes", 0) >= storage_alert_bytes:
        over("storage_high", counts["storage_bytes"], storage_alert_bytes)
    age = counts.get("last_anchor_age_hours")
    if age is None:
        over("anchor_missing", None, th["SAAS_ALERT_ANCHOR_MAX_AGE_HOURS"])
    elif float(age) > th["SAAS_ALERT_ANCHOR_MAX_AGE_HOURS"]:
        over("anchor_overdue", float(age), th["SAAS_ALERT_ANCHOR_MAX_AGE_HOURS"])
    if chain is not None and not chain.get("ok", False):
        over("audit_chain_broken", len(chain.get("problems", [])), 0)
    return alerts


def run(db_url: str, env: str, hours: int = 24, reporter=None, verify_chain: bool = True) -> dict:
    with tx("mb_job", url=db_url) as cur:
        cur.execute("SELECT mb.sec_signal_counts(%s) AS c", (hours,))
        counts = cur.fetchone()["c"]
    chain = None
    if verify_chain:
        with psycopg.connect(db_url) as c:
            res = audit_verify.verify(audit_verify.as_reader(c))
        chain = {"ok": res["ok"], "rows": res["rows"], "problems": res["problems"][:20]}
    alerts = evaluate(counts, chain, thresholds(), blob_store.Caps.from_env().alert_at)
    if reporter is None:
        from . import providers

        reporter = providers.make("monitoring", env)
    for a in alerts:
        reporter.capture(f"security_alert:{a['code']}", {"service": "security", "status": a["code"]})
    return {"ok": not alerts, "alerts": alerts, "counts": counts, "chain": chain}
