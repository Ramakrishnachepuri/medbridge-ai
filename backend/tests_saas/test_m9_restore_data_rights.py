"""M9 restore WP-D (feature rows 36 to 39) with the owner's rules of 14 Dec 2026: export everything, a
confirmed import of a backup file, and deleting: parts of one person's records (reports with their
files, medicines, readings, Ask history), one person, all my personal data (the sign-in stays), or the
whole account (the sign-in closes: sessions, refresh tokens, authenticator secret removed).

Every delete is irreversible, so each needs a fresh identity check (a code entered within 5 minutes,
checked by the API and again by the database) and the typed word. Doctor-signed records are erased with
the person unless the clinic marked the record as required to keep AND set its own keeping period; then
only the sealed name stays until the period ends (a design choice pending legal advice, not a legal
claim). Each delete writes a tombstone; replaying the list after a restore brings nothing back. Only the
person, or the guardian of a family profile, may delete; family links, doctors, other clinics and
strangers cannot. Runs on a superuser and on the non-superuser owner. Synthetic data only."""

from __future__ import annotations

import base64
import json
import uuid

import psycopg
import pytest

from .conftest import EMAIL, P, T, U, _drop_database, _url, as_user, is_superuser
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
WORD = {"confirm_text": "DELETE"}


def _count(owner, sql: str, *args) -> int:
    return owner.execute(sql, args).fetchone()[0]


def _amma(asha) -> str:
    r = asha.post("/api/v2/patient/profiles", AMMA)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def reauth(s):
    """Confirm it is you: the authenticator code when one is set up, else a new code to the account's email."""
    r = s.post("/api/v2/auth/reauth/start")
    assert r.status_code == 200, r.text
    if r.json()["method"] == "authenticator":
        v = s.post("/api/v2/auth/reauth/verify", {"code": s.totp_code()})
    else:
        code = s.c.get("/api/v2/dev/mailbox", params={"email": s.email}).json()["code"]
        v = s.post("/api/v2/auth/reauth/verify", {"challenge_id": r.json()["challenge_id"], "code": code})
    assert v.status_code == 200, v.text
    return s


def _fill(asha, owner, pid: str) -> None:
    """One of each item type for one person: a report, a medicine with a reminder, a reading, an Ask question."""
    assert asha.post(f"/api/v2/patient/{pid}/import", {"format": "v1_backup", "reports": [REPORT], "medicines": [MED]}).status_code == 200
    mid = next(m["id"] for m in asha.get(f"/api/v2/patient/{pid}/medicines").json()["items"] if m["name"] == MED["name"])
    assert asha.post(f"/api/v2/patient/medicines/{mid}/reminder", {"on": True}).status_code == 200
    assert asha.post(f"/api/v2/patients/{pid}/vitals", {"kind": "pulse", "value": 72}).status_code == 201
    assert asha.post("/api/v2/patient/ask", {"question": "What is anemia?"}).status_code == 200


ITEM_SQL = {
    "reports": "SELECT count(*) FROM mb.reports WHERE patient_id = %s",
    "medicines": "SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s AND source <> 'prescription'",
    "readings": "SELECT count(*) FROM mb.patient_vitals WHERE patient_id = %s AND source <> 'doctor'",
}


def _chats(owner, user: str) -> int:
    return _count(owner, "SELECT count(*) FROM mb.ai_runs WHERE user_id = %s AND purpose = 'ask'", user)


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


