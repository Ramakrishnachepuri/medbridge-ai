"""P5.L isolation, consent and sharing: patient, family and tenant boundaries on every library route, the documents
scope for family members (existing view_reports and manage_records scopes), and sharing chosen files with a verified
doctor (consent, confirm it is you, expiry, revoke, clinic boundary), each access audited. Synthetic data only."""

from __future__ import annotations

import uuid

import psycopg
import pytest

from .conftest import P, T, U, as_user
from .p5l_helpers import ASHA, content, delete, flag_on, lib, patch, pdf, png, stale, up  # noqa: F401 - flag_on is a fixture

pytestmark = pytest.mark.usefixtures("flag_on")

FARAH_C1 = "40000000-0000-0000-0000-0000000000c1"  # Dr Farah in City Clinic (c1)
KIRAN_D1 = "40000000-0000-0000-0000-0000000000d1"  # Dr Kiran, solo practice (d1)
GOPAL_E3 = "40000000-0000-0000-0000-0000000000e3"  # applied, not verified
MEENA_LINK = "31000000-0000-0000-0000-000000000001"


def _give_manage_records(login) -> None:
    """The person widens the daughter's sharing to manage_records through the existing scopes route (new consent)."""
    asha = login("asha")
    r = asha.post(f"/api/v2/patient/family/{MEENA_LINK}/scopes", {"scopes": ["view_summary", "view_reports", "view_appointments", "book_appointments", "manage_records"]})
    assert r.status_code == 200, r.text


def _share(s, ids, doctor=FARAH_C1, days=7, consent=True, key=None):
    return s.post(
        "/api/v2/documents/share",
        {"patient_id": ASHA, "document_ids": ids, "doctor_id": doctor, "days": days, "consent": consent},
        headers={"Idempotency-Key": key or str(uuid.uuid4())},
    )


def _routes(s, did: str, pid: str = ASHA) -> dict[str, int]:
    return {
        "list": lib(s, pid).status_code,
        "upload": up(s, pdf("x"), pid=pid).status_code,
        "folders": s.get(f"/api/v2/patient/{pid}/folders").status_code,
        "folder_add": s.post(f"/api/v2/patient/{pid}/folders", {"name": "x"}).status_code,
        "storage": s.get(f"/api/v2/patient/{pid}/storage").status_code,
        "timeline": lib(s, pid, view="timeline").status_code,
        "get": s.get(f"/api/v2/documents/{did}").status_code,
        "content": content(s, did).status_code,
        "patch": patch(s, did, {"title": "x"}).status_code,
        "delete": delete(s, did).status_code,
        "restore": s.post(f"/api/v2/documents/{did}/restore").status_code,
    }


def test_a_stranger_and_another_patient_get_nothing_not_even_existence(login, owner):
    asha = login("asha")
    did = up(asha, pdf("mine"), title="Private").json()["id"]
    for who in ("stranger", "ravi"):
        got = _routes(login(who), did)
        assert set(got.values()) == {404}, (who, got)
    unknown = _routes(login("stranger"), str(uuid.uuid4()))
    assert set(unknown.values()) == {404}
    denied = owner.execute(
        "SELECT count(*) FROM mb.audit_log WHERE action LIKE 'records.%%' AND outcome = 'denied' AND actor_user_id IN (%s, %s)", (U["stranger"], U["ravi"])
    ).fetchone()[0]
    assert denied >= 18
    assert content(asha, did).status_code == 200  # nothing changed for the owner


def test_staff_and_admins_get_no_patient_library(login):
    asha = login("asha")
    did = up(asha, pdf("mine")).json()["id"]
    for who, tenant in (("clinicadmin", T["clinic"]), ("frontdesk", T["clinic"]), ("padmin1", T["platform"]), ("auditor", T["platform"])):
        s = login(who, tenant, mfa=True)
        assert lib(s).status_code == 403, who  # patient workspace wall
        assert s.get(f"/api/v2/documents/{did}").status_code == 404, who
        assert content(s, did).status_code == 404, who
        assert s.get("/api/v2/doctor/shared-documents").status_code == 403, who


def test_family_with_view_reports_reads_but_cannot_change(login, owner):
    asha, meena = login("asha"), login("meena")
    did = up(asha, pdf("for family"), title="Family can see").json()["id"]
    items = lib(meena).json()["items"]
    assert [i["id"] for i in items] == [did] and items[0]["title"] == "Family can see"
    assert content(meena, did).status_code == 200
    assert meena.get(f"/api/v2/patient/{ASHA}/folders").json()["items"][0]["count"] == 1
    assert up(meena, pdf("nope")).status_code == 403
    assert patch(meena, did, {"title": "x"}).status_code == 403
    assert delete(meena, did).status_code == 403
    assert meena.post(f"/api/v2/patient/{ASHA}/folders", {"name": "x"}).status_code == 403
    assert _share(meena, [did]).status_code == 403
    rows = owner.execute("SELECT details->>'by' FROM mb.audit_log WHERE action = 'records.document.view' AND actor_user_id = %s", (U["meena"],)).fetchall()
    assert [r[0] for r in rows] == ["family"]


