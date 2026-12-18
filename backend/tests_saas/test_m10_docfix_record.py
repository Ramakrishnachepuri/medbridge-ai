"""M10 docfix (owner UAT 2026-12-18 14:48 CST, review build 46b04e2): Dr Kiran > Notes > Signed and
Prescriptions > Prescriptions by patient showed "Something went wrong. Please try again.".

Both screens read GET /api/v2/doctor/patients/{pid}/record. Before the fix one stored value that could
not be opened (a note body, a diagnosis or advice, an encounter's provisional diagnosis or a patient's
name that is not in the field format, or sealed for another patient or with another key) raised
FieldCryptoError or InvalidTag out of the route: HTTP 500 with a plain-text body, which the web client
shows as its generic message, so the patient's whole record (every note and prescription) was blanked.

These tests build the live review data the way the owner's UAT and earlier builds made it (a clinic
doctor's signed note and prescription, a booking with Dr Kiran, a signed note, an amendment, a signed
prescription, a cancelled visit), then break single rows into older or damaged shapes and check that the
record, the patients list and the patient's own health records still open, with only that row marked."""

from __future__ import annotations

import json
import uuid

import pytest

from medbridge.saas import fieldcrypt, settings

from .conftest import P, T

KIRAN_D1 = "40000000-0000-0000-0000-0000000000d1"
APPT_ASHA = "13000000-0000-0000-0000-000000000001"  # Farah, clinic tenant


def med(s, name: str) -> str:
    return next(m["id"] for m in s.get("/api/v2/medicine-catalog").json()["items"] if m["generic_name"] == name)


def signed_rx(s, eid: str, diagnosis: str, medicine: str = "paracetamol") -> str:
    rid = s.post("/api/v2/prescriptions", json={"encounter_id": eid, "diagnosis": diagnosis}).json()["id"]
    assert s.post(f"/api/v2/prescriptions/{rid}/items", json={"medicine_id": med(s, medicine), "dose": "1 tablet", "frequency": "Once a day", "days": 3}).status_code == 201
    r = s.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True})
    assert r.status_code == 200, r.text
    return rid


@pytest.fixture
def live(login, owner, dba):
    """Asha's record as the review database holds it after several builds and the owner's UAT."""
    asha = login("asha")
    kiran = login("kiran", T["solo"], mfa=True)
    farah = login("farah", T["clinic"], mfa=True)
    # an earlier visit with Dr Farah at the clinic (another tenant): signed note and prescription
    fe = farah.post("/api/v2/encounters", json={"patient_id": P["asha"], "mode": "video", "appointment_id": APPT_ASHA}).json()["id"]
    fn = farah.post(f"/api/v2/encounters/{fe}/notes", json={"subjective": "Cough", "plan": "Rest"}).json()["id"]
    assert farah.post(f"/api/v2/notes/{fn}/approve").status_code == 200
    signed_rx(farah, fe, "Cough")
    # Asha books Dr Kiran; Kiran signs a note, amends it, signs a prescription
    slot = owner.execute(
        "SELECT id::text FROM mb.slots WHERE doctor_id = %s AND status = 'open' AND starts_at > now() + interval '1 hour' ORDER BY starts_at LIMIT 2", (KIRAN_D1,)
    ).fetchall()
    b = asha.post(
        f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": slot[0][0], "consent": True, "language": "en"}, headers={"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]}
    )
    assert b.status_code == 201, b.text
    eid = kiran.post("/api/v2/encounters", json={"patient_id": P["asha"], "mode": "video", "appointment_id": b.json()["id"]}).json()["id"]
    v1 = kiran.post(f"/api/v2/encounters/{eid}/notes", json={"subjective": "Fever", "assessment": "Viral fever", "plan": "Fluids"}).json()["id"]
    assert kiran.post(f"/api/v2/notes/{v1}/approve").status_code == 200
    v2 = kiran.post(f"/api/v2/notes/{v1}/amend", json={"subjective": "Fever 3 days", "objective": "", "assessment": "Viral fever", "plan": "Fluids"}).json()["id"]
    assert kiran.post(f"/api/v2/notes/{v2}/approve").status_code == 200
    rid = signed_rx(kiran, eid, "Viral fever")
    # a second booking that Asha cancels (the first visit keeps Kiran's access)
    b2 = asha.post(
        f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": slot[1][0], "consent": True, "language": "en"}, headers={"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]}
    )
    assert b2.status_code == 201 and asha.post(f"/api/v2/patient/appointments/{b2.json()['id']}/cancel", {}).status_code == 200
    # older builds wrote rows the immutability triggers would refuse today, so shapes are set as the DBA
    base = record(kiran)
    for t in ("clinical_notes", "prescriptions", "encounters", "patients"):
        dba.execute(f"ALTER TABLE mb.{t} DISABLE TRIGGER USER")
    return {"kiran": kiran, "asha": asha, "eid": eid, "v1": v1, "v2": v2, "rid": rid, "farah_note": fn, "notes": len(base["notes"]), "rx": len(base["prescriptions"])}


