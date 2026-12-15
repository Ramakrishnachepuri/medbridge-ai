"""M9-TZ: one clock, named zones, end to end (migration 0027, seed 0005, m9/TIMEZONE-REPORT.md).

Every boundary is tested with fixed instants, never with now() + an offset:
  * Asia/Kolkata midnight (18:29:59 / 18:30:00 UTC), America/New_York and America/Chicago midnight;
  * US clocks forward (2026-03-08) and back (2026-11-01), with a slot at the skipped and the repeated hour;
  * the 16:30-17:00 UTC window that broke CI run 49589711882 (seeded visit vs the test's own clock);
  * a clinic in India seen from the USA, and a clinic in the USA (a test-only zone; adm_clinic_save still
    accepts India only) seen through the same functions;
  * the result never depends on the database session's zone (UTC, Kiritimati UTC+14, Chicago, Honolulu).
"""

from __future__ import annotations

import os
import re
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from zoneinfo import ZoneInfo

import psycopg
import pytest

from medbridge.saas import db as saas_db
from medbridge.saas import migrate

from .conftest import ADMIN_URL, T, U, _drop_database, _url, is_superuser

ROOT = Path(__file__).resolve().parents[2]
APPT_ASHA = "13000000-0000-0000-0000-000000000001"
SLOT_ASHA = "12000000-0000-0000-0000-000000000001"
SESSION_ZONES = ["UTC", "Pacific/Kiritimati", "America/Chicago", "Pacific/Honolulu"]
Z = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))  # noqa: E731


@pytest.fixture
def sql(owner):
    def run(q: str, *args, tz: str = "UTC"):
        owner.execute("SELECT set_config('TimeZone', %s, false)", (tz,))
        try:
            return owner.execute(q, args).fetchone()[0]
        finally:
            owner.execute("SET TimeZone = 'UTC'")

    return run


# ---------------------------------------------------------------- calendar days at midnight
DAY_CASES = [
    ("2026-12-15T18:29:59Z", "Asia/Kolkata", date(2026, 12, 15)),
    ("2026-12-15T18:30:00Z", "Asia/Kolkata", date(2026, 12, 16)),
    ("2026-12-16T04:59:59Z", "America/New_York", date(2026, 12, 15)),
    ("2026-12-16T05:00:00Z", "America/New_York", date(2026, 12, 16)),
    ("2026-12-16T05:59:59Z", "America/Chicago", date(2026, 12, 15)),
    ("2026-12-16T06:00:00Z", "America/Chicago", date(2026, 12, 16)),
    ("2026-07-01T04:59:59Z", "America/Chicago", date(2026, 6, 30)),  # summer time: midnight is 05:00 UTC
    ("2026-07-01T05:00:00Z", "America/Chicago", date(2026, 7, 1)),
]


@pytest.mark.parametrize(("at", "tz", "day"), DAY_CASES)
@pytest.mark.parametrize("session_tz", SESSION_ZONES)
def test_zone_day_at_midnight_whatever_the_session_zone(sql, at, tz, day, session_tz):
    assert sql("SELECT mb.zone_day(%s::timestamptz, %s)", Z(at), tz, tz=session_tz) == day


def test_the_old_session_day_was_wrong_for_india_after_its_midnight(sql):
    """What 0013/0017 compared with: current_date is the SESSION's day. At 00:00 India time (18:30 UTC)
    a report dated today in India was 'in the future' for a UTC session; latest_today never is."""
    at = Z("2026-12-15T18:30:00Z")
    assert sql("SELECT (%s::timestamptz)::date", at) == date(2026, 12, 15)  # the old UTC current_date
    assert sql("SELECT mb.zone_day(%s::timestamptz, 'Asia/Kolkata')", at) == date(2026, 12, 16)
    for tz in ("Asia/Kolkata", "Pacific/Kiritimati", "America/Chicago", "Asia/Tokyo"):
        assert sql("SELECT (%s::timestamptz AT TIME ZONE 'Etc/GMT-14')::date >= mb.zone_day(%s::timestamptz, %s)", at, at, tz)
    for session_tz in SESSION_ZONES:
        assert sql("SELECT mb.latest_today() >= mb.zone_day(now(), 'Asia/Kolkata')", tz=session_tz)
        assert sql("SELECT mb.latest_today() = (now() AT TIME ZONE 'Etc/GMT-14')::date", tz=session_tz)


