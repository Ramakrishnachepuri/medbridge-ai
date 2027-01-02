"""rc2 integration, migration 0072: the age Message a Doctor gives the thread's doctor (mb.msg_person_json) counts
whole years on the calendar day in India, the same rule as mb.pt_age (0020) and the front end since saas-fix-agetz
(CI #528 UAT-01). 0062 counted on current_date, the day in the session's time zone.

msg_person_json sets its own search_path, so its clock cannot be pinned the way test_uatfix_age_zone.py pins
mb.pt_age. Instead, at the real instant of the test, the session is put in a time zone whose calendar day differs
from India's (UTC+14 when India is at or after 15:30, UTC-11 before 16:30, so one always does), and the date of
birth is chosen so that the India rule and the session-day rule give different ages. Each check also proves it can
fail: the 0062 expression, run in the same transaction, gives the other age. Every change is rolled back."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import psycopg

from .conftest import P

ROOT = Path(__file__).resolve().parents[2]
UP = ROOT / "db" / "migrations" / "0072_msg_person_age_india_day.sql"
DOWN = ROOT / "db" / "rollback" / "0072_msg_person_age_india_day.down.sql"
VERSION = "migrations/0072_msg_person_age_india_day.sql"
ASHA = P["asha"]
OLD_AGE = "extract(year FROM age(current_date, %s::date))::int"  # the 0062 expression, in the session's zone


def _years(dob: date, today: date) -> int:
    return today.year - dob.year - ((today.month, today.day) < (dob.month, dob.day))


def _minus_years(d: date, n: int) -> date:
    try:
        return d.replace(year=d.year - n)
    except ValueError:  # 29 February in a common year
        return d.replace(year=d.year - n, day=28)


def _case(c: psycopg.Connection, zone: str) -> tuple[int, int, int]:
    """(msg_person_json age, India rule age, session-day rule age) for a birthday chosen to split the two days."""
    india, session = c.execute("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date, (now() AT TIME ZONE %s)::date", (zone,)).fetchone()
    assert india != session, (zone, india, session)
    # session behind India: born on India's today (birthday today in India, not yet in the session's day);
    # session ahead of India: born on the session's today (birthday there already, not yet in India)
    dob = _minus_years(india if session < india else session, 30)
    c.execute("UPDATE mb.patients SET dob = %s WHERE id = %s", (dob, ASHA))
    got = c.execute("SELECT (mb.msg_person_json(%s)->>'age')::int", (ASHA,)).fetchone()[0]
    old = c.execute(f"SELECT {OLD_AGE}", (dob,)).fetchone()[0]
    return got, _years(dob, india), old


def _split_zone(c: psycopg.Connection) -> str:
    for zone in ("Pacific/Kiritimati", "Pacific/Pago_Pago"):
        a, b = c.execute("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date, (now() AT TIME ZONE %s)::date", (zone,)).fetchone()
        if a != b:
            return zone
    raise AssertionError("no zone with another calendar day than India (cannot happen)")


def test_msg_person_json_age_counts_on_the_india_day(owner):
    owner.execute("RESET ROLE")
    with owner.transaction(force_rollback=True):
        zone = _split_zone(owner)
        owner.execute("SELECT set_config('TimeZone', %s, true)", (zone,))
        got, india_rule, session_rule = _case(owner, zone)
        assert india_rule != session_rule  # the case really splits the two rules
        assert got == india_rule
        assert session_rule != got  # the 0062 expression would have failed this check
    # in UTC and in India the answer is the same rule (and the same number as mb.pt_age)
    for tz in ("UTC", "Asia/Kolkata", "America/Chicago"):
        with owner.transaction(force_rollback=True):
            owner.execute("SELECT set_config('TimeZone', %s, true)", (tz,))
            owner.execute("UPDATE mb.patients SET dob = DATE '1970-01-02' WHERE id = %s", (ASHA,))
            got, pt = owner.execute("SELECT (mb.msg_person_json(%s)->>'age')::int, mb.pt_age(DATE '1970-01-02', NULL)", (ASHA,)).fetchone()
            assert got == pt, tz


def test_msg_person_json_no_dob_still_no_age_and_source_pinned(owner):
    owner.execute("RESET ROLE")
    with owner.transaction(force_rollback=True):
        owner.execute("UPDATE mb.patients SET dob = NULL, age_years = 44 WHERE id = %s", (ASHA,))
        assert owner.execute("SELECT mb.msg_person_json(%s)->'age'", (ASHA,)).fetchone()[0] is None
    src, secdef, cfg = owner.execute("SELECT prosrc, prosecdef, proconfig FROM pg_proc WHERE oid = 'mb.msg_person_json(uuid)'::regprocedure").fetchone()
    assert "(now() AT TIME ZONE 'Asia/Kolkata')::date" in src and "current_date" not in src
    assert secdef is True and cfg == ["search_path=mb, public"]


def test_0072_down_and_up_round_trip(db_url):
    def shape(c) -> tuple[str, str, bool, list | None, str]:
        row = c.execute(
            "SELECT prosrc, pg_get_userbyid(proowner), prosecdef, proconfig, coalesce(array_to_string(proacl, ','), '') FROM pg_proc WHERE oid = 'mb.msg_person_json(uuid)'::regprocedure"
        ).fetchone()
        return row[0], row[1], row[2], row[3], row[4]

    with psycopg.connect(db_url, autocommit=True) as c:
        up_shape = shape(c)
        assert "Asia/Kolkata" in up_shape[0]
        assert c.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = %s", (VERSION,)).fetchone()[0] == 1
        with c.transaction():
            c.execute(DOWN.read_text(encoding="utf-8"))
        down_shape = shape(c)
        assert "age(current_date, x.dob)" in down_shape[0] and "Asia/Kolkata" not in down_shape[0]
        assert down_shape[1:] == up_shape[1:]  # owner, SECURITY DEFINER, search_path and grants unchanged
        assert c.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = %s", (VERSION,)).fetchone()[0] == 0
        with c.transaction():
            c.execute(UP.read_text(encoding="utf-8"))
        assert shape(c) == up_shape
