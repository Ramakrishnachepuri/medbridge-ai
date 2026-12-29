"""P5.S rows 10.11 and 10.12: audit anchors (0068) kept outside the database, and the security check.

* audit_anchor_take() (job role only) records the chain head, writes an 'audit.anchor' audit row, and the job appends
  the anchor, HMAC-signed with an owner-held key, to a file outside the database;
* audit_anchors is append-only, under forced RLS, with no privilege for the API roles;
* a cut tail or a deleted middle row behind an anchor fails verification against the anchor file, which the chain
  alone could not show (test_audit_immutability: test_tail_truncation_is_invisible_without_an_external_anchor);
* a forged or edited anchor line is refused;
* the security check reads counts only and raises the documented alerts.
"""

from __future__ import annotations

import json

import psycopg
import pytest

from medbridge.saas import audit_anchor, security_check, security_jobs
from medbridge.saas.audit_verify import verify

from .conftest import T
from .p5l_helpers import delete, flag_on, pdf, up  # noqa: F401 - flag_on is a fixture

KEY = b"synthetic-anchor-key-for-tests-only-0123456789"
API_ROLES = ["mb_app", "mb_ai", "mb_auth", "mb_api"]


def _events(owner, n=3):
    for i in range(n):
        owner.execute("INSERT INTO mb.audit_log (tenant_id, action, entity_type, details) VALUES (%s, 'test.event', 'test', %s::jsonb)", (T["platform"], f'{{"p5s": {i}}}'))


def test_anchor_is_recorded_in_the_table_the_chain_and_the_signed_file(db_url, owner, tmp_path):
    _events(owner)
    head = verify(owner)["head"]
    path = tmp_path / "anchors.jsonl"
    line = security_jobs.take_anchor(db_url, str(path), KEY)
    assert line["head_id"] == head[0] and line["head_hash"] == head[1] and line["rows"] == verify(owner)["rows"] - 1  # the anchor row itself comes after
    rec = owner.execute("SELECT head_id, encode(head_hash, 'hex'), row_count, external_ref, tenant_id::text FROM mb.audit_anchors").fetchall()
    assert rec == [(head[0], head[1], line["rows"], "file:anchors.jsonl", T["platform"])]
    a = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'audit.anchor'").fetchone()[0]
    assert a == {"head_id": head[0], "head_hash": head[1], "rows": line["rows"]}
    good, problems = audit_anchor.load(path, KEY)
    assert problems == [] and good == [line]
    assert verify(owner, anchors=good)["ok"]


def test_cut_tail_and_deleted_middle_row_fail_against_the_anchor_file(db_url, owner, dba, tmp_path):
    _events(owner, 4)
    path = tmp_path / "a.jsonl"
    security_jobs.take_anchor(db_url, str(path), KEY)
    good, _ = audit_anchor.load(path, KEY)
    head = good[0]["head_id"]
    dba.execute("ALTER TABLE mb.audit_log DISABLE TRIGGER audit_no_update")
    try:
        # cut the tail back to before the anchored head: the chain alone stays valid
        owner.execute("DELETE FROM mb.audit_log WHERE id >= %s", (head,))
    finally:
        dba.execute("ALTER TABLE mb.audit_log ENABLE TRIGGER audit_no_update")
    assert verify(owner)["ok"]  # what the chain alone says
    res = verify(owner, anchors=good)
    assert not res["ok"] and res["problems"] == [f"anchor {good[0]['id']}: head row {head} missing or changed"]


def test_deleted_middle_row_is_named_by_the_row_count(db_url, owner, dba, tmp_path):
    _events(owner, 4)
    path = tmp_path / "a.jsonl"
    security_jobs.take_anchor(db_url, str(path), KEY)
    good, _ = audit_anchor.load(path, KEY)
    mid = owner.execute("SELECT min(id) FROM mb.audit_log WHERE action = 'test.event'").fetchone()[0]
    dba.execute("ALTER TABLE mb.audit_log DISABLE TRIGGER audit_no_update")
    try:
        owner.execute("DELETE FROM mb.audit_log WHERE id = %s", (mid,))
    finally:
        dba.execute("ALTER TABLE mb.audit_log ENABLE TRIGGER audit_no_update")
    res = verify(owner, anchors=good)
    assert not res["ok"] and f"anchor {good[0]['id']}: rows up to {good[0]['head_id']} no longer number {good[0]['rows']}" in res["problems"]


