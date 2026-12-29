"""P5.Q answer 14 with earlier results read through the authorized records interface (synthetic data only).

Proves: ``analysis_history.previous_results`` reads the person's confirmed earlier values through
``mb.pt_records`` as ``mb_app`` (RLS, relation and ``reports`` scope checks, ``records.read`` audit row) and
keeps only clear, earlier, non-sample values; the analysis compares with them and grounds every history number;
a family member with the reports scope gets the same history; a stranger and another patient get the
function's refusal; no new table or grant is involved.
"""

from __future__ import annotations

import psycopg
import pytest

from medbridge.medical.pipeline import analyze_report
from medbridge.saas.analysis_history import previous_results
from medbridge.saas.db import DbContext

from .conftest import P, T, U

PAGE = (
    "Kovela Diagnostic Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nLaboratory Report\nReport Date: 17/05/2026\n"
    "Test | Result | Unit | Reference Range | Flag\nHemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L\nPlatelet Count | 250 | x10^3/uL | 150 - 410 |"
)


def ctx(user: str) -> DbContext:
    return DbContext(user_id=U[user], tenant_id=T["platform"], roles=("patient",))


def _report(owner, patient: str, day: str, source: str, values: list[tuple]) -> str:
    rid = owner.execute(
        "INSERT INTO mb.reports (tenant_id, patient_id, report_date, lab_name, source, confirmed_by, confirmed_at)"
        " VALUES (mb.platform_tenant(), %s, %s, 'Synthetic Lab', %s, %s, now()) RETURNING id",
        (P[patient], day, source, U[patient]),
    ).fetchone()[0]
    for test_id, name, value, text, unit, unreadable in values:
        owner.execute(
            "INSERT INTO mb.report_values (tenant_id, report_id, patient_id, test_id, name, value, value_text, unit, unreadable, flag)"
            " VALUES (mb.platform_tenant(), %s, %s, %s, %s, %s, %s, %s, %s, 'unknown')",
            (rid, P[patient], test_id, name, value, text, unit, unreadable),
        )
    return str(rid)


def _seed(owner) -> None:
    _report(owner, "asha", "2026-01-02", "image", [("hemoglobin", "Hemoglobin", 12.1, "12.1", "g/dL", False), ("tsh", "TSH", None, "", "uIU/mL", True)])
    _report(owner, "asha", "2026-06-01", "image", [("hemoglobin", "Hemoglobin", 9.0, "9.0", "g/dL", False)])  # after the current report
    _report(owner, "asha", "2025-11-01", "demo", [("platelets", "Platelet Count", 300, "300", "x10^3/uL", False)])  # sample data


def test_history_comes_from_the_records_interface_and_is_grounded(db_url, owner):
    _seed(owner)
    before = owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'records.read' AND entity_id = %s", (P["asha"],)).fetchone()[0]
    prev = previous_results(ctx("asha"), P["asha"], before="2026-05-17")
    assert prev == [
        {"test_id": "hemoglobin", "name": "Hemoglobin", "value": 12.1, "value_text": "12.1", "unit": "g/dL", "date": "2026-01-02", "source": "records:device_ocr_confirmed"}
    ]
    after = owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'records.read' AND entity_id = %s", (P["asha"],)).fetchone()[0]
    assert after == before + 1
    a = analyze_report([PAGE], previous=prev, data_class="synthetic")
    assert a.issues == [] and a.numbers_ungrounded == 0
    assert a.answers["a14_comparison"]["available"] and "Hemoglobin was 12.1 g/dL and is now 10.9 g/dL" in a.answers["a14_comparison"]["text"]


def test_family_with_the_reports_scope_reads_and_others_are_refused(db_url, owner):
    _seed(owner)
    assert [p["value"] for p in previous_results(ctx("meena"), P["asha"], before="2026-05-17")] == [12.1]
    for who in ("stranger", "ravi"):
        with pytest.raises(psycopg.errors.RaiseException):
            previous_results(ctx(who), P["asha"], before="2026-05-17")


def test_no_earlier_results_means_nothing_to_compare(db_url, owner):
    assert previous_results(ctx("ravi"), P["ravi"], before="2026-05-17") == []
    a = analyze_report([PAGE], previous=[])
    assert not a.answers["a14_comparison"]["available"] and a.issues == []