# ---------------------------------------------------------------- wall clock instants and DST
WALL_CASES = [
    ("2026-03-08", 1 * 60 + 59, "America/New_York", "2026-03-08T06:59:00Z"),
    ("2026-03-08", 2 * 60, "America/New_York", None),  # skipped: 02:00-02:59 does not exist
    ("2026-03-08", 2 * 60 + 30, "America/New_York", None),
    ("2026-03-08", 3 * 60, "America/New_York", "2026-03-08T07:00:00Z"),
    ("2026-03-08", 2 * 60 + 30, "America/Chicago", None),
    ("2026-03-08", 3 * 60, "America/Chicago", "2026-03-08T08:00:00Z"),
    ("2026-11-01", 0 * 60 + 59, "America/New_York", "2026-11-01T04:59:00Z"),
    ("2026-11-01", 1 * 60 + 30, "America/New_York", "2026-11-01T06:30:00Z"),  # repeated: the standard-time one
    ("2026-11-01", 1 * 60 + 30, "America/Chicago", "2026-11-01T07:30:00Z"),
    ("2026-12-16", 0, "Asia/Kolkata", "2026-12-15T18:30:00Z"),
]


@pytest.mark.parametrize(("day", "mins", "tz", "want"), WALL_CASES)
def test_local_instant(sql, day, mins, tz, want):
    for session_tz in ("UTC", "Pacific/Kiritimati"):
        got = sql("SELECT mb.local_instant(%s::date, %s, %s)", day, mins, tz, tz=session_tz)
        assert got == (Z(want) if want else None)


def day_slots(owner, day: str, start: str, end: str, minutes: int, tz: str) -> list[tuple[datetime, datetime]]:
    return [
        (r[0], r[1])
        for r in owner.execute("SELECT starts_at, ends_at FROM mb.schedule_day_slots(%s::date, %s::time, %s::time, %s, %s) ORDER BY 1", (day, start, end, minutes, tz)).fetchall()
    ]


def walls(rows, tz: str) -> list[str]:
    return [a.astimezone(ZoneInfo(tz)).strftime("%H:%M") for a, _ in rows]


def assert_sound(rows, minutes: int):
    assert all(b - a == timedelta(minutes=minutes) for a, b in rows)  # every slot lasts exactly its length
    assert len({a for a, _ in rows}) == len(rows)  # never two slots at one moment (UNIQUE (doctor_id, starts_at))
    assert all(rows[i][1] <= rows[i + 1][0] for i in range(len(rows) - 1))  # no overlap


@pytest.mark.parametrize("tz", ["America/New_York", "America/Chicago"])
def test_slots_on_the_day_the_clocks_go_forward(owner, tz):
    rows = day_slots(owner, "2026-03-08", "01:00", "04:00", 30, tz)
    assert walls(rows, tz) == ["01:00", "01:30", "03:00", "03:30"]  # nothing at the skipped 02:00 and 02:30
    assert_sound(rows, 30)
    # a schedule that ends inside the skipped hour: no slot runs past its end on the wall clock
    short = day_slots(owner, "2026-03-08", "01:00", "02:30", 30, tz)
    assert walls(short, tz) == ["01:00"]
    # what 0013 did: 02:00 became 03:00 summer time, after the doctor's 02:30 end
    old = owner.execute("SELECT ('2026-03-08 02:00'::timestamp AT TIME ZONE %s) AT TIME ZONE %s", (tz, tz)).fetchone()[0]
    assert old.strftime("%H:%M") == "03:00"


@pytest.mark.parametrize("tz", ["America/New_York", "America/Chicago"])
def test_slots_on_the_day_the_clocks_go_back(owner, tz):
    rows = day_slots(owner, "2026-11-01", "00:00", "03:00", 30, tz)
    assert walls(rows, tz) == ["00:00", "00:30", "01:00", "01:30", "02:00", "02:30"]  # each wall time once
    assert_sound(rows, 30)
    zi = ZoneInfo(tz)
    offsets = {a.astimezone(zi).strftime("%H:%M"): a.astimezone(zi).utcoffset() for a, _ in rows}
    assert offsets["00:30"] - offsets["01:00"] == timedelta(hours=1)  # 00:30 is summer time, 01:00 standard


