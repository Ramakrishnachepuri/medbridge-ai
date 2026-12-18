"""M10 Phase 1 (m10/func-audit/FUNC-AUDIT.md): API regression tests for the functional-audit fixes.

* FUNC-06 (data loss): saving one clinic never changes another, and a clinic saved with the values the
  edit form loads keeps its fee and opening hours (the screen bug sent the Add form's blank values to
  the clinic pressed; the API must keep each clinic apart and store exactly what it is sent).
* FUNC-03 / DEF-02 (migration 0028): the directory says which rows are the same doctor, without the user id.
* Acceptance "new accounts empty records": an account made by signing up, with its first profile made
  through the API (as the screen does), has no reports, medicines, visits or prescriptions.
Synthetic data only.
"""

from __future__ import annotations

import hashlib
import uuid
from pathlib import Path

from .conftest import T

ROOT = Path(__file__).resolve().parents[2]
FARAH_C1 = "40000000-0000-0000-0000-0000000000c1"
FARAH_E2 = "40000000-0000-0000-0000-0000000000e2"
CLINIC_C1 = "11000000-0000-0000-0000-0000000000c1"
FIELDS = ("name", "city", "state_code", "opening_hours", "default_fee_paise", "modes", "token_prefix", "front_desk_phone", "timezone")


def _clinics(admin) -> dict:
    return {c["id"]: c for c in admin.get("/api/v2/admin/clinics").json()["items"]}


def _form(c: dict) -> dict:
    """What the clinic form sends for a clinic it loaded and did not change (AdminWorkspace ClinicForm)."""
    return {k: c[k] for k in FIELDS if k in c}


def test_func06_saving_one_clinic_after_adding_another_never_overwrites_either(login):
    admin = login("clinicadmin", T["clinic"], mfa=True)
    city_before = _clinics(admin)[CLINIC_C1]
    assert city_before["default_fee_paise"] and city_before["opening_hours"], "the seed clinic has a fee and hours"
    annexe = {
        "name": "Synthetic Annexe",
        "city": "Warangal",
        "state_code": "TG",
        "opening_hours": {"2": ["10:00", "14:00"]},
        "default_fee_paise": 25000,
        "modes": ["video"],
        "token_prefix": "W",
    }
    r = admin.post("/api/v2/admin/clinics", annexe)
    assert r.status_code == 201, r.text
    aid = r.json()["id"]
    annexe_saved = _clinics(admin)[aid]
    # Edit on the City Clinic right after Add, Save without changes: the City Clinic is unchanged, the new clinic too
    r = admin.c.put(f"/api/v2/admin/clinics/{CLINIC_C1}", json=_form(city_before), headers=admin.h())
    assert r.status_code == 200, r.text
    after = _clinics(admin)
    assert _form(after[CLINIC_C1]) == _form(city_before)
    assert after[CLINIC_C1]["default_fee_paise"] == city_before["default_fee_paise"] and after[CLINIC_C1]["opening_hours"] == city_before["opening_hours"]
    assert _form(after[aid]) == _form(annexe_saved)
    # changing the new clinic leaves the City Clinic's fee and hours where they were
    r = admin.c.put(f"/api/v2/admin/clinics/{aid}", json={**_form(annexe_saved), "name": "Synthetic Annexe North", "default_fee_paise": 30000}, headers=admin.h())
    assert r.status_code == 200, r.text
    after = _clinics(admin)
    assert _form(after[CLINIC_C1]) == _form(city_before)
    assert after[aid]["name"] == "Synthetic Annexe North" and after[aid]["default_fee_paise"] == 30000 and after[aid]["opening_hours"] == {"2": ["10:00", "14:00"]}
    assert len(after) == 2


