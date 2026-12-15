"""M9 restore WP-D (feature rows 36 to 39): export everything (now with medicines, visits, care plan and
doctor-signed notes), a confirmed import of a backup file, delete one person, and delete all my data.

Draft behaviour until the owner decides (legal advice pending, no legal claim is made): records a
doctor signed are kept by default (privacy.keep_doctor_signed_records), and then the name and date of
birth stay so the record still says whose it is; with nothing kept they are erased too. Deleting
everything does not close the sign-in account, and the delete happens at once (no waiting period).
Each delete is a deletion_requests row and an audit row. Only the person, or the guardian of a family
profile, may delete or import; family links, doctors and strangers cannot. Runs on a superuser and on
the non-superuser owner. Synthetic data only."""

from __future__ import annotations

import base64

from .conftest import P, T, U
from .test_clinical import APPT_ASHA, encounter
from .test_integrations_api import _issued_rx

AMMA = {"kind": "dependent", "name": "Amma (synthetic)", "dob": "", "age": 78, "relationship": "mother", "language": "te"}
REPORT = {
    "legacy_id": "v1:rep-1",
    "report_date": "2026-11-02",
    "lab_name": "Sample Lab (synthetic)",
    "values": [{"name": "Hemoglobin", "value_text": "11.2", "unit": "g/dL", "ref_low": 12, "ref_high": 15}],
}
MED = {"legacy_id": "v1:med-1", "name": "Metformin (synthetic)", "strength": "500 mg", "instructions": "after food", "times": ["08:00", "20:00"], "start_on": "2026-11-01"}


def _count(owner, sql: str, *args) -> int:
    return owner.execute(sql, args).fetchone()[0]


def _amma(asha) -> str:
    r = asha.post("/api/v2/patient/profiles", AMMA)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def test_import_adds_only_what_was_ticked_once_and_checks_every_value(login, owner):
    asha = login("asha")
    pid = P["asha"]
    reports0 = _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", pid)
    r = asha.post(f"/api/v2/patient/{pid}/import", {"format": "v1_backup", "reports": [REPORT], "medicines": [MED]})
    assert r.status_code == 200, r.text
    assert r.json() == {"reports": 1, "values": 1, "medicines": 1, "skipped": 0}
    row = owner.execute("SELECT source, legacy_device_id FROM mb.reports WHERE patient_id = %s AND legacy_device_id = 'v1:rep-1'", (pid,)).fetchone()
    assert row == ("imported", "v1:rep-1")
    v = owner.execute(
        "SELECT value::float, flag::text, provenance::text FROM mb.report_values v JOIN mb.reports r ON r.id = v.report_id WHERE r.legacy_device_id = 'v1:rep-1'"
    ).fetchone()
    assert v == (11.2, "low", "imported")
    med = owner.execute(
        "SELECT name_as_written, strength, source, provenance::text, legacy_device_id FROM mb.patient_medications WHERE patient_id = %s AND legacy_device_id = 'v1:med-1'", (pid,)
    ).fetchone()
    assert med[:2] == ("Metformin (synthetic)", "500 mg") and med[3] == "imported" and med[4] == "v1:med-1"
    # the same file again adds nothing twice
    again = asha.post(f"/api/v2/patient/{pid}/import", {"format": "v1_backup", "reports": [REPORT], "medicines": [MED]})
    assert again.json() == {"reports": 0, "values": 0, "medicines": 0, "skipped": 2}
    assert _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", pid) == reports0 + 1
    # refused: future date, no values, nothing ticked, not a backup; nothing written by a refused file
    for body, status, words in (
        ({"format": "fhir", "reports": [{**REPORT, "legacy_id": "x1", "report_date": "2999-01-01"}]}, 409, "future"),
        ({"format": "fhir", "reports": [{**REPORT, "legacy_id": "x2", "values": []}]}, 409, "between 1 and 60"),
        ({"format": "fhir", "reports": [], "medicines": []}, 409, "tick at least one"),
        ({"format": "csv", "reports": [REPORT]}, 422, "not a MedBridge"),
    ):
        b = asha.post(f"/api/v2/patient/{pid}/import", body)
        assert b.status_code == status and words in b.json()["message"], (body, b.text)
    assert _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", pid) == reports0 + 1
    audit = owner.execute("SELECT outcome, details FROM mb.audit_log WHERE action = 'record.import' ORDER BY id").fetchall()
    assert [a[0] for a in audit[:2]] == ["success", "success"] and audit[0][1]["reports"] == 1 and audit[1][1]["skipped"] == 2
    assert all("Metformin" not in str(a[1]) and "Hemoglobin" not in str(a[1]) for a in audit)  # no health details in the audit


