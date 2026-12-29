"""P5.L My Health Records library: functional and API tests (synthetic data, real PostgreSQL 16, real migrations).

Covers upload (one file per request, multi-file is several requests), automatic folder suggestion, view and
download byte-identical to what was stored (SHA-256), folders (eight standard, own folders, move, remove),
metadata (title, date, hospital, doctor) sealed at rest, search, sort and filter, duplicates, the bin with restore
and permanent removal (step-up, legal hold, retention date), the retention job, storage use, idempotency, the
timeline, the previous-document comparison hook, audit rows without content, and no content in ordinary logs.
"""

from __future__ import annotations

import hashlib
import io
import logging
import uuid

import psycopg
import pytest

from .conftest import T, U, as_user
from .p5l_helpers import ASHA, content, delete, flag_on, jpeg, lib, patch, pdf, png, stale, up  # noqa: F401 - flag_on is a fixture

pytestmark = pytest.mark.usefixtures("flag_on")

TITLE = "Blood report CBC zq81 (synthetic)"


def _audit(owner, action: str, entity: str | None = None) -> list[dict]:
    owner.execute("RESET ROLE")
    rows = owner.execute(
        "SELECT action, entity_id, patient_id::text AS patient_id, outcome, details::text AS details FROM mb.audit_log WHERE action = %s AND (%s::text IS NULL OR entity_id = %s) ORDER BY id",
        (action, entity, entity),
    ).fetchall()
    return [dict(zip(("action", "entity_id", "patient_id", "outcome", "details"), r)) for r in rows]


def test_routes_answer_404_while_the_flag_is_off(login, monkeypatch, db_url):
    monkeypatch.setenv("SAAS_FLAG_RECORDS_LIBRARY", "off")
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    with TestClient(create_app()) as c:
        from .conftest import Session

        s = Session(c, "asha")
        assert up(s, pdf()).status_code == 404
        assert lib(s).status_code == 404
        assert s.get(f"/api/v2/patient/{ASHA}/folders").status_code == 404
        assert s.get(f"/api/v2/documents/{uuid.uuid4()}/content").status_code == 404


def test_upload_view_download_byte_identical_and_audited_without_content(login, owner):
    asha = login("asha")
    data = pdf("Synthetic CBC values", pages=2)
    r = up(asha, data, title=TITLE, hospital="Synthetic Lab One", doctor="Dr Synthetic", doc_date="2026-12-01", via="android")
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["title"] == TITLE and d["hospital"] == "Synthetic Lab One" and d["doctor"] == "Dr Synthetic"
    assert d["folder_key"] == "medical_reports" and d["category_suggested"] == "medical_reports" and d["kind"] == "lab_report"
    assert d["page_count"] == 2 and d["mime"] == "application/pdf" and d["scan_status"] == "clean" and d["held"] is False
    assert d["sha256"] == hashlib.sha256(data).hexdigest() and d["bytes"] == len(data)
    v = content(asha, d["id"])
    assert v.status_code == 200 and v.content == data
    assert v.headers["content-disposition"].startswith("inline") and v.headers["x-content-type-options"] == "nosniff" and v.headers["cache-control"] == "no-store"
    dl = content(asha, d["id"], download=True)
    assert dl.status_code == 200 and hashlib.sha256(dl.content).hexdigest() == d["sha256"]
    assert dl.headers["content-disposition"] == 'attachment; filename="medbridge-record.pdf"'
    items = lib(asha).json()["items"]
    assert [i["id"] for i in items] == [d["id"]] and items[0]["title"] == TITLE
    for action in ("records.document.upload", "records.document.view", "records.document.download"):
        rows = _audit(owner, action, d["id"])
        assert len(rows) == 1 and rows[0]["outcome"] == "success" and rows[0]["patient_id"] == ASHA, action
    assert _audit(owner, "records.document.list", ASHA)
    every = owner.execute("SELECT string_agg(details::text, ' ') FROM mb.audit_log WHERE action LIKE 'records.%'").fetchone()[0]
    for secret in ("zq81", "Synthetic Lab One", "Dr Synthetic", "CBC values"):
        assert secret not in every


def test_metadata_and_the_original_are_ciphertext_at_rest(login, owner):
    asha = login("asha")
    data = pdf("Haemoglobin marker hq55")
    d = up(asha, data, title="Title marker tq77", hospital="Hospital marker hm66", doctor="Doctor marker dm44").json()
    owner.execute("RESET ROLE")
    row = owner.execute("SELECT title_enc, hospital_enc, doctor_enc, object_key, wrapped_dek FROM mb.documents WHERE id = %s", (d["id"],)).fetchone()
    for v, needle in zip(row[:3], (b"tq77", b"hm66", b"dm44")):
        assert bytes(v)[:2] == b"f1" and needle not in bytes(v)
    assert row[3].startswith("pgs:") and bytes(row[4]) == b"\x01"
    body, wrapped, key_ref = owner.execute("SELECT body_enc, wrapped_key, key_ref FROM mb.document_blobs WHERE id = %s", (row[3][4:],)).fetchone()
    assert b"hq55" not in bytes(body) and bytes(body)[:2] == b"b1" and bytes(wrapped)[:2] == b"k1" and key_ref == "env_key:blob:v1"


