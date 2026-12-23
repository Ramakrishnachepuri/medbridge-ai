"""M13 item 3: supporting documents for doctor and clinic applications (migration 0055, onboarding_docs.py, flag
SAAS_FLAG_PROFESSIONAL_ONBOARDING off by default). PDF, JPEG and PNG only by their own first bytes, 2 MB a file,
5 files a kind; sealed with the field key before the database sees them (no plaintext in any column); the applicant
reaches only their own files; after submit the files are fixed and linked to the application; a platform admin with
the authenticator opens them (audited), nobody else. Synthetic @example.test data and made-up file bytes only."""

from __future__ import annotations

import hashlib

import pytest

from .conftest import Session, T
from .m10_support import FLAGS_ON, FakeIssuer, Tokens, cookie_from, google_nonce, m10  # noqa: F401
from .test_m10_integ import oidc_app  # noqa: F401
from .test_m13_professional_onboarding import CLINIC, CLOSED, DOCTOR, ON, _app, _applicant, put

PDF = b"%PDF-1.4\n% synthetic test document SYNTHETIC-DOC-MARKER\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n"
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64 + b"SYNTHETIC-PNG-MARKER"
JPG = b"\xff\xd8\xff\xe0" + b"\x00" * 64 + b"SYNTHETIC-JPG-MARKER"


def up(t: Tokens, kind: str, data: bytes, ctype: str, label: str = "registration_certificate"):
    return t.c.post(f"/api/v2/onboarding/{kind}/documents?label={label}", content=data, headers={**t.h(), "Content-Type": ctype})


def test_flag_off_document_routes_are_404(m10):  # noqa: F811
    c, _ = _app(m10, **CLOSED)
    assert c.get("/api/v2/onboarding/doctor/documents").status_code == 404
    assert c.post("/api/v2/onboarding/doctor/documents", content=PDF, headers={"Content-Type": "application/pdf"}).status_code == 404
    assert c.get("/api/v2/admin/applications/00000000-0000-0000-0000-000000000000/documents").status_code == 404


def test_types_size_and_count_are_strict(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **ON)
    t = _applicant(c, issuer, "docs.types@example.test", "m13-doc-1")
    assert up(t, "doctor", PDF, "application/pdf").status_code == 201
    assert up(t, "doctor", PNG, "image/png", "identity_proof").status_code == 201
    assert up(t, "doctor", JPG, "image/jpeg", "degree_certificate").status_code == 201
    # a declared type that does not match the bytes, an unknown type, an HTML file, an empty file
    assert up(t, "doctor", PNG, "application/pdf").status_code == 415
    assert up(t, "doctor", b"<html><script>x</script></html>", "text/html").status_code == 415
    assert up(t, "doctor", b"MZ\x90\x00 not a pdf", "application/pdf").status_code == 415
    assert up(t, "doctor", b"", "application/pdf").status_code == 422
    # an unknown label, an unknown kind
    assert up(t, "doctor", PDF, "application/pdf", "passport_scan").status_code == 422
    assert up(t, "hospital", PDF, "application/pdf").status_code == 404
    # more than 2 MB
    big = up(t, "doctor", PDF + b"0" * (2 * 1024 * 1024), "application/pdf")
    assert big.status_code == 413 and big.json()["error"] == "too_large"
    # 5 files a kind
    assert up(t, "doctor", PDF, "application/pdf", "other").status_code == 201
    assert up(t, "doctor", PDF, "application/pdf", "other").status_code == 201
    six = up(t, "doctor", PDF, "application/pdf", "other")
    assert six.status_code == 409 and six.json()["error"] == "too_many"
    items = t.get("/api/v2/onboarding/doctor/documents").json()["items"]
    assert len(items) == 5 and {i["content_type"] for i in items} == {"application/pdf", "image/png", "image/jpeg"}
    assert all("body" not in i for i in items)
    # the clinic kind has its own count
    assert up(t, "clinic", PDF, "application/pdf", "clinic_licence").status_code == 201


