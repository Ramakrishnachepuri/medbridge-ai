"""M9 booking duplicates RCA: no path can create two live appointments for one time.

Where the guarantee lives:
  * DB: slots UNIQUE (doctor_id, starts_at) (0001) makes a slot the doctor's time, and the partial unique
    index appointments_one_live_per_slot ON appointments (slot_id) WHERE status is not cancelled/refunded
    (0014) allows one live appointment per slot: so one per doctor + time, and therefore one per
    patient + doctor + time. UNIQUE (tenant_id, idempotency_key) (0001) makes a booking key single-use.
  * pt_book_core (0014) locks the slot (FOR UPDATE), books it only while it is open, and replays a booking
    whose key it already holds for the same patient, slot and user (a different booking on that key: 409).
  * 0022: requests carrying the same key are handled one at a time (advisory lock on tenant + key), so a
    simultaneous second request replays the first booking instead of hearing "just taken"; a rebook sent
    again with its key returns the new visit.
These tests prove it at the DB layer (raw inserts from parallel connections, bypassing the function)
and at the API layer (lost reply, refresh, double press, and simultaneous requests). Superuser and the
non-superuser owner (CI job saas-backend-nonsuperuser)."""

from __future__ import annotations

import threading
import uuid
from datetime import datetime

import psycopg
import pytest

from .conftest import P, T, U, is_superuser

KIRAN_D1 = "40000000-0000-0000-0000-0000000000d1"
LIVE = "status NOT IN ('cancelled_by_patient','cancelled_by_clinic','refunded')"


