"""P5.T backup pack for the P5 tables on this branch (11.9; owner section 15 backup and restore): migration 0061
``document_analyses`` and 0063 ``guidance_sessions`` (which also holds the 0069 voice sessions) are covered by the
read-only backup login exactly like the older tables. With real synthetic rows in both (an analysis finished through
the API module, a Which Doctor card through the HTTP API) the backup login reads every row and the same sealed bytes
the owner reads (so a dump restores the ciphertext the field key opens), and it cannot write, delete, truncate,
call a P5 function or become another role, on a superuser and on a non-superuser owner. The full pg_dump and
restore round trip with equal counts for every table is the CI job "backup round trip"; blobs, ledger and messages
join it on saas-int (pack T-BACKUP-BLOBS)."""

from __future__ import annotations

import secrets
from pathlib import Path

import psycopg
import pytest
from psycopg.conninfo import conninfo_to_dict, make_conninfo

from medbridge.medical.pipeline import analyze_pages
from medbridge.saas import doc_analyses
from medbridge.saas.db import DbContext

from .conftest import P, Session, T, U

ROOT = Path(__file__).resolve().parents[2]
ROLE_SQL = (ROOT / "scripts" / "review-backup-role.sql").read_text()
P5_TABLES = ("document_analyses", "guidance_sessions")
PAGES = [
    "Kovela Diagnostic Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nLaboratory Report: Biochemistry\n"
    "Patient Name: Test Person TP-0005    Age: 40 years    Sex: Female\nReport Date: 17/05/2026    Sample ID: SYN-5\n\nCBC\n"
    "Test   Result   Unit   Reference Range   Flag\nHemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L\nEnd of report. SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT"
]


@pytest.fixture
def backup(db_url, dba):
    dba.execute(ROLE_SQL)
    pw = "t-" + secrets.token_hex(16)
    dba.execute(f"ALTER ROLE mb_backup PASSWORD '{pw}'")
    info = conninfo_to_dict(db_url)
    info.update(user="mb_backup", password=pw)
    try:
        with psycopg.connect(make_conninfo(**info), autocommit=True) as c:
            yield c
    finally:
        dba.execute("ALTER ROLE mb_backup NOLOGIN PASSWORD NULL")


@pytest.fixture
def wd(db_url, monkeypatch):
    monkeypatch.setenv("SAAS_FLAG_WHICH_DOCTOR", "on")
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    with TestClient(create_app()) as tc:
        yield tc


def _p5_rows(owner, wd) -> None:
    doc = owner.execute(
        "INSERT INTO mb.documents (tenant_id, patient_id, kind, object_key, sha256, bytes, wrapped_dek, uploaded_by)"
        " VALUES (mb.platform_tenant(), %s, 'lab_report', 'p5t/asha/1', '\\x01'::bytea, 10, '\\x0102'::bytea, %s) RETURNING id",
        (P["asha"], U["asha"]),
    ).fetchone()[0]
    ctx = DbContext(user_id=U["asha"], tenant_id=T["platform"], roles=("patient",))
    s = doc_analyses.start(ctx, str(doc), "report", "p5t-backup-0001", "synthetic")
    doc_analyses.finish(ctx, s, analyze_pages(PAGES, data_class="synthetic", ocr_engine="text_pages"))
    r = Session(wd, "asha").post(
        f"/api/v2/patient/{P['asha']}/which-doctor",
        {"text": "Lower back pain for 2 months", "language": "en", "no_warning_signs": True},
        headers={"Idempotency-Key": "p5t-backup-wd-01"},
    )
    assert r.status_code == 200, r.text


def test_p5_tables_carry_only_the_backup_read_policy_for_the_backup_login(backup, owner):
    for t in P5_TABLES:
        pols = owner.execute("SELECT policyname, cmd, roles::text FROM pg_policies WHERE schemaname = 'mb' AND tablename = %s AND 'mb_backup' = ANY(roles)", (t,)).fetchall()
        assert pols == [("zz_backup_read", "SELECT", "{mb_backup}")], t
        assert owner.execute("SELECT has_table_privilege('mb_backup', %s, 'SELECT')", (f"mb.{t}",)).fetchone()[0] is True, t
        for priv in ("INSERT", "UPDATE", "DELETE", "TRUNCATE"):
            assert owner.execute("SELECT has_table_privilege('mb_backup', %s, %s)", (f"mb.{t}", priv)).fetchone()[0] is False, (t, priv)


def test_backup_login_reads_every_p5_row_and_the_same_sealed_bytes(backup, owner, wd):
    _p5_rows(owner, wd)
    for t in P5_TABLES:
        mine = backup.execute(f"SELECT count(*) FROM mb.{t}").fetchone()[0]
        full = owner.execute(f"SELECT count(*) FROM mb.{t}").fetchone()[0]
        assert mine == full >= 1, t
    sealed = owner.execute("SELECT id, result_enc FROM mb.document_analyses ORDER BY id").fetchall()
    assert sealed and all(bytes(b)[:2] == b"f1" for _, b in sealed)
    assert backup.execute("SELECT id, result_enc FROM mb.document_analyses ORDER BY id").fetchall() == sealed
    assert (
        backup.execute("SELECT id, specialty, kind FROM mb.guidance_sessions ORDER BY id").fetchall()
        == owner.execute("SELECT id, specialty, kind FROM mb.guidance_sessions ORDER BY id").fetchall()
    )


@pytest.mark.parametrize(
    "q",
    [
        "INSERT INTO mb.document_analyses DEFAULT VALUES",
        "INSERT INTO mb.guidance_sessions DEFAULT VALUES",
        "UPDATE mb.guidance_sessions SET outcome = outcome",
        "UPDATE mb.document_analyses SET status = status",
        "DELETE FROM mb.document_analyses",
        "DELETE FROM mb.guidance_sessions",
        "TRUNCATE mb.guidance_sessions",
        "TRUNCATE mb.document_analyses",
        "SELECT mb.doc_analysis_confirm('00000000-0000-0000-0000-000000000000')",
        "SELECT mb.guidance_outcome('00000000-0000-0000-0000-000000000000', '00000000-0000-0000-0000-000000000000', 'booked')",
        "SELECT mb.guidance_recent('00000000-0000-0000-0000-000000000000')",
        "SET ROLE mb_definer",
        "SET ROLE mb_app",
    ],
)
def test_backup_login_cannot_write_or_act_on_p5(backup, q):
    backup.execute("SET default_transaction_read_only = off")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        with backup.transaction():
            backup.execute(q)
