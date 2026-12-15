"""M9 restore WP-P (feature rows 6 and 7): create and edit a profile (date of birth or age, the date of
birth wins, no future dates, age 0 to 120, relationship, language, optional sex, conditions and notes
sealed like the name), and family profiles a guardian makes for people without an account (an elderly
parent, a child) with guardian_user_id. New people start empty. Only the person or their guardian may
read or change a profile; family links and staff cannot. Every change is audited. Runs on a superuser
and on the non-superuser owner. Synthetic data only."""

from __future__ import annotations

from medbridge.saas import fieldcrypt, settings

from .conftest import P, U

ME = {
    "kind": "self",
    "name": "Stranger Self (synthetic)",
    "dob": "1990-05-04",
    "relationship": "self",
    "language": "te",
    "sex": "female",
    "conditions": "Thyroid (synthetic)",
    "notes": "Prefers mornings",
}
AMMA = {"kind": "dependent", "name": "Amma (synthetic)", "dob": "", "age": 78, "relationship": "mother", "language": "te"}


def test_a_new_person_starts_without_a_profile_makes_one_and_it_is_empty(login, owner):
    s = login("stranger")
    assert s.get("/api/v2/patient/profiles").json()["items"] == []
    r = s.post("/api/v2/patient/profiles", ME)
    assert r.status_code == 201, r.text
    pid = r.json()["id"]
    row = owner.execute(
        "SELECT owner_user_id::text, guardian_user_id, dob::text, age_years, relationship, language::text, sex, is_synthetic, display_name_enc, notes_enc FROM mb.patients WHERE id = %s",
        (pid,),
    ).fetchone()
    assert row[:8] == (U["stranger"], None, "1990-05-04", None, "self", "te", "female", True)
    assert bytes(row[8])[:2] == b"f1" and b"Stranger" not in bytes(row[8]) and b"Thyroid" not in bytes(row[9])  # sealed
    prof = s.get("/api/v2/patient/profiles").json()["items"]
    assert [(p["name"], p["kind"], p["relationship"]) for p in prof] == [("Stranger Self (synthetic)", "self", "self")] and prof[0]["age"] >= 36
    full = s.get(f"/api/v2/patient/{pid}/profile").json()
    assert (full["conditions"], full["notes"], full["dob"], full["guardian"]) == ("Thyroid (synthetic)", "Prefers mornings", "1990-05-04", False)
    rec = s.get(f"/api/v2/patient/{pid}/records").json()
    assert rec["reports"] == [] and rec["medicines"] == [] and rec["prescriptions"] == []  # new patients start empty
    assert s.get(f"/api/v2/patient/{pid}/appointments").json()["items"] == []
    # one own profile only
    again = s.post("/api/v2/patient/profiles", ME)
    assert again.status_code == 409 and "already have your own profile" in again.json()["message"]
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'patient.create' AND patient_id = %s", (pid,)).fetchone()[0] == 1


def test_the_v1_rules_for_name_age_and_date_of_birth(login):
    s = login("stranger")
    for body, words in (
        ({**ME, "name": "  "}, "type a name"),
        ({**ME, "name": "x" * 61}, "under 60"),
        ({**ME, "dob": "2999-01-01"}, "cannot be in the future"),
        ({**ME, "dob": "2026-02-30"}, "not a real date"),
        ({**ME, "dob": "1890-01-01"}, "over 120"),
        ({**ME, "dob": "", "age": 121}, "0 to 120"),
        ({**ME, "dob": "", "age": None}, "age or the date of birth"),
        ({**ME, "relationship": "mother"}, "for yourself"),
        ({**AMMA, "relationship": "self"}, "how this person is related"),
        ({**ME, "language": "fr"}, "choose a language"),
    ):
        r = s.post("/api/v2/patient/profiles", body)
        assert r.status_code in (409, 422) and (r.status_code == 422 or words in r.json()["message"]), (body, r.text)
    # the date of birth wins over a typed age
    r = s.post("/api/v2/patient/profiles", {**ME, "age": 5})
    assert r.status_code == 201
    assert s.get(f"/api/v2/patient/{r.json()['id']}/profile").json()["age"] is None


