"""P4.2 Platform Admin record lifecycle (migration 0058, platform_admin.py, bootstrap protect-platform-admins;
owner-approved consolidated assessment 2026-12-28, P4 Phase 2 with the recommended options, admin-lifecycle
PLAN.md sections 5, 8, 10, 11 and 12). Production-shaped app (SAAS_ENV=prod, invite pilot and open pilot on, a
fake Resend and a fake Google); synthetic @example.test addresses only.

Covers: Suspend, Reactivate, Archive, Unarchive for accounts and organisations, Archive and Unarchive for doctors
and applications (preconditions, nothing deleted, Archived chip and counts); a fresh step-up and a reason for every
change, denied attempts audited; self, last admin and protected accounts refused; bulk archive (cap, all or
nothing, rate limit); View details and View activity (audited, no details values); non-admins refused at the API
and in the database; the platform admin lock by user id (third admin refused in the database and at the API, the
owner's terminal path); and the 0058 down script and re-apply (93 to 92 to 93 tables)."""

from __future__ import annotations

import json
import uuid
from pathlib import Path

import psycopg
import pytest

from medbridge.saas import bootstrap
from medbridge.saas.review import hash_password

from . import later_migrations
from .access_support import PLATFORM, sign_in_and_enrol
from .m10_support import GOOD_PW
from .test_p4_1_platform_admin import _list, _staff, _tenant
from .test_pilot_open import _audits, _bearer, _client, _email_signup
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

ROOT = Path(__file__).resolve().parents[2]
MIGRATION = ROOT / "db" / "migrations" / "0058_p4_2_admin_lifecycle.sql"
DOWN = ROOT / "db" / "rollback" / "0058_p4_2_admin_lifecycle.down.sql"
WHY = "closing a synthetic test record"


def _admin(c, url: str, email: str = "p42.admin@example.test", real: bool = False) -> tuple[dict, str]:
    uid = _staff(url, email, "platform_admin", name="Platform admin P42")
    if real:  # the owner's accounts are real (not synthetic): protect-platform-admins only takes those
        with _db(url, autocommit=True) as conn:
            conn.execute("UPDATE mb.users SET is_synthetic = false WHERE id = %s", (uid,))
    return {"Authorization": sign_in_and_enrol(c, email)["Authorization"]}, uid


def _user(url: str, email: str, name: str, status: str = "active") -> str:
    uid = str(uuid.uuid4())
    with _db(url, autocommit=True) as conn:
        conn.execute(
            "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic, status) VALUES (%s, %s, %s, %s, true, %s)", (uid, f"local:{uid}", email, name, status)
        )
        conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'staff_reset')", (uid, hash_password(GOOD_PW)))
    return uid


def _act(c, h, kind: str, rid: str, action: str, reason: str = WHY):
    return c.post(f"/api/v2/admin/platform/lifecycle/{kind}/{rid}", json={"action": action, "reason": reason}, headers=h)


def _status(url: str, uid: str) -> str:
    with _db(url) as conn:
        return conn.execute("SELECT status::text FROM mb.users WHERE id = %s", (uid,)).fetchone()[0]


def _stale_step_up(url: str, uid: str) -> None:
    with _db(url, autocommit=True) as conn:
        conn.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '6 minutes', reauth_at = NULL WHERE user_id = %s", (uid,))


def _fresh_step_up(url: str, uid: str) -> None:
    with _db(url, autocommit=True) as conn:
        conn.execute("UPDATE mb_auth.sessions SET mfa_at = now() WHERE user_id = %s", (uid,))


# ------------------------------------------------------------------ accounts


