"""P5.L upload safety: malformed and malicious files (synthetic attack corpus), the configurable caps (D21/D22: file,
person, platform, alert) checked under a lock, and the metadata header. A refused file stores nothing; a doubtful
file is kept apart ("held for a safety check"), never opened or shared; every refusal is audited with a code only."""

from __future__ import annotations

import io
import zlib

import pytest

from .conftest import U
from .p5l_helpers import ASHA, content, flag_on, pdf, png, up  # noqa: F401 - flag_on is a fixture

pytestmark = pytest.mark.usefixtures("flag_on")

EICAR = rb"X5O!P%@AP[4\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"


def _blobs(owner) -> int:
    owner.execute("RESET ROLE")
    return owner.execute("SELECT count(*) FROM mb.document_blobs").fetchone()[0]


def _bomb_pdf() -> bytes:
    stream = zlib.compress(b"0" * (60 * 1024 * 1024), 9)
    return pdf("bomb", extra_obj=b"<< /Length " + str(len(stream)).encode() + b" /Filter /FlateDecode >>\nstream\n" + stream + b"\nendstream")


REJECTED = [
    ("empty", b"", "application/pdf", 422, "empty_file"),
    ("html", b"<html><script>alert(1)</script></html>", "text/html", 415, "file_type"),
    ("zip", b"PK\x03\x04" + b"\x00" * 40, "application/zip", 415, "file_type"),
    ("exe", b"MZ\x90\x00" + b"\x00" * 60, "application/pdf", 415, "file_type"),
    ("svg", b"<svg xmlns='http://www.w3.org/2000/svg'><script/></svg>", "image/svg+xml", 415, "file_type"),
    ("declared png but pdf", None, "image/png", 415, "file_type"),
    ("declared pdf but png", "png", "application/pdf", 415, "file_type"),
    ("pdf with too many pages", "pages", "application/pdf", 422, "too_many_pages"),
    ("decompression bomb", "bomb", "application/pdf", 422, "file_unsafe"),
]


@pytest.mark.parametrize("name,data,ctype,status,code", REJECTED, ids=[r[0] for r in REJECTED])
def test_refused_files_store_nothing_and_are_audited(login, owner, name, data, ctype, status, code):
    if data is None:
        data = pdf("x")
    elif data == "png":
        data = png()
    elif data == "pages":
        data = pdf("many", pages=51)
    elif data == "bomb":
        data = _bomb_pdf()
        if len(data) > 5 * 1024 * 1024:
            pytest.fail("bomb fixture too large")
    asha = login("asha")
    r = up(asha, data, ctype)
    assert r.status_code == status and r.json()["error"] == code, r.text
    assert _blobs(owner) == 0
    row = owner.execute(
        "SELECT outcome, details::text FROM mb.audit_log WHERE action = 'records.document.upload' AND actor_user_id = %s ORDER BY id DESC LIMIT 1", (U["asha"],)
    ).fetchone()
    assert row[0] == "denied"


def _image_bomb() -> bytes:
    from PIL import Image

    im = Image.new("1", (9000, 9000))  # 81 MP, over the 40 MP pixel cap, tiny on disk
    out = io.BytesIO()
    im.save(out, format="PNG", optimize=True)
    return out.getvalue()


HELD = [
    ("eicar in a pdf", lambda: pdf("e").replace(b"%%EOF", EICAR + b"\n%%EOF"), "application/pdf", "eicar_test_signature"),
    ("pdf javascript", lambda: pdf("js", extra_obj=b"<< /S /JavaScript /JS (app.alert(1)) >>"), "application/pdf", "pdf_javascript"),
    ("pdf launch hex escaped", lambda: pdf("l", extra_obj=b"<< /S /L#61unch /F (cmd.exe) >>"), "application/pdf", "pdf_launch"),
    ("pdf embedded file", lambda: pdf("ef", extra_obj=b"<< /Type /EmbeddedFile /Length 3 >>"), "application/pdf", "pdf_embeddedfile"),
    ("encrypted pdf", lambda: pdf("enc", extra_obj=b"<< /Encrypt 9 0 R >>"), "application/pdf", "pdf_encrypted"),
    ("pdf with data after the end", lambda: pdf("t") + b"\n" + b"A" * 2048, "application/pdf", "pdf_trailing_data"),
    ("png with a zip after IEND", lambda: png() + b"PK\x03\x04payload", "image/png", "polyglot"),
    ("broken png", lambda: b"\x89PNG\r\n\x1a\n" + b"\x00" * 64, "image/png", "image_unreadable"),
]


@pytest.mark.parametrize("name,make,ctype,reason", HELD, ids=[h[0] for h in HELD])
def test_doubtful_files_are_held_never_opened(login, owner, name, make, ctype, reason):
    asha = login("asha")
    r = up(asha, make(), ctype, title="Held file")
    assert r.status_code == 201, r.text
    d = r.json()
    assert d["held"] is True and d["scan_status"] == "quarantine" and d["scan_reason"] == reason
    v = content(asha, d["id"])
    assert v.status_code == 423 and v.json()["error"] == "quarantined"
    assert content(asha, d["id"], download=True).status_code == 423


