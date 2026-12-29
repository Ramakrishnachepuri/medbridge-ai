"""P5.1 migration 0061: document_analyses linked to documents (synthetic data only).

Proves: forced RLS and the API role only reads; the owner starts, finishes, reads and confirms an analysis of
their own document with the result sealed (never clear text in the database); a retried start with the same
idempotency key returns the same row; a finished analysis cannot be finished again; a family member with
view_reports reads but cannot write; a stranger and another patient see nothing; a deleted document's
analyses cannot be read; every step writes an audit row with ids only.
"""

from __future__ import annotations

import psycopg
import pytest

from medbridge.medical.pipeline import analyze_pages
from medbridge.saas import doc_analyses
from medbridge.saas.db import DbContext

from .conftest import P, T, U

PAGES = [
    "Kovela Diagnostic Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nLaboratory Report: Biochemistry and Haematology\n"
    "Patient Name: Test Person TP-0001    Age: 40 years    Sex: Female\nReport Date: 17/05/2026    Sample ID: SYN-1\n\nCBC\n"
    "Test   Result   Unit   Reference Range   Flag\nHemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L\nPlatelet Count | 250 | x10^3/uL | 150 - 410 |\n"
    "Total Leucocyte Count (TLC) | [illegible] | x10^3/uL | 4.0 - 11.0 |\nEnd of report. SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT"
]


def ctx(user: str) -> DbContext:
    return DbContext(user_id=U[user], tenant_id=T["platform"], roles=("patient",))


def _doc(owner, patient: str, user: str) -> str:
    return str(
        owner.execute(
            "INSERT INTO mb.documents (tenant_id, patient_id, kind, object_key, sha256, bytes, wrapped_dek, uploaded_by)"
            " VALUES (mb.platform_tenant(), %s, 'lab_report', %s, '\\x01'::bytea, 10, '\\x0102'::bytea, %s) RETURNING id",
            (P[patient], f"p51/{patient}/{U[user][-4:]}", U[user]),
        ).fetchone()[0]
    )


def test_table_is_forced_rls_and_the_api_role_only_reads(owner):
    rls, forced = owner.execute("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'mb.document_analyses'::regclass").fetchone()
    assert rls and forced
    for priv, want in (("SELECT", True), ("INSERT", False), ("UPDATE", False), ("DELETE", False)):
        assert owner.execute("SELECT has_table_privilege('mb_app', 'mb.document_analyses', %s)", (priv,)).fetchone()[0] is want, priv
    fk = owner.execute(
        "SELECT confrelid::regclass::text FROM pg_constraint WHERE conrelid = 'mb.document_analyses'::regclass AND contype = 'f' AND conkey = ARRAY["
        "(SELECT attnum FROM pg_attribute WHERE attrelid = 'mb.document_analyses'::regclass AND attname = 'document_id')]::smallint[]"
    ).fetchone()[0]
    assert fk in ("documents", "mb.documents")