def test_guardian_makes_family_profiles_switches_and_edits_them(login, owner):
    asha = login("asha")
    r = asha.post("/api/v2/patient/profiles", AMMA)
    assert r.status_code == 201, r.text
    amma = r.json()["id"]
    assert owner.execute("SELECT owner_user_id, guardian_user_id::text, age_years FROM mb.patients WHERE id = %s", (amma,)).fetchone() == (None, U["asha"], 78)
    prof = asha.get("/api/v2/patient/profiles").json()["items"]
    assert [p["kind"] for p in prof] == ["self", "dependent"] and prof[1]["guardian"] and prof[1]["age"] == 78 and prof[1]["name"] == "Amma (synthetic)"
    # the guardian uses every patient route for her, and her records are her own (empty)
    assert asha.get(f"/api/v2/patient/{amma}/home").json()["relation"] == "owner"
    assert asha.get(f"/api/v2/patient/{amma}/records").json()["reports"] == []
    assert asha.post(f"/api/v2/patient/{amma}/medicines/save", {"name": "Amlodipine (synthetic)"}).status_code == 200
    assert len(asha.get(f"/api/v2/patient/{amma}/medicines").json()["items"]) == 1
    assert all(m["name"] != "Amlodipine (synthetic)" for m in asha.get(f"/api/v2/patient/{P['asha']}/medicines").json()["items"])  # nothing mixes
    # edit
    u = asha.c.put(f"/api/v2/patient/{amma}/profile", json={**AMMA, "name": "Amma Devi (synthetic)", "dob": "1948-03-01"}, headers=asha.h())
    assert u.status_code == 200, u.text
    full = asha.get(f"/api/v2/patient/{amma}/profile").json()
    assert (full["name"], full["dob"], full["age"], full["kind"]) == ("Amma Devi (synthetic)", "1948-03-01", None, "dependent")
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'patient.update' AND patient_id = %s", (amma,)).fetchone()[0] == 1
    # nobody else: not another patient, not a family member with a link to Asha, not a stranger
    for who in ("ravi", "meena", "stranger"):
        x = login(who)
        assert x.get(f"/api/v2/patient/{amma}/profile").status_code == 404, who
        assert x.c.put(f"/api/v2/patient/{amma}/profile", json=AMMA, headers=x.h()).status_code == 404, who
        assert x.get(f"/api/v2/patient/{amma}/records").status_code == 404, who
    # Meena (family link to Asha) cannot read or change Asha's profile either
    meena = login("meena")
    assert meena.get(f"/api/v2/patient/{P['asha']}/profile").status_code == 403
    # at most ten family profiles
    for i in range(9):
        assert asha.post("/api/v2/patient/profiles", {**AMMA, "name": f"Child {i} (synthetic)", "relationship": "son", "age": 5}).status_code == 201
    r = asha.post("/api/v2/patient/profiles", {**AMMA, "name": "One more (synthetic)"})
    assert r.status_code == 409 and "at most 10" in r.json()["message"]


def test_only_patients_make_profiles_and_names_stay_encrypted(login, owner):
    assert login("padmin1", mfa=True).post("/api/v2/patient/profiles", ME).status_code == 403
    assert login("farah", "00000000-0000-0000-0000-0000000000c1", mfa=True).post("/api/v2/patient/profiles", ME).status_code == 403
    s = login("stranger")
    pid = s.post("/api/v2/patient/profiles", ME).json()["id"]
    blob = owner.execute("SELECT display_name_enc FROM mb.patients WHERE id = %s", (pid,)).fetchone()[0]
    st = settings.get_saas_settings()
    assert fieldcrypt.open_(st, "patients.display_name_enc", pid, blob) == "Stranger Self (synthetic)"