def test_india_slots_are_unchanged(owner):
    rows = day_slots(owner, "2026-12-16", "09:00", "10:00", 20, "Asia/Kolkata")
    assert [a for a, _ in rows] == [Z("2026-12-16T03:30:00Z"), Z("2026-12-16T03:50:00Z"), Z("2026-12-16T04:10:00Z")]
    late = day_slots(owner, "2026-12-15", "23:20", "23:59", 20, "Asia/Kolkata")
    assert [(a, b) for a, b in late] == [(Z("2026-12-15T17:50:00Z"), Z("2026-12-15T18:10:00Z"))]


def test_generated_slots_follow_the_same_rule():
    """adm_generate_slots (1-8 weeks from the clinic's today) uses schedule_day_slots for each day."""
    body = (ROOT / "db/migrations/0027_timezone_clinic_day.sql").read_text()
    gen = re.search(r"CREATE OR REPLACE FUNCTION adm_generate_slots\(.*?END \$\$;", body, re.S).group(0)
    assert "schedule_day_slots(d, s.start_local, s.end_local, s.slot_minutes, s.timezone)" in gen
    assert "today DATE := tenant_today(ctx_tenant());" in gen and "Asia/Kolkata" not in gen


# ---------------------------------------------------------------- the seed clock and the CI window
@pytest.mark.parametrize(
    ("at", "visit", "india_day"),
    [
        ("2026-12-15T16:29:59Z", "2026-12-15T17:30:00Z", date(2026, 12, 15)),  # 21:59 India: visit 23:00
        ("2026-12-15T16:30:00Z", "2026-12-15T18:30:00Z", date(2026, 12, 16)),  # 22:00 India: visit at midnight
        ("2026-12-15T16:45:00Z", "2026-12-15T18:30:00Z", date(2026, 12, 16)),  # the CI window
        ("2026-12-15T16:59:59Z", "2026-12-15T18:30:00Z", date(2026, 12, 16)),
        ("2026-12-15T17:00:00Z", "2026-12-15T18:30:00Z", date(2026, 12, 16)),
    ],
)
def test_seed_visit_in_the_window_that_broke_ci(sql, at, visit, india_day):
    got = sql("SELECT mb.seed_visit_start(%s::timestamptz, 'Asia/Kolkata')", Z(at))
    assert got == Z(visit)
    assert sql("SELECT mb.zone_day(%s::timestamptz, 'Asia/Kolkata')", got) == india_day
    # the test's "now + 2 hours" lands on the same India day as the visit, now that both use India's hour
    assert sql("SELECT mb.zone_day(%s::timestamptz + interval '2 hours', 'Asia/Kolkata')", Z(at)) == india_day
    # 0001's own placement (the UTC hour + 2 hours) did not, from 16:30 to 17:00 UTC
    old = sql("SELECT mb.zone_day(date_trunc('hour', %s::timestamptz) + interval '2 hours', 'Asia/Kolkata')", Z(at))
    assert (old != india_day) == ("16:30:00" <= at[11:19] <= "16:59:59")


def test_floor_hour_in_the_repeated_hour(sql):
    # 01:30 summer time on 2026-11-01 in New York: its hour began at 01:00 summer time (05:00 UTC)
    assert sql("SELECT mb.floor_hour_in('2026-11-01T05:30:00Z'::timestamptz, 'America/New_York')") == Z("2026-11-01T05:00:00Z")
    assert sql("SELECT mb.floor_hour_in('2026-11-01T06:30:00Z'::timestamptz, 'America/New_York')") == Z("2026-11-01T06:00:00Z")
    assert sql("SELECT mb.floor_hour_in('2026-12-15T16:45:00Z'::timestamptz, 'Asia/Kolkata')") == Z("2026-12-15T16:30:00Z")


