"""UAT fix batch track B (owner feedback 2026-12-19 items 3 and 5). Synthetic data only.

* Weekly hours and open times are one step (migration 0048): saving a session and opening its times;
  editing a session takes away its open times that no longer fit and never touches a booked one; removing
  a session takes its open times away and keeps booked visits; two presses at once never open a time twice;
  permissions as for the other schedule actions.
* After a booking the directory's next free time moves on (pt_directory reads the slots live).
* The staff emergency line comes from the configured service country, never from a language.
"""

from __future__ import annotations

import uuid

from .conftest import P, T
from .test_m9_booking_no_duplicates import together

FARAH_C1 = "40000000-0000-0000-0000-0000000000c1"
CLINIC_C1 = "11000000-0000-0000-0000-0000000000c1"
BASE = {"doctor_id": FARAH_C1, "clinic_id": CLINIC_C1, "weekday": 2, "start_local": "10:00", "end_local": "11:00", "slot_minutes": 20, "modes": ["video"], "fee_paise": 50000}


def _ids(owner, sid, status="open"):
    return {r[0] for r in owner.execute("SELECT id::text FROM mb.slots WHERE schedule_id = %s AND status = %s AND starts_at > now()", (sid, status)).fetchall()}


def _times(owner, sid):
    return sorted({str(r[0]) for r in owner.execute("SELECT (starts_at AT TIME ZONE 'Asia/Kolkata')::time FROM mb.slots WHERE schedule_id = %s AND status = 'open'", (sid,))})


def test_saving_hours_and_opening_times_is_one_step_with_a_summary(login, owner):
    fd = login("frontdesk", T["clinic"], mfa=True)
    sid = fd.post("/api/v2/admin/schedules", BASE).json()["id"]
    r = fd.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 2})
    assert r.status_code == 200, r.text
    got = r.json()
    assert got["created"] >= 4 and got["removed"] == 0 and got["open"] == len(_ids(owner, sid)) and got["skipped_doctors"] == []
    assert got["first_open"] and got["last_open"] and got["first_open"] <= got["last_open"]
    # pressed again: nothing new, nothing removed (idempotent)
    again = fd.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 2}).json()
    assert again["created"] == 0 and again["removed"] == 0 and again["open"] == got["open"]
    assert set(_times(owner, sid)) <= {"10:00:00", "10:20:00", "10:40:00"}
    # weeks outside 1..8 refused by the API model
    assert fd.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 9}).status_code == 422


def test_editing_hours_moves_open_times_and_never_touches_a_booked_one(login, owner):
    fd = login("frontdesk", T["clinic"], mfa=True)
    sid = fd.post("/api/v2/admin/schedules", BASE).json()["id"]
    fd.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 2})
    first = owner.execute("SELECT id::text FROM mb.slots WHERE schedule_id = %s AND status = 'open' ORDER BY starts_at LIMIT 1", (sid,)).fetchone()[0]
    asha = login("asha")
    b = asha.post(f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": first, "consent": True, "language": "en"}, headers={"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]})
    assert b.status_code == 201, b.text
    # the session moves to 14:00-15:00 with 30-minute visits
    assert fd.c.put(f"/api/v2/admin/schedules/{sid}", json={**BASE, "start_local": "14:00", "end_local": "15:00", "slot_minutes": 30}, headers=fd.h()).status_code == 200
    r = fd.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 2}).json()
    assert r["removed"] >= 3 and r["created"] >= 2
    assert set(_times(owner, sid)) <= {"14:00:00", "14:30:00"}
    st = owner.execute("SELECT s.status::text, a.status::text FROM mb.slots s JOIN mb.appointments a ON a.slot_id = s.id WHERE s.id = %s", (first,)).fetchone()
    assert st == ("booked", "confirmed")  # Asha's visit stays as it was