def test_import_needs_the_person_or_the_right_family_scope(login, owner):
    before = _count(owner, "SELECT count(*) FROM mb.reports")
    assert login("ravi").post(f"/api/v2/patient/{P['asha']}/import", {"format": "fhir", "reports": [REPORT]}).status_code == 404
    farah = login("farah", T["clinic"], mfa=True)
    assert farah.post(f"/api/v2/patient/{P['asha']}/import", {"format": "fhir", "reports": [REPORT]}).status_code == 403
    assert _count(owner, "SELECT count(*) FROM mb.reports") == before


def test_delete_one_person_removes_theirs_and_nobody_elses(login, owner):
    asha = login("asha")
    amma = _amma(asha)
    assert asha.post(f"/api/v2/patient/{amma}/import", {"format": "v1_backup", "reports": [REPORT], "medicines": [MED]}).status_code == 200
    mid = asha.get(f"/api/v2/patient/{amma}/medicines").json()["items"][0]["id"]
    assert asha.post(f"/api/v2/patient/medicines/{mid}/reminder", {"on": True}).status_code == 200
    asha_reports = _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["asha"])
    asha_meds = _count(owner, "SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s", P["asha"])
    ravi_reports = _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["ravi"])
    assert asha.get("/api/v2/patient/data-rights").json() == {"keep_signed": True, "closes_account": False, "grace_days": 0}
    # confirmation first
    assert asha.post(f"/api/v2/patient/{amma}/erase", {}).status_code == 409
    r = asha.post(f"/api/v2/patient/{amma}/erase", {"confirm": True})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "done" and out["kept"] == ["audit"] and out["deleted"]["reports"] == 1 and out["deleted"]["medicines"] == 1 and out["deleted"]["reminders"] == 1
    for t in ("reports", "report_values", "patient_medications", "reminders", "family_links"):
        assert _count(owner, f"SELECT count(*) FROM mb.{t} WHERE patient_id = %s", amma) == 0, t
    row = owner.execute("SELECT status::text, length(display_name_enc), dob, age_years, notes_enc FROM mb.patients WHERE id = %s", (amma,)).fetchone()
    assert row == ("deleted", 0, None, None, None)  # nothing a doctor signed, so the name goes too
    dr = owner.execute("SELECT status, requested_by::text, retained_reason FROM mb.deletion_requests WHERE patient_id = %s", (amma,)).fetchall()
    assert dr == [("done", U["asha"], "audit")]
    # nobody else's: Asha's own records and Ravi's stay
    assert _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["asha"]) == asha_reports
    assert _count(owner, "SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s", P["asha"]) == asha_meds
    assert _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["ravi"]) == ravi_reports
    # gone from every list, and nothing can be read or added for that profile again
    assert [p["id"] for p in asha.get("/api/v2/patient/profiles").json()["items"]] == [P["asha"]]
    assert [p["id"] for p in asha.get("/api/v2/workspaces/patient").json()["profiles"]] == [P["asha"]]
    assert asha.get(f"/api/v2/patient/{amma}/medicines").status_code == 404
    assert asha.post(f"/api/v2/patient/{amma}/medicines/save", {"name": "Again (synthetic)"}).status_code == 404
    assert asha.post(f"/api/v2/patient/{amma}/erase", {"confirm": True}).status_code == 404
    a = owner.execute("SELECT outcome, details FROM mb.audit_log WHERE action = 'patient.erase' AND patient_id = %s ORDER BY id", (amma,)).fetchall()
    assert a[0][0] == "success" and a[0][1]["keep_signed"] is True and "Amma" not in str(a)


