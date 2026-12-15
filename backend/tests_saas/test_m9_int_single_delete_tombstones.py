"""M9 int (0023): the single deletes outside "Your data" write a deletion tombstone, and replaying the
tombstone list after a backup restore brings none of them back.

Owner rule (14 Dec 2026, DATA-DELETION-POLICY.md "Backups"): every delete writes a tombstone. The two
single deletes a person can make outside Your data are removing one report (Records, 0017
pt_report_delete) and removing one medicine with its reminders (Records > Medicines, 0019
pt_medicine_delete). Each now writes a 'record' tombstone (record id and kind, the person, who asked;
no health details); rights_replay_tombstones replays it into an older copy, idempotently. What each
delete refused before (a report a doctor added to a visit, a prescribed medicine, another person's
record, a family member without manage_records) is still refused and writes no tombstone. Runs on a
superuser and on the non-superuser owner. Synthetic data only."""

from __future__ import annotations

import json

import psycopg
import pytest

from .conftest import P, T, U, _drop_database, _url, as_user, is_superuser
from .test_integrations_api import _issued_rx

REPORT_ASHA = "50000000-0000-0000-0000-000000000001"  # seeded (db/seed/0001_synthetic.sql), in every copy
REPORT_RAVI = "50000000-0000-0000-0000-000000000002"
MED = {"name": "Cetirizine (synthetic)", "strength": "10 mg", "instructions": "at night", "times": ["21:00"]}
STONES_SQL = (
    "SELECT coalesce(jsonb_agg(jsonb_build_object('scope', scope, 'patient_id', patient_id, 'user_id', user_id, 'record_id', record_id,"
    " 'kinds', kinds, 'requested_by', requested_by, 'created_at', created_at) ORDER BY created_at), '[]') FROM mb.deletion_tombstones"
)


def _n(conn, sql: str, *args) -> int:
    return conn.execute(sql, args).fetchone()[0]


def _metformin(owner) -> str:
    return str(owner.execute("SELECT id FROM mb.patient_medications WHERE patient_id = %s AND name_as_written = 'Metformin 500 mg (synthetic)'", (P["asha"],)).fetchone()[0])


def _records(owner) -> list:
    return owner.execute("SELECT scope, patient_id::text, record_id::text, kinds, requested_by::text FROM mb.deletion_tombstones ORDER BY created_at").fetchall()


def _delete_med(s, mid: str):
    return s.c.delete(f"/api/v2/patient/medicines/{mid}", headers=s.h())


def _restore_copy(template_db: str):
    """An older backup: a copy of the seeded template, from before any delete in the test's database."""
    name = "mb_saas_restore1_" + template_db[-6:]
    with psycopg.connect(_url("postgres"), autocommit=True) as c:
        c.execute(f"DROP DATABASE IF EXISTS {name}")
        c.execute(f"CREATE DATABASE {name} TEMPLATE {template_db}")
    url = _url(name)
    return name, url, ({} if is_superuser(url) else {"options": "-c role=mb_definer"})


def test_single_report_and_medicine_deletes_write_a_record_tombstone(login, owner):
    asha = login("asha")
    # a report with a stored file: the single delete also makes the file unreadable (as Your data does)
    doc = owner.execute(
        "INSERT INTO mb.documents (tenant_id, patient_id, kind, object_key, sha256, bytes, wrapped_dek, uploaded_by)"
        " VALUES (mb.platform_tenant(), %s, 'lab_report', 'int-0023/asha-report', '\\x01'::bytea, 10, '\\x0102'::bytea, %s) RETURNING id",
        (P["asha"], U["asha"]),
    ).fetchone()[0]
    owner.execute("UPDATE mb.reports SET document_id = %s WHERE id = %s", (doc, REPORT_ASHA))
    assert asha.post(f"/api/v2/patient/reports/{REPORT_ASHA}/delete").status_code == 200
    assert _n(owner, "SELECT count(*) FROM mb.reports WHERE id = %s", REPORT_ASHA) == 0
    assert owner.execute("SELECT wrapped_dek = '\\x00'::bytea, deleted_at IS NOT NULL FROM mb.documents WHERE id = %s", (doc,)).fetchone() == (True, True)
    # one medicine with its reminder
    mid = _metformin(owner)
    owner.execute("UPDATE mb.patient_medications SET times_local = '{08:00}' WHERE id = %s", (mid,))
    assert asha.post(f"/api/v2/patient/medicines/{mid}/reminder", {"on": True}).status_code == 200
    d = _delete_med(asha, mid)
    assert d.status_code == 200 and d.json() == {"ok": True, "reminders_removed": 1}
    assert _n(owner, "SELECT count(*) FROM mb.patient_medications WHERE id = %s", mid) == 0
    assert _n(owner, "SELECT count(*) FROM mb.reminders WHERE medication_id = %s", mid) == 0
    assert _records(owner) == [
        ("record", P["asha"], REPORT_ASHA, ["report"], U["asha"]),
        ("record", P["asha"], mid, ["medicine"], U["asha"]),
    ]
    # the tombstone holds no health details, and the audit rows are as before
    row = owner.execute("SELECT to_jsonb(t)::text FROM mb.deletion_tombstones t WHERE record_id = %s", (mid,)).fetchone()[0]
    assert "Metformin" not in row and "Synthetic Lab" not in row
    assert _n(owner, "SELECT count(*) FROM mb.audit_log WHERE action = 'report.deleted' AND entity_id = %s", REPORT_ASHA) == 1
    assert _n(owner, "SELECT count(*) FROM mb.audit_log WHERE action = 'medicine.delete' AND entity_id = %s AND outcome = 'success'", mid) == 1
    # the reply of each delete is unchanged, and deleting again is a plain 404 with no second tombstone
    assert asha.post(f"/api/v2/patient/reports/{REPORT_ASHA}/delete").status_code == 404
    assert _delete_med(asha, mid).status_code == 404
    assert _n(owner, "SELECT count(*) FROM mb.deletion_tombstones") == 2