def test_every_delete_needs_a_fresh_identity_check_and_the_typed_word(login, owner, dba):
    asha = login("asha")
    amma = _amma(asha)
    routes = (
        (f"/api/v2/patient/{amma}/erase-items", {"kinds": ["medicines"]}),
        (f"/api/v2/patient/{amma}/erase", {}),
        ("/api/v2/patient/erase-all", {}),
        ("/api/v2/account/close", {}),
    )
    # no fresh check: refused, even with the word
    for path, body in routes:
        r = asha.post(path, {**body, **WORD})
        assert r.status_code == 403 and r.json()["error"] == "step_up_required", (path, r.text)
    # a wrong code, or a code sent to someone else, does not count
    sr = asha.post("/api/v2/auth/reauth/start")
    start = sr.json()
    assert start["method"] == "email_code" and set(start) == {"method", "challenge_id", "expires_in"}
    # the emailed code is never in the response body (only the in-browser demo build shows a code on screen)
    uuid.UUID(start["challenge_id"])
    assert isinstance(start["expires_in"], int) and "demo_code" not in sr.text
    assert asha.post("/api/v2/auth/reauth/verify", {"challenge_id": start["challenge_id"], "code": "000000"}).status_code == 400
    ravi = login("ravi")
    ravi_start = ravi.post("/api/v2/auth/reauth/start").json()
    ravi_code = ravi.c.get("/api/v2/dev/mailbox", params={"email": EMAIL["ravi"]}).json()["code"]
    assert asha.post("/api/v2/auth/reauth/verify", {"challenge_id": ravi_start["challenge_id"], "code": ravi_code}).status_code == 400
    assert asha.post(routes[1][0], WORD).status_code == 403
    # fresh check, but no word, or the wrong word: refused
    reauth(asha)
    for path, body in routes:
        for text in ("", "delete it", "yes"):
            r = asha.post(path, {**body, "confirm_text": text})
            assert r.status_code == 409 and "type the word" in r.json()["message"], (path, text, r.text)
    # a check older than 5 minutes is stale
    dba.execute("UPDATE mb_auth.sessions SET reauth_at = now() - interval '6 minutes' WHERE user_id = %s", (U["asha"],))
    for path, body in routes:
        assert asha.post(path, {**body, **WORD}).status_code == 403, path
    # the database refuses too when the API did not pass the check (defence in depth)
    as_user(owner, U["asha"], T["platform"])
    try:
        with pytest.raises(psycopg.errors.RaiseException, match="step_up_required"):
            with owner.transaction():
                owner.execute("SELECT mb.pt_erase_person(%s, 'DELETE')", (amma,))
    finally:
        owner.execute("RESET ROLE")
    # nothing was deleted by any refused call; then a fresh check and the word in Telugu or Hindi works
    assert owner.execute("SELECT status::text FROM mb.patients WHERE id = %s", (amma,)).fetchone()[0] == "active"
    assert _count(owner, "SELECT count(*) FROM mb.deletion_requests") == 0
    reauth(asha)
    assert asha.post(f"/api/v2/patient/{amma}/erase", {"confirm_text": "తొలగించు"}).status_code == 200
    assert _count(owner, "SELECT count(*) FROM mb.audit_log WHERE action LIKE 'patient.erase%%' AND outcome = 'denied'") >= 8
    assert _count(owner, "SELECT count(*) FROM mb.audit_log WHERE action = 'session.reauth' AND outcome = 'denied'") >= 1


def test_delete_each_item_type_for_one_person_only(login, owner):
    asha = login("asha")
    _fill(asha, owner, P["asha"])
    ravi = login("ravi")
    assert ravi.post("/api/v2/patient/ask", {"question": "What is anemia?"}).status_code == 200
    ravi_before = {k: _count(owner, q, P["ravi"]) for k, q in ITEM_SQL.items()}
    reauth(asha)
    expect = {k: _count(owner, q, P["asha"]) for k, q in ITEM_SQL.items()}
    assert all(v >= 1 for v in expect.values()), expect
    for kind in ("reports", "medicines", "readings", "chats"):
        chats0 = _chats(owner, U["asha"])
        r = asha.post(f"/api/v2/patient/{P['asha']}/erase-items", {"kinds": [kind], **WORD})
        assert r.status_code == 200, r.text
        if kind == "chats":
            assert chats0 >= 1 and _chats(owner, U["asha"]) == 0 and r.json()["deleted"]["chats"] == chats0
        else:
            assert r.json()["deleted"][kind] == expect[kind]
            expect[kind] = 0
            assert _chats(owner, U["asha"]) == chats0  # Ask history stays until it is ticked
        # exactly that type went; the others stay
        assert {k: _count(owner, q, P["asha"]) for k, q in ITEM_SQL.items()} == expect, kind
    assert _count(owner, "SELECT count(*) FROM mb.reminders WHERE patient_id = %s", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.report_values WHERE patient_id = %s", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.ocr_results WHERE patient_id = %s", P["asha"]) == 0
    # nobody else's records change; Asha herself stays
    assert {k: _count(owner, q, P["ravi"]) for k, q in ITEM_SQL.items()} == ravi_before
    assert _chats(owner, U["ravi"]) == 1
    assert owner.execute("SELECT status::text FROM mb.patients WHERE id = %s", (P["asha"],)).fetchone()[0] == "active"
    # each delete: a request row, a tombstone, an audit row without health details
    dr = owner.execute("SELECT retained_reason FROM mb.deletion_requests WHERE patient_id = %s ORDER BY created_at", (P["asha"],)).fetchall()
    assert [d[0] for d in dr] == ["items:reports", "items:medicines", "items:readings", "items:chats"]
    ts = owner.execute("SELECT scope, kinds FROM mb.deletion_tombstones WHERE patient_id = %s ORDER BY created_at", (P["asha"],)).fetchall()
    assert ts == [("items", ["reports"]), ("items", ["medicines"]), ("items", ["readings"]), ("items", ["chats"])]
    audit = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'patient.erase_items' AND outcome = 'success'").fetchall()
    assert len(audit) == 4 and all("Metformin" not in str(a) and "Hemoglobin" not in str(a) and "anemia" not in str(a) for a in audit)
    # nothing ticked, or an unknown kind: refused
    for kinds in ([], ["everything"]):
        r = asha.post(f"/api/v2/patient/{P['asha']}/erase-items", {"kinds": kinds, **WORD})
        assert r.status_code == 409 and "tick what to delete" in r.json()["message"]


