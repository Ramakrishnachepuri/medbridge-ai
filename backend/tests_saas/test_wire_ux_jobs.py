"""wire-ux 10.16: the retention jobs of P5.L and P5.S run through the scheduler entry point the review workflow calls
(`python -m medbridge.saas.jobs run-due`, here `jobs.main`), not only through run_due. Proves on a fresh database
(synthetic, never production): rec_purge_due runs and leaves one job.run success row; audit_anchor, given the owner-held
key and file (SAAS_AUDIT_ANCHOR_KEY, SAAS_AUDIT_ANCHOR_FILE, as .github/workflows/review-jobs.yml passes them), appends
one anchor line whose signature holds with that key and fails with another; without the key it is reported unavailable
with the reason, not failed and not skipped; and the entry point still refuses production.
"""

from __future__ import annotations

import json

import pytest

from medbridge.saas import audit_anchor, jobs, settings

from .test_gaps import _audits_job, _one
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

KEY = "synthetic-anchor-key-for-tests-only-0123456789"


@pytest.fixture
def review_like(prod_db, monkeypatch):  # noqa: F811
    monkeypatch.setenv("SAAS_ENV", "test")
    monkeypatch.setenv("SAAS_FLAG_JOB_SCHEDULER", "on")
    settings.get_saas_settings.cache_clear()
    yield prod_db
    settings.get_saas_settings.cache_clear()


def _one_event(url: str) -> None:
    """One synthetic audit row for the platform tenant, so the chain has a head to anchor."""
    with _db(url, autocommit=True) as c:
        c.execute(
            "INSERT INTO mb.audit_log (tenant_id, action, entity_type, details)"
            " SELECT id, 'test.event', 'test', '{\"wire_ux\": 1016}'::jsonb FROM mb.tenants WHERE kind = 'platform'"
        )


def _lines(out: str) -> dict:
    return {x["job"]: x for x in (json.loads(s) for s in out.strip().splitlines() if s.startswith("{"))}


def test_entry_point_runs_rec_purge_due(review_like, capsys):
    assert _one(review_like, "SELECT to_regprocedure('mb.rec_purge_due(integer)') IS NOT NULL")[0] is True
    assert jobs.main(["run-due", "--only", "rec_purge_due"]) == 0
    out = _lines(capsys.readouterr().out)
    assert set(out) == {"rec_purge_due"}
    assert out["rec_purge_due"]["result"] == "ran" and isinstance(out["rec_purge_due"]["counts"], dict)
    assert [tuple(r) for r in _audits_job(review_like)] == [("rec_purge_due", "success")]


def test_entry_point_takes_a_signed_audit_anchor(review_like, monkeypatch, tmp_path, capsys):
    _one_event(review_like)
    f = tmp_path / "anchor" / "audit-anchors.jsonl"
    monkeypatch.setenv("SAAS_AUDIT_ANCHOR_KEY", KEY)
    monkeypatch.setenv("SAAS_AUDIT_ANCHOR_FILE", str(f))
    assert jobs.main(["run-due", "--only", "audit_anchor"]) == 0
    out = _lines(capsys.readouterr().out)
    assert out["audit_anchor"]["result"] == "ran"
    good, problems = audit_anchor.load(f, KEY.encode())
    assert len(good) == 1 and problems == []
    assert good[0]["head_hash"] == out["audit_anchor"]["counts"]["head_hash"]
    bad_good, bad_problems = audit_anchor.load(f, b"another-key-another-key-another-key-0000")
    assert bad_good == [] and len(bad_problems) == 1
    assert [tuple(r) for r in _audits_job(review_like)] == [("audit_anchor", "success")]
    # a second scheduled run appends; the file keeps every anchor
    assert jobs.main(["run-due", "--only", "audit_anchor"]) == 0
    assert len(audit_anchor.load(f, KEY.encode())[0]) == 2


def test_entry_point_anchor_fails_on_an_empty_audit_log_by_design(review_like, monkeypatch, tmp_path, capsys):
    """mb.audit_anchor_take refuses an empty chain ('the audit log is empty'): the run is an error, exit 1, nothing
    written to the file; the review database always has audit rows, so this shows only on a fresh database."""
    assert _one(review_like, "SELECT count(*) FROM mb.audit_log")[0] == 0
    monkeypatch.setenv("SAAS_AUDIT_ANCHOR_KEY", KEY)
    monkeypatch.setenv("SAAS_AUDIT_ANCHOR_FILE", str(tmp_path / "a.jsonl"))
    assert jobs.main(["run-due", "--only", "audit_anchor"]) == 1
    out = _lines(capsys.readouterr().out)
    assert out["audit_anchor"]["result"] == "error"
    assert not (tmp_path / "a.jsonl").exists()


def test_entry_point_reports_the_anchor_unavailable_without_its_key(review_like, monkeypatch, tmp_path, capsys):
    monkeypatch.delenv("SAAS_AUDIT_ANCHOR_KEY", raising=False)
    monkeypatch.setenv("SAAS_AUDIT_ANCHOR_FILE", str(tmp_path / "a.jsonl"))
    assert jobs.main(["run-due", "--only", "audit_anchor"]) == 0
    out = _lines(capsys.readouterr().out)
    assert out["audit_anchor"]["result"] == "unavailable" and "SAAS_AUDIT_ANCHOR_KEY" in out["audit_anchor"]["reason"]
    assert not (tmp_path / "a.jsonl").exists()
    assert [tuple(r) for r in _audits_job(review_like)] == [("audit_anchor", "denied")]


def test_entry_point_refuses_production(review_like, monkeypatch):
    monkeypatch.setenv("SAAS_ENV", "prod")
    settings.get_saas_settings.cache_clear()
    assert jobs.main(["run-due", "--only", "rec_purge_due"]) == 2
    assert _audits_job(review_like) == []