def test_forged_or_edited_anchor_lines_are_refused(tmp_path):
    a = {"id": 1, "taken_at": "2026-12-29T00:00:00Z", "head_id": 9, "head_hash": "a" * 64, "rows": 9}
    p = tmp_path / "f.jsonl"
    audit_anchor.append(p, a, KEY)
    edited = json.loads(p.read_text())
    edited["head_hash"] = "b" * 64
    forged = audit_anchor.sign({**a, "id": 2}, b"another-key-the-attacker-made-up-000000")
    p.write_text(p.read_text() + json.dumps(edited) + "\n" + json.dumps(forged) + "\nnot json\n")
    good, problems = audit_anchor.load(p, KEY)
    assert [g["id"] for g in good] == [1]
    assert problems == ["anchor file line 2: signature does not match", "anchor file line 3: signature does not match", "anchor file line 4: signature does not match"]


def test_the_anchor_job_refuses_without_the_owner_key(db_url, owner, monkeypatch, tmp_path):
    monkeypatch.delenv("SAAS_AUDIT_ANCHOR_KEY", raising=False)
    with pytest.raises(audit_anchor.AnchorKeyMissing):
        security_jobs.main(["anchor", "--file", str(tmp_path / "x.jsonl")])
    monkeypatch.setenv("SAAS_AUDIT_ANCHOR_KEY", "short")
    with pytest.raises(audit_anchor.AnchorKeyMissing):
        security_jobs.main(["anchor", "--file", str(tmp_path / "x.jsonl")])
    assert owner.execute("SELECT count(*) FROM mb.audit_anchors").fetchone()[0] == 0  # nothing touched
    assert not (tmp_path / "x.jsonl").exists()
    monkeypatch.setenv("SAAS_AUDIT_ANCHOR_KEY", KEY.decode())
    with pytest.raises(psycopg.errors.RaiseException, match="the audit log is empty"):  # nothing to anchor yet
        security_jobs.main(["anchor", "--file", str(tmp_path / "x.jsonl")])
    assert owner.execute("SELECT count(*) FROM mb.audit_anchors").fetchone()[0] == 0
    assert not (tmp_path / "x.jsonl").exists()
    _events(owner)
    assert security_jobs.main(["anchor", "--file", str(tmp_path / "x.jsonl")]) == 0
    assert len(audit_anchor.load(tmp_path / "x.jsonl", KEY)[0]) == 1


@pytest.mark.parametrize("stmt", ["UPDATE mb.audit_anchors SET row_count = 1", "DELETE FROM mb.audit_anchors", "TRUNCATE mb.audit_anchors"])
def test_anchors_are_append_only_even_for_the_owner(db_url, owner, stmt, tmp_path):
    _events(owner, 1)
    security_jobs.take_anchor(db_url, str(tmp_path / "a.jsonl"), KEY)
    with pytest.raises(psycopg.errors.RaiseException, match="audit anchors are append-only"):
        owner.execute(stmt)