def test_seed_clock_must_name_its_zone():
    assert migrate.seed_clock(None) is None and migrate.seed_clock("") is None
    assert migrate.seed_clock("2026-12-15T16:45:00Z") == datetime(2026, 12, 15, 16, 45, tzinfo=UTC)
    assert migrate.seed_clock("2026-12-15T22:15:00+05:30") == datetime(2026, 12, 15, 16, 45, tzinfo=UTC)
    with pytest.raises(ValueError, match="zone offset"):
        migrate.seed_clock("2026-12-15T16:45:00")


@pytest.fixture
def seeded_at():
    made: list[str] = []

    def build(at: datetime) -> str:
        name = "mb_saas_tz_" + uuid.uuid4().hex[:10]
        with psycopg.connect(ADMIN_URL, autocommit=True) as c:
            c.execute(f"CREATE DATABASE {name}")
        made.append(name)
        migrate.apply(_url(name), seed=True, seed_now=at)
        return _url(name)

    yield build
    for n in made:
        _drop_database(n)


def test_one_seed_clock_places_every_seeded_time(seeded_at):
    """A database seeded with MB_SEED_NOW in the CI window: the visit, the next days' visits and every open
    time come from that one moment, in India's calendar."""
    at = datetime(2026, 12, 15, 16, 45, tzinfo=UTC)
    url = seeded_at(at)
    opts = {} if is_superuser(url) else {"options": "-c role=mb_definer"}
    with psycopg.connect(url, autocommit=True, **opts) as c:
        c.execute("SET TimeZone = 'Pacific/Kiritimati'")  # nothing below depends on it
        rows = dict(
            c.execute(
                "SELECT id::text, starts_at FROM mb.slots WHERE id::text LIKE '12000000-0000-0000-0000-0000000000%%' OR id::text LIKE '12000000-0000-0000-0000-0000000005__' OR id::text LIKE '12000000-0000-0000-0000-0000000006__'"
            ).fetchall()
        )
        assert rows[SLOT_ASHA] == Z("2026-12-15T18:30:00Z")  # 00:00 India time on 16 Dec
        assert rows["12000000-0000-0000-0000-000000000002"] == Z("2026-12-16T17:00:00Z")  # +1 day, half past (22:30 India)
        assert rows["12000000-0000-0000-0000-000000000003"] == Z("2026-12-17T17:00:00Z")
        # 0004's open times: India day of the seed moment (15 Dec) + d, at 15:00 + m * 20 and 18:00 + m * 30
        assert rows["12000000-0000-0000-0000-000000000510"] == Z("2026-12-16T09:30:00Z")
        assert rows["12000000-0000-0000-0000-000000000552"] == Z("2026-12-20T10:10:00Z")
        assert rows["12000000-0000-0000-0000-000000000620"] == Z("2026-12-17T12:30:00Z")
        assert rows["12000000-0000-0000-0000-000000000641"] == Z("2026-12-19T13:00:00Z")
        assert (
            c.execute(
                "SELECT count(*) FROM mb.slots s JOIN mb.slots o ON o.doctor_id = s.doctor_id AND o.id <> s.id AND o.starts_at < s.ends_at AND s.starts_at < o.ends_at"
            ).fetchone()[0]
            == 0
        )


def test_an_older_database_keeps_its_seeded_times(owner):
    """0005 moves rows only on a database seeded just now; the private review database (seeded 13 Dec) is
    left as it is when 0005 first runs there."""
    owner.execute("UPDATE mb.slots SET starts_at = '2026-12-13T12:00:00Z', ends_at = '2026-12-13T12:20:00Z' WHERE id = %s", (SLOT_ASHA,))
    before = dict(owner.execute("SELECT id::text, starts_at FROM mb.slots ORDER BY id").fetchall())
    owner.execute((ROOT / "db/seed/0005_seed_clock.sql").read_text())
    assert dict(owner.execute("SELECT id::text, starts_at FROM mb.slots ORDER BY id").fetchall()) == before