def test_func03_directory_marks_the_places_of_one_doctor_with_one_key_not_the_user_id(client, owner):
    items = client.get("/api/v2/directory/doctors").json()["items"]
    by = {i["id"]: i for i in items}
    assert {FARAH_C1, FARAH_E2} <= set(by)
    farah = {by[FARAH_C1]["person_key"], by[FARAH_E2]["person_key"]}
    assert len(farah) == 1, "both places of Dr Farah carry the same key"
    others = {i["person_key"] for i in items if i["id"] not in (FARAH_C1, FARAH_E2)}
    assert others and not (others & farah), "another doctor has another key"
    uid = owner.execute("SELECT user_id::text FROM mb.doctors WHERE id = %s", (FARAH_C1,)).fetchone()[0]
    key = farah.pop()
    assert key == hashlib.md5(uid.encode()).hexdigest() and uid not in str(items), "an opaque key, never the user id"


def test_a_new_account_made_through_the_api_has_empty_health_records(login):
    new = login(f"m10.new.{uuid.uuid4().hex[:8]}@example.test")
    assert new.get("/api/v2/patient/profiles").json()["items"] == []
    r = new.post("/api/v2/patient/profiles", {"kind": "self", "name": "New person (synthetic)", "dob": "1990-01-01", "sex": "female", "language": "en"})
    assert r.status_code == 201, r.text
    pid = r.json()["id"]
    assert [p["id"] for p in new.get("/api/v2/patient/profiles").json()["items"]] == [pid]
    rec = new.get(f"/api/v2/patient/{pid}/records").json()
    assert rec["reports"] == [] and rec["medicines"] == [] and rec["prescriptions"] == []
    assert new.get(f"/api/v2/patient/{pid}/medicines").json()["items"] == []
    assert new.get(f"/api/v2/patient/{pid}/appointments").json()["items"] == []
    home = new.get(f"/api/v2/patient/{pid}/home").json()
    assert home["reports"] == 0 and home["medicines"] == 0 and home["next_appointment"] is None


PLATFORM = "00000000-0000-0000-0000-000000000001"


def test_brand01_the_platform_organisation_is_called_medbridge_platform_on_every_screen(login, owner):
    """BRAND-01 (owner decision 2026-12-16): no "RSPRS AI" on a MedBridge screen. Seed 0006 names the
    platform organisation "MedBridge platform" (seed 0001 stays as the review database applied it), /me
    shows that name, and 0028 renames a database that still has the old name (only the synthetic platform
    row, nothing else)."""
    assert owner.execute("SELECT name FROM mb.tenants WHERE id = %s", (PLATFORM,)).fetchone()[0] == "MedBridge platform"
    me = login("asha.patient@example.test").get("/api/v2/me").json()
    names = {m["tenant_name"] for m in me["memberships"]}
    assert "MedBridge platform" in names and not any("RSPRS" in n for n in names)
    body = (ROOT / "db/migrations/0028_directory_person_key.sql").read_text()
    update = body[body.index("UPDATE tenants") : body.index(";", body.index("UPDATE tenants")) + 1]
    others = owner.execute("SELECT id, name FROM mb.tenants WHERE id <> %s ORDER BY id", (PLATFORM,)).fetchall()
    owner.execute("UPDATE mb.tenants SET name = 'RSPRS AI platform' WHERE id = %s", (PLATFORM,))
    try:
        owner.execute("SET search_path = mb, public")
        owner.execute(update)
        assert owner.execute("SELECT name FROM mb.tenants WHERE id = %s", (PLATFORM,)).fetchone()[0] == "MedBridge platform"
        assert owner.execute("SELECT id, name FROM mb.tenants WHERE id <> %s ORDER BY id", (PLATFORM,)).fetchall() == others
    finally:
        owner.execute("UPDATE mb.tenants SET name = 'MedBridge platform' WHERE id = %s", (PLATFORM,))
        owner.execute("RESET search_path")


def test_brand01_database_refusals_reach_the_screen_without_rsprs_ai():
    from medbridge.saas.admin import _map

    assert _map("forbidden: only RSPRS AI platform admins can do this") == (403, "forbidden", "Only MedBridge platform admins can do this.")
    assert _map("forbidden: platform roles are given by RSPRS AI only")[2] == "Platform roles are given by MedBridge only."
    assert "RSPRS" not in _map("refused: platform roles belong to the RSPRS AI platform tenant only")[2]