def test_removing_a_session_takes_its_open_times_and_keeps_booked_visits(login, owner):
    fd = login("frontdesk", T["clinic"], mfa=True)
    sid = fd.post("/api/v2/admin/schedules", BASE).json()["id"]
    fd.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 2})
    first = sorted(_ids(owner, sid))[0]
    asha = login("asha")
    assert (
        asha.post(
            f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": first, "consent": True, "language": "en"}, headers={"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]}
        ).status_code
        == 201
    )
    open_before = len(_ids(owner, sid))
    r = fd.post(f"/api/v2/admin/schedules/{sid}/remove")
    assert r.status_code == 200, r.text
    assert r.json()["removed"] == open_before and r.json()["kept_booked"] == 1
    assert _ids(owner, sid) == set()
    assert owner.execute("SELECT active FROM mb.schedules WHERE id = %s", (sid,)).fetchone()[0] is False
    assert owner.execute("SELECT count(*) FROM mb.slots WHERE id = %s AND status = 'booked'", (first,)).fetchone()[0] == 1
    # opening times for a removed session opens nothing
    assert fd.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 2}).json()["created"] == 0
    acts = {r[0] for r in owner.execute("SELECT action FROM mb.audit_log WHERE entity_id = %s", (sid,))}
    assert {"schedule.open_times", "schedule.remove"} <= acts


def test_two_presses_at_once_open_each_time_once(login, owner, db_url):
    fd = login("frontdesk", T["clinic"], mfa=True)
    fd2 = login("clinicadmin", T["clinic"], mfa=True)
    sid = fd.post("/api/v2/admin/schedules", BASE).json()["id"]
    a, b = together(lambda: fd.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 2}), lambda: fd2.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 2}))
    assert a.status_code == 200 and b.status_code == 200
    made = a.json()["created"] + b.json()["created"]
    assert made == len(_ids(owner, sid))
    dup = owner.execute("SELECT count(*) FROM (SELECT starts_at FROM mb.slots WHERE doctor_id = %s GROUP BY starts_at HAVING count(*) > 1) x", (FARAH_C1,)).fetchone()[0]
    assert dup == 0


def test_permissions_and_tenants(login, owner):
    fd = login("frontdesk", T["clinic"], mfa=True)
    sid = fd.post("/api/v2/admin/schedules", BASE).json()["id"]
    bill = login("billing.admin@example.test", T["clinic"], mfa=True)
    assert bill.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 1}).status_code == 403
    assert bill.post(f"/api/v2/admin/schedules/{sid}/remove").status_code == 403
    other = login("orgadmin", T["orgclinic"], mfa=True)
    assert other.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 1}).status_code == 404
    assert other.post(f"/api/v2/admin/schedules/{sid}/remove").status_code == 404
    assert owner.execute("SELECT active FROM mb.schedules WHERE id = %s", (sid,)).fetchone()[0] is True


def test_directory_next_time_moves_on_after_a_booking(login, client):
    d = client.get("/api/v2/directory/doctors").json()["items"]
    kiran = next(x for x in d if x["display_name"].startswith("Dr Kiran"))
    first = client.get(f"/api/v2/directory/doctors/{kiran['id']}/slots").json()["items"][0]
    assert kiran["next_slot"] is not None
    asha = login("asha")
    assert (
        asha.post(
            f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": first["id"], "consent": True, "language": "en"}, headers={"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]}
        ).status_code
        == 201
    )
    after = next(x for x in client.get("/api/v2/directory/doctors").json()["items"] if x["id"] == kiran["id"])
    assert kiran["next_slot"] == first["starts_at"] and after["next_slot"] != first["starts_at"]
    assert first["id"] not in {s["id"] for s in client.get(f"/api/v2/directory/doctors/{kiran['id']}/slots").json()["items"]}


def test_staff_emergency_line_is_the_service_country(client, monkeypatch):
    r = client.get("/api/v2/emergency/service", headers={"Accept-Language": "en-GB"})
    assert r.status_code == 200
    assert r.json() == {"country": "IN", "numbers": ["112", "108", "14416"], "source": "service"}
    monkeypatch.setenv("SAAS_SERVICE_COUNTRY", "us")
    assert client.get("/api/v2/emergency/service").json()["numbers"] == ["911", "988"]
    monkeypatch.setenv("SAAS_SERVICE_COUNTRY", "ZZ")  # not in the table: India, never no number
    assert client.get("/api/v2/emergency/service").json()["country"] == "IN"
