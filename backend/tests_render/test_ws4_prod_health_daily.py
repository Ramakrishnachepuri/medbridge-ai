"""WS4 10.12: the once-a-day production health check is read-only, scheduled only (never push, pull request or a
manual dispatch), at most once a day, gated by the repository variable PROD_HEALTH_DAILY, and its script sends only
GET requests with no secret."""

from __future__ import annotations

import re
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]


def test_workflow_is_daily_scheduled_only_and_gated():
    wf = yaml.safe_load((ROOT / ".github" / "workflows" / "prod-health-daily.yml").read_text(encoding="utf-8"))
    on = wf[True] if True in wf else wf["on"]
    assert set(on) == {"schedule"}
    (cron,) = [s["cron"] for s in on["schedule"]]
    minute, hour = cron.split()[:2]
    assert minute.isdigit() and hour.isdigit()  # exactly one run a day
    job = wf["jobs"]["health"]
    assert job["if"] == "${{ vars.PROD_HEALTH_DAILY == 'on' }}"
    assert wf["permissions"] == {"contents": "read"}
    assert all("secrets." not in str(s) for s in job["steps"])


def test_script_is_get_only_without_secrets():
    src = (ROOT / "scripts" / "prod" / "daily-health.sh").read_text(encoding="utf-8")
    assert not re.search(r"-X\s*(POST|PUT|PATCH|DELETE)|--data|-d\s|Authorization|Cookie|TOKEN|PASSWORD", src)
