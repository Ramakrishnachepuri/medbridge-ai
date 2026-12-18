"""M9 reports (UAT-03, v1 parity): reports read on the person's device (PDF, photo, camera) arrive as
confirmed values with where they were read; the person corrects a saved value or removes a report;
family members need manage_records; strangers, clinic staff and other organisations get nothing; every
write is audited without the values; a new account and a new patient start with no reports at all,
and the only preloaded values are on the seeded synthetic review patient, labelled as sample data."""

from __future__ import annotations

import re
import uuid

from medbridge.saas import fieldcrypt, settings

from .conftest import P, T, U

LINK_MEENA_ASHA = "31000000-0000-0000-0000-000000000001"
DAY = "2026-11-20"


def ocr_report(**extra) -> dict:
    return {
        "report_date": DAY,
        "lab_name": "Synthetic Diagnostics",
        "source": "pdf",
        "values": [
            {"name": "HbA1c", "test_id": "hba1c", "value_text": "7.9", "unit": "%", "ref_low": 4.0, "ref_high": 5.6, "ref_text": "4.0 - 5.6"},
            {"name": "Fasting glucose", "test_id": "glucose_fasting", "value_text": "1400", "unit": "mg/dL", "ref_low": 70, "ref_high": 100, "edited": False},
            {"name": "TSH", "test_id": "tsh", "value_text": "2.1", "unit": "mIU/L", "ref_low": 0.4, "ref_high": 4.0, "edited": True},
        ],
        **extra,
    }


def saved(s, rid: str) -> dict:
    rep = next(r for r in s.get(f"/api/v2/patient/{P['asha']}/records").json()["reports"] if r["id"] == rid)
    return {v["name"]: v for v in rep["values"]} | {"_report": rep}


def test_device_read_report_keeps_source_catalog_ids_and_who_typed_what(login, owner):
    asha = login("asha")
    r = asha.post(f"/api/v2/patient/{P['asha']}/reports", ocr_report())
    assert r.status_code == 201, r.text
    rid = r.json()["id"]
    v = saved(asha, rid)
    assert v["_report"]["source"] == "pdf" and v["_report"]["label"] == "device_ocr_confirmed"
    assert v["HbA1c"]["test_id"] == "hba1c" and v["HbA1c"]["flag"] == "high" and v["HbA1c"]["ref_text"] == "4.0 - 5.6"
    assert v["HbA1c"]["id"] and v["HbA1c"]["corrected"] is False
    prov = dict(owner.execute("SELECT name, provenance::text FROM mb.report_values WHERE report_id = %s", (rid,)).fetchall())
    assert prov == {"HbA1c": "device_ocr", "Fasting glucose": "device_ocr", "TSH": "human"}  # TSH was changed by the person in review
    assert owner.execute("SELECT details->>'source' FROM mb.audit_log WHERE action = 'report.add' AND entity_id = %s", (rid,)).fetchone()[0] == "pdf"
    # an unknown source is refused by the API, and a made-up catalog id is not stored
    assert asha.post(f"/api/v2/patient/{P['asha']}/reports", ocr_report(source="server_ocr")).status_code == 422
    bad = ocr_report()
    bad["values"] = [{"name": "X", "test_id": "Robert'); DROP", "value_text": "1"}]
    rid2 = asha.post(f"/api/v2/patient/{P['asha']}/reports", bad).json()["id"]
    assert owner.execute("SELECT test_id FROM mb.report_values WHERE report_id = %s", (rid2,)).fetchone()[0] is None