def test_a_pixel_bomb_is_refused(login, owner):
    data = _image_bomb()
    assert len(data) < 5 * 1024 * 1024
    r = up(login("asha"), data, "image/png")
    assert r.status_code == 422 and r.json()["error"] == "image_too_large"
    assert _blobs(owner) == 0


def test_the_file_cap_is_configurable_and_checked_before_reading(login, owner, monkeypatch):
    monkeypatch.setenv("SAAS_BLOB_MAX_FILE_MB", "1")
    big = pdf("big", extra_obj=b"<< /Pad (" + b"x" * (1024 * 1024 + 10) + b") >>")
    r = up(login("asha"), big)
    assert r.status_code == 413 and r.json()["error"] == "file_too_large" and "1 MB" in r.json()["message"]
    assert _blobs(owner) == 0


def test_the_person_cap_holds_and_the_others_still_upload(login, owner, monkeypatch):
    monkeypatch.setenv("SAAS_BLOB_MAX_FILE_MB", "1")
    monkeypatch.setenv("SAAS_BLOB_MAX_PERSON_MB", "1")
    monkeypatch.setenv("SAAS_BLOB_PLATFORM_CAP_MB", "400")
    monkeypatch.setenv("SAAS_BLOB_ALERT_MB", "300")
    asha = login("asha")
    half = b"x" * (600 * 1024)
    assert up(asha, pdf("a", extra_obj=b"<< /Pad (" + half + b") >>")).status_code == 201
    r = up(asha, pdf("b", extra_obj=b"<< /Pad (" + half + b") >>"))
    assert r.status_code == 409 and r.json()["error"] == "storage_full"
    assert up(login("ravi"), pdf("c", extra_obj=b"<< /Pad (" + half + b") >>"), pid="20000000-0000-0000-0000-000000000002").status_code == 201
    assert _blobs(owner) == 2
    assert lib_ok(asha)  # viewing never pauses


def lib_ok(s) -> bool:
    return s.get(f"/api/v2/patient/{ASHA}/documents").status_code == 200


def test_the_platform_cap_pauses_uploads_and_the_alert_is_audited(login, owner, monkeypatch):
    monkeypatch.setenv("SAAS_BLOB_MAX_FILE_MB", "1")
    monkeypatch.setenv("SAAS_BLOB_MAX_PERSON_MB", "1")
    monkeypatch.setenv("SAAS_BLOB_PLATFORM_CAP_MB", "1")
    monkeypatch.setenv("SAAS_BLOB_ALERT_MB", "1")
    asha = login("asha")
    near = b"x" * (1024 * 1024 - 4096)
    first = up(asha, pdf("a", extra_obj=b"<< /Pad (" + near[: 512 * 1024] + b") >>"))
    assert first.status_code == 201
    r = up(login("ravi"), pdf("b", extra_obj=b"<< /Pad (" + near[: 700 * 1024] + b") >>"), pid="20000000-0000-0000-0000-000000000002")
    assert r.status_code == 503 and r.json()["error"] == "uploads_paused"
    assert lib_ok(asha) and content(asha, first.json()["id"]).status_code == 200  # reading never pauses
    monkeypatch.setenv("SAAS_BLOB_PLATFORM_CAP_MB", "2")
    third = up(login("ravi"), pdf("c", extra_obj=b"<< /Pad (" + near[: 700 * 1024] + b") >>"), pid="20000000-0000-0000-0000-000000000002")
    assert third.status_code == 201
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'records.storage.alert'").fetchone()[0] >= 1


def test_caps_hold_when_two_uploads_race(login, owner, monkeypatch):
    """Two uploads at once for the same person cannot pass the person cap together (advisory lock in rec_blob_put)."""
    import threading

    monkeypatch.setenv("SAAS_BLOB_MAX_FILE_MB", "1")
    monkeypatch.setenv("SAAS_BLOB_MAX_PERSON_MB", "1")
    asha = login("asha")
    body = [pdf(f"race{i}", extra_obj=b"<< /Pad (" + b"y" * (600 * 1024) + b") >>") for i in range(2)]
    out: list[int] = []

    def go(i: int) -> None:
        out.append(up(asha, body[i]).status_code)

    ts = [threading.Thread(target=go, args=(i,)) for i in range(2)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    assert sorted(out) == [201, 409]
    assert _blobs(owner) == 1


@pytest.mark.parametrize(
    "raw,code",
    [("%%%not-base64", 422), ("eyJmb2xkZXIiOiAic3BhY2VzaGlwIn0", 422), ("eyJ2aWEiOiAidG9hc3RlciJ9", 422), ("A" * 5000, 422)],
    ids=["not base64", "unknown folder", "unknown device", "too long"],
)
def test_the_metadata_header_is_validated(login, owner, raw, code):
    r = up(login("asha"), pdf("m"), raw_meta=raw)
    assert r.status_code == code
    assert _blobs(owner) == 0