def test_account_suspend_archive_unarchive_reactivate_with_step_up_reason_and_audit(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h, me = _admin(c, prod_db)
        r = _email_signup(c, box, "p42.person@example.test")
        assert r.status_code == 201, r.text
        person = _bearer(r)
        with _db(prod_db) as conn:
            uid = str(conn.execute("SELECT id FROM mb.users WHERE email = 'p42.person@example.test'").fetchone()[0])
        login = {"email": "p42.person@example.test", "password": GOOD_PW}
        assert c.get("/api/v2/me", headers=person).status_code == 200 and c.post("/api/v2/auth/password/login", json=login).status_code == 200
        # a reason of 5 to 200 characters; an unknown action or kind is refused before anything changes
        assert _act(c, h, "accounts", uid, "suspend", "x").status_code == 422
        assert _act(c, h, "accounts", uid, "delete").status_code == 422
        assert _act(c, h, "patients", uid, "suspend").status_code == 404
        assert _act(c, h, "accounts", "not-a-uuid", "suspend").status_code == 404
        # archive straight from active: refused (suspend first)
        r = _act(c, h, "accounts", uid, "archive")
        assert r.status_code == 409 and "suspend it first" in r.json()["message"].lower()
        # suspend: sign-in off now, every session ended, the pilot marker revoked
        r = _act(c, h, "accounts", uid, "suspend")
        assert r.status_code == 200 and r.json() == {"ok": True, "status": "suspended", "archived": False, "changed": True}
        assert _status(prod_db, uid) == "suspended" and c.get("/api/v2/me", headers=person).status_code != 200
        assert c.post("/api/v2/auth/password/login", json=login).status_code != 200
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (uid,)).fetchone()[0] == 0
            assert conn.execute("SELECT revoked_at IS NOT NULL FROM mb_auth.pilot_accounts WHERE user_id = %s", (uid,)).fetchone()[0] is True
        assert _act(c, h, "accounts", uid, "suspend").json()["changed"] is False  # a repeat changes nothing
        # archive: hidden from Active and Suspended, shown under Archived; the record itself is unchanged
        assert _act(c, h, "accounts", uid, "archive").json()["archived"] is True
        assert _status(prod_db, uid) == "suspended"
        body = _list(c, h, "accounts", status="archived").json()
        assert [i["email"] for i in body["items"]] == ["p42.person@example.test"] and body["items"][0]["archived"] is True
        assert body["counts"]["archived"] == 1 and body["counts"]["suspended"] == 0
        assert "p42.person@example.test" not in {i["email"] for i in _list(c, h, "accounts", status="suspended").json()["items"]}
        assert "p42.person@example.test" in {i["email"] for i in _list(c, h, "accounts", status="all").json()["items"]}
        # reactivate while archived: refused; unarchive returns it to Suspended; then reactivate
        assert _act(c, h, "accounts", uid, "reactivate").status_code == 409
        assert _act(c, h, "accounts", uid, "unarchive").json()["changed"] is True
        assert "p42.person@example.test" in {i["email"] for i in _list(c, h, "accounts", status="suspended").json()["items"]}
        assert _act(c, h, "accounts", uid, "reactivate").json() == {"ok": True, "status": "active", "archived": False, "changed": True}
        assert _status(prod_db, uid) == "active"
        with _db(prod_db) as conn:
            assert conn.execute("SELECT revoked_at FROM mb_auth.pilot_accounts WHERE user_id = %s", (uid,)).fetchone()[0] is None
        # audit: one row per change with the reason, from and to; the actor is the admin
        with _db(prod_db) as conn:
            rows = conn.execute(
                "SELECT action, actor_user_id::text, entity_id, details FROM mb.audit_log WHERE entity_type = 'account' AND outcome = 'success' AND action LIKE 'account.%%' ORDER BY id"
            ).fetchall()
        assert [r[0] for r in rows] == ["account.suspend", "account.archive", "account.unarchive", "account.reactivate"]
        assert all(r[1] == me and r[2] == uid and r[3]["reason"] == WHY for r in rows)
        assert [(r[3]["from"], r[3]["to"]) for r in rows] == [("active", "suspended"), ("suspended", "archived"), ("archived", "suspended"), ("suspended", "active")]
        # a stale step-up: refused, nothing changed, audited as denied
        _stale_step_up(prod_db, me)
        r = _act(c, h, "accounts", uid, "suspend")
        assert r.status_code == 403 and r.json()["error"] == "step_up_required" and _status(prod_db, uid) == "active"
        assert [d for o, d in _audits(prod_db, "account.suspend") if o == "denied"][-1]["reason"] == "step_up_required"
    finally:
        c.__exit__(None, None, None)