def test_images_are_re_encoded_without_exif_and_the_stored_copy_is_served(login):
    asha = login("asha")
    original = jpeg(32, 32, exif=True)
    d = up(asha, original, "image/jpeg", title="Medicine strip photo").json()
    assert d["folder_key"] == "medicine_photos" and d["page_count"] == 1
    got = content(asha, d["id"]).content
    from PIL import Image

    assert got != original and b"SyntheticCam" not in got and hashlib.sha256(got).hexdigest() == d["sha256"]
    assert Image.open(io.BytesIO(got)).getexif().get(0x010F) is None


def test_module_hint_and_explicit_folder_win_over_rules(login):
    asha = login("asha")
    a = up(asha, png(5, 5), "image/png", module="prescription").json()
    assert a["folder_key"] == "printed_prescriptions" and a["source_kind"] == "prescription_printed"
    b = up(asha, png(6, 6), "image/png", title="Discharge summary", folder="referral_letters").json()
    assert b["folder_key"] == "referral_letters" and b["category_suggested"] == "discharge_summaries"
    c = up(asha, png(7, 7), "image/png", title="డిశ్చార్జ్ సారాంశం").json()
    assert c["folder_key"] == "discharge_summaries"
    d = up(asha, png(8, 8), "image/png", title="रिपोर्ट").json()
    assert d["folder_key"] == "medical_reports"


def test_folders_standard_own_rename_move_and_remove(login):
    asha = login("asha")
    f = asha.get(f"/api/v2/patient/{ASHA}/folders").json()["items"]
    assert [x["system_key"] for x in f] == [
        "medical_reports",
        "handwritten_prescriptions",
        "printed_prescriptions",
        "medicine_photos",
        "discharge_summaries",
        "consultation_notes",
        "referral_letters",
        "other",
    ]
    r = asha.post(f"/api/v2/patient/{ASHA}/folders", {"name": "Heart clinic (synthetic)"}, headers={"Idempotency-Key": "fold-1"})
    assert r.status_code == 201, r.text
    again = asha.post(f"/api/v2/patient/{ASHA}/folders", {"name": "Heart clinic (synthetic)"}, headers={"Idempotency-Key": "fold-1"})
    assert again.json()["id"] == r.json()["id"]
    fid = r.json()["id"]
    assert asha.c.patch(f"/api/v2/patient/{ASHA}/folders/{fid}", json={"name": "Cardiology (synthetic)"}, headers=asha.h()).status_code == 200
    std = f[0]["id"]
    assert asha.c.patch(f"/api/v2/patient/{ASHA}/folders/{std}", json={"name": "Nope"}, headers=asha.h()).status_code == 409
    assert asha.c.delete(f"/api/v2/patient/{ASHA}/folders/{std}", headers=asha.h()).status_code == 409
    d = up(asha, pdf("in folder"), folder_id=fid).json()
    assert d["folder_id"] == fid and d["folder_key"] is None
    names = {x["id"]: x for x in asha.get(f"/api/v2/patient/{ASHA}/folders").json()["items"]}
    assert names[fid]["name"] == "Cardiology (synthetic)" and names[fid]["count"] == 1
    assert asha.c.delete(f"/api/v2/patient/{ASHA}/folders/{fid}", headers=asha.h()).json()["moved"] == 1
    after = asha.get(f"/api/v2/documents/{d['id']}").json()
    assert after["folder_key"] == "other"
    moved = patch(asha, d["id"], {"folder_id": f[4]["id"]}).json()
    assert moved["folder_key"] == "discharge_summaries" and moved["kind"] == "discharge_summary"
    assert asha.post(f"/api/v2/patient/{ASHA}/folders", {"name": " "}).status_code == 422


def test_rename_dates_hospital_doctor_and_kind(login):
    asha = login("asha")
    d = up(asha, pdf("x1"), title="Old").json()
    r = patch(asha, d["id"], {"title": "New title (synthetic)", "doc_date": "2026-11-30", "hospital": "Synthetic Hospital", "doctor": "Dr S", "source_kind": "consultation_note"})
    assert r.status_code == 200, r.text
    j = r.json()
    assert (j["title"], j["doc_date"], j["hospital"], j["doctor"], j["source_kind"]) == ("New title (synthetic)", "2026-11-30", "Synthetic Hospital", "Dr S", "consultation_note")
    j = patch(asha, d["id"], {"title": "", "clear_date": True}).json()
    assert j["title"] == "" and j["doc_date"] is None
    assert patch(asha, d["id"], {}).status_code == 409
    assert patch(asha, d["id"], {"source_kind": "spaceship"}).status_code == 422


