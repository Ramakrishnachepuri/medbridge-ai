"""UAT fix 2026-12-19 (owner items 1 and 4, track A): every doctor-side create in the five-step visit is kept
once when pressed again (care plan, notes, AI note draft, prescriptions, items, problems, Replace; Finish
visit and Withdraw are state changes that already happen once), the database refuses an identical open follow-up itself (0045), a doctor removes a
follow-up only before the note is signed, the SOAP draft persists, and the step-up status answers.
Reproduction before the fix: 3 identical care plan posts made 3 rows, 2 "Write a note" posts made 2 notes,
2 "New prescription" posts made 2 drafts, 2 problem posts made 2 problems, a second close answered 409.
Synthetic data only."""

from __future__ import annotations

import threading

import psycopg
import pytest

from .conftest import P, T, U, is_superuser
from .test_clinical import encounter, med, scribe

EMPTY = {"subjective": "", "objective": "", "assessment": "", "plan": ""}


@pytest.fixture
def kiran(login):
    return login("kiran", T["solo"], mfa=True)


def _delete(s, path):
    return s.c.request("DELETE", path, headers=s.h())


def _put(s, path, body):
    return s.c.put(path, json=body, headers=s.h())


def _visit(k):
    eid = encounter(k, P["ravi"])
    r = k.post(f"/api/v2/encounters/{eid}/notes", json=EMPTY)
    assert r.status_code == 201, r.text
    return eid, r.json()["id"]


def _plan(k, eid, nid, title="Follow-up consultation", due="2027-03-19"):
    return k.post(f"/api/v2/encounters/{eid}/care-plan", json={"note_id": nid, "kind": "follow_up", "title": title, "due_on": due})


def _items(owner, nid):
    return owner.execute("SELECT id, title FROM mb.care_plan_items WHERE note_id = %s", (nid,)).fetchall()


def test_nine_presses_of_add_to_care_plan_keep_one_follow_up(kiran, owner):
    eid, nid = _visit(kiran)
    codes = [_plan(kiran, eid, nid).status_code for _ in range(9)]
    assert codes == [201] + [200] * 8
    assert len(_items(owner, nid)) == 1
    # case and outer spaces do not make a new item; another title or due date does
    assert _plan(kiran, eid, nid, title="  follow-up CONSULTATION ").json()["duplicate"] is True
    assert _plan(kiran, eid, nid, title="Blood test").status_code == 201
    assert _plan(kiran, eid, nid, due="2027-06-19").status_code == 201
    assert len(_items(owner, nid)) == 3