def record(s, pid=P["asha"]):
    r = s.get(f"/api/v2/doctor/patients/{pid}/record")
    assert r.status_code == 200, r.text
    return r.json()


def sealed(text: str, pid: str = P["asha"], column: str = "clinical_notes.body_enc") -> bytes:
    return fieldcrypt.seal(settings.get_saas_settings(), column, pid, text)


def test_live_shaped_record_opens_with_versions_cross_clinic_rows_and_a_cancelled_visit(live):
    rec = record(live["kiran"])
    by = {n["id"]: n for n in rec["notes"]}
    assert by[live["v1"]]["status"] == "amended" and by[live["v2"]]["status"] == "signed" and by[live["v2"]]["supersedes_id"] == live["v1"]
    assert live["farah_note"] not in by and live["notes"] == 2  # another clinic's note stays with that clinic (RLS)
    assert all(not n["unreadable"] for n in rec["notes"]) and all(not r["unreadable"] for r in rec["prescriptions"])
    assert any(r["id"] == live["rid"] and r["status"] == "signed" and r["items"] for r in rec["prescriptions"])
    assert rec["unavailable"] == [] and rec["patient"]["name"] and rec["patient"]["name_unreadable"] is False
    assert [p["name"] for p in live["kiran"].get("/api/v2/doctor/patients").json()["items"]] == ["Asha (synthetic)", "Ravi (synthetic)"]


@pytest.mark.parametrize(
    "shape",
    [
        "plaintext",  # a body stored before the field format (not "v1"-prefixed ciphertext)
        "other_patient",  # ciphertext sealed for another patient (AAD mismatch: InvalidTag)
        "other_key",  # ciphertext from another field key
        "truncated",  # a short or cut value
    ],
)
def test_one_unreadable_signed_note_never_blanks_the_list(live, owner, shape):
    bad = {
        "plaintext": json.dumps({"subjective": "x"}).encode(),
        "other_patient": sealed('{"subjective":"x"}', P["ravi"]),
        "other_key": b"f1" + bytes(12) + bytes(32),  # field format, wrong key: InvalidTag
        "truncated": sealed('{"subjective":"x"}')[:20],
    }[shape]
    owner.execute("UPDATE mb.clinical_notes SET body_enc = %s WHERE id = %s", (bad, live["v1"]))
    rec = record(live["kiran"])
    by = {n["id"]: n for n in rec["notes"]}
    assert by[live["v1"]]["unreadable"] is True and by[live["v1"]]["body"] == {} and by[live["v1"]]["status"] == "amended"
    assert by[live["v2"]]["unreadable"] is False and by[live["v2"]]["body"]["subjective"] == "Fever 3 days"
    assert len(rec["notes"]) == live["notes"] and len(rec["prescriptions"]) == live["rx"] and rec["unavailable"] == []


def test_unreadable_prescription_and_encounter_values_read_blank(live, owner):
    owner.execute("UPDATE mb.prescriptions SET diagnosis_enc = convert_to('Viral fever', 'UTF8') WHERE id = %s", (live["rid"],))
    owner.execute("UPDATE mb.encounters SET provisional_diagnosis_enc = %s WHERE id = %s", (sealed("x", P["ravi"], "encounters.provisional_diagnosis_enc"), live["eid"]))
    rec = record(live["kiran"])
    rx = next(r for r in rec["prescriptions"] if r["id"] == live["rid"])
    assert rx["unreadable"] is True and rx["diagnosis"] == "" and rx["items"][0]["name_as_written"] == "paracetamol" and rx["label"].startswith("Signed by")
    assert next(e for e in rec["encounters"] if e["id"] == live["eid"])["provisional_diagnosis"] == ""
    assert len(rec["prescriptions"]) == live["rx"] and len(rec["notes"]) == live["notes"]
    # the patient's own health records open the same way
    clin = live["asha"].get(f"/api/v2/patients/{P['asha']}/clinical")
    assert clin.status_code == 200 and next(r for r in clin.json()["prescriptions"] if r["id"] == live["rid"])["unreadable"] is True


