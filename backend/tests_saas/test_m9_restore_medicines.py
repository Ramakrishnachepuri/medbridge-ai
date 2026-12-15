"""M9 restore WP-M (feature rows 19-22): the full medicine list (strength, instructions as written, times,
dates, notes; add, edit, delete), medicine information through this server (name only, saved copy when the
services are down, no dose sentences), and in-app medicine reminders in the reminders table. Who may do
what is decided in the database (0021): owner or guardian; a family member with view_medicines reads,
manage_medicines writes, receive_notifications gets reminders. Every action is audited. Runs on a
superuser and on the non-superuser owner (CI job saas-backend-nonsuperuser). Synthetic data only."""

from __future__ import annotations

from .conftest import P, as_user

LINK_MEENA_ASHA = "31000000-0000-0000-0000-000000000001"
MED = {
    "name": "Metformin (synthetic)",
    "strength": "500 mg",
    "instructions": "1-0-1 after food",
    "times": ["08:00", "20:00"],
    "start_on": "2026-12-01",
    "end_on": "",
    "notes": "From the strip",
}


def _audit(owner, action: str) -> int:
    return owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = %s", (action,)).fetchone()[0]


def test_owner_adds_edits_lists_and_deletes_a_medicine_with_every_v1_field(login, owner):
    asha = login("asha")
    r = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", MED)
    assert r.status_code == 200, r.text
    mid = r.json()["id"]
    row = owner.execute(
        "SELECT name_as_written, strength, schedule_text, times_local::text, start_on::text, end_on, notes, source, provenance::text FROM mb.patient_medications WHERE id = %s",
        (mid,),
    ).fetchone()
    assert row == ("Metformin (synthetic)", "500 mg", "1-0-1 after food", "{08:00:00,20:00:00}", "2026-12-01", None, "From the strip", "self", "human")
    lst = asha.get(f"/api/v2/patient/{P['asha']}/medicines").json()
    mine = next(i for i in lst["items"] if i["id"] == mid)
    assert mine["times"] == ["08:00", "20:00"] and mine["strength"] == "500 mg" and mine["can_edit"] and lst["can_edit"] and lst["can_remind"]
    # edit (times sorted and de-duplicated, as typed otherwise)
    r = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", {**MED, "id": mid, "strength": "1000 mg", "times": ["21:00", "07:30", "07:30"], "end_on": "2027-01-31"})
    assert r.status_code == 200, r.text
    mine = next(i for i in asha.get(f"/api/v2/patient/{P['asha']}/medicines").json()["items"] if i["id"] == mid)
    assert mine["strength"] == "1000 mg" and mine["times"] == ["07:30", "21:00"] and mine["end_on"] == "2027-01-31"
    # prescription photo rows are marked as read on the device
    r2 = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", {"name": "Atorvastatin (synthetic)", "strength": "10 mg", "origin": "prescription_photo"})
    assert owner.execute("SELECT provenance::text FROM mb.patient_medications WHERE id = %s", (r2.json()["id"],)).fetchone()[0] == "device_ocr"
    # delete
    d = asha.c.delete(f"/api/v2/patient/medicines/{mid}", headers=asha.h())
    assert d.status_code == 200 and d.json()["ok"]
    assert owner.execute("SELECT count(*) FROM mb.patient_medications WHERE id = %s", (mid,)).fetchone()[0] == 0
    assert _audit(owner, "medicine.add") == 2 and _audit(owner, "medicine.update") == 1 and _audit(owner, "medicine.delete") == 1 and _audit(owner, "medicines.read") >= 2