def test_database_refuses_an_identical_open_follow_up_even_at_the_same_moment(kiran, owner, db_url):
    eid, nid = _visit(kiran)
    row = (U["kiran"], P["ravi"], eid, nid)
    sql = (
        "INSERT INTO mb.care_plan_items (tenant_id, patient_id, encounter_id, note_id, kind, title, due_on, created_by_user_id)"
        " SELECT e.tenant_id, %s, %s, %s, 'follow_up', 'Same moment', '2027-03-19', %s FROM mb.encounters e WHERE e.id = %s"
    )
    results: list[str] = []
    gate = threading.Barrier(2)
    # A raw connection as the migration owner, the way the `owner` fixture opens one: on a non-superuser owner
    # (CI, Render) FORCE row level security applies to the owner too, so the plain login sees no encounter and
    # the INSERT ... SELECT inserted 0 rows and "succeeded" twice (CI run 50601430586). Run as mb_definer there,
    # and require one row per successful insert so the test cannot pass on an empty insert.
    opts = {} if is_superuser(db_url) else {"options": "-c role=mb_definer"}

    def insert():
        with psycopg.connect(db_url, autocommit=False, **opts) as conn:
            gate.wait()
            try:
                cur = conn.execute(sql, (row[1], row[2], row[3], row[0], eid))
                inserted = cur.rowcount
                conn.commit()
                results.append("ok" if inserted == 1 else f"inserted {inserted}")
            except psycopg.errors.RaiseException as e:
                results.append(str(e.diag.message_primary))

    threads = [threading.Thread(target=insert) for _ in range(2)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(30)
    assert sorted(results) == ["ok", "this care plan item is already on the note"]
    assert len([i for i in _items(owner, nid) if i[1] == "Same moment"]) == 1


def test_doctor_removes_a_follow_up_before_signing_but_not_after(kiran, owner, login):
    eid, nid = _visit(kiran)
    keep = _plan(kiran, eid, nid).json()["id"]
    extra = _plan(kiran, eid, nid, title="Extra copy").json()["id"]
    assert _delete(kiran, f"/api/v2/care-plan/{extra}").status_code == 200
    assert [str(i[0]) for i in _items(owner, nid)] == [keep]
    assert _delete(kiran, f"/api/v2/care-plan/{extra}").status_code == 404
    # another doctor (no grant for Ravi) cannot see or remove it
    assert _delete(login("farah", T["clinic"], mfa=True), f"/api/v2/care-plan/{keep}").status_code == 404
    # a patient cannot remove a care plan item
    assert _delete(login("ravi"), f"/api/v2/care-plan/{keep}").status_code == 403
    assert _put(kiran, f"/api/v2/notes/{nid}", {"assessment": "Viral fever"}).status_code == 200
    assert kiran.post(f"/api/v2/notes/{nid}/approve").status_code == 200
    r = _delete(kiran, f"/api/v2/care-plan/{keep}")
    assert r.status_code == 409 and r.json()["error"] == "locked"
    assert [str(i[0]) for i in _items(owner, nid)] == [keep]
    # and the database policy alone refuses it too (mb_app, signed note)
    with owner.transaction():
        owner.execute("SELECT set_config('app.user_id', %s, true), set_config('app.tenant_id', %s, true)", (U["kiran"], T["solo"]))
        owner.execute("SET LOCAL ROLE mb_app")
        assert owner.execute("DELETE FROM mb.care_plan_items WHERE id = %s", (keep,)).rowcount == 0
    owner.execute("RESET ROLE")


def test_soap_draft_persists_after_reopening_the_visit(kiran, owner):
    eid, nid = _visit(kiran)
    body = {"subjective": "Fever 3 days", "objective": "Temp 38.4", "assessment": "Viral fever", "plan": "Fluids, paracetamol"}
    r = _put(kiran, f"/api/v2/notes/{nid}", body)
    assert r.status_code == 200 and r.json()["status"] == "draft"
    rec = kiran.get(f"/api/v2/doctor/patients/{P['ravi']}/record").json()
    n = next(x for x in rec["notes"] if x["id"] == nid)
    assert {k: n["body"][k] for k in body} == body
    # stored sealed (never the plain text) in the database
    raw = owner.execute("SELECT body_enc FROM mb.clinical_notes WHERE id = %s", (nid,)).fetchone()[0]
    assert b"Viral fever" not in bytes(raw)


def test_write_a_note_twice_opens_the_same_unsigned_note(kiran, owner):
    eid, nid = _visit(kiran)
    r = kiran.post(f"/api/v2/encounters/{eid}/notes", json=EMPTY)
    assert r.status_code == 200 and r.json()["id"] == nid and r.json()["duplicate"] is True
    assert owner.execute("SELECT count(*) AS n FROM mb.clinical_notes WHERE encounter_id = %s", (eid,)).fetchone()[0] == 1


def test_write_a_note_with_other_text_or_beside_an_ai_draft_still_opens_a_new_note(kiran, owner):
    eid, nid = _visit(kiran)
    other = kiran.post(f"/api/v2/encounters/{eid}/notes", json={**EMPTY, "subjective": "Another note (synthetic)"})
    assert other.status_code == 201 and other.json()["id"] != nid
    eid2 = encounter(kiran, P["ravi"])
    draft = scribe(kiran, eid2)
    manual = kiran.post(f"/api/v2/encounters/{eid2}/notes", json=EMPTY)
    assert manual.status_code == 201 and manual.json()["id"] != draft["id"]
    assert owner.execute("SELECT count(*) AS n FROM mb.clinical_notes WHERE encounter_id = %s", (eid2,)).fetchone()[0] == 2


def test_stop_and_draft_twice_makes_one_ai_draft(kiran, owner):
    eid = encounter(kiran, P["ravi"])
    first = scribe(kiran, eid)
    again = kiran.post(f"/api/v2/encounters/{eid}/note-draft")
    assert again.status_code == 201 and again.json()["id"] == first["id"] and again.json()["care_plan_suggestions"]
    assert owner.execute("SELECT count(*) AS n FROM mb.clinical_notes WHERE encounter_id = %s", (eid,)).fetchone()[0] == 1


def test_prescription_items_and_problems_are_kept_once_and_finish_happens_once(kiran, owner):
    eid, _ = _visit(kiran)
    a = kiran.post("/api/v2/prescriptions", json={"encounter_id": eid, "diagnosis": "Viral fever"})
    b = kiran.post("/api/v2/prescriptions", json={"encounter_id": eid, "diagnosis": "Viral fever"})
    assert a.status_code == 201 and b.status_code == 200 and b.json()["id"] == a.json()["id"]
    rid = a.json()["id"]
    item = {"medicine_id": med(kiran, "paracetamol"), "dose": "1 tablet", "frequency": "Twice a day", "days": 5}
    assert [kiran.post(f"/api/v2/prescriptions/{rid}/items", json=item).status_code for _ in range(3)] == [201, 200, 200]
    assert kiran.post(f"/api/v2/prescriptions/{rid}/items", json={**item, "days": 3}).status_code == 201
    assert owner.execute("SELECT count(*) AS n FROM mb.prescription_items WHERE prescription_id = %s", (rid,)).fetchone()[0] == 2
    assert owner.execute("SELECT count(*) AS n FROM mb.prescriptions WHERE encounter_id = %s", (eid,)).fetchone()[0] == 1
    p = [kiran.post(f"/api/v2/encounters/{eid}/problems", json={"description": "Viral fever", "code": ""}) for _ in range(2)]
    assert [x.status_code for x in p] == [201, 200] and p[0].json()["id"] == p[1].json()["id"]
    # Finish visit is a state change, so a second one cannot make a copy: it is refused (the visit page sends
    # it once; its button is off while the first is in flight)
    assert [kiran.post(f"/api/v2/encounters/{eid}/close").status_code for _ in range(2)] == [200, 409]
    assert owner.execute("SELECT count(*) FROM mb.encounters WHERE id = %s AND status = 'closed'", (eid,)).fetchone()[0] == 1


def _signed_rx(k, eid):
    rid = k.post("/api/v2/prescriptions", json={"encounter_id": eid, "diagnosis": "Viral fever"}).json()["id"]
    k.post(f"/api/v2/prescriptions/{rid}/items", json={"medicine_id": med(k, "paracetamol"), "dose": "1 tablet", "frequency": "Twice a day", "days": 5})
    r = k.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True})
    assert r.status_code == 200, r.text
    return rid