def test_refused_single_deletes_write_no_tombstone(login, owner):
    # a report a doctor added to a visit stays (the visit of an issued prescription)
    farah = login("farah", T["clinic"], mfa=True)
    rx = _issued_rx(farah)
    eid = str(owner.execute("SELECT encounter_id FROM mb.prescriptions WHERE id = %s", (rx,)).fetchone()[0])
    assert farah.post(f"/api/v2/encounters/{eid}/attachments", json={"report_id": REPORT_ASHA}).status_code == 201
    asha = login("asha")
    r = asha.post(f"/api/v2/patient/reports/{REPORT_ASHA}/delete")
    assert r.status_code == 409 and "A doctor added this report to a visit" in r.json()["message"]
    # a medicine from a doctor's signed prescription stays
    item = owner.execute("SELECT id FROM mb.prescription_items WHERE prescription_id = %s LIMIT 1", (rx,)).fetchone()[0]
    pm = owner.execute(
        "INSERT INTO mb.patient_medications (tenant_id, patient_id, name_as_written, schedule_text, source, prescription_item_id)"
        " VALUES (mb.platform_tenant(), %s, 'Paracetamol (synthetic)', 'when needed', 'prescription', %s) RETURNING id",
        (P["asha"], item),
    ).fetchone()[0]
    assert _delete_med(asha, str(pm)).status_code == 409
    # someone else's records: another patient, a stranger, a family member with view_reports only
    mid = _metformin(owner)
    for who in ("ravi", "stranger"):
        s = login(who)
        assert s.post(f"/api/v2/patient/reports/{REPORT_ASHA}/delete").status_code == 404, who
        assert _delete_med(s, mid).status_code == 404, who
    meena = login("meena")
    assert meena.post(f"/api/v2/patient/reports/{REPORT_ASHA}/delete").status_code == 403
    assert _delete_med(meena, mid).status_code in (403, 404)
    assert _n(owner, "SELECT count(*) FROM mb.reports WHERE id IN (%s, %s)", REPORT_ASHA, REPORT_RAVI) == 2
    assert _n(owner, "SELECT count(*) FROM mb.patient_medications WHERE id IN (%s, %s)", mid, str(pm)) == 2
    assert _n(owner, "SELECT count(*) FROM mb.deletion_tombstones") == 0


def test_the_api_role_can_neither_run_the_record_core_nor_read_or_write_tombstones(login, owner):
    assert login("asha").post(f"/api/v2/patient/reports/{REPORT_ASHA}/delete").status_code == 200
    as_user(owner, U["asha"], T["platform"])
    try:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with owner.transaction():
                owner.execute("SELECT mb.rights_record_core('medicine', %s)", ("00000000-0000-0000-0000-000000000000",))
        assert _n(owner, "SELECT count(*) FROM mb.deletion_tombstones") == 0  # not even the caller's own
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with owner.transaction():
                owner.execute(
                    "INSERT INTO mb.deletion_tombstones (tenant_id, scope, patient_id, record_id, kinds, requested_by) VALUES (mb.platform_tenant(), 'record', %s, %s, '{report}', %s)",
                    (P["asha"], REPORT_ASHA, U["asha"]),
                )
    finally:
        owner.execute("RESET ROLE")
    assert _n(owner, "SELECT count(*) FROM mb.deletion_tombstones") == 1


def test_a_guardian_removing_a_family_profiles_medicine_writes_the_tombstone_for_that_person(login, owner):
    from .test_m9_restore_data_rights import _amma

    asha = login("asha")
    amma = _amma(asha)
    mid = asha.post(f"/api/v2/patient/{amma}/medicines/save", MED).json()["id"]
    assert _delete_med(asha, mid).status_code == 200
    assert _records(owner) == [("record", amma, mid, ["medicine"], U["asha"])]