def key() -> dict:
    return {"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]}


def book(s, pid, slot, headers=None, **extra):
    body = {"slot_id": slot, "consent": True, "language": "en", **extra}
    return s.post(f"/api/v2/patient/{pid}/appointments", body, headers=headers or key())


def open_kiran_slots(owner, n: int) -> list[str]:
    rows = owner.execute(
        "SELECT id::text FROM mb.slots WHERE doctor_id = %s AND status = 'open' AND starts_at > now() + interval '1 hour' ORDER BY starts_at LIMIT %s",
        (KIRAN_D1, n),
    ).fetchall()
    assert len(rows) == n
    return [r[0] for r in rows]


def live_for_slot(owner, slot: str) -> int:
    return owner.execute(f"SELECT count(*) FROM mb.appointments WHERE slot_id = %s AND {LIVE}", (slot,)).fetchone()[0]


def together(*calls):
    """Run the calls at the same moment (a barrier), return their results in order."""
    barrier = threading.Barrier(len(calls))
    out: list = [None] * len(calls)

    def run(i, f):
        barrier.wait()
        out[i] = f()

    ts = [threading.Thread(target=run, args=(i, f)) for i, f in enumerate(calls)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    return out


# ---------------------------------------------------------------- DB layer
def test_the_constraints_that_forbid_a_second_live_visit_exist(owner):
    idx = owner.execute("SELECT indexdef FROM pg_indexes WHERE schemaname = 'mb' AND indexname = 'appointments_one_live_per_slot'").fetchone()[0]
    assert idx.startswith("CREATE UNIQUE INDEX") and "(slot_id)" in idx
    for s in ("cancelled_by_patient", "cancelled_by_clinic", "refunded"):
        assert s in idx
    cons = {
        r[0]
        for r in owner.execute(
            "SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace"
            " WHERE n.nspname = 'mb' AND t.relname IN ('slots','appointments') AND c.contype = 'u'"
        ).fetchall()
    }
    assert "UNIQUE (doctor_id, starts_at)" in cons
    assert "UNIQUE (tenant_id, idempotency_key)" in cons


def _raw_conn(db_url):
    opts = {} if is_superuser(db_url) else {"options": "-c role=mb_definer"}  # as the owner fixture (0010)
    c = psycopg.connect(db_url, **opts)
    c.execute("SET search_path = mb, public")
    return c


def _insert(c, slot: str, patient: str, user: str, k: str):
    c.execute(
        "INSERT INTO appointments (tenant_id, patient_id, doctor_id, slot_id, booked_by_user_id, kind, mode, status, idempotency_key)"
        " SELECT s.tenant_id, %s, s.doctor_id, s.id, %s, 'first', s.mode, 'pending_payment', %s FROM slots s WHERE s.id = %s",
        (patient, user, k, slot),
    )


@pytest.mark.parametrize("who", ["same_patient_other_key", "other_patient"])
def test_db_two_parallel_connections_inserting_one_slot_exactly_one_commits(db_url, owner, who):
    """Raw INSERTs from two connections at once, bypassing pt_book (no slot lock, no status check): the
    unique index alone lets one commit and refuses the other (it waits for the first, then fails)."""
    slot = open_kiran_slots(owner, 1)[0]
    second = (P["asha"], U["asha"]) if who == "same_patient_other_key" else (P["ravi"], U["ravi"])
    a, b = _raw_conn(db_url), _raw_conn(db_url)
    try:

        def go(c, patient, user):
            try:
                _insert(c, slot, patient, user, "db-" + uuid.uuid4().hex[:16])
                c.commit()
                return "ok"
            except psycopg.errors.UniqueViolation as e:
                c.rollback()
                return e.diag.constraint_name

        res = together(lambda: go(a, P["asha"], U["asha"]), lambda: go(b, *second))
    finally:
        a.close()
        b.close()
    assert sorted(res) == ["appointments_one_live_per_slot", "ok"]
    assert live_for_slot(owner, slot) == 1


def test_db_a_cancelled_visit_frees_its_time_but_a_live_one_never_doubles(db_url, owner):
    slot = open_kiran_slots(owner, 1)[0]
    c = _raw_conn(db_url)
    try:
        _insert(c, slot, P["asha"], U["asha"], "db-" + uuid.uuid4().hex[:16])
        c.commit()
        with pytest.raises(psycopg.errors.UniqueViolation):
            _insert(c, slot, P["asha"], U["asha"], "db-" + uuid.uuid4().hex[:16])
        c.rollback()
        c.execute("UPDATE appointments SET status = 'cancelled_by_patient' WHERE slot_id = %s", (slot,))
        _insert(c, slot, P["ravi"], U["ravi"], "db-" + uuid.uuid4().hex[:16])  # rebooking a freed time is allowed
        c.commit()
        with pytest.raises(psycopg.errors.UniqueViolation):
            _insert(c, slot, P["asha"], U["asha"], "db-" + uuid.uuid4().hex[:16])
        c.rollback()
        with pytest.raises(psycopg.errors.UniqueViolation):  # a key is single-use in a tenant
            k = owner.execute("SELECT idempotency_key FROM mb.appointments WHERE slot_id = %s AND " + LIVE, (slot,)).fetchone()[0]
            other = open_kiran_slots(owner, 1)[0]
            _insert(c, other, P["ravi"], U["ravi"], k)
        c.rollback()
    finally:
        c.close()
    assert live_for_slot(owner, slot) == 1


# ---------------------------------------------------------------- API layer
def test_api_lost_reply_retried_with_the_same_key_returns_the_original_booking(login, owner):
    asha = login("asha")
    slot = open_kiran_slots(owner, 1)[0]
    h = key()
    first = book(asha, P["asha"], slot, headers=h)  # reached the server; the browser never got this reply
    assert first.status_code == 201, first.text
    again = book(asha, P["asha"], slot, headers=h)
    assert again.status_code == 201 and again.json()["id"] == first.json()["id"] and again.json()["replayed"] is True
    assert live_for_slot(owner, slot) == 1
    # the same key for a different booking (another time) is refused, and books nothing
    other = open_kiran_slots(owner, 1)[0]
    r = book(asha, P["asha"], other, headers=h)
    assert r.status_code == 409 and "different booking" in r.json()["message"]
    assert live_for_slot(owner, other) == 0
    # ... and so is the same key used by another person
    r = book(login("ravi"), P["ravi"], slot, headers=h)
    assert r.status_code == 409 and "different booking" in r.json()["message"]
    assert live_for_slot(owner, slot) == 1


def test_api_refresh_mid_booking_then_booking_again_with_a_new_key_is_refused(login, owner):
    """A page refresh loses the form (and its key): the new form sends a NEW key for the same time. The
    first request already booked it, so the second is refused in plain words, and the list shows one."""
    asha = login("asha")
    slot = open_kiran_slots(owner, 1)[0]
    first = book(asha, P["asha"], slot)
    assert first.status_code == 201
    r = book(asha, P["asha"], slot)
    assert r.status_code == 409 and "just taken or is no longer open" in r.json()["message"]
    items = asha.get(f"/api/v2/patient/{P['asha']}/appointments").json()["items"]
    mine = [a for a in items if a["starts_at"] == first.json()["starts_at"] and a["doctor_name"] == "Dr Kiran (synthetic)" and a["status"] == "confirmed"]
    assert [a["id"] for a in mine] == [first.json()["id"]]
    assert live_for_slot(owner, slot) == 1


def test_api_simultaneous_same_patient_same_time_different_keys_one_booking(login, owner):
    asha = login("asha")
    slot = open_kiran_slots(owner, 1)[0]
    res = together(*[lambda: book(asha, P["asha"], slot) for _ in range(3)])
    assert sorted(r.status_code for r in res) == [201, 409, 409]
    for r in res:
        if r.status_code == 409:
            assert "just taken or is no longer open" in r.json()["message"]
    assert live_for_slot(owner, slot) == 1


@pytest.mark.parametrize("n", [2, 3])
def test_api_simultaneous_same_key_replays_the_one_booking(login, owner, n):
    """A double press (or a retry sent while the first request is still running) carries one key. 0022:
    the requests wait for each other on that key, so exactly one books and every other one gets that
    same appointment back (201, replayed) - never 409 "just taken" for the person's own booking, and
    never a second row. Five rounds, so a lucky ordering cannot pass it."""
    asha = login("asha")
    for slot in open_kiran_slots(owner, 5):
        h = key()
        res = together(*[lambda s=slot, hh=h: book(asha, P["asha"], s, headers=hh) for _ in range(n)])
        assert [r.status_code for r in res] == [201] * n, [r.text for r in res]
        assert len({r.json()["id"] for r in res}) == 1
        assert sorted(r.json()["replayed"] for r in res) == [False] + [True] * (n - 1)
        assert all("just taken" not in r.text for r in res)
        assert live_for_slot(owner, slot) == 1
        assert owner.execute("SELECT count(*) FROM mb.appointments WHERE idempotency_key = %s", (h["Idempotency-Key"],)).fetchone()[0] == 1


def test_api_simultaneous_same_key_for_two_different_times_books_one(login, owner):
    """The same key sent for two different times at once: one books, the other is told the key was used
    for a different booking (never 'just taken'), and the second time stays open."""
    asha = login("asha")
    s1, s2 = open_kiran_slots(owner, 2)
    h = key()
    res = together(lambda: book(asha, P["asha"], s1, headers=h), lambda: book(asha, P["asha"], s2, headers=h))
    assert sorted(r.status_code for r in res) == [201, 409], [r.text for r in res]
    bad = next(r for r in res if r.status_code == 409)
    assert "different booking" in bad.json()["message"]
    assert live_for_slot(owner, s1) + live_for_slot(owner, s2) == 1


def test_api_rebook_sent_again_with_its_key_returns_the_same_new_visit(login, owner):
    """Rebook (move a confirmed visit) whose reply was lost, sent again with the same key, and the same
    rebook pressed twice at once: one new visit, returned each time; the old one is cancelled once."""
    asha = login("asha")
    old_slot, new_slot, new_slot2, other = open_kiran_slots(owner, 4)
    a = book(asha, P["asha"], old_slot).json()
    h = key()
    body = {"slot_id": new_slot, "consent": True, "language": "en"}
    first = asha.post(f"/api/v2/patient/appointments/{a['id']}/rebook", body, headers=h)
    assert first.status_code == 201, first.text
    again = asha.post(f"/api/v2/patient/appointments/{a['id']}/rebook", body, headers=h)
    assert again.status_code == 201 and again.json()["id"] == first.json()["id"] and again.json()["replayed"] is True
    r = asha.post(f"/api/v2/patient/appointments/{a['id']}/rebook", {**body, "slot_id": other}, headers=h)
    assert r.status_code == 409 and "different booking" in r.json()["message"]
    assert live_for_slot(owner, new_slot) == 1 and live_for_slot(owner, old_slot) == 0 and live_for_slot(owner, other) == 0
    # simultaneous: the visit just made is moved again, twice at once with one key
    h2 = key()
    b2 = {"slot_id": new_slot2, "consent": True, "language": "en"}
    res = together(*[lambda: asha.post(f"/api/v2/patient/appointments/{first.json()['id']}/rebook", b2, headers=h2) for _ in range(2)])
    assert [x.status_code for x in res] == [201, 201], [x.text for x in res]
    assert len({x.json()["id"] for x in res}) == 1
    assert live_for_slot(owner, new_slot2) == 1 and live_for_slot(owner, new_slot) == 0


def test_api_simultaneous_different_patients_same_time_exactly_one_wins(login, owner):
    asha, ravi = login("asha"), login("ravi")
    slot = open_kiran_slots(owner, 1)[0]
    res = together(lambda: book(asha, P["asha"], slot), lambda: book(ravi, P["ravi"], slot))
    assert sorted(r.status_code for r in res) == [201, 409]
    assert live_for_slot(owner, slot) == 1


def test_doctor_schedule_shows_the_next_live_visit_not_a_cancelled_one(login, owner):
    """Found in this RCA: the doctor's next visit per patient ignored the status, so a cancelled earlier
    visit hid the patient's real next visit (clinical.py doctor_patients, and the demo adapter)."""
    asha = login("asha")
    early, late = open_kiran_slots(owner, 2)
    a1 = book(asha, P["asha"], early).json()
    a2 = book(asha, P["asha"], late).json()
    assert asha.post(f"/api/v2/patient/appointments/{a1['id']}/cancel", {}).status_code == 200
    kiran = login("kiran", T["solo"], mfa=True)
    rows = [p for p in kiran.get("/api/v2/doctor/patients").json()["items"] if p["patient_id"] == P["asha"]]
    assert len(rows) == 1 and rows[0]["next_appointment"]["id"] == a2["id"]


def test_doctor_schedule_lists_a_patient_once_with_two_live_visits(login, owner):
    """Found by the isolated review e2e (each test on a fresh database): the doctor holds one grant per
    booked visit, so a patient with two live visits was listed twice, both rows carrying the same next
    visit (the doctor's schedule showed Asha twice). Now one row per patient: the earliest live visit,
    the union of the active grants' scopes and the latest end of access."""
    asha = login("asha")
    early, late = open_kiran_slots(owner, 2)
    a1 = book(asha, P["asha"], early, share_reports=False).json()
    book(asha, P["asha"], late, share_reports=True)
    kiran = login("kiran", T["solo"], mfa=True)
    rows = [p for p in kiran.get("/api/v2/doctor/patients").json()["items"] if p["patient_id"] == P["asha"]]
    assert len(rows) == 1, rows
    assert rows[0]["next_appointment"]["id"] == a1["id"]
    assert "reports" in rows[0]["scopes"] and len(rows[0]["scopes"]) == len(set(rows[0]["scopes"]))
    grants = owner.execute(
        "SELECT max(valid_until) FROM mb.access_grants WHERE patient_id = %s AND grantee_user_id = %s AND status = 'active'", (P["asha"], U["kiran"])
    ).fetchone()[0]
    assert datetime.fromisoformat(str(rows[0]["valid_until"]).replace("Z", "+00:00")) == grants