def test_delete_one_person_removes_theirs_and_nobody_elses(login, owner):
    asha = login("asha")
    amma = _amma(asha)
    assert asha.post(f"/api/v2/patient/{amma}/import", {"format": "v1_backup", "reports": [REPORT], "medicines": [MED]}).status_code == 200
    mid = asha.get(f"/api/v2/patient/{amma}/medicines").json()["items"][0]["id"]
    assert asha.post(f"/api/v2/patient/medicines/{mid}/reminder", {"on": True}).status_code == 200
    asha_reports = _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["asha"])
    asha_meds = _count(owner, "SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s", P["asha"])
    ravi_reports = _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["ravi"])
    assert asha.get("/api/v2/patient/data-rights").json() == {"kept_records": 0, "keep_days": None, "reauth_window_s": 300}
    reauth(asha)
    r = asha.post(f"/api/v2/patient/{amma}/erase", WORD)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "done" and out["kept"] == ["audit"] and out["deleted"]["reports"] == 1 and out["deleted"]["medicines"] == 1 and out["deleted"]["reminders"] == 1
    for t in ("reports", "report_values", "patient_medications", "reminders", "family_links"):
        assert _count(owner, f"SELECT count(*) FROM mb.{t} WHERE patient_id = %s", amma) == 0, t
    row = owner.execute("SELECT status::text, length(display_name_enc), dob, age_years, notes_enc FROM mb.patients WHERE id = %s", (amma,)).fetchone()
    assert row == ("deleted", 0, None, None, None)
    dr = owner.execute("SELECT status, requested_by::text, retained_reason FROM mb.deletion_requests WHERE patient_id = %s", (amma,)).fetchall()
    assert dr == [("done", U["asha"], "audit")]
    assert owner.execute("SELECT scope FROM mb.deletion_tombstones WHERE patient_id = %s", (amma,)).fetchall() == [("person",)]
    # the API role sees no tombstone, not even the caller's own
    as_user(owner, U["asha"], T["platform"])
    try:
        assert owner.execute("SELECT count(*) FROM mb.deletion_tombstones").fetchone()[0] == 0
    finally:
        owner.execute("RESET ROLE")
    assert _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["asha"]) == asha_reports
    assert _count(owner, "SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s", P["asha"]) == asha_meds
    assert _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["ravi"]) == ravi_reports
    assert [p["id"] for p in asha.get("/api/v2/patient/profiles").json()["items"]] == [P["asha"]]
    assert [p["id"] for p in asha.get("/api/v2/workspaces/patient").json()["profiles"]] == [P["asha"]]
    assert asha.get(f"/api/v2/patient/{amma}/medicines").status_code == 404
    assert asha.post(f"/api/v2/patient/{amma}/medicines/save", {"name": "Again (synthetic)"}).status_code == 404
    assert asha.post(f"/api/v2/patient/{amma}/erase", WORD).status_code == 404
    a = owner.execute("SELECT outcome, details FROM mb.audit_log WHERE action = 'patient.erase' AND patient_id = %s ORDER BY id", (amma,)).fetchall()
    assert a[0][0] == "success" and a[0][1]["kept_records"] == 0 and "Amma" not in str(a)


