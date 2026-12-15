"""M9 SEC-M9-03 (migration 0018): rules that granted rows on the organisation context alone now also need
an ACTIVE membership of that organisation, in the database as well as in the API.

What this file proves, on a superuser owner and on the non-superuser owner (CI job
saas-backend-nonsuperuser):
1. Catalog: no row-level rule (other than the zz_* role exemptions) grants a row on
   tenant_id = ctx_tenant() without a further condition. Read from the live catalog, so a rule added
   later with the same gap fails here. Fails on 0001-0016 (11 rules), passes with 0018.
2. A person who is not an active member of an organisation reads none of its clinics, clinic doctors,
   weekly hours, clinic settings, subscription, time off, unlisted doctors, booked times or flag settings
   through the API database role, whatever organisation they claim: a patient (the seed stranger), the
   admin of another practice (Dr Kiran), and a member whose membership was suspended.
3. Members still read their own organisation in full (clinic admin, front desk, doctor, and the group
   admin through the whole-group membership), and the public directory is unchanged.
4. Consent rules still work end to end through the API: booking with consent gives the doctor a grant,
   the front desk sees the visit, withdrawing (cancelling) ends the doctor's access.
5. 0018 is idempotent: running its body again leaves the same rules.
"""

from __future__ import annotations

import re
import uuid
from pathlib import Path

import psycopg
import pytest

from .conftest import P, T, U, as_user

MIGRATION = Path(__file__).resolve().parents[2] / "db" / "migrations" / "0018_membership_in_read_policies.sql"
NAMED = {"clinics", "clinic_doctors", "schedules", "clinic_settings", "tenant_subscriptions"}  # SECURITY-REVIEW.md SEC-M9-03
ALSO = {"schedule_exceptions", "doctors", "slots", "flag_overrides", "appointments"}  # same gap, fixed in 0018 too
# Rows any signed-in person may read by design (public directory, platform-wide flag defaults).
PUBLIC = {"doctors": "status = 'verified'", "slots": "status = 'open'", "flag_overrides": "tenant_id IS NULL"}
TABLES = sorted(NAMED | (ALSO - {"appointments"}))
SLOT_A = "12000000-0000-0000-0000-000000000510"  # seed 0004: Dr Farah, City Clinic, open
FARAH_C1 = "40000000-0000-0000-0000-0000000000c1"

# A branch "(tenant_id = [mb.]ctx_tenant())" (the schema prefix depends on search_path) that is not joined by AND to a further condition.
BARE = re.compile(r"(?<!AND )\(tenant_id = (?:mb\.)?ctx_tenant\(\)\)(?! AND)")


def _rules(owner):
    return owner.execute(
        "SELECT tablename, policyname, regexp_replace(coalesce(qual, ''), '\\s+', ' ', 'g'), regexp_replace(coalesce(with_check, ''), '\\s+', ' ', 'g')"
        " FROM pg_policies WHERE schemaname IN ('mb', 'mb_auth') AND policyname NOT LIKE 'zz\\_%' ORDER BY 1, 2"
    ).fetchall()


def _seed_time_off(owner) -> None:
    """The seed has no time off; add one row per clinic so the time-off rule is exercised with data."""
    for t in (T["clinic"], T["orgclinic"]):
        owner.execute(
            "INSERT INTO mb.schedule_exceptions (tenant_id, on_date, reason, created_by) VALUES (%s, current_date + 30, 'Synthetic: training day', %s)", (t, U["clinicadmin"])
        )


def _visible(owner, who: str, tenant: str, table: str, aal: str = "aal2") -> int:
    owner.execute("RESET ROLE")
    as_user(owner, U[who], tenant, aal)
    public = f" AND NOT ({PUBLIC[table]})" if table in PUBLIC else ""
    n = owner.execute(f"SELECT count(*) FROM mb.{table} WHERE tenant_id = %s{public}", (tenant,)).fetchone()[0]
    owner.execute("RESET ROLE")
    return n


def _all(owner, tenant: str, table: str) -> int:
    public = f" AND NOT ({PUBLIC[table]})" if table in PUBLIC else ""
    return owner.execute(f"SELECT count(*) FROM mb.{table} WHERE tenant_id = %s{public}", (tenant,)).fetchone()[0]