def test_the_shape_of_a_record_tombstone_is_enforced(owner):
    bad = (
        ("record", P["asha"], None, "{report}"),  # no record id
        ("record", None, REPORT_ASHA, "{report}"),  # no person
        ("record", P["asha"], REPORT_ASHA, "{report,medicine}"),  # one kind only
        ("record", P["asha"], REPORT_ASHA, "{readings}"),  # unknown kind for a record
        ("items", P["asha"], REPORT_ASHA, "{reports}"),  # a record id only on a record tombstone
    )
    for scope, pid, rec, kinds in bad:
        with pytest.raises(psycopg.errors.CheckViolation):
            with owner.transaction():
                owner.execute(
                    "INSERT INTO mb.deletion_tombstones (tenant_id, scope, patient_id, user_id, record_id, kinds, requested_by) VALUES (mb.platform_tenant(), %s, %s, %s, %s, %s::text[], %s)",
                    (scope, pid, U["asha"] if pid is None else None, rec, kinds, U["asha"]),
                )


def test_record_tombstones_replayed_after_a_restore_bring_nothing_back(login, owner, template_db):
    asha = login("asha")
    mid = _metformin(owner)
    assert asha.post(f"/api/v2/patient/reports/{REPORT_ASHA}/delete").status_code == 200
    assert _delete_med(asha, mid).status_code == 200
    # Ravi's report, deleted by Ravi; a medicine added after the backup and then deleted (not in the older copy)
    assert login("ravi").post(f"/api/v2/patient/reports/{REPORT_RAVI}/delete").status_code == 200
    new = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", MED).json()["id"]
    assert _delete_med(asha, new).status_code == 200
    stones = owner.execute(STONES_SQL).fetchone()[0]
    assert [(s["scope"], s["kinds"]) for s in stones] == [("record", ["report"]), ("record", ["medicine"]), ("record", ["report"]), ("record", ["medicine"])]
    name, url, opts = _restore_copy(template_db)
    try:
        with psycopg.connect(url, autocommit=True, **opts) as old:
            q = lambda sql, *a: old.execute(sql, a).fetchone()[0]  # noqa: E731
            # the older copy still has both seeded reports and Asha's Metformin
            assert q("SELECT count(*) FROM mb.reports WHERE id IN (%s, %s)", REPORT_ASHA, REPORT_RAVI) == 2
            assert q("SELECT count(*) FROM mb.patient_medications WHERE id = %s", mid) == 1
            other_meds = q("SELECT count(*) FROM mb.patient_medications WHERE id <> %s", mid)
            out = q("SELECT mb.rights_replay_tombstones(%s::jsonb)", json.dumps(stones))
            assert out == {"replayed": 3, "skipped": 1}  # the medicine added after the backup is not there to delete
            assert q("SELECT count(*) FROM mb.reports WHERE id IN (%s, %s)", REPORT_ASHA, REPORT_RAVI) == 0
            assert q("SELECT count(*) FROM mb.report_values WHERE report_id IN (%s, %s)", REPORT_ASHA, REPORT_RAVI) == 0
            assert q("SELECT count(*) FROM mb.patient_medications WHERE id = %s", mid) == 0
            assert q("SELECT count(*) FROM mb.patient_medications WHERE id <> %s", mid) == other_meds  # nothing else went
            assert q("SELECT count(*) FROM mb.deletion_tombstones WHERE scope = 'record'") == 3
            # replaying again changes nothing more
            assert q("SELECT mb.rights_replay_tombstones(%s::jsonb)", json.dumps(stones)) == {"replayed": 0, "skipped": 4}
            assert q("SELECT count(*) FROM mb.deletion_tombstones") == 3
            assert q("SELECT status::text FROM mb.patients WHERE id = %s", P["asha"]) == "active"
    finally:
        _drop_database(name)


def test_record_and_person_tombstones_replay_together_in_order(login, owner, template_db):
    """A single delete followed by deleting the whole person: replayed in order, the person goes, and a
    record tombstone of a person already deleted in the copy is skipped, not an error."""
    from .test_m9_restore_data_rights import WORD, reauth

    asha = login("asha")
    assert asha.post(f"/api/v2/patient/reports/{REPORT_ASHA}/delete").status_code == 200
    ravi = reauth(login("ravi"))
    assert ravi.post(f"/api/v2/patient/reports/{REPORT_RAVI}/delete").status_code == 200
    assert ravi.post(f"/api/v2/patient/{P['ravi']}/erase", WORD).status_code == 200
    stones = owner.execute(STONES_SQL).fetchone()[0]
    assert [s["scope"] for s in stones] == ["record", "record", "person"]
    name, url, opts = _restore_copy(template_db)
    try:
        with psycopg.connect(url, autocommit=True, **opts) as old:
            q = lambda sql, *a: old.execute(sql, a).fetchone()[0]  # noqa: E731
            # the person tombstone first (out of order), then the records: Ravi's is skipped, Asha's replays
            reordered = [stones[2], stones[0], stones[1]]
            assert q("SELECT mb.rights_replay_tombstones(%s::jsonb)", json.dumps(reordered)) == {"replayed": 2, "skipped": 1}
            assert q("SELECT status::text FROM mb.patients WHERE id = %s", P["ravi"]) == "deleted"
            assert q("SELECT count(*) FROM mb.reports WHERE patient_id IN (%s, %s)", P["asha"], P["ravi"]) == 0
            assert q("SELECT mb.rights_replay_tombstones(%s::jsonb)", json.dumps(stones)) == {"replayed": 0, "skipped": 3}
    finally:
        _drop_database(name)
