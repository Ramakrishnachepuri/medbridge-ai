"""The review database workflows run only by hand or on a schedule (never on push or pull request),
keep encrypted artifacts 7 days, warn 9 and 3 days before the free DB expires, and the restore needs
the typed confirmation RESTORE. CI (.github/workflows/ci.yml) pushes saas-review."""

from __future__ import annotations

import re
from pathlib import Path

import pytest
import yaml

ROOT = Path(__file__).resolve().parents[2]
WF = ROOT / ".github" / "workflows"


def load(name: str) -> dict:
    data = yaml.safe_load((WF / name).read_text(encoding="utf-8"))
    data["on"] = data.pop(True, data.get("on"))  # YAML 1.1 reads the key `on` as True
    return data


@pytest.mark.parametrize("name", ["review-export.yml", "review-restore.yml", "review-health.yml", "review-jobs.yml"])
def test_never_on_push_or_pull_request(name):
    on = load(name)["on"]
    assert isinstance(on, dict)
    assert not {"push", "pull_request", "pull_request_target", "workflow_run"} & set(on), on
    assert "workflow_dispatch" in on


def test_export_schedule_retention_and_expiry_warnings():
    wf = load("review-export.yml")
    assert set(wf["on"]) == {"schedule", "workflow_dispatch"}
    steps = wf["jobs"]["export"]["steps"]
    up = next(s for s in steps if str(s.get("uses", "")).startswith("actions/upload-artifact"))
    assert up["with"]["retention-days"] == 7
    assert up["with"]["path"] == "export/*.enc*", "only the encrypted file and its checksum are uploaded"
    text = (WF / "review-export.yml").read_text(encoding="utf-8")
    assert "-le 9 ]" in text and "-le 3 ]" in text and "::warning::" in text and "::error::" in text
    assert "scripts/review-export.sh" in text
    assert wf["permissions"] == {"contents": "read"}


def test_restore_needs_typed_confirmation_and_manual_trigger():
    wf = load("review-restore.yml")
    assert set(wf["on"]) == {"workflow_dispatch"}
    assert wf["on"]["workflow_dispatch"]["inputs"]["confirm"]["required"] is True
    first = wf["jobs"]["restore"]["steps"][0]
    assert first["name"] == "Confirmation" and '"RESTORE"' in first["run"] and "exit 1" in first["run"]
    assert "scripts/review-restore.sh" in (WF / "review-restore.yml").read_text(encoding="utf-8")


def test_restore_script_refuses_a_database_that_is_not_empty():
    sh = (ROOT / "scripts" / "review-restore.sh").read_text(encoding="utf-8")
    assert "refusing: the target database is not empty" in sh and "exit 2" in sh
    assert "REPLACE_FRESH_SEED" not in sh


def test_ci_pushes_saas_review_and_runs_the_review_jobs():
    ci = load("ci.yml")
    assert "saas-review" in ci["on"]["push"]["branches"]
    for job in ("render-yaml", "backup-roundtrip", "docker", "e2e-review"):
        assert job in ci["jobs"], job


def test_review_jobs_scheduler_is_pinned_off_and_review_only():
    """GAPS (c): the retention job runner runs only with the repository variable REVIEW_JOB_SCHEDULER set to on, only
    with SAAS_ENV=review and the review job URL, never with a production secret or the owner URL."""
    wf = load("review-jobs.yml")
    job = wf["jobs"]["run-due"]
    assert job["if"] == "${{ vars.REVIEW_JOB_SCHEDULER == 'on' }}"
    run = [s for s in job["steps"] if s.get("name", "").startswith("Run the due jobs")][0]
    assert run["env"]["SAAS_ENV"] == "review" and run["env"]["SAAS_DATABASE_URL"] == "${{ secrets.REVIEW_JOB_DATABASE_URL }}"
    assert "python -m medbridge.saas.jobs run-due" in run["run"]
    text = (WF / "review-jobs.yml").read_text(encoding="utf-8")
    assert "PROD" not in text.replace("production", "") and "OWNER_DATABASE_URL" not in text
    assert wf["permissions"] == {"contents": "read"}


def test_review_jobs_passes_the_anchor_key_and_file_and_keeps_the_anchor():
    """wire-ux 10.16: the audit_anchor job gets the owner-held key and a file, and each run's anchor is uploaded."""
    wf = load("review-jobs.yml")
    steps = wf["jobs"]["run-due"]["steps"]
    run = next(s for s in steps if s.get("name") == "Run the due jobs (review only)")
    assert run["env"]["SAAS_AUDIT_ANCHOR_KEY"] == "${{ secrets.REVIEW_AUDIT_ANCHOR_KEY }}"
    anchor = run["env"]["SAAS_AUDIT_ANCHOR_FILE"]
    assert anchor.startswith("${{ runner.temp }}/") and anchor.endswith(".jsonl")
    keep = next(s for s in steps if s.get("name") == "Keep the signed audit anchor")
    assert re.fullmatch(r"actions/upload-artifact@[0-9a-f]{40}", keep["uses"]) and keep["if"] == "always()"
    assert keep["with"]["if-no-files-found"] == "warn"
    assert keep["with"]["path"] == anchor and keep["with"]["retention-days"] == 90
    assert keep["with"]["name"] == "audit-anchor-${{ github.run_id }}"
    assert steps.index(keep) == steps.index(run) + 1