@pytest.mark.parametrize(
    ("stored", "body", "unreadable"),
    [
        ("null", {}, False),
        ('"Fever since Monday"', {"subjective": "Fever since Monday"}, False),  # an older plain-text body
        ('["a", "b"]', {}, True),
        ('{"subjective": 5, "plan": ["Rest", "Fluids"], "assessment": null}', {"subjective": "5", "plan": '["Rest", "Fluids"]', "assessment": None}, False),
        ("not json", {}, True),
    ],
)
def test_note_bodies_of_older_shapes_are_shaped_for_the_screens(live, owner, stored, body, unreadable):
    owner.execute("UPDATE mb.clinical_notes SET body_enc = %s WHERE id = %s", (sealed(stored), live["v1"]))
    n = next(n for n in record(live["kiran"])["notes"] if n["id"] == live["v1"])
    assert n["body"] == body and n["unreadable"] is unreadable


def test_an_unreadable_name_lists_the_patient_without_a_name(live, owner):
    owner.execute("UPDATE mb.patients SET display_name_enc = convert_to('Asha', 'UTF8') WHERE id = %s", (P["asha"],))
    items = live["kiran"].get("/api/v2/doctor/patients").json()["items"]
    asha = next(i for i in items if i["patient_id"] == P["asha"])
    assert asha["name"] == "" and asha["name_unreadable"] is True and len(items) == 2
    rec = record(live["kiran"])
    assert rec["patient"]["name_unreadable"] is True and len(rec["notes"]) == live["notes"]


def test_one_part_the_database_cannot_return_leaves_the_rest_of_the_record(live, dba):
    dba.execute("REVOKE SELECT ON mb.patient_vitals FROM mb_app")
    rec = record(live["kiran"])
    assert rec["unavailable"] == ["vitals"] and rec["vitals"] == [] and len(rec["notes"]) == live["notes"] and len(rec["prescriptions"]) == live["rx"]
    dba.execute("GRANT SELECT ON mb.patient_vitals TO mb_app")


def test_an_unreadable_note_is_never_edited_or_amended_over(live, owner, login):
    owner.execute("UPDATE mb.clinical_notes SET body_enc = convert_to('{}', 'UTF8') WHERE id = %s", (live["v2"],))
    r = live["kiran"].post(f"/api/v2/notes/{live['v2']}/amend", json={"subjective": "x", "objective": "", "assessment": "", "plan": ""})
    assert r.status_code == 409 and r.json()["error"] == "unreadable" and "could not be opened" in r.json()["message"]
    assert owner.execute("SELECT count(*) FROM mb.clinical_notes WHERE supersedes_id = %s", (live["v2"],)).fetchone()[0] == 0
    # a draft whose body cannot be read is not overwritten either
    e2 = live["kiran"].post("/api/v2/encounters", json={"patient_id": P["asha"], "mode": "video"}).json()["id"]
    d = live["kiran"].post(f"/api/v2/encounters/{e2}/notes", json={"subjective": "draft"}).json()["id"]
    owner.execute("UPDATE mb.clinical_notes SET body_enc = convert_to('x', 'UTF8') WHERE id = %s", (d,))
    r = live["kiran"].c.put(f"/api/v2/notes/{d}", json={"plan": "y"}, headers=live["kiran"].h())
    assert r.status_code == 409 and r.json()["error"] == "unreadable"


def test_the_record_audit_says_how_many_rows_were_unreadable_never_their_values(live, owner):
    owner.execute("UPDATE mb.clinical_notes SET body_enc = convert_to('{\"subjective\":\"Fever\"}', 'UTF8') WHERE id = %s", (live["v1"],))
    record(live["kiran"])
    d = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'patient.read' AND entity_id = %s ORDER BY id DESC LIMIT 1", (P["asha"],)).fetchone()[0]
    assert d["unreadable"] == 1 and d["unavailable"] == [] and set(d) == {"view", "areas", "unavailable", "unreadable"}
