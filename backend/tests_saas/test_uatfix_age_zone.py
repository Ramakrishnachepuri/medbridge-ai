"""CI #528 (2027-01-01) UAT-01 age defect: one age rule for the database and the front end.

mb.pt_age (migration 0020, unchanged) counts whole years on the calendar day in India:
(now() AT TIME ZONE 'Asia/Kolkata')::date. The profile form used the device's own date, so from 00:00 India time
to the device's midnight a person whose birthday it was in India saw 56 while typing and 57 once saved. The front
end now counts on the India day too (frontend/src/saas/shell/age.ts). These are the same fixed instants as
frontend/src/saas/shell/age.test.ts, run through mb.pt_age with the database clock pinned: a throwaway schema
holding now() is put ahead of pg_catalog on the search path inside a transaction that is rolled back, so pt_age
(a SQL function without its own search_path) reads the pinned instant. Nothing is left behind.
"""

from __future__ import annotations

from datetime import date, datetime
from zoneinfo import ZoneInfo

import psycopg
import pytest
from psycopg import sql

IST = ZoneInfo("Asia/Kolkata")

# [instant (UTC), date of birth, India calendar day, age]: the table in frontend/src/saas/shell/age.test.ts
AGE_CASES = [
    ("2027-01-01T18:29:59Z", "1970-01-02", "2027-01-01", 56),  # 23:59:59 IST on 1 Jan: the birthday has not come
    ("2027-01-01T18:30:00Z", "1970-01-02", "2027-01-02", 57),  # 00:00 IST on 2 Jan: the 57th birthday
    ("2027-01-01T19:51:00Z", "1970-01-02", "2027-01-02", 57),  # the moment CI #528 failed (13:51 CST)
    ("2027-01-02T05:59:00Z", "1970-01-02", "2027-01-02", 57),  # 23:59 CST on 1 Jan: still 57, the India day
    ("2026-12-31T18:30:00Z", "1970-01-01", "2027-01-01", 57),  # new year in India before the USA
    ("2027-02-28T18:29:59Z", "2000-02-29", "2027-02-28", 26),  # 29 February counts from 1 March in a common year
    ("2027-02-28T18:30:00Z", "2000-02-29", "2027-03-01", 27),
    ("2028-02-28T18:30:00Z", "2000-02-29", "2028-02-29", 28),  # and on the 29th itself in a leap year
    ("2027-01-01T18:30:00Z", "2027-01-02", "2027-01-02", 0),  # born today in India
]
SESSION_ZONES = ["UTC", "America/Chicago", "Pacific/Kiritimati", "Pacific/Honolulu"]


def _years(dob: date, today: date) -> int:
    """The rule in words: one less until this year's birthday has come (29 February counts from 1 March)."""
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def _pinned(conn: psycopg.Connection, at: str, q: str, args: tuple, session_tz: str = "UTC"):
    """Run q with now() pinned at `at` for mb.pt_age, in a transaction that is always rolled back."""
    try:
        with conn.transaction(force_rollback=True):
            conn.execute("CREATE SCHEMA agetest_clock")
            conn.execute(sql.SQL("CREATE FUNCTION agetest_clock.now() RETURNS timestamptz LANGUAGE sql IMMUTABLE AS $f$ SELECT {}::timestamptz $f$").format(sql.Literal(at)))
            conn.execute("SELECT set_config('search_path', 'agetest_clock, pg_catalog, mb, public', true)")
            conn.execute("SELECT set_config('TimeZone', %s, true)", (session_tz,))
            return conn.execute(q, args).fetchone()
    finally:
        conn.execute("SET search_path = mb, public")
        conn.execute("SET TimeZone = 'UTC'")


@pytest.mark.parametrize(("at", "dob", "day", "age"), AGE_CASES)
def test_pt_age_counts_on_the_india_day_at_fixed_instants(dba, at, dob, day, age):
    instant = datetime.fromisoformat(at.replace("Z", "+00:00"))
    assert instant.astimezone(IST).date().isoformat() == day
    assert _years(date.fromisoformat(dob), date.fromisoformat(day)) == age
    for tz in SESSION_ZONES:  # the answer never depends on the database session's zone
        pinned_now, india_day, got = _pinned(dba, at, "SELECT now(), (now() AT TIME ZONE 'Asia/Kolkata')::date, mb.pt_age(%s::date, NULL)", (dob,), tz)
        assert pinned_now == instant, "the clock pin did not take"
        assert (india_day.isoformat(), got) == (day, age), (at, dob, tz)


def test_the_ci_528_moment_gives_57_not_the_device_date_56(dba):
    at = "2027-01-01T19:51:00Z"
    # on a device in the USA or on UTC it is still 1 January, where the old form rule gave 56
    assert _years(date(1970, 1, 2), date(2027, 1, 1)) == 56
    assert _pinned(dba, at, "SELECT mb.pt_age('1970-01-02'::date, NULL)", ())[0] == 57
    # a stored typed age is used only without a date of birth, unchanged
    assert _pinned(dba, at, "SELECT mb.pt_age(NULL, 44::smallint)", ())[0] == 44


def test_pt_age_at_the_real_clock_equals_the_rule_on_the_india_day(owner):
    """No pin: whatever the time of the run, pt_age equals the rule applied to the India day of the same now()."""
    for dob in ("1970-01-02", "1985-08-20", "2000-02-29", "1990-05-15"):
        now, got = owner.execute("SELECT now(), mb.pt_age(%s::date, NULL)", (dob,)).fetchone()
        assert got == _years(date.fromisoformat(dob), now.astimezone(IST).date())


def test_pt_age_source_is_the_one_migration_0020_applied(owner):
    """The pinned tests rely on pt_age being a SQL function that reads now() on the India day and sets no
    search_path of its own; this fails loudly if that ever changes, rather than letting the pin pass silently."""
    src, lang, cfg = owner.execute(
        "SELECT p.prosrc, l.lanname, p.proconfig FROM pg_proc p JOIN pg_language l ON l.oid = p.prolang"
        " JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND p.proname = 'pt_age'"
    ).fetchone()
    assert lang == "sql" and cfg is None
    assert "(now() AT TIME ZONE 'Asia/Kolkata')::date" in src