# ---------------------------------------------------------------- the clinic's day in the queue and check-in
def front_desk(db_url, owner, session_tz: str = "UTC"):
    opts = {} if owner.execute("SELECT rolsuper FROM pg_roles WHERE rolname = session_user").fetchone()[0] else {"options": "-c role=mb_definer"}
    c = psycopg.connect(db_url, autocommit=True, **opts)
    c.execute("SELECT set_config('TimeZone', %s, false)", (session_tz,))
    c.execute("SET ROLE mb_app")
    c.execute("SELECT set_config('app.user_id', %s, false), set_config('app.tenant_id', %s, false), set_config('app.aal', 'aal2', false)", (U["frontdesk"], T["clinic"]))
    return c


def queue_ids(c, day: str | None) -> tuple[str, str, list[str]]:
    q = c.execute("SELECT mb.adm_queue(%s::date)", (day,)).fetchone()[0]
    return q["day"], q["timezone"], [i["id"] for i in q["items"]]


@pytest.mark.parametrize("session_tz", SESSION_ZONES)
def test_queue_day_at_india_midnight(db_url, owner, session_tz):
    for at, day, other in (("2026-12-15T18:29:59Z", "2026-12-15", "2026-12-16"), ("2026-12-15T18:30:00Z", "2026-12-16", "2026-12-15")):
        owner.execute("UPDATE mb.slots SET starts_at = %s::timestamptz, ends_at = %s::timestamptz + interval '20 minutes' WHERE id = %s", (Z(at), Z(at), SLOT_ASHA))
        with front_desk(db_url, owner, session_tz) as c:
            got_day, tz, ids = queue_ids(c, day)
            assert (got_day, tz) == (day, "Asia/Kolkata") and APPT_ASHA in ids
            assert APPT_ASHA not in queue_ids(c, other)[2]


@pytest.mark.parametrize("session_tz", SESSION_ZONES)
def test_queue_today_is_the_clinics_today(db_url, owner, session_tz):
    with front_desk(db_url, owner, session_tz) as c:
        day, tz, _ = queue_ids(c, None)
        assert tz == "Asia/Kolkata"
        assert day == c.execute("SELECT to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD')").fetchone()[0]


def test_a_clinic_in_the_usa_uses_its_own_calendar(db_url, owner):
    """Test-only: a clinic in Chicago (adm_clinic_save still accepts Asia/Kolkata only). Its queue, today and
    check-in token day follow Chicago, not India and not the session."""
    owner.execute("UPDATE mb.clinics SET timezone = 'America/Chicago' WHERE tenant_id = %s", (T["clinic"],))
    owner.execute("UPDATE mb.slots SET starts_at = '2026-12-16T05:59:59Z', ends_at = '2026-12-16T06:19:59Z' WHERE id = %s", (SLOT_ASHA,))
    with front_desk(db_url, owner, "Asia/Kolkata") as c:
        day, tz, ids = queue_ids(c, "2026-12-15")  # 23:59:59 in Chicago on the 15th (11:29 on the 16th in India)
        assert tz == "America/Chicago" and APPT_ASHA in ids
        assert APPT_ASHA not in queue_ids(c, "2026-12-16")[2]
        today, _, _ = queue_ids(c, None)
        assert today == c.execute("SELECT to_char((now() AT TIME ZONE 'America/Chicago')::date, 'YYYY-MM-DD')").fetchone()[0]
        assert c.execute("SELECT mb.ctx_tz()").fetchone()[0] == "America/Chicago"


def test_check_in_token_day_is_the_clinics_day(db_url, owner):
    """The token day is the India day of the visit (adm_check_in, 0027), whatever the UTC day."""
    start = datetime.now(UTC) + timedelta(hours=1)
    owner.execute("UPDATE mb.slots SET starts_at = %s, ends_at = %s WHERE id = %s", (start, start + timedelta(minutes=20), SLOT_ASHA))
    with front_desk(db_url, owner) as c:
        c.execute("SELECT mb.adm_check_in(%s)", (APPT_ASHA,))
    token_day = owner.execute("SELECT token_date FROM mb.appointment_checkins WHERE appointment_id = %s", (APPT_ASHA,)).fetchone()[0]
    assert token_day == owner.execute("SELECT mb.zone_day(%s::timestamptz, 'Asia/Kolkata')", (start,)).fetchone()[0]