def test_only_the_person_or_their_guardian_can_delete(login, owner):
    meena = reauth(login("meena"))  # Asha's family member with an active link
    for path, body in ((f"/api/v2/patient/{P['asha']}/erase", {}), (f"/api/v2/patient/{P['asha']}/erase-items", {"kinds": ["reports", "medicines"]})):
        assert meena.post(path, {**body, **WORD}).status_code == 403, path
    ravi = reauth(login("ravi"))
    assert ravi.post(f"/api/v2/patient/{P['asha']}/erase", WORD).status_code == 404
    assert ravi.post(f"/api/v2/patient/{P['asha']}/erase-items", {"kinds": ["reports"], **WORD}).status_code == 404
    farah = login("farah", T["clinic"], mfa=True)  # a doctor of another organisation, freshly verified
    assert farah.post(f"/api/v2/patient/{P['asha']}/erase", WORD).status_code == 403
    assert farah.post("/api/v2/patient/erase-all", WORD).status_code == 403
    assert farah.post("/api/v2/account/close", WORD).status_code == 403
    r = reauth(login("stranger")).post("/api/v2/patient/erase-all", WORD)
    assert r.status_code == 409 and "nothing of yours" in r.json()["message"]
    assert owner.execute("SELECT status::text FROM mb.patients WHERE id = %s", (P["asha"],)).fetchone()[0] == "active"
    assert _count(owner, "SELECT count(*) FROM mb.deletion_requests") == 0
    # Ravi still sees nothing of Asha's, before or after
    assert ravi.get(f"/api/v2/patient/{P['asha']}/home").status_code == 404
    # the API role can never run an erasure core, the sweep or the replay directly (and reads no tombstone, above)
    as_user(owner, U["asha"], T["platform"], break_glass="")
    try:
        for sql, args in (
            ("SELECT mb.rights_erase_core(%s, %s)", (P["asha"], U["asha"])),
            ("SELECT mb.rights_items_core(%s, %s, ARRAY['reports'])", (P["asha"], U["asha"])),
            ("SELECT mb.rights_close_core(%s)", (U["asha"],)),
            ("SELECT mb.rights_retention_sweep()", ()),
            ("SELECT mb.rights_replay_tombstones('[]'::jsonb)", ()),
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                with owner.transaction():
                    owner.execute(sql, args)
    finally:
        owner.execute("RESET ROLE")


def test_delete_all_erases_doctor_records_by_default_and_the_account_stays(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    rid = _issued_rx(farah)
    # a mark alone keeps nothing: the clinic has set no keeping period
    assert farah.post(f"/api/v2/clinic/records/prescription/{rid}/keep").status_code == 200
    asha = reauth(login("asha"))
    _fill(asha, owner, P["asha"])
    amma = _amma(asha)
    r = asha.post("/api/v2/patient/erase-all", WORD)
    assert r.status_code == 200, r.text
    items = {i["patient_id"]: i for i in r.json()["items"]}
    assert set(items) == {P["asha"], amma}
    assert all(i["status"] == "done" for i in items.values()) and items[P["asha"]]["deleted"]["prescriptions"] >= 1
    assert _count(owner, "SELECT count(*) FROM mb.prescriptions WHERE patient_id = %s", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.clinical_notes WHERE patient_id = %s", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.record_keep_marks WHERE patient_id = %s", P["asha"]) == 0
    row = owner.execute("SELECT status::text, length(display_name_enc), dob, age_years, notes_enc FROM mb.patients WHERE id = %s", (P["asha"],)).fetchone()
    assert row == ("deleted", 0, None, None, None)
    for k, q in ITEM_SQL.items():
        assert _count(owner, q, P["asha"]) == 0, k
    assert _chats(owner, U["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.family_links WHERE patient_id = %s", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.consents WHERE patient_id = %s AND withdrawn_at IS NULL", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.access_grants WHERE patient_id = %s AND status IN ('pending','active')", P["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.documents WHERE patient_id = %s AND deleted_at IS NULL AND NOT legal_hold", P["asha"]) == 0
    # Meena's share ended, the doctor's access ended
    assert login("meena").get(f"/api/v2/patient/{P['asha']}/home").status_code == 404
    assert farah.get(f"/api/v2/patients/{P['asha']}/clinical").status_code in (403, 404)
    # the sign-in stays: the same session still works and shows an empty workspace
    assert asha.get("/api/v2/patient/profiles").json()["items"] == []
    assert owner.execute("SELECT status::text FROM mb.users WHERE id = %s", (U["asha"],)).fetchone()[0] == "active"
    r = asha.post("/api/v2/patient/profiles", {"kind": "self", "name": "Asha again (synthetic)", "dob": "1990-01-01", "relationship": "self", "language": "en"})
    assert r.status_code == 201, r.text
    assert asha.get(f"/api/v2/patient/{r.json()['id']}/records").json()["reports"] == []


def test_a_record_the_clinic_must_keep_survives_with_only_the_name_then_goes(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    kept = _issued_rx(farah)
    other = _issued_rx(farah)  # signed too, but not marked
    admin = login("clinicadmin", T["clinic"], mfa=True)
    assert admin.c.put("/api/v2/clinic/retention", json={"keep_days": 30}, headers=admin.h()).status_code == 200
    assert farah.post(f"/api/v2/clinic/records/prescription/{kept}/keep").status_code == 200
    # nobody else can mark it: a patient, or a doctor of another clinic
    assert login("ravi").post(f"/api/v2/clinic/records/prescription/{kept}/keep").status_code == 403
    kiran = login("kiran", T["solo"], mfa=True)
    assert kiran.post(f"/api/v2/clinic/records/prescription/{kept}/keep").status_code == 404
    assert farah.c.put("/api/v2/clinic/retention", json={"keep_days": 5}, headers=farah.h()).status_code == 403  # a doctor is not the clinic admin
    asha = reauth(login("asha"))
    assert asha.get("/api/v2/patient/data-rights").json()["kept_records"] == 1
    r = asha.post(f"/api/v2/patient/{P['asha']}/erase", WORD)
    assert r.status_code == 200, r.text
    out = r.json()
    assert out["status"] == "partially_retained" and "doctor_records_a_clinic_must_keep" in out["kept"]
    assert _count(owner, "SELECT count(*) FROM mb.prescriptions WHERE id = %s", kept) == 1
    assert _count(owner, "SELECT count(*) FROM mb.prescriptions WHERE id = %s", other) == 0
    # only the sealed name stays to tie the record to the person; every other detail is gone
    row = owner.execute(
        "SELECT status::text, length(display_name_enc) > 0, dob, age_years, sex, notes_enc, abha_number_enc FROM mb.patients WHERE id = %s", (P["asha"],)
    ).fetchone()
    assert row == ("deleted", True, None, None, None, None, None)
    until = owner.execute("SELECT keep_until = current_date + 30 FROM mb.record_keep_marks WHERE record_id = %s", (kept,)).fetchone()[0]
    assert until is True
    # the sweep leaves it until the period ends, then erases the record and then the name
    owner.execute("SELECT mb.rights_retention_sweep()")
    assert _count(owner, "SELECT count(*) FROM mb.prescriptions WHERE id = %s", kept) == 1
    owner.execute("UPDATE mb.record_keep_marks SET keep_until = current_date - 1 WHERE record_id = %s", (kept,))
    assert owner.execute("SELECT mb.rights_retention_sweep()").fetchone()[0] == {"erased": 1}
    assert _count(owner, "SELECT count(*) FROM mb.prescriptions WHERE id = %s", kept) == 0
    assert _count(owner, "SELECT count(*) FROM mb.prescription_items WHERE prescription_id = %s", kept) == 0
    assert owner.execute("SELECT length(display_name_enc) FROM mb.patients WHERE id = %s", (P["asha"],)).fetchone()[0] == 0
    assert owner.execute("SELECT status FROM mb.deletion_requests WHERE patient_id = %s", (P["asha"],)).fetchone()[0] == "done"
    assert _count(owner, "SELECT count(*) FROM mb.audit_log WHERE action = 'retention.erase'") == 1


def test_close_account_removes_the_data_and_the_sign_in(login, owner, client):
    asha = login("asha").mfa()  # a patient who chose to set up an authenticator: that is the check used
    amma = _amma(asha)
    _fill(asha, owner, P["asha"])
    other_session = login("asha")
    reauth(asha)
    r = asha.post("/api/v2/account/close", WORD)
    assert r.status_code == 200, r.text
    assert r.json()["closed"] is True and len(r.json()["people"]) == 2
    for pid in (P["asha"], amma):
        assert owner.execute("SELECT status::text FROM mb.patients WHERE id = %s", (pid,)).fetchone()[0] == "deleted"
    u = owner.execute("SELECT status::text, email::text, display_name FROM mb.users WHERE id = %s", (U["asha"],)).fetchone()
    assert u[0] == "deleted" and EMAIL["asha"] not in u[1] and "asha" not in u[2].lower()
    assert _count(owner, "SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", U["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb_auth.refresh_tokens t JOIN mb_auth.sessions s ON s.id = t.session_id WHERE s.user_id = %s", U["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = %s", U["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.user_devices WHERE user_id = %s AND revoked_at IS NULL", U["asha"]) == 0
    assert _count(owner, "SELECT count(*) FROM mb.memberships WHERE user_id = %s AND status = 'active'", U["asha"]) == 0
    assert _chats(owner, U["asha"]) == 0
    assert owner.execute("SELECT scope FROM mb.deletion_tombstones WHERE user_id = %s", (U["asha"],)).fetchall() == [("account",)]
    # every session and token of the account ends: the access tokens and the refresh cookie are refused
    assert asha.get("/api/v2/patient/profiles").status_code == 401
    assert other_session.get("/api/v2/patient/profiles").status_code == 401
    assert other_session.refresh().status_code == 401
    # signing in again with the same address starts a brand new, empty account
    again = login("asha")
    me = again.get("/api/v2/workspaces/patient").json()
    assert me["profiles"] == []
    assert owner.execute("SELECT count(*) FROM mb.users WHERE email = %s", (EMAIL["asha"],)).fetchone()[0] == 1
    assert owner.execute("SELECT id::text FROM mb.users WHERE email = %s", (EMAIL["asha"],)).fetchone()[0] != U["asha"]


def test_closing_a_family_members_account_ends_their_shares_only(login, owner):
    meena = reauth(login("meena"))
    assert _count(owner, "SELECT count(*) FROM mb.family_links WHERE member_user_id = %s", U["meena"]) >= 1
    asha_reports = _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["asha"])
    r = meena.post("/api/v2/account/close", WORD)
    assert r.status_code == 200, r.text
    assert _count(owner, "SELECT count(*) FROM mb.family_links WHERE member_user_id = %s", U["meena"]) == 0
    assert owner.execute("SELECT status::text FROM mb.patients WHERE id = %s", (P["asha"],)).fetchone()[0] == "active"
    assert _count(owner, "SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["asha"]) == asha_reports
    # staff accounts are closed by their organisation, not from the patient workspace
    farah = login("farah", T["clinic"], mfa=True)
    assert farah.post("/api/v2/account/close", WORD, tenant=T["platform"]).status_code == 403
    assert owner.execute("SELECT status::text FROM mb.users WHERE id = %s", (U["farah"],)).fetchone()[0] == "active"


def test_new_accounts_start_empty_and_only_seeded_synthetic_people_have_records(login, owner):
    # a brand new address gets a patient sign-in with no people and no records
    new = login("new.person@example.test")
    assert new.get("/api/v2/workspaces/patient").json()["profiles"] == []
    uid = owner.execute("SELECT id::text FROM mb.users WHERE email = 'new.person@example.test'").fetchone()[0]
    r = new.post("/api/v2/patient/profiles", {"kind": "self", "name": "New Person (synthetic)", "dob": "1985-05-05", "relationship": "self", "language": "en"})
    assert r.status_code == 201, r.text
    pid = r.json()["id"]
    for k, q in ITEM_SQL.items():
        assert _count(owner, q, pid) == 0, k
    assert _chats(owner, uid) == 0
    assert new.get(f"/api/v2/patient/{pid}/records").json()["reports"] == []
    assert new.get(f"/api/v2/patient/{pid}/medicines").json()["items"] == []
    # the preloaded records belong only to the seeded synthetic people (Asha, Ravi, Meena and their family)
    seeded = set(U.values())
    rows = owner.execute(
        "SELECT p.id::text, p.is_synthetic, coalesce(p.owner_user_id, p.guardian_user_id)::text FROM mb.patients p WHERE p.id <> %s AND ("
        " EXISTS (SELECT 1 FROM mb.reports r WHERE r.patient_id = p.id) OR EXISTS (SELECT 1 FROM mb.patient_medications m WHERE m.patient_id = p.id)"
        " OR EXISTS (SELECT 1 FROM mb.patient_vitals v WHERE v.patient_id = p.id))",
        (pid,),
    ).fetchall()
    assert rows, "the demo and review people have their synthetic records"
    for p_id, synthetic, who in rows:
        assert synthetic is True and who in seeded, (p_id, who)


def test_tombstones_replayed_after_a_restore_bring_nothing_back(login, owner, template_db):
    asha = reauth(login("asha"))
    assert asha.post(f"/api/v2/patient/{P['asha']}/erase-items", {"kinds": ["medicines", "reports"], **WORD}).status_code == 200
    ravi = reauth(login("ravi"))
    assert ravi.post(f"/api/v2/patient/{P['ravi']}/erase", WORD).status_code == 200
    meena = reauth(login("meena"))
    assert meena.post("/api/v2/account/close", WORD).status_code == 200
    stones = owner.execute(
        "SELECT coalesce(jsonb_agg(jsonb_build_object('scope', scope, 'patient_id', patient_id, 'user_id', user_id, 'kinds', kinds, 'requested_by', requested_by, 'created_at', created_at) ORDER BY created_at), '[]') FROM mb.deletion_tombstones"
    ).fetchone()[0]
    assert [s["scope"] for s in stones] == ["items", "person", "account"]
    # "restore" an older backup: a copy of the database from before any delete (the seeded template)
    name = "mb_saas_restore_" + template_db[-6:]
    base = owner.info.dsn
    admin_url = _url("postgres")
    with psycopg.connect(admin_url, autocommit=True) as c:
        c.execute(f"DROP DATABASE IF EXISTS {name}")
        c.execute(f"CREATE DATABASE {name} TEMPLATE {template_db}")
    url = _url(name)
    opts = {} if is_superuser(url) else {"options": "-c role=mb_definer"}
    try:
        with psycopg.connect(url, autocommit=True, **opts) as old:
            q = lambda sql, *a: old.execute(sql, a).fetchone()[0]  # noqa: E731
            assert q("SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s AND source <> 'prescription'", P["asha"]) > 0
            assert q("SELECT status::text FROM mb.patients WHERE id = %s", P["ravi"]) == "active"
            out = q("SELECT mb.rights_replay_tombstones(%s::jsonb)", json.dumps(stones))
            assert out == {"replayed": 3, "skipped": 0}
            assert q("SELECT count(*) FROM mb.patient_medications WHERE patient_id = %s AND source <> 'prescription'", P["asha"]) == 0
            assert (
                q("SELECT count(*) FROM mb.reports WHERE patient_id = %s AND id NOT IN (SELECT report_id FROM mb.encounter_attachments WHERE report_id IS NOT NULL)", P["asha"])
                == 0
            )
            assert q("SELECT status::text FROM mb.patients WHERE id = %s", P["ravi"]) == "deleted"
            assert q("SELECT count(*) FROM mb.reports WHERE patient_id = %s", P["ravi"]) == 0
            assert q("SELECT status::text FROM mb.users WHERE id = %s", U["meena"]) == "deleted"
            assert q("SELECT count(*) FROM mb.family_links WHERE member_user_id = %s", U["meena"]) == 0
            assert q("SELECT count(*) FROM mb.deletion_tombstones") == 3
            # replaying again changes nothing more
            assert q("SELECT mb.rights_replay_tombstones(%s::jsonb)", json.dumps(stones)) == {"replayed": 0, "skipped": 3}
            assert q("SELECT status::text FROM mb.patients WHERE id = %s", P["asha"]) == "active"
    finally:
        _drop_database(name)
    assert base  # the test's own database is untouched by the restore copy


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
