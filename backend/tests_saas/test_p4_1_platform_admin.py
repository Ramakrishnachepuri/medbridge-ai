"""P4.1 Platform Admin dashboards (migration 0057, platform_admin.py; owner-approved consolidated assessment
2026-12-28, Platform Admin Phase 1, recommended options). Production-shaped app (SAAS_ENV=prod, invite pilot and
open pilot on, a fake Resend and a fake Google), synthetic @example.test addresses only.

Covers: the four lists (server-side status, search on names and emails, sort, paging, counts), platform admin
only with a two-step session (API and database), every read audited without the search text, the public
registration switch (precedence: the environment always wins; step-up, reason, rate limit, audit; effect on
the very next sign-up and on GET /auth/options; allow-listed and invited accounts unaffected; fail closed),
the provider status from the F0 registry without secrets, and the 0057 down script and re-apply."""

from __future__ import annotations

import json
import uuid
from pathlib import Path

import psycopg

from medbridge.saas.pilot import NOTICE_VERSION
from medbridge.saas.review import hash_password

from .access_support import PLATFORM, sign_in_and_enrol
from .m10_support import GOOD_PW
from .test_m15_pilot import LISTED
from .test_pilot_open import _audits, _bearer, _client, _email_signup
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

ROOT = Path(__file__).resolve().parents[2]
MIGRATION = ROOT / "db" / "migrations" / "0057_p4_1_platform_admin_lists.sql"
DOWN = ROOT / "db" / "rollback" / "0057_p4_1_platform_admin_lists.down.sql"
ADMIN = "p41.admin@example.test"


def _staff(url: str, email: str, role: str, tenant: str = PLATFORM, name: str = "Staff (test)") -> str:
    uid = str(uuid.uuid4())
    with _db(url, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")
        conn.execute("INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, %s, %s, true)", (uid, f"local:{uid}", email, name))
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, %s)", (tenant, uid, role))
        conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'staff_reset')", (uid, hash_password(GOOD_PW)))
    return uid


def _admin(c, url: str, email: str = ADMIN) -> dict:
    _staff(url, email, "platform_admin", name="Platform admin P41")
    return {"Authorization": sign_in_and_enrol(c, email)["Authorization"]}