def test_only_the_person_or_their_guardian_can_delete(login, owner):
    meena = login("meena")  # Asha's family member with an active link
    assert meena.post(f"/api/v2/patient/{P['asha']}/erase", {"confirm": True}).status_code == 403
    assert login("ravi").post(f"/api/v2/patient/{P['asha']}/erase", {"confirm": True}).status_code == 404
    farah = login("farah", T["clinic"], mfa=True)
    assert farah.post(f"/api/v2/patient/{P['asha']}/erase", {"confirm": True}).status_code == 403
    assert farah.post("/api/v2/patient/erase-all", {"confirm": True}).status_code == 403
    # someone with no profile yet has nothing to delete
    r = login("stranger").post("/api/v2/patient/erase-all", {"confirm": True})
    assert r.status_code == 409 and "nothing of yours" in r.json()["message"]
    assert owner.execute("SELECT status::text FROM mb.patients WHERE id = %s", (P["asha"],)).fetchone()[0] == "active"
    assert _count(owner, "SELECT count(*) FROM mb.deletion_requests") == 0
    assert _count(owner, "SELECT count(*) FROM mb.audit_log WHERE action IN ('patient.erase', 'patient.erase_all') AND outcome = 'denied'") >= 3
    # the API role can never run the erasure core directly
    import psycopg
    import pytest

    from .conftest import as_user

    as_user(owner, U["asha"], T["platform"])
    try:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            with owner.transaction():
                owner.execute("SELECT mb.rights_erase_core('test', %s)", (P["asha"],))
    finally:
        owner.execute("RESET ROLE")


