"""Message a Doctor isolation: patient, family, doctor and clinic (tenant) on every messaging route, plus the database
wall (the API role has no privilege on the two new tables; only the msg_* functions). Synthetic data only."""

from __future__ import annotations

import copy

import psycopg
import pytest

from .conftest import P, T, U, as_user
from .mad_helpers import ASHA, FARAH_C1, KIRAN, audit_rows, doctor, enable, flag_on, open_thread, send  # noqa: F401 - flag_on is a fixture

pytestmark = pytest.mark.usefixtures("flag_on")


def _farah_thread(login):
    farah = doctor(login, "farah")
    enable(farah)
    asha = login("asha")
    t = open_thread(asha, FARAH_C1).json()
    assert send(asha, t["id"], "Hello Dr Farah").status_code == 201
    return asha, farah, t


def _routes(s, tid: str) -> list[int]:
    return [
        s.get(f"/api/v2/threads/{tid}").status_code,
        send(s, tid, "intrusion").status_code,
        s.post(f"/api/v2/threads/{tid}/read").status_code,
        s.post(f"/api/v2/threads/{tid}/report", {"reason": "spam"}).status_code,
    ]


def test_another_patient_and_a_stranger_see_nothing(login, owner):
    _asha, _farah, t = _farah_thread(login)
    for who in ("ravi", "stranger"):
        s = login(who)
        assert _routes(s, t["id"]) == [404, 404, 404, 404], who
        assert s.get("/api/v2/threads", params={"patient_id": ASHA}).status_code in (403, 404)
        assert open_thread(s, FARAH_C1).status_code in (403, 404)
    assert owner.execute("SELECT count(*) FROM mb.messages").fetchone()[0] == 1
    assert [r["outcome"] for r in audit_rows(owner, "messaging.thread.read", t["id"])] == ["denied", "denied"]


def test_another_doctor_and_the_same_doctor_in_another_clinic_see_nothing(login):
    _asha, farah, t = _farah_thread(login)
    kiran = doctor(login, "kiran")
    assert _routes(kiran, t["id"]) == [404, 404, 404, 404]
    assert kiran.get("/api/v2/threads").json()["items"] == []
    # Farah is also a doctor in the group clinic (e2): there the c1 conversation does not exist
    farah_e2 = copy.copy(farah)  # the same signed-in person, choosing the other clinic (X-MB-Tenant)
    farah_e2.tenant = T["orgclinic"]
    assert _routes(farah_e2, t["id"]) == [404, 404, 404, 404]
    assert farah_e2.get("/api/v2/threads").json()["items"] == []
    # her settings in e2 are her own e2 row (off), not the c1 row
    assert farah_e2.get("/api/v2/threads").json()["settings"]["accepts_messages"] is False


def test_clinic_staff_who_are_not_the_doctor_cannot_read_the_inbox(login):
    _asha, _farah, t = _farah_thread(login)
    admin = login("clinicadmin", T["clinic"], mfa=True)
    assert admin.get("/api/v2/threads").status_code == 403
    assert admin.get(f"/api/v2/threads/{t['id']}").status_code == 404
    assert admin.c.patch("/api/v2/doctor/messaging-settings", json={"accepts_messages": True}, headers=admin.h()).status_code == 403


def test_doctor_routes_need_two_step_sign_in(login):
    _asha, _farah, t = _farah_thread(login)
    half = login("farah", T["clinic"])  # signed in, two-step not finished
    assert half.get("/api/v2/threads").status_code == 403
    assert half.get(f"/api/v2/threads/{t['id']}").status_code == 403


def test_a_patient_cannot_read_threads_from_a_clinic_tenant_header(login):
    asha, _farah, t = _farah_thread(login)
    r = asha.get("/api/v2/threads", params={"patient_id": ASHA}, tenant=T["clinic"])
    assert r.status_code in (403, 404)
    assert asha.get(f"/api/v2/threads/{t['id']}", tenant=T["clinic"]).status_code in (403, 404)


def test_family_member_writes_only_with_the_message_doctors_scope(login, owner):
    farah = doctor(login, "farah")
    enable(farah)
    meena = login("meena")
    r = open_thread(meena, FARAH_C1)
    assert r.status_code == 403 and r.json()["error"] == "forbidden"
    owner.execute("RESET ROLE")
    # the person gives a new family_sharing consent that covers the new scope (consents are immutable), then the link
    cid = owner.execute(
        "INSERT INTO mb.consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method)"
        " VALUES (%s, %s, %s, 'family_sharing', '{view_summary,view_reports,view_appointments,book_appointments,message_doctors}', '2026-12-m1', 'en', 'checkbox') RETURNING id",
        (T["platform"], P["asha"], U["asha"]),
    ).fetchone()[0]
    owner.execute("UPDATE mb.family_links SET scopes = scopes || '{message_doctors}', consent_id = %s WHERE id = '31000000-0000-0000-0000-000000000001'", (cid,))
    r = open_thread(meena, FARAH_C1)
    assert r.status_code == 201 and r.json()["started_as"] == "family" and r.json()["side"] == "family"
    tid = r.json()["id"]
    m = send(meena, tid, "Writing for my mother")
    assert m.status_code == 201 and m.json()["label"] == "family"
    assert send(meena, tid, "with a file", document_ids=[P["asha"]], consent=True).status_code == 403  # only the person shares
    assert meena.post(f"/api/v2/threads/{tid}/report", {"reason": "spam"}).status_code == 403
    asha = login("asha")
    assert [x["label"] for x in asha.get(f"/api/v2/threads/{tid}").json()["messages"]] == ["family"]
    # the scope taken away: the family member loses the conversation at once
    owner.execute("UPDATE mb.family_links SET scopes = array_remove(scopes, 'message_doctors') WHERE id = '31000000-0000-0000-0000-000000000001'")
    assert meena.get(f"/api/v2/threads/{tid}").status_code == 404
    assert send(meena, tid, "again").status_code == 404


def test_the_api_role_has_no_privilege_on_the_new_tables(owner):
    as_user(owner, U["asha"], T["platform"])
    for table in ("message_threads", "messages"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            owner.execute(f"SELECT count(*) FROM mb.{table}")
    as_user(owner, U["kiran"], T["solo"], aal="aal2")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute(
            "INSERT INTO mb.messages (tenant_id, thread_id, sender_role, sender_user_id, body_enc) VALUES (%s, gen_random_uuid(), 'doctor', %s, %s)",
            (T["solo"], U["kiran"], b"x" * 20),
        )
    owner.execute("RESET ROLE")
    assert KIRAN  # the doctor ids come from the seed (mad_helpers)