def test_own_account_and_last_platform_admin_are_refused(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h, me = _admin(c, prod_db)
        r = _act(c, h, "accounts", me, "suspend")
        assert r.status_code == 409 and "own account" in r.json()["message"]
        assert [d for o, d in _audits(prod_db, "account.suspend") if o == "denied"][-1]["reason"] == "refused"
        # another platform admin can be suspended while this one stays active; the last one cannot be left alone
        other = _staff(prod_db, "p42.other@example.test", "platform_admin")
        assert _act(c, h, "accounts", other, "suspend").status_code == 200
        third = _staff(prod_db, "p42.third@example.test", "platform_admin")
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb.users SET status = 'suspended' WHERE id = %s", (me,))  # leave `third` as the only active admin
        with psycopg.connect(prod_db, autocommit=True) as conn:
            # the database itself: an admin session (me) suspending the last active admin is refused
            with conn.transaction():
                conn.execute("SET LOCAL ROLE mb_app")
                conn.execute(
                    "SELECT set_config('app.user_id', %s, true), set_config('app.tenant_id', %s, true), set_config('app.roles', 'platform_admin', true),"
                    " set_config('app.aal', 'aal2', true), set_config('app.step_up', 'on', true)",
                    (me, PLATFORM),
                )
                with pytest.raises(psycopg.errors.RaiseException):
                    with conn.transaction():
                        conn.execute("SELECT mb.adm_lifecycle('account', %s, 'suspend', 'test the last admin rule')", (third,))
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ organisations, doctors, applications


def test_organisation_doctor_and_application_archive_rules(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h, _me = _admin(c, prod_db)
        clinic = _tenant(prod_db, "clinic", "Closing Synthetic Clinic", "closing-synthetic")
        owner = _user(prod_db, "p42.clinicowner@example.test", "Clinic Owner")
        doc_user = _user(prod_db, "p42.doc@example.test", "Dr Closing")
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("SET search_path = mb, public")
            conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'tenant_admin')", (clinic, owner))
            doctor = str(
                conn.execute(
                    "INSERT INTO mb.doctors (tenant_id, user_id, display_name, status, council, registration_number, verified_at, is_synthetic)"
                    " VALUES (%s, %s, 'Dr Closing Synthetic', 'verified', 'TSMC', 'SYN-4201', now(), true) RETURNING id",
                    (clinic, doc_user),
                ).fetchone()[0]
            )
            apps = {}
            for key, status in (("pending", "pending"), ("rejected", "rejected")):
                aid = str(uuid.uuid4())
                conn.execute(
                    "INSERT INTO mb.onboarding_applications (id, kind, email, details, status, reviewed_by, reviewed_at)"
                    " VALUES (%s, 'doctor', %s, %s::jsonb, %s, %s, CASE WHEN %s = 'pending' THEN NULL ELSE now() END)",
                    (aid, f"p42.apply.{key}@example.test", json.dumps({"full_name": f"Applicant {key}"}), status, None if status == "pending" else _me, status),
                )
                apps[key] = aid
        # organisation: archive only when suspended, with no active member (with an active account)
        assert _act(c, h, "clinics", clinic, "archive").status_code == 409
        assert _act(c, h, "clinics", clinic, "suspend").json()["status"] == "suspended"
        r = _act(c, h, "clinics", clinic, "archive")
        assert r.status_code == 409 and "active members" in r.json()["message"]
        # doctor: a verified doctor in an active practice cannot be archived; the practice is now closed, so it can
        assert _act(c, h, "doctors", doctor, "suspend").status_code == 409  # doctors are suspended in Doctor checks, not here
        assert _act(c, h, "doctors", doctor, "archive").json()["archived"] is True
        d = _list(c, h, "doctors", status="archived").json()
        assert [x["display_name"] for x in d["items"]] == ["Dr Closing Synthetic"] and d["counts"]["archived"] == 1 and d["counts"]["verified"] == 0
        assert _act(c, h, "accounts", owner, "suspend").status_code == 200  # the owner's account off: no active member left
        assert _act(c, h, "clinics", clinic, "archive").json()["archived"] is True
        k = _list(c, h, "clinics", status="archived").json()
        assert [x["name"] for x in k["items"]] == ["Closing Synthetic Clinic"] and k["counts"]["suspended"] == 0
        assert "Closing Synthetic Clinic" not in [x["name"] for x in _list(c, h, "clinics", status="suspended").json()["items"]]
        assert _act(c, h, "clinics", clinic, "reactivate").status_code == 409  # unarchive first
        assert _act(c, h, "clinics", clinic, "unarchive").json()["changed"] is True
        assert _act(c, h, "clinics", clinic, "reactivate").json()["status"] == "active"
        # applications: a pending one is decided first; a rejected one is archived; nothing is deleted
        assert _act(c, h, "applications", apps["pending"], "archive").status_code == 409
        assert _act(c, h, "applications", apps["rejected"], "archive").json()["archived"] is True
        a = _list(c, h, "applications", status="archived").json()
        assert [x["email"] for x in a["items"]] == ["p42.apply.rejected@example.test"] and a["counts"]["rejected"] == 0
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.onboarding_applications").fetchone()[0] == 2
            assert conn.execute("SELECT count(*) FROM mb.doctors WHERE id = %s AND status = 'verified'", (doctor,)).fetchone()[0] == 1
            assert conn.execute("SELECT status::text FROM mb.tenants WHERE id = %s", (clinic,)).fetchone()[0] == "active"
        with _db(prod_db) as conn:
            acts = {r[0] for r in conn.execute("SELECT action FROM mb.audit_log WHERE outcome = 'success'").fetchall()}
        assert {"clinic.suspend", "clinic.archive", "clinic.unarchive", "clinic.reactivate", "doctor.archive", "application.archive"} <= acts
    finally:
        c.__exit__(None, None, None)


def test_bulk_archive_is_capped_all_or_nothing_and_rate_limited(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h, me = _admin(c, prod_db)
        ids = [_user(prod_db, f"p42.bulk{i}@example.test", f"Bulk {i}", "suspended") for i in range(4)]
        active = _user(prod_db, "p42.bulk.active@example.test", "Bulk Active")
        bulk = "/api/v2/admin/platform/lifecycle/accounts/bulk-archive"
        assert c.post(bulk, json={"ids": [str(uuid.uuid4())] * 26, "reason": WHY}, headers=h).status_code == 422  # at most 25
        # one active row in the request: nothing is archived, and the refusal names that row
        r = c.post(bulk, json={"ids": [*ids, active], "reason": WHY}, headers=h)
        assert r.status_code == 409 and active in r.json()["message"]
        assert _list(c, h, "accounts", status="archived").json()["counts"]["archived"] == 0
        r = c.post(bulk, json={"ids": ids, "reason": WHY}, headers=h)
        assert r.status_code == 200 and r.json() == {"ok": True, "rows": 4, "changed": 4}
        assert _list(c, h, "accounts", status="archived").json()["counts"]["archived"] == 4
        b = _audits(prod_db, "bulk.archive")
        assert b[-1][0] == "success" and b[-1][1]["rows"] == 4 and b[-1][1]["reason"] == WHY
        assert len([d for o, d in _audits(prod_db, "account.archive") if o == "success"]) == 4
        # at most 5 successful bulk archives an hour per admin (repeats change nothing but still count)
        for _ in range(4):
            assert c.post(bulk, json={"ids": ids[:1], "reason": WHY}, headers=h).status_code == 200
        r = c.post(bulk, json={"ids": ids[:1], "reason": WHY}, headers=h)
        assert r.status_code == 429 and r.json()["error"] == "rate_limited"
        assert [d for o, d in _audits(prod_db, "bulk.archive") if o == "denied"][-1]["reason"] == "rate_limited"
        # a stale step-up refuses bulk too
        _stale_step_up(prod_db, me)
        assert c.post(bulk, json={"ids": ids[:1], "reason": WHY}, headers=h).json()["error"] == "step_up_required"
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ details and activity


def test_view_details_and_activity_are_audited_and_show_no_detail_values(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h, me = _admin(c, prod_db)
        uid = _user(prod_db, "p42.viewed@example.test", "Viewed Person")
        assert _act(c, h, "accounts", uid, "suspend", "secret words in a reason").status_code == 200
        d = c.get(f"/api/v2/admin/platform/accounts/{uid}", headers=h)
        assert d.status_code == 200, d.text
        body = d.json()
        assert body["email"] == "p42.viewed@example.test" and body["status"] == "suspended" and body["protected"] is False and body["self"] is False
        assert set(body["linked"]) == {"patient_profiles", "doctor_records", "applications"}
        a = c.get(f"/api/v2/admin/platform/accounts/{uid}/activity", headers=h)
        assert a.status_code == 200
        items = a.json()["items"]
        assert [i["action"] for i in items][:2] == ["account.details_read", "account.suspend"] and a.json()["next_cursor"] is None
        assert items[1]["actor"] == "Platform admin P42" and items[1]["outcome"] == "success"
        assert "secret words" not in a.text and "details" not in items[0]  # never the details values
        assert _audits(prod_db, "account.details_read")[-1][0] == "success" and _audits(prod_db, "account.activity_read")[-1][1]["returned"] == len(items)
        assert c.get(f"/api/v2/admin/platform/accounts/{uuid.uuid4()}", headers=h).status_code == 404
        assert c.get(f"/api/v2/admin/platform/accounts/{uid}/activity?cursor=x", headers=h).status_code == 422
        # paging: 25 a page
        with _db(prod_db, autocommit=True) as conn:
            for _i in range(30):
                conn.execute(
                    "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, entity_id, outcome, details) VALUES (%s, %s, 'test.event', 'user', %s, 'success', '{}')",
                    (PLATFORM, uid, uid),
                )
        p1 = c.get(f"/api/v2/admin/platform/accounts/{uid}/activity", headers=h).json()
        p2 = c.get(f"/api/v2/admin/platform/accounts/{uid}/activity?cursor={p1['next_cursor']}", headers=h).json()
        assert len(p1["items"]) == 25 and p1["next_cursor"] == "25" and len(p2["items"]) >= 5
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ who may


def test_non_admins_are_refused_at_the_api_and_in_the_database(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h, me = _admin(c, prod_db)
        uid = _user(prod_db, "p42.target@example.test", "Target Person")
        clinic = _tenant(prod_db, "clinic", "Refused P42 Clinic", "refused-p42")
        others = {}
        for role, tenant in (("platform_support", PLATFORM), ("auditor", PLATFORM), ("tenant_admin", clinic)):
            email = f"p42.{role}@example.test"
            _staff(prod_db, email, role, tenant)
            others[role] = {"Authorization": sign_in_and_enrol(c, email)["Authorization"], "X-MB-Tenant": tenant}
        patient = _bearer(_email_signup(c, box, "p42.patient@example.test"))
        for who, hh in [*others.items(), ("patient", patient)]:
            assert _act(c, hh, "accounts", uid, "suspend").status_code == 403, who
            assert c.post("/api/v2/admin/platform/lifecycle/accounts/bulk-archive", json={"ids": [uid], "reason": WHY}, headers=hh).status_code == 403, who
            assert c.get(f"/api/v2/admin/platform/accounts/{uid}", headers=hh).status_code == 403, who
            assert c.get(f"/api/v2/admin/platform/accounts/{uid}/activity", headers=hh).status_code == 403, who
        assert _act(c, {}, "accounts", uid, "suspend").status_code == 401
        assert _status(prod_db, uid) == "active"
        assert {d["reason"] for o, d in _audits(prod_db, "account.suspend") if o == "denied"} == {"not_platform_admin"}
        # the database refuses on its own: platform support, an unknown user, aal1, no step-up; mb_app cannot touch the table
        with _db(prod_db) as conn:
            support = conn.execute("SELECT id FROM mb.users WHERE email = 'p42.platform_support@example.test'").fetchone()[0]
        with psycopg.connect(prod_db, autocommit=True) as conn:
            for user, aal, step, want in (
                (support, "aal2", "on", "forbidden"),
                (None, "aal2", "on", "forbidden"),
                (me, "aal1", "on", "forbidden"),
                (me, "aal2", "off", "step_up_required"),
            ):
                with conn.transaction():
                    conn.execute("SET LOCAL ROLE mb_app")
                    conn.execute(
                        "SELECT set_config('app.user_id', %s, true), set_config('app.tenant_id', %s, true), set_config('app.aal', %s, true), set_config('app.step_up', %s, true)",
                        (str(user or uuid.uuid4()), PLATFORM, aal, step),
                    )
                    for sql in (
                        "SELECT mb.adm_lifecycle('account', %s, 'suspend', 'database check')",
                        "SELECT mb.adm_lifecycle_bulk('account', ARRAY[%s]::uuid[], 'database check')",
                    ):
                        try:
                            with conn.transaction():
                                conn.execute(sql, (uid,))
                            raise AssertionError("the database must refuse")
                        except psycopg.errors.RaiseException as e:
                            assert str(e.diag.message_primary).startswith(want), (user, aal, step, e.diag.message_primary)
                    with pytest.raises(psycopg.errors.InsufficientPrivilege):
                        with conn.transaction():
                            conn.execute("SELECT * FROM mb.admin_record_state")
        assert _status(prod_db, uid) == "active"
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ the platform admin lock (protected accounts)


def test_platform_admin_locked_to_the_two_protected_accounts_by_user_id(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h1, a1 = _admin(c, prod_db, "p42.owner1@example.test", real=True)
        h2, a2 = _admin(c, prod_db, "p42.owner2@example.test", real=True)
        third = _staff(prod_db, "p42.third@example.test", "platform_admin")
        with _db(prod_db) as conn:
            m3 = str(conn.execute("SELECT id FROM mb.memberships WHERE user_id = %s AND role_code = 'platform_admin'", (third,)).fetchone()[0])
        # the owner's terminal refuses unless exactly two active platform admin roles exist, both real (here three)
        with pytest.raises(bootstrap.BootstrapError, match="exactly two"):
            bootstrap.protect_platform_admins(prod_db)
        r = c.post(f"/api/v2/admin/members/{m3}/status", json={"status": "suspended"}, headers=h1)  # the extra role off first
        assert r.status_code == 200, r.text
        assert bootstrap.protect_platform_admins(prod_db) == 2
        assert bootstrap.status(prod_db)["protected_admins"] == 2
        with _db(prod_db) as conn:
            rows = conn.execute("SELECT entity_id::text, protected FROM mb.admin_record_state WHERE protected ORDER BY entity_id").fetchall()
            assert sorted(r[0] for r in rows) == sorted([a1, a2])
            assert "@" not in json.dumps([list(r) for r in conn.execute("SELECT * FROM mb.admin_record_state").fetchall()], default=str)  # no address stored
            assert conn.execute("SELECT details FROM mb.audit_log WHERE action = 'platform.protect_admins'").fetchone()[0] == {"protected": 2, "by": "owner terminal"}
        # API: the other admin cannot suspend, archive or end the role of a protected account
        r = _act(c, h2, "accounts", a1, "suspend")
        assert r.status_code == 409 and r.json()["error"] == "protected_account"
        assert [d for o, d in _audits(prod_db, "account.suspend") if o == "denied"][-1]["reason"] == "protected_account"
        with _db(prod_db) as conn:
            m1 = str(conn.execute("SELECT id FROM mb.memberships WHERE user_id = %s AND role_code = 'platform_admin'", (a1,)).fetchone()[0])
        r = c.post(f"/api/v2/admin/members/{m1}/status", json={"status": "suspended"}, headers=h2)
        assert r.status_code == 409 and r.json()["error"] == "protected_account"
        # the list marks them, so the screen hides their actions
        rows = {i["id"]: i for i in _list(c, h1, "accounts", status="all").json()["items"]}
        assert rows[a1]["protected"] and rows[a1]["self"] and rows[a2]["protected"] and not rows[a2]["self"] and not rows[third]["protected"]
        # third admin, API: its platform admin role cannot come back
        r = c.post(f"/api/v2/admin/members/{m3}/status", json={"status": "active"}, headers=h1)
        assert r.status_code == 409 and r.json()["error"] == "protected_account"
        # third admin, database: no insert, role change or reactivation, whoever writes it (even a DBA session)
        for sql, args in (
            ("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'platform_admin')", (PLATFORM, _user(prod_db, "p42.fourth@example.test", "Fourth"))),
            ("UPDATE mb.memberships SET status = 'active' WHERE id = %s", (m3,)),
        ):
            with _db(prod_db) as conn, pytest.raises(psycopg.errors.RaiseException, match="locked"):
                conn.execute("SET search_path = mb, public")
                conn.execute(sql, args)
        # protected rows, database: no web role and no definer function may change them; the owner's terminal may
        with _db(prod_db) as conn, pytest.raises(psycopg.errors.RaiseException, match="protected"):
            conn.execute("UPDATE mb.users SET status = 'suspended' WHERE id = %s", (a2,))
        with _db(prod_db) as conn, pytest.raises(psycopg.errors.RaiseException, match="protected"):
            conn.execute("UPDATE mb.users SET email = 'moved@example.test' WHERE id = %s", (a2,))
        with _db(prod_db) as conn, pytest.raises(psycopg.errors.RaiseException, match="protected"):
            conn.execute("SET search_path = mb, public")
            conn.execute("UPDATE mb.memberships SET status = 'deleted' WHERE id = %s", (m1,))
        with psycopg.connect(prod_db, autocommit=True) as conn:
            # the sign-in role (it writes users, as the pilot revoke does): claiming the terminal does not help
            with conn.transaction():
                conn.execute("SET LOCAL ROLE mb_auth")
                conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
                with pytest.raises(psycopg.errors.RaiseException, match="protected"), conn.transaction():
                    conn.execute("UPDATE mb.users SET status = 'suspended' WHERE id = %s", (a1,))
            # what every definer function runs as (mb_definer), which never sets the terminal flag
            for sql, args in (
                ("UPDATE mb.users SET status = 'suspended' WHERE id = %s", (a1,)),
                ("UPDATE mb.memberships SET status = 'suspended' WHERE id = %s", (m1,)),
                ("UPDATE mb.admin_record_state SET protected = false WHERE entity_id = %s", (a1,)),
                ("INSERT INTO mb.admin_record_state (entity_kind, entity_id, protected, protected_at) VALUES ('account', %s, true, now())", (third,)),
                ("DELETE FROM mb.admin_record_state WHERE entity_id = %s", (a1,)),
            ):
                with conn.transaction():
                    conn.execute("SET LOCAL ROLE mb_definer")
                    conn.execute("SET LOCAL search_path = mb, public")
                    with pytest.raises(psycopg.errors.RaiseException), conn.transaction():
                        conn.execute(sql, args)
        with _db(prod_db) as conn:  # the owner's terminal (bootstrap sets app.owner_terminal): the recovery path stays
            conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
            conn.execute("UPDATE mb.users SET status = 'suspended' WHERE id = %s", (a2,))
            conn.rollback()
        assert _status(prod_db, a2) == "active"
        # unprotect (owner's terminal): the lock is off and a third admin can be made again
        assert bootstrap.unprotect_platform_admins(prod_db) == 2
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("SET search_path = mb, public")
            conn.execute("UPDATE mb.memberships SET status = 'active' WHERE id = %s", (m3,))
        assert _audits(prod_db, "platform.unprotect_admins")[-1][1]["cleared"] == 2
    finally:
        c.__exit__(None, None, None)


def test_bootstrap_cli_protect_needs_its_confirmation(prod_db, monkeypatch, capsys):  # noqa: F811
    monkeypatch.setattr(bootstrap.prod_guard, "require_database_role", lambda *_a, **_k: None)
    assert bootstrap.main(["protect-platform-admins"]) == 2
    assert "protect the platform admin accounts" in capsys.readouterr().err
    assert bootstrap.main(["unprotect-platform-admins", "--confirm", "nope"]) == 2
    assert bootstrap.main(["protect-platform-admins", "--confirm", bootstrap.CONFIRM_PROTECT]) == 3  # no admins: refused, nothing changed
    assert "exactly two" in capsys.readouterr().err


# ------------------------------------------------------------------ migration


def _shape(conn) -> tuple:
    tables = conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth')").fetchone()[0]
    # the backup's table count (scripts/review-table-counts.sh: schemas mb, mb_auth and mb_meta)
    mb = conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth', 'mb_meta')").fetchone()[0]
    fns = sorted(
        r[0]
        for r in conn.execute(
            "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb'"
            " AND p.proname IN ('adm_lifecycle', 'adm_lifecycle_bulk', 'adm_account_details', 'adm_account_activity', 'is_protected_admin', 'platform_admin_lock_armed',"
            " 'adm_archived', 'adm_owner_terminal', 'platform_admin_lock_guard', 'protected_user_guard', 'admin_record_state_guard')"
        )
    )
    trg = sorted(r[0] for r in conn.execute("SELECT tgname FROM pg_trigger WHERE tgname IN ('platform_admin_lock_trg', 'protected_user_trg', 'admin_record_state_guard_trg')"))
    idx = conn.execute("SELECT count(*) FROM pg_indexes WHERE indexname = 'audit_entity_idx'").fetchone()[0]
    return tables, mb, fns, trg, idx


def test_0058_adds_one_table_and_its_down_script_and_re_apply_round_trip(prod_db):  # noqa: F811
    with psycopg.connect(prod_db, autocommit=True) as conn:
        # saas-int: migrations of other milestones after 0059 (0060 and later) come off first, newest first, with their
        # own down scripts, and go back at the end (later_migrations.py); every assertion below is unchanged
        head = conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth', 'mb_meta')").fetchone()[0]
        rest = later_migrations.take_off(conn, "0059")
        # P4.3: 0059 sits on top of 0058; it is taken off first (its own down script) and put back at the end
        later = ROOT / "db" / "rollback" / "0059_p4_3_test_data_deletion.down.sql"
        if conn.execute("SELECT to_regclass('mb.admin_account_deletions')").fetchone()[0] is not None:
            conn.execute(later.read_text())
        up = _shape(conn)
        assert len(up[2]) == 11 and len(up[3]) == 3 and up[4] == 1
        assert up[1] == 93  # 92 tables at 0057 (backup count), plus admin_record_state
        forced = conn.execute("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'mb.admin_record_state'::regclass").fetchone()
        assert forced == (True, True)
        conn.execute(DOWN.read_text())
        down = _shape(conn)
        assert down == (up[0] - 1, 92, [], [], 0)
        assert conn.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = 'migrations/0058_p4_2_admin_lifecycle.sql'").fetchone()[0] == 0
        src = conn.execute("SELECT prosrc FROM pg_proc WHERE proname = 'adm_platform_list'").fetchone()[0]
        assert "archived" not in src and "admin_record_state" not in src  # the 0057 list function is back
        assert conn.execute("SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE proname = 'adm_platform_list'").fetchone()[0] == "mb_definer"
        with conn.transaction():
            conn.execute(MIGRATION.read_text())
        assert _shape(conn) == up
        owners = {r[0] for r in conn.execute("SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.proname IN ('adm_lifecycle', 'adm_platform_list', 'is_protected_admin')")}
        assert owners == {"mb_definer"}
        acl = conn.execute(
            "SELECT has_function_privilege('mb_app', 'mb.adm_lifecycle(text, uuid, text, text)', 'EXECUTE'), has_function_privilege('mb_auth', 'mb.adm_lifecycle(text, uuid, text, text)', 'EXECUTE'),"
            " has_table_privilege('mb_app', 'mb.admin_record_state', 'SELECT')"
        ).fetchone()
        assert acl == (True, False, False)
        with conn.transaction():
            conn.execute((ROOT / "db" / "migrations" / "0059_p4_3_test_data_deletion.sql").read_text())
        later_migrations.put_back(conn, rest)
        assert conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth', 'mb_meta')").fetchone()[0] == head