def test_validation_messages_are_plain_and_nothing_is_saved(login, owner):
    asha = login("asha")
    n0 = owner.execute("SELECT count(*) FROM mb.patient_medications").fetchone()[0]
    for body, words in (
        ({**MED, "name": "x"}, "medicine name"),
        ({**MED, "times": ["8 am"]}, "08:00"),
        ({**MED, "start_on": "2026-12-10", "end_on": "2026-12-01"}, "end date must be after"),
        ({**MED, "start_on": "2026-02-30"}, "real dates"),
        ({**MED, "origin": "ai"}, "Unknown way"),
    ):
        r = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", body)
        assert r.status_code == 409 and words in r.json()["message"], (body, r.text)
    assert owner.execute("SELECT count(*) FROM mb.patient_medications").fetchone()[0] == n0
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'medicine.save' AND outcome = 'denied'").fetchone()[0] == 5


def test_strangers_other_patients_and_staff_see_nothing(login, owner):
    asha = login("asha")
    mid = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", MED).json()["id"]
    stranger = login("stranger")
    assert stranger.get(f"/api/v2/patient/{P['asha']}/medicines").status_code == 404
    assert stranger.post(f"/api/v2/patient/{P['asha']}/medicines/save", MED).status_code == 404
    assert stranger.c.delete(f"/api/v2/patient/medicines/{mid}", headers=stranger.h()).status_code == 404
    assert stranger.post(f"/api/v2/patient/medicines/{mid}/reminder", {"on": True}).status_code == 404
    ravi = login("ravi")  # another patient: Asha's medicine does not exist for him
    assert ravi.c.delete(f"/api/v2/patient/medicines/{mid}", headers=ravi.h()).status_code == 404
    # a doctor or platform admin has no patient workspace
    assert login("padmin1", mfa=True).get(f"/api/v2/patient/{P['asha']}/medicines").status_code == 403


def test_family_needs_view_and_manage_medicines(login, owner):
    asha, meena = login("asha"), login("meena")
    assert meena.get(f"/api/v2/patient/{P['asha']}/medicines").status_code == 403  # not shared yet
    asha.post(f"/api/v2/patient/family/{LINK_MEENA_ASHA}/scopes", {"scopes": ["view_summary", "view_medicines"]})
    lst = meena.get(f"/api/v2/patient/{P['asha']}/medicines").json()
    assert lst["relation"] == "family" and not lst["can_edit"] and not lst["can_remind"] and lst["items"]
    assert meena.post(f"/api/v2/patient/{P['asha']}/medicines/save", MED).status_code == 403
    asha.post(f"/api/v2/patient/family/{LINK_MEENA_ASHA}/scopes", {"scopes": ["view_summary", "view_medicines", "manage_medicines", "receive_notifications"]})
    r = meena.post(f"/api/v2/patient/{P['asha']}/medicines/save", MED)
    assert r.status_code == 200
    assert owner.execute("SELECT details->>'by' FROM mb.audit_log WHERE action = 'medicine.add' ORDER BY id DESC LIMIT 1").fetchone()[0] == "family"
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'family.medicines.read'").fetchone()[0] >= 1
    on = meena.post(f"/api/v2/patient/medicines/{r.json()['id']}/reminder", {"on": True, "timezone": "Europe/London"})
    assert on.status_code == 200 and on.json()["on"]
    assert owner.execute("SELECT recipient_user_id::text, timezone, channel::text FROM mb.reminders WHERE medication_id = %s", (r.json()["id"],)).fetchone()[1:] == (
        "Europe/London",
        "in_app",
    )