def test_replace_twice_opens_one_newer_draft_and_withdraw_twice_changes_nothing_more(kiran, owner):
    eid, _ = _visit(kiran)
    rid = _signed_rx(kiran, eid)
    r1 = kiran.post(f"/api/v2/prescriptions/{rid}/replace")
    r2 = kiran.post(f"/api/v2/prescriptions/{rid}/replace")
    assert r1.status_code == 201 and r2.json()["id"] == r1.json()["id"]
    assert owner.execute("SELECT count(*) AS n FROM mb.prescriptions WHERE supersedes_id = %s", (rid,)).fetchone()[0] == 1
    eid2, _ = _visit(kiran)
    rid2 = _signed_rx(kiran, eid2)
    w = [kiran.post(f"/api/v2/prescriptions/{rid2}/withdraw", json={"reason": "wrong_medicine_or_dose"}) for _ in range(2)]
    # a state change too: the second is refused and nothing else changes
    assert [x.status_code for x in w] == [200, 409]
    assert owner.execute("SELECT status::text FROM mb.prescriptions WHERE id = %s", (rid2,)).fetchone()[0] == "revoked"


def test_step_up_status_says_when_the_code_is_needed(kiran, owner, login):
    r = kiran.get("/api/v2/doctor/step-up").json()
    assert r["fresh"] is True and 0 < r["seconds_left"] <= 300
    owner.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '10 minutes' WHERE user_id = %s", (U["kiran"],))
    assert kiran.get("/api/v2/doctor/step-up").json() == {"fresh": False, "seconds_left": 0}
    assert login("ravi").get("/api/v2/doctor/step-up").status_code == 403