def test_family_with_manage_records_adds_and_bins_but_never_purges_or_shares(login, owner):
    _give_manage_records(login)
    asha, meena = login("asha"), login("meena")
    r = up(meena, pdf("added by daughter"), title="By family")
    assert r.status_code == 201 and r.json()["uploaded_by_me"] is True
    did = r.json()["id"]
    assert lib(asha).json()["items"][0]["uploaded_by_me"] is False
    assert patch(meena, did, {"title": "Renamed by family"}).status_code == 200
    assert delete(meena, did).status_code == 200
    meena.reauth()
    assert delete(meena, did, permanent=True).status_code == 403
    assert meena.post(f"/api/v2/documents/{did}/restore").status_code == 200
    assert _share(meena, [did]).status_code == 403
    blob_owner = owner.execute("SELECT b.owner_id::text FROM mb.document_blobs b JOIN mb.documents d ON d.object_key = 'pgs:' || b.id::text WHERE d.id = %s", (did,)).fetchone()[0]
    assert blob_owner == ASHA  # counted in the person's own storage, not the family member's


def test_family_without_view_reports_or_with_a_revoked_link_gets_nothing(login, owner):
    asha = login("asha")
    did = up(asha, pdf("x")).json()["id"]
    owner.execute("UPDATE mb.family_links SET scopes = ARRAY['view_summary'] WHERE id = %s", (MEENA_LINK,))
    meena = login("meena")
    assert lib(meena).status_code == 403 and content(meena, did).status_code == 404
    owner.execute("UPDATE mb.family_links SET scopes = ARRAY['view_summary','view_reports'], status = 'revoked', revoked_at = now() WHERE id = %s", (MEENA_LINK,))
    assert lib(meena).status_code == 404 and content(meena, did).status_code == 404


def test_api_role_cannot_touch_the_new_tables_directly(owner):
    for table in ("record_folders", "document_blobs"):
        assert not owner.execute("SELECT has_table_privilege('mb_app', %s, 'SELECT')", (f"mb.{table}",)).fetchone()[0]
        as_user(owner, U["asha"], T["platform"])
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with owner.transaction():
                owner.execute(f"SELECT count(*) FROM mb.{table}")
        owner.execute("RESET ROLE")
        forced = owner.execute("SELECT relrowsecurity AND relforcerowsecurity FROM pg_class WHERE oid = %s::regclass", (f"mb.{table}",)).fetchone()[0]
        assert forced is True


def test_definer_blob_functions_refuse_strangers(owner):
    owner.execute("RESET ROLE")
    as_user(owner, U["stranger"], T["platform"])
    for sql in (
        f"SELECT * FROM mb.rec_blob_list('{ASHA}')",
        f"SELECT mb.rec_blob_usage('{ASHA}')",
        "SELECT mb.rec_blob_usage(NULL)",
        f"SELECT * FROM mb.rec_blob_get('{ASHA}', gen_random_uuid(), true)",
    ):
        with pytest.raises(psycopg.errors.RaiseException):
            with owner.transaction():
                owner.execute(sql)
    owner.execute("RESET ROLE")


def test_share_with_a_doctor_needs_consent_and_a_fresh_identity_check(login, owner):
    asha = login("asha")
    did = up(asha, pdf("share me")).json()["id"]
    r = _share(asha, [did], consent=False)
    assert r.status_code == 403 and r.json()["error"] == "consent_required"
    stale(owner, U["asha"])
    r = _share(asha, [did])
    assert r.status_code == 403 and r.json()["error"] == "step_up_required"
    asha.reauth()
    r = _share(asha, [did], days=3)
    assert r.status_code == 201, r.text
    g = r.json()
    c = owner.execute("SELECT purpose::text, scopes, expires_at IS NOT NULL, tenant_id::text FROM mb.consents WHERE id = %s", (g["consent_id"],)).fetchone()
    assert c == ("records_sharing", ["documents"], True, T["clinic"])
    gr = owner.execute("SELECT scopes, document_ids::text[], status::text, valid_until - valid_from FROM mb.access_grants WHERE id = %s", (g["grant_id"],)).fetchone()
    assert gr[0] == ["documents"] and gr[1] == [did] and gr[2] == "active" and gr[3].days == 3
    shares = lib(asha, view="shares").json()["items"]
    assert [s["grant_id"] for s in shares] == [g["grant_id"]] and shares[0]["doctor_name"] == "Dr Farah (synthetic)"
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'records.share' AND entity_id = %s", (g["grant_id"],)).fetchone()[0] == 1


