"""Reschedule a visit (Message a Doctor milestone, migration 0062; POST /api/v2/patient/appointments/{aid}/reschedule,
not behind the messaging flag: it is booking). Same doctor, a new open time; cancel and book in one transaction
(pt_rebook); the key replays; rules for status, time, doctor, person and family scope; audited. Synthetic data only."""

from __future__ import annotations

import pytest

from .conftest import P, T
from .mad_helpers import KIRAN, audit_rows, doctor, enable, flag_on, key, open_thread  # noqa: F401 - flag_on is a fixture

LIVE = "status NOT IN ('cancelled_by_patient','cancelled_by_clinic','refunded')"


def _slots(owner, doctor_id: str, n: int) -> list[str]:
    rows = owner.execute(
        "SELECT id::text FROM mb.slots WHERE doctor_id = %s AND status = 'open' AND starts_at > now() + interval '1 hour' ORDER BY starts_at LIMIT %s", (doctor_id, n)
    ).fetchall()
    assert len(rows) == n
    return [r[0] for r in rows]


def _book(s, slot: str, pid: str = P["asha"]):
    r = s.post(f"/api/v2/patient/{pid}/appointments", {"slot_id": slot, "consent": True, "language": "en"}, headers=key())
    assert r.status_code == 201, r.text
    return r.json()


def _move(s, aid: str, slot: str, headers: dict | None = None):
    return s.post(f"/api/v2/patient/appointments/{aid}/reschedule", {"slot_id": slot, "consent": True, "language": "en"}, headers=headers or key())


def test_reschedule_moves_a_confirmed_visit_to_a_new_time_of_the_same_doctor(login, owner):
    asha = login("asha")
    old, new, other = _slots(owner, KIRAN, 3)
    a = _book(asha, old)
    h = key()
    r = _move(asha, a["id"], new, h)
    assert r.status_code == 200, r.text
    n = r.json()
    assert n["rescheduled_from"] == a["id"] and n["doctor_id"] == KIRAN and n["status"] == "confirmed" and n["rebooked_from"] == a["id"]
    assert owner.execute("SELECT status::text FROM mb.appointments WHERE id = %s", (a["id"],)).fetchone()[0] == "cancelled_by_patient"
    assert owner.execute("SELECT status::text FROM mb.slots WHERE id = %s", (old,)).fetchone()[0] == "open"  # the old time is free again
    assert owner.execute(f"SELECT count(*) FROM mb.appointments WHERE slot_id = %s AND {LIVE}", (new,)).fetchone()[0] == 1
    again = _move(asha, a["id"], new, h)  # a lost reply sent again with its key: the same new visit
    assert again.status_code == 200 and again.json()["id"] == n["id"] and again.json()["replayed"] is True
    assert _move(asha, a["id"], other, h).status_code == 409  # the key belongs to the first move
    rows = audit_rows(owner, "appointment.reschedule", n["id"])
    assert [r["outcome"] for r in rows] == ["success", "success"] and rows[0]["tenant_id"] == T["solo"]
    # the new visit appears in the person's list with the old one cancelled
    items = {i["id"]: i["status"] for i in asha.get(f"/api/v2/patient/{P['asha']}/appointments").json()["items"]}
    assert items[n["id"]] == "confirmed" and items[a["id"]] == "cancelled_by_patient"


def test_reschedule_refuses_another_doctor_the_same_time_and_a_cancelled_visit(login, owner):
    asha = login("asha")
    old, new = _slots(owner, KIRAN, 2)
    a = _book(asha, old)
    farah = _slots(owner, "40000000-0000-0000-0000-0000000000c1", 1)[0]  # the seed has open times for Dr Farah (c1)
    r = _move(asha, a["id"], farah)
    assert r.status_code == 409 and "same doctor" in r.json()["message"]
    r = _move(asha, a["id"], old)
    assert r.status_code == 409 and "different time" in r.json()["message"]
    assert asha.post(f"/api/v2/patient/appointments/{a['id']}/cancel").status_code == 200
    r = _move(asha, a["id"], new)
    assert r.status_code == 409 and "confirmed future visit" in r.json()["message"]
    assert owner.execute(f"SELECT count(*) FROM mb.appointments WHERE slot_id = %s AND {LIVE}", (new,)).fetchone()[0] == 0
    assert _move(asha, a["id"], "not-a-uuid").status_code in (404, 422)


def test_reschedule_needs_the_booking_scope_and_hides_other_peoples_visits(login, owner):
    asha = login("asha")
    old, new, new2 = _slots(owner, KIRAN, 3)
    a = _book(asha, old)
    assert _move(login("ravi"), a["id"], new).status_code == 404
    assert _move(login("stranger"), a["id"], new).status_code == 404
    r = _move(login("meena"), a["id"], new)  # seeded family link has book_appointments
    assert r.status_code == 200, r.text
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb.family_links SET scopes = '{view_summary}' WHERE id = '31000000-0000-0000-0000-000000000001'")
    r = _move(login("meena"), r.json()["id"], new2)
    assert r.status_code == 403
    assert audit_rows(owner, "appointment.reschedule")[-1]["outcome"] == "denied"


def test_reschedule_needs_an_idempotency_key(login, owner):
    asha = login("asha")
    old, new = _slots(owner, KIRAN, 2)
    a = _book(asha, old)
    r = asha.post(f"/api/v2/patient/appointments/{a['id']}/reschedule", {"slot_id": new, "consent": True})
    assert r.status_code == 400 and r.json()["error"] == "idempotency_key_required"


@pytest.mark.usefixtures("flag_on")
def test_book_and_reschedule_from_a_conversation(login, owner):
    """The conversation lists the person's upcoming visits with this doctor; booking and moving use the booking routes."""
    enable(doctor(login, "kiran"))
    asha = login("asha")
    t = open_thread(asha).json()
    assert asha.get(f"/api/v2/threads/{t['id']}").json()["visits"] == []
    old, new = _slots(owner, KIRAN, 2)
    a = _book(asha, old)
    v = asha.get(f"/api/v2/threads/{t['id']}").json()["visits"]
    assert [x["id"] for x in v] == [a["id"]] and v[0]["can_rebook"] is True
    n = _move(asha, a["id"], new).json()
    assert [x["id"] for x in asha.get(f"/api/v2/threads/{t['id']}").json()["visits"]] == [n["id"]]
