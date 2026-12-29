"""P5.4 migration 0067 and medicine reads (synthetic data only).

Proves: the flag off refuses every read and confirmation; a read is stored as a document_analyses row of kind
prescription or medicine with the result sealed (no medicine name in clear text in the database); the person
confirms only ticked items, an unclear field must be checked first and a refused confirmation writes nothing;
a confirmed item is added through the existing medicines code with source 'photo', provenance device_ocr and
a link to the document, and the existing reminders code turns its reminder on; a family reader cannot confirm;
strangers see nothing; a loose tablet read fails with its code; the column and constraint changes are in place.
"""

from __future__ import annotations

import psycopg
import pytest

from medbridge.medical.medicines import ConfirmRefused
from medbridge.saas import medicine_reads
from medbridge.saas.db import DbContext

from .conftest import P, T, U

RX = [
    "Medisetu Family Clinic\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nPrescription\n"
    "Patient Name: Test Person TP-0004    Age: 49 years    Sex: Male\nDiagnosis: Hypertension (HTN)\n"
    "1) Tab. Atorva-SYN 10mg HS AC for 3 days\n2) Tab. ~~~ 5mg OD AC for 14 days\nReview after 7 days.\n"
    "End of prescription. SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT"
]


def ctx(user: str) -> DbContext:
    return DbContext(user_id=U[user], tenant_id=T["platform"], roles=("patient",))


def _doc(owner, patient: str, user: str, tag: str) -> str:
    return str(
        owner.execute(
            "INSERT INTO mb.documents (tenant_id, patient_id, kind, object_key, sha256, bytes, wrapped_dek, uploaded_by)"
            " VALUES (mb.platform_tenant(), %s, 'prescription_pdf', %s, '\\x01'::bytea, 10, '\\x0102'::bytea, %s) RETURNING id",
            (P[patient], f"p54/{patient}/{tag}", U[user]),
        ).fetchone()[0]
    )


def test_0067_columns_and_constraints(owner):
    col = owner.execute(
        "SELECT data_type FROM information_schema.columns WHERE table_schema = 'mb' AND table_name = 'patient_medications' AND column_name = 'document_id'"
    ).fetchone()
    assert col == ("uuid",)
    defs = dict(owner.execute("SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'mb.patient_medications'::regclass AND contype = 'c'").fetchall())
    assert "'photo'" in defs["patient_medications_source_check"] and "document_id IS NOT NULL" in defs["patient_medications_photo_document"]
    assert owner.execute("SELECT has_function_privilege('mb_app', 'mb.pt_medicine_from_read(uuid, jsonb)', 'EXECUTE')").fetchone()[0]
    assert not owner.execute("SELECT has_function_privilege('public', 'mb.pt_medicine_from_read(uuid, jsonb)', 'EXECUTE')").fetchone()[0]


def test_flag_off_refuses(db_url, owner):
    doc = _doc(owner, "asha", "asha", "off")
    with pytest.raises(medicine_reads.MedicineReadsOff):
        medicine_reads.read_and_store(ctx("asha"), doc, RX, "idem-p54-0001", enabled=False, data_class="synthetic")
    with pytest.raises(medicine_reads.MedicineReadsOff):
        medicine_reads.confirm(ctx("asha"), "00000000-0000-0000-0000-000000000000", [], enabled=False)
    assert owner.execute("SELECT count(*) FROM mb.document_analyses WHERE document_id = %s", (doc,)).fetchone()[0] == 0