def test_delete_all_keeps_doctor_signed_records_by_default_and_the_account_stays(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    rid = _issued_rx(farah)
    asha = login("asha")
    amma = _amma(asha)
    assert asha.post("/api/v2/patient/erase-all", {"confirm": False}).status_code == 409
    r = asha.post("/api/v2/patient/erase-all", {"confirm": True})
    assert r.status_code == 200, r.text
    items = {i["patient_id"]: i for i in r.json()["items"]}
    assert set(items) == {P["asha"], amma}
    mine = items[P["asha"]]
    assert mine["status"] == "partially_retained" and "doctor_signed_records" in mine["kept"] and mine["keep_signed"] is True
    assert items[amma]["status"] == "done"
    # the doctor's signed prescription stays, with the name and date of birth so it still says whose it is
    assert owner.execute("SELECT status::text FROM mb.prescriptions WHERE id = %s", (rid,)).fetchone()[0] == "issued"
    row = owner.execute("SELECT status::text, length(display_name_enc) > 0, dob IS NOT NULL, notes_enc FROM mb.patients WHERE id = %s", (P["asha"],)).fetchone()
    assert row == ("deleted", True, True, None)
    # what she and her family entered is gone; every access ends now
    assert _count(owner, "SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s AND source <> 'prescription'", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.family_links WHERE patient_id = %s", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.consents WHERE patient_id = %s AND withdrawn_at IS NULL", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.access_grants WHERE patient_id = %s AND status IN ('pending','active')", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.reminders WHERE patient_id = %s", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.appointments WHERE patient_id = %s AND reason_enc IS NOT NULL", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.deletion_requests WHERE requested_by = %s", U["asha"]) == 2
    # Meena no longer sees Asha, the doctor's access ended
    assert login("meena").get(f"/api/v2/patient/{P['asha']}/home").status_code == 404
    assert farah.get(f"/api/v2/patients/{P['asha']}/clinical").status_code in (403, 404)
    # the sign-in account is not closed (owner decision pending): she signs in to an empty workspace
    again = login("asha")
    assert again.get("/api/v2/patient/profiles").json()["items"] == []
    assert again.get("/api/v2/workspaces/patient").json()["profiles"] == []
    assert owner.execute("SELECT status::text FROM mb.users WHERE id = %s", (U["asha"],)).fetchone()[0] == "active"
    # and can make a fresh, empty profile
    r = again.post("/api/v2/patient/profiles", {"kind": "self", "name": "Asha again (synthetic)", "dob": "1990-01-01", "relationship": "self", "language": "en"})
    assert r.status_code == 201, r.text
    assert again.get(f"/api/v2/patient/{r.json()['id']}/records").json()["reports"] == []


def test_with_the_setting_off_doctor_records_and_the_name_go_too(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    rid = _issued_rx(farah)
    owner.execute(
        "INSERT INTO mb.flag_overrides (flag_key, environment, tenant_id, value, changed_by) VALUES ('privacy.keep_doctor_signed_records', 'test', NULL, 'false', %s)",
        (U["padmin1"],),
    )
    asha = login("asha")
    assert asha.get("/api/v2/patient/data-rights").json()["keep_signed"] is False
    r = asha.post(f"/api/v2/patient/{P['asha']}/erase", {"confirm": True})
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["keep_signed"] is False and "doctor_signed_records" not in out["kept"] and out["deleted"]["prescriptions"] >= 1
    assert _count(owner, "SELECT count(*) FROM mb.prescriptions WHERE id = %s", rid) == 0
    assert _count(owner, "SELECT count(*) FROM mb.prescription_items WHERE prescription_id = %s", rid) == 0
    assert _count(owner, "SELECT count(*) FROM mb.clinical_notes WHERE patient_id = %s", P["asha"]) == 0
    row = owner.execute("SELECT length(display_name_enc), dob FROM mb.patients WHERE id = %s", (P["asha"],)).fetchone()
    assert row == (0, None)


def test_fhir_export_has_medicines_visits_care_plan_and_signed_notes(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    _issued_rx(farah)
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    n = farah.post(f"/api/v2/encounters/{eid}/notes", {"subjective": "Fever two days (synthetic)", "objective": "Temp 38.2", "assessment": "Viral fever", "plan": "Fluids"})
    assert n.status_code == 201, n.text
    nid = n.json()["id"]
    assert farah.post(f"/api/v2/encounters/{eid}/care-plan", {"note_id": nid, "kind": "follow_up", "title": "Come back if fever lasts 5 days"}).status_code == 201
    assert farah.post(f"/api/v2/notes/{nid}/approve").json()["status"] == "signed"
    asha = login("asha")
    assert (
        asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", {"name": "Vitamin D (synthetic)", "strength": "1000 IU", "times": ["09:00"], "notes": "with milk"}).status_code
        == 200
    )
    b = asha.get(f"/api/v2/patients/{P['asha']}/fhir").json()
    by: dict[str, list[dict]] = {}
    for e in b["entry"]:
        by.setdefault(e["resource"]["resourceType"], []).append(e["resource"])
    assert len(by["MedicationStatement"]) == _count(owner, "SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s", P["asha"])
    vit = next(m for m in by["MedicationStatement"] if m["medicationCodeableConcept"]["text"] == "Vitamin D (synthetic) 1000 IU")
    assert vit["dosage"][0]["timing"]["repeat"]["timeOfDay"] == ["09:00:00"] and vit["note"][0]["text"] == "with milk" and vit["subject"]["reference"] == f"Patient/{P['asha']}"
    assert len(by["Appointment"]) == _count(owner, "SELECT count(*) FROM mb.appointments WHERE patient_id = %s", P["asha"])
    assert all(a["participant"][0]["actor"]["reference"] == f"Patient/{P['asha']}" and a["start"] for a in by["Appointment"])
    assert "Come back if fever lasts 5 days" in [c["title"] for c in by["CarePlan"]]
    simulated = _count(owner, "SELECT count(*) FROM mb.clinical_notes WHERE patient_id = %s AND status IN ('signed','amended') AND is_simulated", P["asha"])
    signed = _count(owner, "SELECT count(*) FROM mb.clinical_notes WHERE patient_id = %s AND status IN ('signed','amended')", P["asha"])
    docs = by.get("DocumentReference", [])
    assert len(docs) == signed - simulated
    if docs:
        text = base64.b64decode(docs[-1]["content"][0]["attachment"]["data"]).decode()
        assert "Assessment: Viral fever" in text
    else:
        assert b["total_excluded"]["simulated"] >= 1
    # the whole export still passes the import check
    chk = asha.post("/api/v2/fhir/import-check", {k: v for k, v in b.items() if k != "total_excluded"})
    assert chk.status_code == 200 and chk.json()["ok"], chk.text
    for t in ("MedicationStatement", "Appointment", "CarePlan"):
        assert chk.json()["counts"][t] == len(by[t])