def test_files_are_sealed_and_only_the_owner_opens_them(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **ON)
    t = _applicant(c, issuer, "docs.owner@example.test", "m13-doc-2")
    did = up(t, "doctor", PDF, "application/pdf").json()["id"]
    row = owner.execute("SELECT body_enc, sha256, bytes, content_type FROM mb.onboarding_documents WHERE id = %s", (did,)).fetchone()
    body = bytes(row[0])
    assert body[:2] == b"f1" and b"SYNTHETIC-DOC-MARKER" not in body and b"%PDF" not in body
    assert bytes(row[1]) == hashlib.sha256(PDF).digest() and row[2] == len(PDF) and row[3] == "application/pdf"
    got = t.get(f"/api/v2/onboarding/documents/{did}")
    assert got.status_code == 200 and got.content == PDF
    assert got.headers["content-type"].startswith("application/pdf")
    assert got.headers["x-content-type-options"] == "nosniff" and got.headers["cache-control"] == "no-store"
    assert got.headers["content-disposition"].startswith("attachment")
    # another applicant: not their file, cannot list, open or remove it
    other = _applicant(c, issuer, "docs.other@example.test", "m13-doc-3", "clinic")
    assert other.get("/api/v2/onboarding/doctor/documents").json()["items"] == []
    assert other.get(f"/api/v2/onboarding/documents/{did}").status_code == 404
    assert other.c.delete(f"/api/v2/onboarding/documents/{did}", headers=other.h()).status_code == 404
    # a sealed body copied onto another person's row no longer opens
    od = up(other, "clinic", PNG, "image/png").json()["id"]
    owner.execute("UPDATE mb.onboarding_documents SET body_enc = %s, sha256 = %s, content_type = 'application/pdf' WHERE id = %s", (body, bytes(row[1]), od))
    assert other.get(f"/api/v2/onboarding/documents/{od}").status_code == 409
    # an applicant who is not yet an admin cannot use the admin routes
    assert t.get("/api/v2/admin/applications/00000000-0000-0000-0000-000000000000/documents").status_code in (403, 404)
    # the owner removes a file before sending
    assert t.c.delete(f"/api/v2/onboarding/documents/{did}", headers=t.h()).status_code == 200
    assert t.get("/api/v2/onboarding/doctor/documents").json()["items"] == []


def test_submit_links_and_fixes_files_and_the_platform_admin_views_them(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **ON)
    t = _applicant(c, issuer, "docs.submit@example.test", "m13-doc-4")
    assert put(t, "doctor", DOCTOR).status_code == 200
    did = up(t, "doctor", PDF, "application/pdf").json()["id"]
    pid = up(t, "doctor", PNG, "image/png", "identity_proof").json()["id"]
    assert t.post("/api/v2/onboarding/doctor/submit", {"accept_terms": True}).status_code == 201
    aid = owner.execute("SELECT id::text FROM mb.onboarding_applications WHERE email = 'docs.submit@example.test'").fetchone()[0]
    assert {
        r[0] for r in owner.execute("SELECT application_id::text FROM mb.onboarding_documents WHERE user_id = (SELECT id FROM mb.users WHERE email = 'docs.submit@example.test')")
    } == {aid}
    # fixed: no new file, no removal, while it is with the team
    assert up(t, "doctor", PDF, "application/pdf").status_code == 409
    assert t.c.delete(f"/api/v2/onboarding/documents/{did}", headers=t.h()).status_code == 409
    items = t.get("/api/v2/onboarding/doctor/documents").json()["items"]
    assert len(items) == 2 and all(i["sent"] for i in items)
    # the platform admin with the authenticator lists and opens them; the opening is audited by id only
    admin = Session(c, "padmin1", T["platform"]).mfa()
    lst = admin.get(f"/api/v2/admin/applications/{aid}/documents")
    assert lst.status_code == 200, lst.text
    assert {i["id"] for i in lst.json()["items"]} == {did, pid}
    got = admin.get(f"/api/v2/admin/applications/{aid}/documents/{pid}")
    assert got.status_code == 200 and got.content == PNG
    audit = owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'onboarding.document_view' AND entity_id = %s", (pid,)).fetchone()[0]
    assert audit == 1
    leaked = owner.execute("SELECT count(*) FROM mb.audit_log WHERE details::text LIKE '%%SYNTHETIC%%' OR details::text LIKE '%%registration_certificate%%'").fetchone()[0]
    assert leaked == 0
    # a file that belongs to another application cannot be opened through this one
    assert admin.get(f"/api/v2/admin/applications/00000000-0000-0000-0000-000000000000/documents/{pid}").status_code == 404
    # someone who is not a platform admin cannot
    clinic_admin = Session(c, "clinicadmin", T["clinic"]).mfa()
    assert clinic_admin.get(f"/api/v2/admin/applications/{aid}/documents", tenant=T["clinic"]).status_code == 403
    # an unsent clinic file is not visible to the admin through any application
    cid = up(t, "clinic", PDF, "application/pdf", "clinic_licence").json()["id"]
    assert admin.get(f"/api/v2/admin/applications/{aid}/documents/{cid}").status_code == 404
    _ = CLINIC


@pytest.mark.parametrize("fn", ["onboarding_docs_mine('doctor')", "onboarding_doc_body_mine(gen_random_uuid())", "onboarding_doc_remove(gen_random_uuid())"])
def test_the_document_functions_need_a_signed_in_person_and_the_api_role_cannot_read_the_table(owner, fn):
    import psycopg

    owner.execute("RESET ROLE")
    owner.execute("SET ROLE mb_app")
    owner.execute("SELECT set_config('app.user_id', '', false)")
    with pytest.raises(psycopg.errors.RaiseException, match="please sign in"):
        owner.execute(f"SELECT mb.{fn}")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("SELECT * FROM mb.onboarding_documents")
    owner.execute("RESET ROLE")


def test_platform_admin_functions_refuse_without_a_platform_admin(owner):
    import psycopg

    owner.execute("RESET ROLE")
    owner.execute("SET ROLE mb_app")
    with pytest.raises(psycopg.Error):
        owner.execute("SELECT mb.onboarding_docs_admin(gen_random_uuid())")
    owner.execute("RESET ROLE")