def test_patient_corrects_a_misread_value_and_the_flag_follows(login, owner):
    asha = login("asha")
    rid = asha.post(f"/api/v2/patient/{P['asha']}/reports", ocr_report()).json()["id"]
    g = saved(asha, rid)["Fasting glucose"]
    assert g["value"] == 1400 and g["flag"] == "high"
    fix = {"name": "Fasting glucose", "value_text": "140", "unit": "mg/dL", "ref_low": 70, "ref_high": 100}
    r = asha.post(f"/api/v2/patient/values/{g['id']}/correct", fix)
    assert r.status_code == 200, r.text
    assert r.json()["changed"] == ["value"]
    g2 = saved(asha, rid)["Fasting glucose"]
    assert g2["value"] == 140 and g2["value_text"] == "140" and g2["flag"] == "high" and g2["corrected"] is True and g2["test_id"] == "glucose_fasting"
    row = owner.execute("SELECT provenance::text, corrected_by::text, corrected_at IS NOT NULL FROM mb.report_values WHERE id = %s", (g["id"],)).fetchone()
    assert row == ("human", U["asha"], True)
    # range corrected: the printed range text no longer applies, the flag is worked out again
    h = saved(asha, rid)["HbA1c"]
    asha.post(f"/api/v2/patient/values/{h['id']}/correct", {"name": "HbA1c", "value_text": "7.9", "unit": "%", "ref_low": 4.0, "ref_high": 8.0})
    h2 = saved(asha, rid)["HbA1c"]
    assert h2["flag"] == "normal" and h2["ref_text"] is None and h2["ref_high"] == 8.0
    # marked unreadable: never guessed
    asha.post(f"/api/v2/patient/values/{h['id']}/correct", {"name": "HbA1c", "value_text": "7.9", "unit": "%", "unreadable": True})
    h3 = saved(asha, rid)["HbA1c"]
    assert h3["value"] is None and h3["value_text"] == "" and h3["flag"] == "unknown"
    # the audit says which parts changed, never the values
    det = [d for (d,) in owner.execute("SELECT details FROM mb.audit_log WHERE action = 'report.value.corrected' AND entity_id = %s ORDER BY id", (rid,)).fetchall()]
    assert [d["changed"] for d in det] == [["value"], ["range"], ["value", "range"]]
    # CI #203: the ids are random UUIDs whose hex can contain "140", so the value check runs over everything
    # except the id fields, and the id fields are checked to be ids (a UUID, or the role word) and nothing else.
    uuid_re = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    assert [d["value"] for d in det] == [g["id"], h["id"], h["id"]]
    for d in det:
        assert set(d) == {"value", "changed", "by"}, d
        assert uuid_re.match(str(d["value"])), d
        assert uuid_re.match(str(d["by"])) or re.fullmatch(r"[a-z_]{1,32}", str(d["by"])), d
        assert isinstance(d["changed"], list) and set(d["changed"]) <= {"name", "value", "unit", "range"}, d
        rest = str({k: v for k, v in d.items() if k not in ("value", "by")})
        assert "140" not in rest and "7.9" not in rest and "1400" not in rest, d
    # validation is the same as for a new report
    assert asha.post(f"/api/v2/patient/values/{g['id']}/correct", {**fix, "value_text": ""}).json()["message"].startswith("Type the value, or mark it unreadable")
    assert asha.post(f"/api/v2/patient/values/{g['id']}/correct", {**fix, "ref_low": 200}).status_code == 409
    assert asha.post(f"/api/v2/patient/values/{g['id']}/correct", fix).json()["message"].startswith("Nothing was changed")


def test_patient_removes_a_report_saved_by_mistake(login, owner):
    asha = login("asha")
    rid = asha.post(f"/api/v2/patient/{P['asha']}/reports", ocr_report()).json()["id"]
    before = asha.get(f"/api/v2/patient/{P['asha']}/home").json()["reports"]
    assert asha.post(f"/api/v2/patient/reports/{rid}/delete").json() == {"ok": True, "values": 3}
    assert asha.get(f"/api/v2/patient/{P['asha']}/home").json()["reports"] == before - 1
    assert owner.execute("SELECT count(*) FROM mb.report_values WHERE report_id = %s", (rid,)).fetchone()[0] == 0
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'report.deleted' AND entity_id = %s AND actor_user_id = %s", (rid, U["asha"])).fetchone()[0] == 1
    assert asha.post(f"/api/v2/patient/reports/{rid}/delete").status_code == 404