def test_owner_starts_finishes_reads_and_confirms_with_a_sealed_result(db_url, owner):
    doc = _doc(owner, "asha", "asha")
    a = analyze_pages(PAGES, data_class="synthetic", ocr_engine="text_pages")
    assert a.type.type == "blood_test" and a.unclear_count == 1 and a.status == "incomplete" and not a.issues
    s = doc_analyses.start(ctx("asha"), doc, "report", "idem-key-0001", "synthetic")
    assert s["status"] == "running" and s["patient_id"] == P["asha"]
    again = doc_analyses.start(ctx("asha"), doc, "report", "idem-key-0001", "synthetic")
    assert again["id"] == s["id"]
    f = doc_analyses.finish(ctx("asha"), s, a)
    assert f["status"] == "incomplete"
    row = owner.execute("SELECT result_enc, doc_type, unclear_count, urgency, kb_version, data_class FROM mb.document_analyses WHERE id = %s", (s["id"],)).fetchone()
    blob = bytes(row[0])
    assert blob[:2] == b"f1" and b"Hemoglobin" not in blob and b"10.9" not in blob
    assert row[1:] == ("blood_test", 1, a.answers["a11_urgency"]["tier"], a.answers["provenance"]["kb_version"], "synthetic")
    got = doc_analyses.get(ctx("asha"), s["id"])
    assert got["result"]["answers"]["document"]["type"] == "blood_test"
    tlc = [m for m in got["result"]["measurements"] if m["name"].startswith("Total Leucocyte")]
    assert tlc and tlc[0]["value"] is None and tlc[0]["status"] == "cannot_determine"
    with pytest.raises(psycopg.errors.RaiseException, match="already_finished"):
        doc_analyses.finish(ctx("asha"), s, a)
    c = doc_analyses.confirm(ctx("asha"), s["id"])
    assert c["confirmed_by"] == U["asha"]
    listed = doc_analyses.list_for_document(ctx("asha"), doc)
    assert [x["id"] for x in listed] == [s["id"]] and "result" not in listed[0]
    actions = [r[0] for r in owner.execute("SELECT action FROM mb.audit_log WHERE entity_type = 'document_analysis' AND entity_id = %s ORDER BY id", (s["id"],)).fetchall()]
    assert actions == ["document_analysis.start", "document_analysis.finish", "document_analysis.view", "document_analysis.confirm"]
    details = owner.execute("SELECT details::text FROM mb.audit_log WHERE entity_type = 'document_analysis' AND entity_id = %s", (s["id"],)).fetchall()
    assert not any("Hemoglobin" in d[0] or "10.9" in d[0] for d in details)


def test_family_reader_reads_but_cannot_write_and_strangers_see_nothing(db_url, owner):
    doc = _doc(owner, "asha", "asha")
    a = analyze_pages(PAGES)
    s = doc_analyses.start(ctx("asha"), doc, "report", "idem-key-0002", "synthetic")
    doc_analyses.finish(ctx("asha"), s, a)
    assert doc_analyses.get(ctx("meena"), s["id"])["status"] == "incomplete"  # view_reports scope
    with pytest.raises(psycopg.errors.RaiseException, match="not_found"):
        doc_analyses.confirm(ctx("meena"), s["id"])  # no manage_records scope
    with pytest.raises(psycopg.errors.RaiseException, match="not_found"):
        doc_analyses.start(ctx("meena"), doc, "report", "idem-key-0003", "synthetic")
    for who in ("stranger", "ravi"):
        with pytest.raises(psycopg.errors.RaiseException, match="not_found"):
            doc_analyses.get(ctx(who), s["id"])
        with pytest.raises(psycopg.errors.RaiseException, match="not_found"):
            doc_analyses.start(ctx(who), doc, "report", "idem-key-0004", "synthetic")
    owner.execute("RESET ROLE")
    owner.execute("SET ROLE mb_app")
    owner.execute("SELECT set_config('app.user_id', %s, false), set_config('app.tenant_id', %s, false)", (U["stranger"], T["platform"]))
    assert owner.execute("SELECT count(*) FROM mb.document_analyses").fetchone()[0] == 0
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with owner.transaction():
            owner.execute("UPDATE mb.document_analyses SET status = 'failed'")
    owner.execute("RESET ROLE")


def test_deleted_document_hides_its_analyses_and_bad_inputs_are_refused(db_url, owner):
    doc = _doc(owner, "asha", "asha")
    with pytest.raises(psycopg.errors.RaiseException, match="idempotency"):
        doc_analyses.start(ctx("asha"), doc, "report", "short", "synthetic")
    with pytest.raises(psycopg.errors.RaiseException, match="unknown analysis kind"):
        doc_analyses.start(ctx("asha"), doc, "xray_image", "idem-key-0005", "synthetic")
    s = doc_analyses.start(ctx("asha"), doc, "report", "idem-key-0006", "synthetic")
    owner.execute("UPDATE mb.documents SET deleted_at = now() WHERE id = %s", (doc,))
    with pytest.raises(psycopg.errors.RaiseException, match="not_found"):
        doc_analyses.get(ctx("asha"), s["id"])