def test_shared_doctor_opens_only_the_shared_files_in_that_clinic_until_revoked(login, owner):
    asha = login("asha")
    shared = up(asha, pdf("shared"), title="Shared file").json()["id"]
    private = up(asha, pdf("private"), title="Private file").json()["id"]
    asha.reauth()
    gid = _share(asha, [shared]).json()["grant_id"]
    farah = login("farah", T["clinic"], mfa=True)
    assert farah.get(f"/api/v2/documents/{shared}").json()["via"] == "grant"
    assert "previous" not in farah.get(f"/api/v2/documents/{shared}").json()
    assert content(farah, shared, download=True).status_code == 200
    assert content(farah, private).status_code == 404
    listing = farah.get("/api/v2/doctor/shared-documents").json()["items"]
    assert [d["id"] for g in listing for d in g["documents"]] == [shared] and listing[0]["documents"][0]["title"] == "Shared file"
    assert content(farah, shared, tenant=T["orgclinic"]).status_code in (403, 404)  # same doctor, another clinic
    kiran = login("kiran", T["solo"], mfa=True)
    assert content(kiran, shared).status_code == 404
    assert lib(farah).status_code == 403 and patch(farah, shared, {"title": "x"}).status_code == 403 and delete(farah, shared).status_code == 403
    via = owner.execute("SELECT details->>'by', tenant_id::text FROM mb.audit_log WHERE action = 'records.document.download' AND actor_user_id = %s", (U["farah"],)).fetchall()
    assert via == [("grant", T["clinic"])]
    asha.reauth()
    assert asha.post(f"/api/v2/patient/grants/{gid}/revoke").status_code == 200
    assert content(farah, shared).status_code == 404 and farah.get("/api/v2/doctor/shared-documents").json()["items"] == []


def test_an_expired_share_or_withdrawn_consent_ends_access(login, owner):
    asha = login("asha")
    did = up(asha, pdf("exp")).json()["id"]
    asha.reauth()
    g = _share(asha, [did]).json()
    farah = login("farah", T["clinic"], mfa=True)
    assert content(farah, did).status_code == 200
    owner.execute("UPDATE mb.consents SET withdrawn_at = now() WHERE id = %s", (g["consent_id"],))
    assert content(farah, did).status_code == 404
    asha.reauth()
    g2 = _share(asha, [did]).json()
    assert content(farah, did).status_code == 200
    owner.execute("UPDATE mb.access_grants SET valid_from = now() - interval '9 days', valid_until = now() - interval '1 minute' WHERE id = %s", (g2["grant_id"],))
    assert content(farah, did).status_code == 404


def test_binned_or_purged_files_leave_a_share(login, owner):
    asha = login("asha")
    a = up(asha, pdf("a")).json()["id"]
    b = up(asha, pdf("b")).json()["id"]
    asha.reauth()
    g = _share(asha, [a, b]).json()
    farah = login("farah", T["clinic"], mfa=True)
    delete(asha, a)
    assert content(farah, a).status_code == 404 and content(farah, b).status_code == 200
    assert delete(asha, a, permanent=True).status_code == 200
    ids = owner.execute("SELECT document_ids::text[] FROM mb.access_grants WHERE id = %s", (g["grant_id"],)).fetchone()[0]
    assert ids == [b]


def test_share_refusals(login, owner):
    asha, ravi = login("asha"), login("ravi")
    mine = up(asha, pdf("m")).json()["id"]
    theirs = up(ravi, pdf("t"), pid=P["ravi"]).json()["id"]
    asha.reauth()
    assert _share(asha, [mine, theirs]).status_code == 409  # not this person's file
    assert _share(asha, [mine], doctor=GOPAL_E3).status_code == 404  # not verified
    assert _share(asha, [mine], doctor=str(uuid.uuid4())).status_code == 404
    assert _share(asha, [mine], days=31).status_code == 422
    delete(asha, mine)
    assert _share(asha, [mine]).status_code == 409  # in the bin
    ok = up(asha, pdf("ok")).json()["id"]
    first = _share(asha, [ok], key="share-key-1").json()
    again = _share(asha, [ok], key="share-key-1").json()
    assert first["grant_id"] == again["grant_id"]  # Idempotency-Key: one share


def test_a_quarantined_file_is_never_opened_or_shared(login):
    from .f0_contracts import pdf as mkpdf

    eicar = mkpdf("EICAR").replace(b"%%EOF", b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*\n%%EOF")
    asha = login("asha")
    r = up(asha, eicar)
    assert r.status_code == 201 and r.json()["held"] is True and r.json()["scan_status"] == "quarantine"
    did = r.json()["id"]
    assert content(asha, did).status_code == 423
    asha.reauth()
    assert _share(asha, [did]).status_code == 409
    assert asha.get(f"/api/v2/patient/{ASHA}/storage").json()["held"] == 1
    assert delete(asha, did).status_code == 200  # the person can still remove it


def test_cross_tenant_catalog_lists_the_new_tables_as_definer_only():
    from . import test_m9_cross_tenant as m9

    assert {"record_folders", "document_blobs"} <= m9.NO_API_ACCESS


def test_images_from_family_count_in_person_storage(login, owner):
    _give_manage_records(login)
    meena = login("meena")
    data = png(10, 10)
    assert up(meena, data, "image/png").status_code == 201
    used = login("asha").get(f"/api/v2/patient/{ASHA}/storage").json()["used"]
    assert used > 0