# ---------------------------------------------------------------- the doctor's today and next visit
def doctor(db_url, owner, session_tz: str = "UTC"):
    opts = {} if owner.execute("SELECT rolsuper FROM pg_roles WHERE rolname = session_user").fetchone()[0] else {"options": "-c role=mb_definer"}
    c = psycopg.connect(db_url, autocommit=True, **opts)
    c.execute("SELECT set_config('TimeZone', %s, false)", (session_tz,))
    c.execute("SET ROLE mb_app")
    c.execute("SET search_path = mb, public")
    c.execute("SELECT set_config('app.user_id', %s, false), set_config('app.tenant_id', %s, false), set_config('app.aal', 'aal2', false)", (U["farah"], T["clinic"]))
    return c


@pytest.mark.parametrize("session_tz", SESSION_ZONES)
def test_doctors_today_counts_the_clinics_day(db_url, owner, session_tz):
    from medbridge.saas.clinical import DASHBOARD_SQL

    today_start = owner.execute("SELECT mb.local_instant(mb.zone_day(now(), 'Asia/Kolkata'), 0, 'Asia/Kolkata')").fetchone()[0]
    for at, counted in ((today_start + timedelta(minutes=5), True), (today_start - timedelta(minutes=5), False), (today_start + timedelta(days=1, minutes=5), False)):
        owner.execute("UPDATE mb.slots SET starts_at = %s, ends_at = %s WHERE id = %s", (at, at + timedelta(minutes=20), SLOT_ASHA))
        with doctor(db_url, owner, session_tz) as c:
            assert c.execute(DASHBOARD_SQL).fetchone()[0] == (1 if counted else 0), (at, session_tz)


def test_patient_list_next_visit_keeps_todays_earlier_visit(db_url, owner, login):
    """A visit that started 00:05 India time today is still today's (next visit) for the doctor; the UTC day
    (date_trunc('day', now())) dropped it whenever India had passed midnight before UTC (18:30-24:00 UTC)."""
    today_start = owner.execute("SELECT mb.local_instant(mb.zone_day(now(), 'Asia/Kolkata'), 0, 'Asia/Kolkata')").fetchone()[0]
    at = today_start + timedelta(minutes=5)
    if at > datetime.now(UTC):
        at = today_start  # just after midnight in India: midnight itself is the earliest moment of today
    owner.execute("UPDATE mb.slots SET starts_at = %s, ends_at = %s WHERE id = %s", (at, at + timedelta(minutes=20), SLOT_ASHA))
    farah = login("farah", T["clinic"], mfa=True)
    rows = farah.get("/api/v2/doctor/patients").json()["items"]
    asha = next(r for r in rows if r["next_appointment"])
    assert asha["next_appointment"]["id"] == APPT_ASHA
    owner.execute("UPDATE mb.slots SET starts_at = %s, ends_at = %s WHERE id = %s", (today_start - timedelta(minutes=30), today_start - timedelta(minutes=10), SLOT_ASHA))
    rows = farah.get("/api/v2/doctor/patients").json()["items"]
    assert all((r["next_appointment"] or {}).get("id") != APPT_ASHA for r in rows)  # yesterday in India


# ---------------------------------------------------------------- dates a person types
def test_report_dated_today_anywhere_is_accepted_and_tomorrow_everywhere_is_refused(login, owner):
    latest = owner.execute("SELECT mb.latest_today()").fetchone()[0]
    india = owner.execute("SELECT mb.zone_day(now(), 'Asia/Kolkata')").fetchone()[0]
    asha = login("asha")

    def body(d):
        return {
            "report_date": d.isoformat(),
            "lab_name": "Synthetic Lab",
            "values": [{"name": "TSH (synthetic)", "value_text": "6.1", "unit": "mIU/L", "ref_low": 0.4, "ref_high": 4.0}],
        }

    ok = asha.post("/api/v2/patient/20000000-0000-0000-0000-000000000001/reports", body(india))
    assert ok.status_code in (200, 201), ok.text  # today in India, whatever the UTC day is
    bad = asha.post("/api/v2/patient/20000000-0000-0000-0000-000000000001/reports", body(latest + timedelta(days=1)))
    assert bad.status_code == 409 and "today or earlier" in bad.text