# ---------------------------------------------------------------- 1. catalog
def test_no_rule_trusts_the_organisation_context_alone(owner):
    bare = sorted({(t, p) for t, p, q, c in _rules(owner) if BARE.search(q) or BARE.search(c)})
    assert bare == [], f"rules that grant rows on the organisation context without a membership: {bare}"


def test_the_named_rules_and_the_same_pattern_now_check_membership(owner):
    by_table: dict[str, list[str]] = {}
    for t, _p, q, c in _rules(owner):
        if "ctx_is_member()" in q or "ctx_is_member()" in c:
            by_table.setdefault(t, []).append(_p)
    assert NAMED | ALSO <= set(by_table), sorted(NAMED | ALSO - set(by_table))
    fn = owner.execute(
        "SELECT p.prosecdef, pg_get_userbyid(p.proowner) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND p.proname = 'ctx_is_member'"
    ).fetchone()
    assert fn == (True, "mb_definer")  # owned like every other definer helper (0010)


# ---------------------------------------------------------------- 2. non-members read nothing
@pytest.mark.parametrize("tenant", ["clinic", "orgclinic", "solo", "org"])
@pytest.mark.parametrize("aal", ["aal1", "aal2"])
def test_a_patient_claiming_an_organisation_reads_none_of_its_rows(owner, tenant, aal):
    _seed_time_off(owner)
    seen = {t: _visible(owner, "stranger", T[tenant], t, aal) for t in TABLES}
    assert {t: n for t, n in seen.items() if n} == {}, f"stranger claiming {tenant} ({aal})"


@pytest.mark.parametrize("tenant", ["clinic", "orgclinic"])
def test_the_admin_of_another_practice_reads_none_of_this_clinics_rows(owner, tenant):
    _seed_time_off(owner)
    assert _all(owner, T[tenant], "clinics") >= 1  # the clinic really has rows to hide
    seen = {t: _visible(owner, "kiran", T[tenant], t) for t in TABLES}
    assert {t: n for t, n in seen.items() if n} == {}, f"Dr Kiran (solo practice admin) claiming {tenant}"


def test_a_suspended_member_loses_the_rows_and_gets_them_back_when_active(owner):
    _seed_time_off(owner)
    before = {t: _visible(owner, "clinicadmin", T["clinic"], t) for t in TABLES}
    assert before["clinics"] == 1 and before["clinic_settings"] == 1 and before["schedule_exceptions"] == 1 and before["tenant_subscriptions"] == 1
    owner.execute("UPDATE mb.memberships SET status = 'suspended' WHERE user_id = %s AND tenant_id = %s", (U["clinicadmin"], T["clinic"]))
    during = {t: _visible(owner, "clinicadmin", T["clinic"], t) for t in TABLES}
    assert {t: n for t, n in during.items() if n} == {}, "a suspended membership must not read the clinic"
    owner.execute("UPDATE mb.memberships SET status = 'active' WHERE user_id = %s AND tenant_id = %s", (U["clinicadmin"], T["clinic"]))
    assert {t: _visible(owner, "clinicadmin", T["clinic"], t) for t in TABLES} == before


def test_a_non_member_cannot_change_rows_through_the_update_rules(owner):
    """The FOR ALL / UPDATE rules (clinics, schedules, slots, appointments) also gate UPDATE."""
    as_user(owner, U["kiran"], T["clinic"], "aal2")
    n = owner.execute("WITH u AS (UPDATE mb.slots SET status = status WHERE tenant_id = %s RETURNING 1) SELECT count(*) FROM u", (T["clinic"],)).fetchone()[0]
    owner.execute("RESET ROLE")
    open_slots = owner.execute("SELECT count(*) FROM mb.slots WHERE tenant_id = %s", (T["clinic"],)).fetchone()[0]
    assert open_slots > 0 and n == 0