def test_in_app_reminders_fire_once_move_on_and_never_name_the_medicine(login, owner):
    asha = login("asha")
    mid = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", MED).json()["id"]
    assert asha.post(f"/api/v2/patient/medicines/{mid}/reminder", {"on": True, "timezone": "Asia/Kolkata"}).status_code == 200
    assert next(i for i in asha.get(f"/api/v2/patient/{P['asha']}/medicines").json()["items"] if i["id"] == mid)["reminder_on"]
    nxt = owner.execute("SELECT next_fire_at FROM mb.reminders WHERE medication_id = %s", (mid,)).fetchone()[0]
    # make it due twice over (missed reminders collapse into one notice)
    owner.execute("UPDATE mb.reminders SET next_fire_at = now() - interval '3 days' WHERE medication_id = %s", (mid,))
    notes = asha.get("/api/v2/me/notifications").json()["items"]
    rem = [n for n in notes if n["template"] == "medicine_reminder"]
    assert len(rem) == 1 and "Metformin" not in rem[0]["body"] and "Metformin" not in rem[0]["subject"]
    after = owner.execute("SELECT next_fire_at > now(), active FROM mb.reminders WHERE medication_id = %s", (mid,)).fetchone()
    assert after == (True, True) and nxt is not None
    assert len([n for n in asha.get("/api/v2/me/notifications").json()["items"] if n["template"] == "medicine_reminder"]) == 1  # nothing new until the next time
    assert _audit(owner, "reminder.on") == 1 and _audit(owner, "reminder.fired") == 1
    # off, and a medicine without times cannot have one
    assert asha.post(f"/api/v2/patient/medicines/{mid}/reminder", {"on": False}).json()["on"] is False
    no_times = asha.post(f"/api/v2/patient/{P['asha']}/medicines/save", {"name": "Vitamin D3 (synthetic)"}).json()["id"]
    r = asha.post(f"/api/v2/patient/medicines/{no_times}/reminder", {"on": True})
    assert r.status_code == 409 and "times" in r.json()["message"]
    assert asha.post(f"/api/v2/patient/medicines/{mid}/reminder", {"on": True, "timezone": "Mars/Base"}).status_code == 409
    # deleting the medicine removes its reminders
    asha.c.delete(f"/api/v2/patient/medicines/{mid}", headers=asha.h())
    assert owner.execute("SELECT count(*) FROM mb.reminders WHERE medication_id = %s", (mid,)).fetchone()[0] == 0


def test_rem_next_respects_time_zone_and_dates(owner):
    as_user(owner, "10000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-000000000001")
    q = "SELECT mb.rem_next(%s::time[], %s, %s::date, %s::date, %s::timestamptz)"
    # 07:00 UTC = 12:30 IST: the next 20:00 IST is 14:30 UTC the same day
    assert owner.execute(q, ("{08:00,20:00}", "Asia/Kolkata", None, None, "2026-12-14 07:00+00")).fetchone()[0].isoformat() == "2026-12-14T14:30:00+00:00"
    # not before the start date, and nothing after the end date
    assert owner.execute(q, ("{08:00}", "Asia/Kolkata", "2026-12-20", None, "2026-12-14 07:00+00")).fetchone()[0].isoformat() == "2026-12-20T02:30:00+00:00"
    assert owner.execute(q, ("{08:00}", "Asia/Kolkata", None, "2026-12-13", "2026-12-14 07:00+00")).fetchone()[0] is None
    owner.execute("RESET ROLE")


def test_medicine_info_sends_only_a_name_and_says_where_it_came_from(login, owner):
    asha = login("asha")
    r = asha.get("/api/v2/medicine-info", params={"name": "metformin"})
    assert r.status_code == 200, r.text
    v = r.json()
    assert v["found"] and v["origin"] == "cache" and v["sections"]["uses"] and v["sources"]
    from medbridge.medicines.assistant import terms  # noqa: F401  (same module the v1 app uses)

    text = " ".join(s["text"] for k in ("uses", "side_effects", "warnings") for s in v["sections"].get(k, []))
    assert " mg" not in text  # dose sentences are hidden
    for bad in ("Asha 9876543210", "metformin 500", "x", "a@b.c"):
        assert asha.get("/api/v2/medicine-info", params={"name": bad}).status_code == 422
    missing = asha.get("/api/v2/medicine-info", params={"name": "notamedicine"}).json()
    assert missing["found"] is False
    det = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'medicine_info.lookup' ORDER BY id").fetchall()
    assert len(det) == 2 and all("metformin" not in str(d[0]) for d in det)
    assert login("stranger").get("/api/v2/medicine-info", params={"name": "metformin"}).status_code == 200  # any signed-in patient