def test_search_sort_filter_and_pages(login):
    asha = login("asha")
    a = up(asha, pdf("a"), title="Thyroid report", doc_date="2026-01-05", hospital="Synthetic North").json()
    b = up(asha, pdf("b"), title="Lipid report", doc_date="2026-06-10").json()
    c = up(asha, png(9, 9), "image/png", title="Strip", doc_date="2025-12-31").json()
    assert [i["id"] for i in lib(asha).json()["items"]] == [b["id"], a["id"], c["id"]]
    assert [i["id"] for i in lib(asha, sort="date_asc").json()["items"]] == [c["id"], a["id"], b["id"]]
    assert [i["id"] for i in lib(asha, sort="title").json()["items"]] == [b["id"], c["id"], a["id"]]
    assert [i["id"] for i in lib(asha, q="thyroid").json()["items"]] == [a["id"]]
    assert [i["id"] for i in lib(asha, q="north").json()["items"]] == [a["id"]]
    assert [i["id"] for i in lib(asha, kind="image/png").json()["items"]] == [c["id"]]
    assert [i["id"] for i in lib(asha, folder="medicine_photos").json()["items"]] == [c["id"]]
    assert [i["id"] for i in lib(asha, **{"from": "2026-01-01", "to": "2026-03-01"}).json()["items"]] == [a["id"]]
    page = lib(asha, limit=2, offset=2).json()
    assert page["total"] == 3 and [i["id"] for i in page["items"]] == [c["id"]]
    assert lib(asha, sort="random").status_code == 422
    assert lib(asha, **{"from": "01/01/2026"}).status_code == 422


def test_duplicates_are_detected_and_can_be_kept(login):
    asha = login("asha")
    data = pdf("same file")
    first = up(asha, data).json()
    dup = up(asha, data)
    assert dup.status_code == 409 and dup.json()["error"] == "duplicate" and dup.json()["existing_id"] == first["id"]
    kept = up(asha, data, keep_duplicate=True)
    assert kept.status_code == 201 and kept.json()["id"] != first["id"]


def test_idempotency_key_adds_the_file_once(login, owner):
    asha = login("asha")
    data = pdf("once")
    a = up(asha, data, key="same-key-1", title="Once")
    b = up(asha, data, key="same-key-1", title="Once")
    assert a.status_code == 201 and b.status_code == 201 and a.json()["id"] == b.json()["id"] and b.json().get("replayed") is True
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.document_blobs WHERE owner_id = %s", (ASHA,)).fetchone()[0] == 1


def test_bin_restore_and_permanent_removal_with_step_up_hold_and_retention(login, owner):
    asha = login("asha")
    d = up(asha, pdf("bin me")).json()
    r = delete(asha, d["id"])
    assert r.status_code == 200 and r.json()["purge_after"]
    assert lib(asha).json()["items"] == [] and [i["id"] for i in lib(asha, bin="1").json()["items"]] == [d["id"]]
    assert content(asha, d["id"]).status_code == 404
    assert asha.post(f"/api/v2/documents/{d['id']}/restore").status_code == 200
    assert content(asha, d["id"]).status_code == 200
    stale(owner, U["asha"])
    r = delete(asha, d["id"], permanent=True)
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    asha.reauth()
    assert delete(asha, d["id"], permanent=True).json()["error"] == "refused"  # not in the bin yet
    delete(asha, d["id"])
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb.documents SET legal_hold = true WHERE id = %s", (d["id"],))
    held = delete(asha, d["id"], permanent=True)
    assert held.status_code == 409 and held.json()["error"] == "retention"
    owner.execute("UPDATE mb.documents SET legal_hold = false, retention_until = current_date + 1 WHERE id = %s", (d["id"],))
    assert delete(asha, d["id"], permanent=True).json()["error"] == "retention"
    owner.execute("UPDATE mb.documents SET retention_until = NULL WHERE id = %s", (d["id"],))
    blob = owner.execute("SELECT substr(object_key, 5)::uuid FROM mb.documents WHERE id = %s", (d["id"],)).fetchone()[0]
    assert delete(asha, d["id"], permanent=True).status_code == 200
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.document_blobs WHERE id = %s", (blob,)).fetchone()[0] == 0
    t = owner.execute("SELECT title_enc, wrapped_dek, purged_at IS NOT NULL FROM mb.documents WHERE id = %s", (d["id"],)).fetchone()
    assert t[0] is None and bytes(t[1]) == b"\x00" and t[2] is True
    assert lib(asha, bin="1").json()["items"] == []
    rows = _audit(owner, "records.document.purge", d["id"])
    assert [r["outcome"] for r in rows] == ["denied", "denied", "denied", "success"]  # not in bin, hold, retention date, done