def test_read_sealed_confirm_to_medicines_and_reminder(db_url, owner):
    doc = _doc(owner, "asha", "asha", "rx1")
    r = medicine_reads.read_and_store(ctx("asha"), doc, RX, "idem-p54-0002", enabled=True, data_class="synthetic")
    assert r["status"] == "incomplete"  # the second line has an unreadable name
    row = owner.execute("SELECT kind, result_enc, unclear_count, data_class FROM mb.document_analyses WHERE id = %s", (r["id"],)).fetchone()
    assert row[0] == "prescription" and row[2] >= 2 and row[3] == "synthetic"
    blob = bytes(row[1])
    assert blob[:2] == b"f1" and b"Atorva" not in blob and b"Atorvastatin" not in blob
    got = medicine_reads.get(ctx("asha"), r["id"])
    items = got["result"]["read"]["items"]
    assert items[0]["fields"]["name"]["value"] == "Atorva-SYN" and items[0]["fields"]["generic"]["value"] == "Atorvastatin"
    assert items[1]["fields"]["name"]["status"] == "uncertain" and items[1]["fields"]["name"]["value"] is None
    before = owner.execute("SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s", (P["asha"],)).fetchone()[0]
    # the unclear item cannot be added unless its name is checked; nothing is written when one item is refused
    with pytest.raises(ConfirmRefused, match="not clear"):
        medicine_reads.confirm(
            ctx("asha"),
            r["id"],
            [
                {"index": 0, "ticked": True, "name": "Atorva-SYN", "strength": "10 mg", "times": ["21:00"]},
                {"index": 1, "ticked": True, "name": "Something", "times": ["08:00"]},
            ],
            enabled=True,
        )
    assert owner.execute("SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s", (P["asha"],)).fetchone()[0] == before
    out = medicine_reads.confirm(
        ctx("asha"),
        r["id"],
        [
            {"index": 0, "ticked": True, "name": "Atorva-SYN", "strength": "10 mg", "instructions": "at bedtime, before food, 3 days", "times": ["21:00"]},
            {"index": 1, "ticked": False},
        ],
        enabled=True,
    )
    assert out["count"] == 1
    mid = out["added"][0]["id"]
    m = owner.execute("SELECT source, provenance::text, document_id, name_as_written, times_local FROM mb.patient_medications WHERE id = %s", (mid,)).fetchone()
    assert m[0] == "photo" and m[1] == "device_ocr" and str(m[2]) == doc and m[3] == "Atorva-SYN" and len(m[4]) == 1
    assert owner.execute("SELECT confirmed_by FROM mb.document_analyses WHERE id = %s", (r["id"],)).fetchone()[0] is not None
    with psycopg.connect(db_url) as c:
        c.execute("SET ROLE mb_app")
        c.execute("SELECT set_config('app.user_id', %s, false), set_config('app.tenant_id', %s, false)", (U["asha"], T["platform"]))
        on = c.execute("SELECT mb.pt_reminder_set(%s, true, 'Asia/Kolkata')", (mid,)).fetchone()[0]
        assert on["on"] is True and on["next_at"]
        listed = c.execute("SELECT mb.pt_medicines(%s)", (P["asha"],)).fetchone()[0]
        mine = [i for i in listed["items"] if i["id"] == str(mid)]
        assert mine and mine[0]["document_id"] == doc and mine[0]["source"] == "photo"
    actions = [x[0] for x in owner.execute("SELECT action FROM mb.audit_log WHERE entity_id = %s ORDER BY id", (str(mid),)).fetchall()]
    assert actions[:2] == ["medicine.add", "medicine.from_read"]
    details = owner.execute("SELECT details::text FROM mb.audit_log WHERE entity_type IN ('document_analysis', 'medicine') AND patient_id = %s", (P["asha"],)).fetchall()
    assert not any("Atorva" in d[0] for d in details)


def test_family_reader_cannot_confirm_strangers_see_nothing_and_loose_tablet_fails(db_url, owner):
    doc = _doc(owner, "asha", "asha", "rx2")
    r = medicine_reads.read_and_store(ctx("asha"), doc, RX, "idem-p54-0003", enabled=True, data_class="synthetic")
    ans = [{"index": 0, "ticked": True, "name": "Atorva-SYN", "times": ["21:00"]}]
    with pytest.raises(psycopg.errors.RaiseException):
        medicine_reads.confirm(ctx("meena"), r["id"], ans, enabled=True)
    for who in ("stranger", "ravi"):
        with pytest.raises(psycopg.errors.RaiseException, match="not_found"):
            medicine_reads.get(ctx(who), r["id"])
    loose = _doc(owner, "asha", "asha", "loose")
    f = medicine_reads.read_and_store(ctx("asha"), loose, ["white round tablet, no print"], "idem-p54-0004", enabled=True, data_class="synthetic")
    assert f["status"] == "failed"
    assert owner.execute("SELECT failure_code, result_enc FROM mb.document_analyses WHERE id = %s", (f["id"],)).fetchone() == ("loose_tablet_not_identified", None)
    owner.execute("UPDATE mb.documents SET deleted_at = now() WHERE id = %s", (doc,))
    with pytest.raises(psycopg.errors.RaiseException, match="not_found"):
        medicine_reads.confirm(ctx("asha"), r["id"], ans, enabled=True)