# ---------------------------------------------------------------- 3. members still read
@pytest.mark.parametrize(
    "who,tenant",
    [("clinicadmin", "clinic"), ("frontdesk", "clinic"), ("farah", "clinic"), ("farah", "orgclinic"), ("kiran", "solo"), ("orgadmin", "orgclinic"), ("orgadmin", "org")],
)
def test_members_still_read_their_whole_organisation(owner, who, tenant):
    _seed_time_off(owner)
    for t in TABLES:
        if t == "flag_overrides":
            continue  # tenant flag rows depend on the seed; covered by the catalog test
        assert _visible(owner, who, T[tenant], t) == _all(owner, T[tenant], t), f"{who} at {tenant}: {t}"
    assert _all(owner, T["clinic"], "clinics") == 1 and _all(owner, T["orgclinic"], "schedules") >= 1


def test_the_public_directory_is_unchanged(owner):
    """A person with no membership still reads exactly the listed doctors and the open times."""
    as_user(owner, U["stranger"], T["platform"], "aal1")
    doctors = owner.execute("SELECT count(*), count(*) FILTER (WHERE status = 'verified') FROM mb.doctors").fetchone()
    slots = owner.execute("SELECT count(*), count(*) FILTER (WHERE status = 'open') FROM mb.slots").fetchone()
    owner.execute("RESET ROLE")
    assert doctors[0] == doctors[1] == owner.execute("SELECT count(*) FROM mb.doctors WHERE status = 'verified'").fetchone()[0] >= 3
    assert slots[0] == slots[1] == owner.execute("SELECT count(*) FROM mb.slots WHERE status = 'open'").fetchone()[0] > 0


def test_the_api_directory_and_slots_still_list_for_a_patient(login, client):
    asha = login("asha")
    d = client.get("/api/v2/directory/doctors")
    assert d.status_code == 200 and len(d.json()["items"]) >= 3
    s = asha.get(f"/api/v2/directory/doctors/{FARAH_C1}/slots")
    assert s.status_code == 200 and any(x["id"] == SLOT_A for x in s.json()["items"]), s.text


# ---------------------------------------------------------------- 4. consent rules end to end
def test_booking_with_consent_still_gives_access_and_cancelling_ends_it(login, owner):
    asha = login("asha")
    r = asha.post(f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": SLOT_A, "consent": True, "language": "en"}, headers={"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]})
    assert r.status_code == 201, r.text
    appt = r.json()["id"]
    # front desk (member) sees the visit; the doctor (member) has a live grant from the consent
    as_user(owner, U["frontdesk"], T["clinic"], "aal2")
    assert owner.execute("SELECT count(*) FROM mb.appointments WHERE id = %s", (appt,)).fetchone()[0] == 1
    as_user(owner, U["farah"], T["clinic"], "aal2")
    assert owner.execute("SELECT has_grant(%s, 'notes')", (P["asha"],)).fetchone()[0] is True
    # a non-member claiming the clinic sees neither the visit nor the patient
    as_user(owner, U["kiran"], T["clinic"], "aal2")
    assert owner.execute("SELECT count(*) FROM mb.appointments WHERE id = %s", (appt,)).fetchone()[0] == 0
    assert owner.execute("SELECT count(*) FROM mb.patients WHERE id = %s", (P["asha"],)).fetchone()[0] == 0
    owner.execute("RESET ROLE")
    no_consent = asha.post(
        f"/api/v2/patient/{P['asha']}/appointments",
        {"slot_id": "12000000-0000-0000-0000-000000000511", "consent": False, "language": "en"},
        headers={"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]},
    )
    assert no_consent.status_code == 403 and no_consent.json()["error"] == "consent_required"
    c = asha.post(f"/api/v2/patient/appointments/{appt}/cancel")
    assert c.status_code == 200 and c.json()["grants_ended"] == 1
    as_user(owner, U["farah"], T["clinic"], "aal2")
    still = owner.execute("SELECT count(*) FROM mb.access_grants WHERE appointment_id = %s AND status = 'active'", (appt,)).fetchone()[0]
    owner.execute("RESET ROLE")
    assert still == 0


# ---------------------------------------------------------------- 5. idempotent
def test_migration_0018_runs_again_and_leaves_the_same_rules(db_url, owner):
    before = _rules(owner)
    body = MIGRATION.read_text(encoding="utf-8")
    with psycopg.connect(db_url, autocommit=True) as c:
        with c.transaction():
            c.execute(body)
        with c.transaction():
            c.execute(body)
    assert _rules(owner) == before