def test_retention_job_removes_only_what_is_due(login, owner):
    asha = login("asha")
    due = up(asha, pdf("due")).json()
    hold = up(asha, pdf("hold")).json()
    fresh = up(asha, pdf("fresh")).json()
    for x in (due, hold, fresh):
        delete(asha, x["id"])
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb.documents SET purge_after = now() - interval '1 minute' WHERE id IN (%s, %s)", (due["id"], hold["id"]))
    owner.execute("UPDATE mb.documents SET legal_hold = true WHERE id = %s", (hold["id"],))
    owner.execute("SET ROLE mb_job")
    out = owner.execute("SELECT mb.rec_purge_due(100)").fetchone()[0]
    owner.execute("RESET ROLE")
    assert out == {"purged": 1, "held": 1}
    gone = {r[0]: r[1] for r in owner.execute("SELECT id::text, purged_at IS NOT NULL FROM mb.documents WHERE id IN (%s, %s, %s)", (due["id"], hold["id"], fresh["id"]))}
    assert gone == {due["id"]: True, hold["id"]: False, fresh["id"]: False}
    as_user(owner, U["asha"], T["platform"])
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("SELECT mb.rec_purge_due(1)")
    owner.execute("RESET ROLE")


def test_account_erasure_also_removes_the_encrypted_originals(login, owner):
    """The existing crypto-shred paths set documents.wrapped_dek to '\\x00'; the trigger removes the library blob too."""
    asha = login("asha")
    d = up(asha, pdf("shred")).json()
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb.documents SET wrapped_dek = '\\x00'::bytea, deleted_at = now() WHERE id = %s", (d["id"],))
    assert owner.execute("SELECT count(*) FROM mb.document_blobs WHERE owner_id = %s", (ASHA,)).fetchone()[0] == 0


def test_storage_use_and_limits(login):
    asha = login("asha")
    a = pdf("one")
    up(asha, a)
    s = asha.get(f"/api/v2/patient/{ASHA}/storage").json()
    assert s["used"] == len(a) and s["files"] == 1 and s["in_bin"] == 0 and s["held"] == 0
    assert s["limit"] == 25 * 1024 * 1024 and s["file_limit"] == 5 * 1024 * 1024 and 0 <= s["percent"] <= 1


def test_timeline_has_files_reports_and_prescriptions_in_date_order(login):
    asha = login("asha")
    d = up(asha, pdf("tl"), title="Timeline file", doc_date="2030-01-01").json()
    items = lib(asha, view="timeline").json()["items"]
    assert items[0] == {**items[0], "type": "document", "id": d["id"], "title": "Timeline file"}
    assert {"report"} <= {i["type"] for i in items}
    dates = [i["date"] for i in items]
    assert dates == sorted(dates, reverse=True)


def test_previous_documents_of_the_same_kind_are_the_comparison_hook(login):
    asha = login("asha")
    old = up(asha, pdf("old"), doc_date="2026-01-01", folder="medical_reports").json()
    up(asha, png(4, 5), "image/png", doc_date="2026-02-01", folder="medicine_photos")
    new = up(asha, pdf("new"), doc_date="2026-03-01", folder="medical_reports").json()
    got = asha.get(f"/api/v2/documents/{new['id']}").json()
    assert [p["id"] for p in got["previous"]] == [old["id"]] and got["via"] == "owner"
    assert asha.get(f"/api/v2/documents/{old['id']}").json()["previous"] == []


def test_no_title_or_content_in_ordinary_logs(login, caplog):
    caplog.set_level(logging.DEBUG)
    asha = login("asha")
    d = up(asha, pdf("Log marker lg42"), title="Title log marker tl93", hospital="Hosp log hl21").json()
    content(asha, d["id"])
    lib(asha, q="tl93")
    text = caplog.text
    for secret in ("lg42", "tl93", "hl21"):
        assert secret not in text


def test_records_routes_never_consult_credits():
    """D24: records are never blocked by credits. The library module imports and calls nothing about credits."""
    import inspect

    from medbridge.saas import records

    src = inspect.getsource(records).lower()
    assert "credit_" not in src and "import credits" not in src and "from .credits" not in src


def test_upload_rate_limit_per_account(login, monkeypatch, db_url):
    monkeypatch.setenv("SAAS_RECORDS_UPLOADS_PER_HOUR", "2")
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    from .conftest import Session

    with TestClient(create_app()) as c:
        s = Session(c, "asha")
        assert up(s, pdf("r1")).status_code == 201 and up(s, pdf("r2")).status_code == 201
        r = up(s, pdf("r3"))
        assert r.status_code == 429 and r.json()["error"] == "rate_limited"