@pytest.mark.parametrize("role", API_ROLES)
def test_api_roles_cannot_read_write_or_take_anchors(owner, role):
    owner.execute(f"SET ROLE {role}")
    for sql in ("SELECT * FROM mb.audit_anchors", "SELECT mb.audit_anchor_take(NULL)", "SELECT mb.sec_signal_counts(24)", "SELECT mb.audit_anchors_list(5)"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            owner.execute(sql)
    owner.execute("RESET ROLE")


def test_table_has_tenant_id_and_forced_rls(owner):
    row = owner.execute(
        "SELECT c.relrowsecurity, c.relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'mb' AND c.relname = 'audit_anchors'"
    ).fetchone()
    assert row == (True, True)
    cols = {r[0] for r in owner.execute("SELECT column_name FROM information_schema.columns WHERE table_schema = 'mb' AND table_name = 'audit_anchors'")}
    assert {"tenant_id", "head_id", "head_hash", "row_count"} <= cols


def test_signal_counts_are_counts_only_and_job_only(db_url, owner):
    owner.execute("SET ROLE mb_job")
    c = owner.execute("SELECT mb.sec_signal_counts(24)").fetchone()[0]
    owner.execute("RESET ROLE")
    assert set(c) == {"hours", "denied_total", "denied_by_action", "quarantined_new", "quarantined_held", "storage_bytes", "signin_limiter_rows", "last_anchor_age_hours"}
    assert all(isinstance(v, int) for v in c["denied_by_action"].values()) and c["last_anchor_age_hours"] is None and c["hours"] == 24


def test_evaluate_raises_each_documented_alert():
    th = security_check.thresholds({})
    quiet = {"hours": 24, "denied_total": 3, "quarantined_new": 0, "signin_limiter_rows": 10, "storage_bytes": 1, "last_anchor_age_hours": 2.0}
    assert security_check.evaluate(quiet, {"ok": True}, th, 300) == []
    loud = {"hours": 24, "denied_total": 201, "quarantined_new": 6, "signin_limiter_rows": 501, "storage_bytes": 300, "last_anchor_age_hours": 27.5}
    codes = [a["code"] for a in security_check.evaluate(loud, {"ok": False, "problems": ["row 4: link to previous row broken"]}, th, 300)]
    assert codes == ["denied_actions_high", "quarantine_high", "signin_attempts_high", "storage_high", "anchor_overdue", "audit_chain_broken"]
    assert [a["code"] for a in security_check.evaluate({**quiet, "last_anchor_age_hours": None}, None, th, 300)] == ["anchor_missing"]
    half = {**quiet, "hours": 12, "denied_total": 101}  # per-day thresholds scale with the window
    assert [a["code"] for a in security_check.evaluate(half, None, th, 300)] == ["denied_actions_high"]
    with pytest.raises(ValueError):
        security_check.thresholds({"SAAS_ALERT_DENIED_PER_DAY": "-1"})


class _Rec:
    def __init__(self):
        self.seen = []

    def capture(self, exc, tags=None):
        self.seen.append((exc, tags))
        return {}


def test_check_job_reports_through_the_error_reporter(db_url, owner, tmp_path, monkeypatch):
    monkeypatch.setenv("SAAS_ALERT_DENIED_PER_DAY", "1")
    for _ in range(3):
        owner.execute("INSERT INTO mb.audit_log (tenant_id, action, entity_type, outcome) VALUES (%s, 'records.document.view', 'document', 'denied')", (T["platform"],))
    rec = _Rec()
    out = security_check.run(db_url, "test", 24, reporter=rec)
    codes = [a["code"] for a in out["alerts"]]
    assert "denied_actions_high" in codes and "anchor_missing" in codes and out["chain"]["ok"] is True and not out["ok"]
    assert ("security_alert:denied_actions_high", {"service": "security", "status": "denied_actions_high"}) in rec.seen
    assert out["counts"]["denied_by_action"]["records.document.view"] >= 3
    security_jobs.take_anchor(db_url, str(tmp_path / "a.jsonl"), KEY)
    monkeypatch.setenv("SAAS_ALERT_DENIED_PER_DAY", "100000")
    out = security_check.run(db_url, "test", 24, reporter=_Rec())
    assert out["ok"] and out["alerts"] == []


@pytest.mark.usefixtures("flag_on")
def test_retention_job_entry_point_purges_only_what_is_due(login, owner, db_url):
    """The job entry point (security_jobs retention) runs rec_purge_due as mb_job: the due file goes, a file on
    legal hold and a file still inside its 30 days stay (rules from 0060, test_p5l_records)."""
    asha = login("asha")
    due, hold, fresh = (up(asha, pdf(n)).json() for n in ("due", "hold", "fresh"))
    for x in (due, hold, fresh):
        delete(asha, x["id"])
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb.documents SET purge_after = now() - interval '1 minute' WHERE id IN (%s, %s)", (due["id"], hold["id"]))
    owner.execute("UPDATE mb.documents SET legal_hold = true WHERE id = %s", (hold["id"],))
    assert security_jobs.main(["retention", "--limit", "100"]) == 0
    gone = {r[0]: r[1] for r in owner.execute("SELECT id::text, purged_at IS NOT NULL FROM mb.documents WHERE id IN (%s, %s, %s)", (due["id"], hold["id"], fresh["id"]))}
    assert gone == {due["id"]: True, hold["id"]: False, fresh["id"]: False}