def _tenant(url: str, kind: str, name: str, slug: str, status: str = "active") -> str:
    with _db(url, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")  # the tenant triggers call mb functions unqualified
        return str(
            conn.execute("INSERT INTO mb.tenants (kind, name, slug, status, is_synthetic) VALUES (%s, %s, %s, %s, true) RETURNING id", (kind, name, slug, status)).fetchone()[0]
        )


def _people(url: str) -> dict:
    """Synthetic rows for every list: accounts (one suspended, one closed), doctors, organisations, applications."""
    ids = {}
    with _db(url, autocommit=True) as conn:
        for key, email, name, status in (
            ("anita", "anita.rao@example.test", "Anita Rao", "active"),
            ("bala", "bala.k@example.test", "Bala Krishna", "suspended"),
            ("percent", "per%cent_x@example.test", "Percent Person", "active"),
            ("closed", "x1@closed.invalid", "Closed Account", "deleted"),
        ):
            uid = str(uuid.uuid4())
            conn.execute(
                "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic, status) VALUES (%s, %s, %s, %s, true, %s)", (uid, f"local:{uid}", email, name, status)
            )
            ids[key] = uid
    ids["clinic"] = _tenant(url, "clinic", "Sunrise Synthetic Clinic", "sunrise-synthetic")
    ids["paused"] = _tenant(url, "clinic", "Paused Synthetic Clinic", "paused-synthetic", "suspended")
    ids["solo"] = _tenant(url, "independent_doctor", "Dr Meera Practice", "dr-meera-synthetic")
    with _db(url, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'doctor')", (ids["solo"], ids["anita"]))
        conn.execute(
            "INSERT INTO mb.doctors (tenant_id, user_id, display_name, status, council, registration_number, is_synthetic) VALUES (%s, %s, 'Dr Anita Rao', 'under_review', 'TSMC', 'SYN-1001', true)",
            (ids["solo"], ids["anita"]),
        )
        conn.execute(
            "INSERT INTO mb.doctors (tenant_id, user_id, display_name, status, council, registration_number, verified_at, is_synthetic)"
            " VALUES (%s, %s, 'Dr Bala Krishna', 'verified', 'TSMC', 'SYN-1002', now(), true)",
            (ids["clinic"], ids["bala"]),
        )
        for kind, email, details, status in (
            ("doctor", "apply.doc@example.test", {"full_name": "Dr Kavya Applicant", "council": "TSMC", "registration_number": "SYN-2001"}, "pending"),
            ("clinic", "apply.clinic@example.test", {"full_name": "Ravi Owner", "clinic_name": "Lotus Synthetic Clinic", "phone": "+910000000000"}, "pending"),
        ):
            conn.execute(
                "INSERT INTO mb.onboarding_applications (id, kind, email, details, status) VALUES (%s, %s, %s, %s::jsonb, %s)",
                (str(uuid.uuid4()), kind, email, json.dumps(details), status),
            )
    return ids


def _list(c, h, kind: str, **params):
    return c.get(f"/api/v2/admin/platform/lists/{kind}", params=params, headers=h)


# ------------------------------------------------------------------ lists


def test_four_lists_status_search_sort_paging_and_counts(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        ids = _people(prod_db)
        h = _admin(c, prod_db)
        # Accounts: Active by default; suspended only when asked; closed accounts never
        r = _list(c, h, "accounts")
        assert r.status_code == 200, r.text
        body = r.json()
        emails = {i["email"] for i in body["items"]}
        assert body["status"] == "active" and "anita.rao@example.test" in emails and "bala.k@example.test" not in emails and "x1@closed.invalid" not in emails
        assert body["counts"]["suspended"] == 1 and body["counts"]["total"] == body["counts"]["active"] + 1
        anita = next(i for i in body["items"] if i["email"] == "anita.rao@example.test")
        assert [(x["role"], x["tenant_name"]) for x in anita["roles"]] == [("doctor", "Dr Meera Practice")] and anita["is_synthetic"] is True
        assert [i["email"] for i in _list(c, h, "accounts", status="suspended").json()["items"]] == ["bala.k@example.test"]
        assert {i["email"] for i in _list(c, h, "accounts", status="all").json()["items"]} >= {"anita.rao@example.test", "bala.k@example.test"}
        # search on name or email, case-insensitive; % and _ are literal characters
        assert [i["email"] for i in _list(c, h, "accounts", q="ANITA").json()["items"]] == ["anita.rao@example.test"]
        assert [i["email"] for i in _list(c, h, "accounts", q="rao@exa").json()["items"]] == ["anita.rao@example.test"]
        assert [i["email"] for i in _list(c, h, "accounts", q="%cent_").json()["items"]] == ["per%cent_x@example.test"]
        assert _list(c, h, "accounts", q="%").status_code == 422  # one character
        assert _list(c, h, "accounts", q="x" * 65).status_code == 422
        assert _list(c, h, "accounts", q="zz%").json()["items"] == []
        # Doctors: Waiting by default; registration number and organisation are searchable
        d = _list(c, h, "doctors").json()
        assert [x["display_name"] for x in d["items"]] == ["Dr Anita Rao"] and d["counts"]["waiting"] == 1 and d["counts"]["verified"] == 1
        assert [x["display_name"] for x in _list(c, h, "doctors", status="verified").json()["items"]] == ["Dr Bala Krishna"]
        assert [x["display_name"] for x in _list(c, h, "doctors", status="all", q="SYN-1002").json()["items"]] == ["Dr Bala Krishna"]
        assert [x["display_name"] for x in _list(c, h, "doctors", status="all", q="meera").json()["items"]] == ["Dr Anita Rao"]
        # Clinics: organisations (never the platform tenant), Active by default
        k = _list(c, h, "clinics").json()
        names = [x["name"] for x in k["items"]]
        assert "Sunrise Synthetic Clinic" in names and "Paused Synthetic Clinic" not in names and "MedBridge platform" not in names
        assert k["counts"] == {"total": 3, "active": 2, "suspended": 1, "archived": 0}  # P4.2 (0058) adds the Archived count
        assert [x["name"] for x in _list(c, h, "clinics", status="suspended").json()["items"]] == ["Paused Synthetic Clinic"]
        assert [x["name"] for x in _list(c, h, "clinics", status="all", sort="name").json()["items"]] == [
            "Dr Meera Practice",
            "Paused Synthetic Clinic",
            "Sunrise Synthetic Clinic",
        ]
        # Applications: Pending by default; name and email only, never the free-text details
        a = _list(c, h, "applications").json()
        assert a["counts"]["pending"] == 2 and {x["kind"] for x in a["items"]} == {"doctor", "clinic"}
        lotus = next(x for x in a["items"] if x["kind"] == "clinic")
        assert lotus["name"] == "Ravi Owner" and lotus["clinic_name"] == "Lotus Synthetic Clinic" and "details" not in lotus and "+910000000000" not in json.dumps(a)
        assert [x["email"] for x in _list(c, h, "applications", q="lotus").json()["items"]] == ["apply.clinic@example.test"]
        # bad filters
        for bad in ({"status": "deleted"}, {"sort": "random"}, {"limit": "5"}, {"limit": "101"}, {"cursor": "abc"}):
            kind = "clinics" if "status" in bad else "accounts"
            assert _list(c, h, kind, **bad).status_code == 422, bad
        assert _list(c, h, "patients").status_code == 404
        assert ids["closed"]
    finally:
        c.__exit__(None, None, None)


def test_paging_and_sort_are_stable(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        with _db(prod_db, autocommit=True) as conn:
            for i in range(23):
                uid = str(uuid.uuid4())
                conn.execute(
                    "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic, created_at) VALUES (%s, %s, %s, %s, true, now() - make_interval(mins => %s))",
                    (uid, f"local:{uid}", f"page.{i:02d}@example.test", f"Page Person {i:02d}", i),
                )
        h = _admin(c, prod_db)
        seen, cursor = [], ""
        for _ in range(4):
            r = _list(c, h, "accounts", q="page.", limit="10", cursor=cursor).json()
            seen += [i["email"] for i in r["items"]]
            cursor = r["next_cursor"]
            if not cursor:
                break
        assert seen == [f"page.{i:02d}@example.test" for i in range(23)]  # newest first, no row twice, none lost
        assert cursor is None
        oldest = _list(c, h, "accounts", q="page.", sort="oldest", limit="10").json()
        assert oldest["items"][0]["email"] == "page.22@example.test" and oldest["next_cursor"] == "10"
        by_name = _list(c, h, "accounts", q="Page Person", sort="name", limit="10").json()
        assert [i["display_name"] for i in by_name["items"]][:2] == ["Page Person 00", "Page Person 01"]
    finally:
        c.__exit__(None, None, None)


def test_only_a_platform_admin_with_two_step_sign_in_reads_and_every_read_is_audited(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        _people(prod_db)
        h = _admin(c, prod_db)
        r = _list(c, h, "accounts", q="anita")
        assert r.status_code == 200
        with _db(prod_db) as conn:
            rows = conn.execute("SELECT outcome::text, entity_id, details FROM mb.audit_log WHERE action = 'platform.list_read' ORDER BY id").fetchall()
        assert rows[-1][0] == "success" and rows[-1][1] == "accounts" and rows[-1][2]["search"] is True and rows[-1][2]["search_length"] == 5
        assert "anita" not in json.dumps([x[2] for x in rows])  # the search text is never stored
        # other platform roles, a clinic admin and a patient: refused at the API, audited as denied
        clinic = _tenant(prod_db, "clinic", "Refused Synthetic Clinic", "refused-synthetic")
        others = {}
        for role, tenant in (("platform_support", PLATFORM), ("auditor", PLATFORM), ("tenant_admin", clinic)):
            email = f"p41.{role}@example.test"
            _staff(prod_db, email, role, tenant)
            others[role] = ({"Authorization": sign_in_and_enrol(c, email)["Authorization"]}, tenant)
        for role, (oh, tenant) in others.items():
            hh = {**oh, "X-MB-Tenant": tenant}
            for path in ("/api/v2/admin/platform/lists/accounts", "/api/v2/admin/platform/registration", "/api/v2/admin/platform/providers"):
                assert c.get(path, headers=hh).status_code == 403, (role, path)
            assert c.put("/api/v2/admin/platform/registration", json={"on": False, "reason": "not allowed"}, headers=hh).status_code == 403, role
        patient = _bearer(_email_signup(c, box, "p41.patient@example.test"))
        assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=patient).status_code == 200
        assert _list(c, patient, "accounts").status_code == 403
        assert c.get("/api/v2/admin/platform/lists/accounts").status_code == 401
        denied = [d for o, d in _audits(prod_db, "platform.list_read") if o == "denied"]
        assert len(denied) >= 3 and {d["reason"] for d in denied} == {"not_platform_admin"}
        # a platform admin before the second step (aal1) gets nothing
        _staff(prod_db, "p41.half@example.test", "platform_admin")
        first = c.post("/api/v2/auth/password/login", json={"email": "p41.half@example.test", "password": GOOD_PW}).json()
        assert _list(c, {"Authorization": f"Bearer {first['access_token']}"}, "accounts").status_code == 403
        # the database refuses on its own too: a platform tenant session without the platform admin role, or aal1
        with _db(prod_db) as conn:
            uid = conn.execute("SELECT id FROM mb.users WHERE email = 'p41.platform_support@example.test'").fetchone()[0]
        with psycopg.connect(prod_db, autocommit=True) as conn:
            for user, aal in ((uid, "aal2"), (None, "aal2")):
                with conn.transaction():
                    conn.execute("SET LOCAL ROLE mb_app")
                    conn.execute(
                        "SELECT set_config('app.user_id', %s, true), set_config('app.tenant_id', %s, true), set_config('app.aal', %s, true)",
                        (str(user or uuid.uuid4()), PLATFORM, aal),
                    )
                    try:
                        with conn.transaction():
                            conn.execute("SELECT mb.adm_platform_list('accounts', '{}'::jsonb)")
                        raise AssertionError("the database must refuse")
                    except psycopg.errors.RaiseException as e:
                        assert str(e.diag.message_primary).startswith("forbidden")
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ public registration switch


def _reg(c, h):
    return c.get("/api/v2/admin/platform/registration", headers=h)


def _set(c, h, on: bool, reason: str = "pilot change test"):
    return c.put("/api/v2/admin/platform/registration", json={"on": on, "reason": reason}, headers=h)


def test_switch_closes_and_reopens_open_sign_ups_at_once_with_step_up_reason_and_audit(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h = _admin(c, prod_db)
        v = _reg(c, h).json()
        assert (v["switch"], v["effective"], v["reason"]) == (True, True, "open")  # default unchanged: on
        assert v["server"]["open_pilot"] is True and v["limits"]["max"] == 100 and v["limits"]["day_zone"] == "Asia/Kolkata"
        assert _set(c, h, False, "x").status_code == 422  # a reason of 5 to 200 characters
        r = _set(c, h, False, "pause sign-ups for testing")
        assert r.status_code == 200, r.text
        assert (r.json()["switch"], r.json()["effective"], r.json()["reason"]) == (False, False, "switch_off")
        # the sign-in page and the very next sign-up see it; no code is emailed
        assert c.get("/api/v2/auth/options").json()["open_pilot"] is False
        sent = len(box.sent)
        r = c.post("/api/v2/auth/register/start", json={"email": "after.close@example.test", "password": GOOD_PW, "display_name": "X", "accept_terms": True})
        assert r.status_code == 403 and r.json()["error"] == "open_pilot_closed" and len(box.sent) == sent
        from .test_m12_google_prod import google

        r = google(c, g, sub="p41-g-closed", email="google.closed@example.test", name="Closed")
        assert r.status_code == 403 and r.json()["error"] == "open_pilot_closed"
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email IN ('after.close@example.test', 'google.closed@example.test')").fetchone()[0] == 0
        # an address on the pilot list is not an open sign-up: unaffected
        assert _email_signup(c, box, LISTED).status_code == 201
        # reopen: works again at once
        r = _set(c, h, True, "reopen after the test")
        assert r.status_code == 200 and r.json()["effective"] is True
        assert c.get("/api/v2/auth/options").json()["open_pilot"] is True
        assert _email_signup(c, box, "after.open@example.test").status_code == 201
        # audit: registration.close and registration.open with from, to and the reason; flag.set by the database
        close = _audits(prod_db, "registration.close")
        assert close[-1][0] == "success" and close[-1][1]["from"] is True and close[-1][1]["to"] is False and close[-1][1]["reason"] == "pause sign-ups for testing"
        assert _audits(prod_db, "registration.open")[-1][1]["to"] is True
        flag = [d for o, d in _audits(prod_db, "flag.set") if o == "success"]
        assert [x["to"] for x in flag][-2:] == [False, True] and flag[-1]["environment"] == "prod"
        assert [d for o, d in _audits(prod_db, "pilot.open_signup") if o == "denied" and d.get("switch") == "off"]
        assert _audits(prod_db, "registration.read")
    finally:
        c.__exit__(None, None, None)


def test_switch_needs_a_fresh_step_up_and_is_rate_limited(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h = _admin(c, prod_db)
        with _db(prod_db, autocommit=True) as conn:
            conn.execute(
                "UPDATE mb_auth.sessions SET auth_at = now() - interval '20 minutes', mfa_at = now() - interval '6 minutes', reauth_at = NULL WHERE user_id = (SELECT id FROM mb.users WHERE email = %s)",
                (ADMIN,),
            )
        r = _set(c, h, False)
        assert r.status_code == 403 and r.json()["error"] == "step_up_required"
        assert _reg(c, h).status_code == 200 and _reg(c, h).json()["switch"] is True  # reading needs no step-up; nothing changed
        assert [d for o, d in _audits(prod_db, "registration.change") if o == "denied"][-1]["reason"] == "step_up_required"
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb_auth.sessions SET mfa_at = now() WHERE user_id = (SELECT id FROM mb.users WHERE email = %s)", (ADMIN,))
        for i in range(10):
            assert _set(c, h, i % 2 == 1).status_code == 200, i
        r = _set(c, h, True)
        assert r.status_code == 429 and r.json()["error"] == "rate_limited"
        assert [d for o, d in _audits(prod_db, "registration.change") if o == "denied"][-1]["reason"] == "rate_limited"
        # the generic Platform settings list neither shows nor changes the key
        assert "registration.open_pilot" not in {i["key"] for i in c.get("/api/v2/admin/flags", headers=h).json()["items"]}
        assert c.put("/api/v2/admin/flags/registration.open_pilot", json={"value": False}, headers=h).status_code == 404
        assert c.delete("/api/v2/admin/flags/registration.open_pilot", headers=h).status_code == 404
    finally:
        c.__exit__(None, None, None)


def test_the_environment_always_wins(prod_db, monkeypatch):  # noqa: F811
    # open pilot off in the environment: the switch on opens nothing, and changing it changes no environment value
    c, box, g = _client(monkeypatch, SAAS_FLAG_OPEN_PILOT="off")
    try:
        h = _admin(c, prod_db)
        v = _reg(c, h).json()
        assert (v["switch"], v["effective"], v["reason"]) == (True, False, "server_off")
        r = _set(c, h, True, "try to open while the server is off")
        assert r.status_code == 200 and r.json()["effective"] is False and r.json()["reason"] == "server_off"
        assert c.get("/api/v2/auth/options").json()["open_pilot"] is False
        r = c.post("/api/v2/auth/register/start", json={"email": "env.off@example.test", "password": GOOD_PW, "display_name": "X", "accept_terms": True})
        assert r.status_code == 202 and "flow_id" in r.json()  # the same neutral answer as before P4.1, no account
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.users WHERE email = 'env.off@example.test'").fetchone()[0] == 0
        import os

        assert os.environ["SAAS_FLAG_OPEN_PILOT"] == "off"
    finally:
        c.__exit__(None, None, None)


def test_registration_switch_reader_fails_closed_and_reads_the_environment_override(prod_db):  # noqa: F811
    with _db(prod_db, autocommit=True) as conn:
        assert conn.execute("SELECT mb.registration_switch('prod'), mb.registration_switch('test')").fetchone() == (True, True)
        conn.execute("SET search_path = mb, public")  # the override guard calls flag_value_check unqualified
        conn.execute("INSERT INTO mb.flag_overrides (flag_key, environment, value) VALUES ('registration.open_pilot', 'prod', 'false')")
        assert conn.execute("SELECT mb.registration_switch('prod'), mb.registration_switch('test')").fetchone() == (False, True)
    with psycopg.connect(prod_db, autocommit=True) as conn:
        for role in ("mb_auth", "mb_app"):
            with conn.transaction():
                conn.execute(f"SET LOCAL ROLE {role}")
                assert conn.execute("SELECT mb.registration_switch('prod')").fetchone()[0] is False
                try:
                    with conn.transaction():
                        conn.execute("SELECT value FROM mb.flag_overrides WHERE flag_key = 'registration.open_pilot'").fetchall()
                    assert role == "mb_app"  # mb_app reads overrides only through RLS; the sign-in role cannot read them at all
                except psycopg.errors.InsufficientPrivilege:
                    assert role == "mb_auth"


# ------------------------------------------------------------------ provider status


def test_provider_status_reads_the_f0_registry_without_secrets(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h = _admin(c, prod_db)
        r = c.get("/api/v2/admin/platform/providers", headers=h)
        assert r.status_code == 200, r.text
        body = r.json()
        slots = {i["slot"]: i for i in body["items"]}
        assert len(slots) == 18 and {"email_otp", "payments", "ai_models", "document_storage"} <= set(slots)
        assert slots["email_otp"]["adapter"] == "resend" and slots["email_otp"]["status"] == "working"
        for i in body["items"]:
            assert set(i) == {"slot", "service", "service_name", "interface", "adapter", "status", "activation", "available", "capabilities", "reason"}
            assert set(i["capabilities"]) <= {"runs_on", "region", "cost"}
        text = r.text
        for secret in ("re_test_only_not_a_key", "SAAS_FIELD_KEY", "SAAS_JWT_SECRET", "http://", "https://"):
            assert secret not in text, secret
        assert sum(body["counts"].values()) == 18
        assert _audits(prod_db, "providers.read")[-1][1]["slots"] == 18
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ migration


def _shape(conn) -> tuple:
    tables = conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth')").fetchone()[0]
    fns = sorted(
        r[0]
        for r in conn.execute(
            "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND p.proname IN ('adm_platform_list', 'registration_switch')"
        )
    )
    flag = conn.execute("SELECT count(*) FROM mb.feature_flags WHERE key = 'registration.open_pilot'").fetchone()[0]
    return tables, fns, flag


def test_0057_adds_no_table_and_its_down_script_and_re_apply_round_trip(prod_db):  # noqa: F811
    with psycopg.connect(prod_db, autocommit=True) as conn:
        up = _shape(conn)
        assert up[1:] == (["adm_platform_list", "registration_switch"], 1)
        conn.execute(DOWN.read_text())
        down = _shape(conn)
        assert down == (up[0], [], 0)  # same table count: 0057 adds no table
        assert conn.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = 'migrations/0057_p4_1_platform_admin_lists.sql'").fetchone()[0] == 0
        with conn.transaction():
            conn.execute(MIGRATION.read_text())
        assert _shape(conn) == up
        owner = conn.execute("SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.proname = 'adm_platform_list'").fetchone()[0]
        assert owner == "mb_definer"  # apply_definer_exemptions() ran, as for every definer function
        acl = conn.execute(
            "SELECT has_function_privilege('mb_auth', 'mb.adm_platform_list(text, jsonb)', 'EXECUTE'), has_function_privilege('mb_app', 'mb.adm_platform_list(text, jsonb)', 'EXECUTE')"
        ).fetchone()
        assert acl == (False, True)