def test_family_needs_manage_records_and_strangers_staff_and_other_orgs_get_nothing(login, owner):
    asha = login("asha")
    rid = asha.post(f"/api/v2/patient/{P['asha']}/reports", ocr_report()).json()["id"]
    vid = saved(asha, rid)["TSH"]["id"]
    fix = {"name": "TSH", "value_text": "2.4", "unit": "mIU/L", "ref_low": 0.4, "ref_high": 4.0}
    meena = login("meena")  # view_reports only
    assert meena.post(f"/api/v2/patient/values/{vid}/correct", fix).status_code == 403
    assert meena.post(f"/api/v2/patient/reports/{rid}/delete").status_code == 403
    stranger = login("stranger")
    for path, body in ((f"/api/v2/patient/values/{vid}/correct", fix), (f"/api/v2/patient/reports/{rid}/delete", None)):
        r = stranger.post(path, body)
        assert r.status_code == 404 and "TSH" not in r.text, path
    ravi = login("ravi")  # another patient
    assert ravi.post(f"/api/v2/patient/values/{vid}/correct", fix).status_code == 404
    # clinic staff and doctors (another organisation) have no patient workspace at all
    farah = login("farah", T["clinic"], mfa=True)
    assert farah.post(f"/api/v2/patient/values/{vid}/correct", fix).status_code == 403
    kiran = login("kiran", T["solo"], mfa=True)
    assert kiran.post(f"/api/v2/patient/reports/{rid}/delete", tenant=T["platform"]).status_code in (403, 404)
    assert owner.execute("SELECT value_text FROM mb.report_values WHERE id = %s", (vid,)).fetchone()[0] == "2.1"
    denied = owner.execute("SELECT count(*) FROM mb.audit_log WHERE action IN ('report.value.correct', 'report.delete') AND outcome = 'denied'").fetchone()[0]
    assert denied >= 4
    # with manage_records the family member can correct
    assert asha.post(f"/api/v2/patient/family/{LINK_MEENA_ASHA}/scopes", {"scopes": ["view_summary", "view_reports", "manage_records"]}).status_code == 200
    r = meena.post(f"/api/v2/patient/values/{vid}/correct", fix)
    assert r.status_code == 200, r.text
    assert owner.execute("SELECT details->>'by' FROM mb.audit_log WHERE action = 'report.value.corrected' AND entity_id = %s", (rid,)).fetchone()[0] == "family"


def test_a_new_account_and_a_new_patient_start_with_no_reports(login, owner):
    # a brand-new sign-up: a patient membership, no health profile, nothing preloaded
    new = login(f"new.person.{uuid.uuid4().hex[:6]}@example.test")
    assert new.get("/api/v2/patient/profiles").json()["items"] == []
    uid = owner.execute("SELECT id::text FROM mb.users WHERE email = %s", (new.email,)).fetchone()[0]
    assert owner.execute("SELECT count(*) FROM mb.reports r JOIN mb.patients p ON p.id = r.patient_id WHERE p.owner_user_id = %s", (uid,)).fetchone()[0] == 0
    # a new health profile for that person (as a profile is created) has empty records
    pid = str(uuid.uuid4())
    name = fieldcrypt.seal(settings.get_saas_settings(), "patients.display_name_enc", pid, "New person (synthetic)")
    owner.execute(
        "INSERT INTO mb.patients (id, tenant_id, owner_user_id, display_name_enc, dob, sex, language, is_synthetic) VALUES (%s, %s, %s, %s, '1990-01-01', 'female', 'en', true)",
        (pid, T["platform"], uid, name),
    )
    assert [p["id"] for p in new.get("/api/v2/patient/profiles").json()["items"]] == [pid]
    rec = new.get(f"/api/v2/patient/{pid}/records").json()
    assert rec["reports"] == [] and rec["medicines"] == []
    assert new.get(f"/api/v2/patient/{pid}/home").json()["reports"] == 0
    assert owner.execute("SELECT count(*) FROM mb.report_values WHERE patient_id = %s", (pid,)).fetchone()[0] == 0
    # seeded patients other than Asha have no values either
    for who in ("ravi", "meena"):
        assert owner.execute("SELECT count(*) FROM mb.report_values WHERE patient_id = %s", (P[who],)).fetchone()[0] == 0


def test_preloaded_values_are_only_on_the_synthetic_review_patient_and_labelled_as_sample_data(login, owner):
    rows = owner.execute(
        "SELECT DISTINCT v.patient_id::text, p.is_synthetic, r.source FROM mb.report_values v JOIN mb.patients p ON p.id = v.patient_id JOIN mb.reports r ON r.id = v.report_id"
    ).fetchall()
    assert rows == [(P["asha"], True, "demo")]
    names = [n for (n,) in owner.execute("SELECT name FROM mb.report_values").fetchall()]
    assert names and all(n.endswith("(synthetic)") for n in names)
    seeded = next(r for r in login("asha").get(f"/api/v2/patient/{P['asha']}/records").json()["reports"] if r["source"] == "demo")
    assert seeded["label"] == "sample_data"