def test_date_of_birth_today_in_india_is_allowed_by_the_table(owner):
    india = owner.execute("SELECT mb.zone_day(now(), 'Asia/Kolkata')").fetchone()[0]
    owner.execute("UPDATE mb.patients SET dob = %s WHERE id = '20000000-0000-0000-0000-000000000003'", (india,))
    latest = owner.execute("SELECT mb.latest_today()").fetchone()[0]
    with pytest.raises(psycopg.errors.CheckViolation):
        owner.execute("UPDATE mb.patients SET dob = %s WHERE id = '20000000-0000-0000-0000-000000000003'", (latest + timedelta(days=1),))


# ---------------------------------------------------------------- the backend's own clock
def test_backend_sessions_are_utc_and_datetimes_aware(db_url):
    with saas_db.connect(db_url) as c:
        row = c.execute("SELECT current_setting('TimeZone') AS tz, now() AS n, '2026-12-15T18:30:00Z'::timestamptz AS t").fetchone()
    assert row["tz"] == "UTC"
    assert row["n"].tzinfo is not None and row["n"].utcoffset() == timedelta(0)
    assert row["t"] == datetime(2026, 12, 15, 18, 30, tzinfo=UTC)


def test_no_naive_clock_reads_in_the_saas_backend():
    """datetime.now() without a zone, utcnow(), date.today() and fromtimestamp() without tz read the
    server machine's zone (or make naive values); the SaaS backend uses aware UTC only."""
    bad = re.compile(r"datetime\.now\(\)|\.utcnow\(|date\.today\(|datetime\.today\(|utcfromtimestamp\(|fromtimestamp\([^,)]*\)")
    hits = [
        f"{p.relative_to(ROOT)}:{i}"
        for p in (ROOT / "backend/medbridge/saas").rglob("*.py")
        for i, line in enumerate(p.read_text().splitlines(), 1)
        if bad.search(line) and "M9-TZ" not in line
    ]
    assert hits == []


def test_no_session_day_left_in_the_migrations_that_decide_today():
    """The functions 0027 re-creates take no day from current_date or a hardcoded zone any more."""
    body = (ROOT / "db/migrations/0027_timezone_clinic_day.sql").read_text()
    for fn in ("adm_overview", "adm_schedules", "adm_exception_add", "adm_generate_slots", "adm_queue", "adm_check_in", "pt_report_add", "pt_import"):
        src = re.search(rf"CREATE OR REPLACE FUNCTION {fn}\(.*?END \$\$;", body, re.S).group(0)
        assert "current_date" not in src and "'Asia/Kolkata'" not in src, fn
    assert os.path.exists(ROOT / "db/seed/0005_seed_clock.sql")


# ---------------------------------------------------------------- medicine reminders (0019 rem_next, unchanged)
@pytest.mark.parametrize(
    ("times", "tz", "after", "want"),
    [
        (["00:05"], "Asia/Kolkata", "2026-12-15T18:29:59Z", "2026-12-15T18:35:00Z"),  # India's midnight
        (["08:00"], "America/Chicago", "2026-12-16T05:59:59Z", "2026-12-16T14:00:00Z"),  # Chicago's midnight
        (["02:30"], "America/New_York", "2026-03-08T05:00:00Z", "2026-03-08T07:30:00Z"),  # skipped wall time: 03:30 summer time
        (["01:30"], "America/New_York", "2026-11-01T04:00:00Z", "2026-11-01T06:30:00Z"),  # repeated: once, standard time
        (["01:30"], "America/New_York", "2026-11-01T06:30:00Z", "2026-11-02T06:30:00Z"),  # not again in the repeated hour
    ],
)
def test_reminders_follow_the_patients_zone_across_midnight_and_clock_changes(sql, times, tz, after, want):
    for session_tz in ("UTC", "Pacific/Kiritimati"):
        got = sql("SELECT mb.rem_next(%s::time[], %s, NULL, NULL, %s::timestamptz)", times, tz, Z(after), tz=session_tz)
        assert got == Z(want)
