"""GAPS milestone, step 2 fixes (migration 0070, accounts.py, app.py, platform_admin.py, bootstrap.py, jobs.py,
account_deletion.py; requirements audit 2026-12-29 rows P3-5, P42-21, 10.16, P42-28, P43-19, P43-20, P43-26).
Production-shaped app (SAAS_ENV=prod, invite pilot and open pilot on, a fake Resend and a fake Google); synthetic
@example.test addresses only.

(a) Google redirect sign-in answers back the Work with Us / Partner with Us journey kept in the one-time state.
(b) Owner-id lock: every API, definer and direct SQL path that could demote, suspend, delete, re-address, change the
    roles or the sign-in of a protected platform admin account is refused (and audited where the API sees it); only
    the owner credential with the owner's terminal flag passes; SAAS_PROTECTED_ADMIN_IDS at the API and in bootstrap.
(c) Job runner: refused on production and with the flag off; jobs registered by name, unavailable ones reported.
(d) Real-user deletion with a grace period: request, notice (EN, TE, HI, no health information), cancel, finish
    after the grace period by an admin or the job, refusals, audit; flag off answers 404.
(e) Restore rehearsal: an older copy of the database gets the P4.3 and GAPS deletions back out by replaying the
    tombstones, and the retention purge runs on the restored copy; 0070 down and re-apply round trip.
"""

from __future__ import annotations

import json
import uuid
from pathlib import Path

import psycopg
import pytest

from medbridge.saas import bootstrap, jobs
from medbridge.saas import flags as m10_flags
from medbridge.saas.review import hash_password

from .access_support import sign_in_and_enrol
from .conftest import ADMIN_URL, _url, is_superuser
from .m10_support import GOOD_PW
from .test_m10_integ import cookie_from
from .test_p4_1_platform_admin import _staff
from .test_pilot_open import _audits, _client
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

ROOT = Path(__file__).resolve().parents[2]
MIGRATION = ROOT / "db" / "migrations" / "0070_gaps_owner_lock_deletion_jobs.sql"
DOWN = ROOT / "db" / "rollback" / "0070_gaps_owner_lock_deletion_jobs.down.sql"
WHY = "the person asked to close the account"
ON = {"SAAS_FLAG_ACCOUNT_DELETION": "on"}


def _admin(c, url: str, email: str, real: bool = False) -> tuple[dict, str]:
    uid = _staff(url, email, "platform_admin", name="Platform admin GAPS")
    # never left as the synthetic seed: a production-shaped app started again in the same test refuses a database that
    # holds seed users (prod_guard C8); `real` is kept for readability at the call sites
    with _db(url, autocommit=True) as conn:
        conn.execute("UPDATE mb.users SET is_synthetic = false WHERE id = %s", (uid,))
    return {"Authorization": sign_in_and_enrol(c, email)["Authorization"]}, uid


def _person(url: str, email: str, lang: str = "en", status: str = "active", synthetic: bool = False) -> str:
    uid = str(uuid.uuid4())
    with _db(url, autocommit=True) as conn:
        conn.execute(
            "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic, status, language) VALUES (%s, %s, %s, 'Gaps Person', %s, %s, %s)",
            (uid, f"local:{uid}", email, synthetic, status, lang),
        )
        conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'staff_reset')", (uid, hash_password(GOOD_PW)))
        conn.execute("INSERT INTO mb_auth.sessions (user_id, env, expires_at) VALUES (%s, 'prod', now() + interval '1 hour')", (uid,))
    return uid


def _protect(url: str, *uids: str) -> None:
    with _db(url, autocommit=True) as conn, conn.transaction():
        conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
        for u in uids:
            conn.execute("INSERT INTO mb.admin_record_state (entity_kind, entity_id, protected, protected_at) VALUES ('account', %s, true, now())", (u,))


def _fresh(url: str, uid: str) -> None:
    with _db(url, autocommit=True) as conn:
        conn.execute("UPDATE mb_auth.sessions SET mfa_at = now() WHERE user_id = %s", (uid,))


def _one(url: str, sql: str, args: tuple = ()):
    with _db(url) as conn:
        return conn.execute(sql, args).fetchone()


def _as_definer(url: str, sql: str, args: tuple = ()) -> None:
    with psycopg.connect(url, autocommit=True) as conn, conn.transaction():
        conn.execute("SET LOCAL ROLE mb_definer")
        conn.execute("SET LOCAL search_path = mb, public")
        conn.execute(sql, args)


def _ledger(url: str, uid: str):
    with psycopg.connect(url, autocommit=True) as conn, conn.transaction():
        conn.execute("SET LOCAL ROLE mb_definer")
        return conn.execute(
            "SELECT status, notice_sent_at IS NOT NULL, execute_after > now(), result FROM mb.admin_account_deletions WHERE user_id = %s ORDER BY created_at DESC LIMIT 1", (uid,)
        ).fetchone()


# ------------------------------------------------------------------ (a) Google redirect journey


def _google(c, g, intent: str | None, **claims):
    r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, **({"intent": intent} if intent else {})})
    assert r.status_code == 200, r.text
    bind = cookie_from(r, "mb_goidc")
    code, state = g.authorize(r.json()["auth_url"], **claims)
    return c.post("/api/v2/auth/google/callback", json={"code": code, "state": state, "apply": "clinic"}, headers={"Cookie": f"mb_goidc={bind}"})


def test_google_redirect_answers_back_the_application_journey_from_the_state_only(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        who = {"sub": "gaps-doc-1", "email": "gaps.doctor.google@example.test", "name": "Dr Gaps"}
        r = _google(c, g, "doctor", **who)  # a new applicant account (as M13), now with the journey answered back
        assert r.status_code == 201, r.text
        assert r.json()["apply"] == "doctor"
        c.cookies.clear()
        r = _google(c, g, "clinic", **who)  # the same Google account again: an existing account, another journey
        assert r.status_code == 200, r.text
        assert r.json()["apply"] == "clinic"
        assert "access_token" in r.json() or r.json().get("step") == "verify"
        c.cookies.clear()
        r = _google(c, g, None, **who)  # a plain sign-in: nothing to open, and a body value is never taken
        assert r.status_code == 200, r.text
        assert "apply" not in r.json()
        with _db(prod_db) as conn:
            rows = conn.execute("SELECT journey FROM mb_auth.google_oidc_states ORDER BY created_at").fetchall()
        assert [x[0] for x in rows] == ["doctor", "clinic", None]
        # the journey makes no account and gives no role: still one applicant account with no membership
        assert _one(prod_db, "SELECT count(*) FROM mb.users WHERE email = %s", (who["email"],))[0] == 1
        assert _one(prod_db, "SELECT count(*) FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id WHERE u.email = %s", (who["email"],))[0] == 0
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ (b) owner-id lock, every path


def test_owner_lock_refuses_every_path_and_audits_what_the_api_sees(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch, **ON, SAAS_FLAG_ADMIN_DELETION="on")
    try:
        h1, a1 = _admin(c, prod_db, "gaps.owner1@example.test", real=True)
        h2, a2 = _admin(c, prod_db, "gaps.owner2@example.test", real=True)
        with _db(prod_db, autocommit=True) as conn:  # a second factor kinds to protect: a passkey row and a Google link
            conn.execute(
                "INSERT INTO mb_auth.webauthn_credentials (user_id, credential_id, public_key, label, rp_id) VALUES (%s, %s, %s, 'key', 'example.test')",
                (a1, b"gaps-credential-0001", b"pk"),
            )
            conn.execute("INSERT INTO mb_auth.google_identities (sub, user_id, email) VALUES ('gaps-owner-sub', %s, 'gaps.owner1@example.test')", (a1,))
            conn.execute("UPDATE mb.users SET phone_e164 = '+919999900001' WHERE id = %s", (a1,))
        assert bootstrap.protect_platform_admins(prod_db) == 2
        _fresh(prod_db, a2)
        with _db(prod_db) as conn:
            m1 = str(conn.execute("SELECT id FROM mb.memberships WHERE user_id = %s AND role_code = 'platform_admin'", (a1,)).fetchone()[0])
        # API: lifecycle, membership status, staff reset of the sign-in, bulk archive, P4.3 delete, GAPS delete
        refusals = [
            c.post(f"/api/v2/admin/platform/lifecycle/accounts/{a1}", json={"action": "suspend", "reason": WHY}, headers=h2),
            c.post(f"/api/v2/admin/members/{m1}/status", json={"status": "suspended"}, headers=h2),
            c.post(f"/api/v2/admin/staff/{a1}/reset-sign-in", json={"reason": "lost the authenticator app", "identity_checked": True}, headers=h2),
            c.post("/api/v2/admin/platform/lifecycle/accounts/bulk-archive", json={"ids": [a1], "reason": WHY}, headers=h2),
            c.post(f"/api/v2/admin/platform/accounts/{a1}/deletion", json={"reason": WHY}, headers=h2),
        ]
        for r in refusals:
            assert r.status_code == 409, r.text
            assert r.json()["error"] in ("protected_account", "refused"), r.text
        assert refusals[2].json()["error"] == "protected_account"
        assert refusals[4].json()["error"] == "protected_account"
        assert [d for o, d in _audits(prod_db, "staff.reset") if o == "denied"][-1]["reason"] == "protected_account"
        assert [d for o, d in _audits(prod_db, "account.delete_request") if o == "denied"][-1]["reason"] == "protected_account"
        r = c.post("/api/v2/admin/platform/test-data/preview", json={"ids": [a1]}, headers=h2)  # P4.3: never deletable
        assert r.status_code == 200 and r.json()["deletable"] is False and r.json()["token"] is None
        # the protected account itself cannot remove its own authenticator through the web either (a path with no check
        # of its own): the database refuses, the API answers 409 protected_account and audits the route
        _fresh(prod_db, a1)
        r = c.post("/api/v2/auth/mfa/remove", headers=h1)
        assert r.status_code == 409 and r.json()["error"] == "protected_account", r.text
        assert _audits(prod_db, "protected.refused")[-1] == ("denied", {"route": "/api/v2/auth/mfa/remove", "method": "POST"})
        # nothing changed
        assert _one(prod_db, "SELECT status::text, email::text, mfa_enrolled FROM mb.users WHERE id = %s", (a1,)) == ("active", "gaps.owner1@example.test", True)
        assert _one(prod_db, "SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = %s AND confirmed_at IS NOT NULL", (a1,))[0] == 1
        # database, every web role, the definer role and the owner without the flag: refused
        paths = [
            "UPDATE mb.users SET mfa_enrolled = false WHERE id = %s",
            "UPDATE mb.users SET phone_e164 = NULL WHERE id = %s",
            "UPDATE mb.users SET idp_subject = 'moved' WHERE id = %s",
            "UPDATE mb.users SET status = 'deleted' WHERE id = %s",
            "DELETE FROM mb_auth.totp_factors WHERE user_id = %s",
            "UPDATE mb_auth.totp_factors SET confirmed_at = NULL WHERE user_id = %s",
            "DELETE FROM mb_auth.passwords WHERE user_id = %s",
            "UPDATE mb_auth.passwords SET hash = '\\x00' WHERE user_id = %s",
            "UPDATE mb_auth.webauthn_credentials SET revoked_at = now() WHERE user_id = %s",
            "DELETE FROM mb_auth.webauthn_credentials WHERE user_id = %s",
            "DELETE FROM mb_auth.google_identities WHERE user_id = %s",
            "UPDATE mb.memberships SET role_code = 'platform_support' WHERE user_id = %s",
            "UPDATE mb.memberships SET status = 'suspended' WHERE user_id = %s",
            "DELETE FROM mb.memberships WHERE user_id = %s",
        ]
        checked = {True: 0, False: 0}
        owner_su = is_superuser(prod_db)
        with psycopg.connect(prod_db, autocommit=True) as conn:
            # a web role with the flag; the definer role and the owner without it (the owner login taking mb_definer up
            # with the flag is the owner terminal on a non-superuser owner, checked below)
            for role, flag in (("mb_auth", True), ("mb_definer", False), (None, False)):
                for sql in paths:
                    verb, table = sql.split()[0], sql.split()[2 if sql.startswith("DELETE") else 1]
                    # a role without the grant is refused by the grant itself (and never reaches the lock); every
                    # role that holds the grant must be stopped by the lock
                    granted = (
                        role is None
                        or conn.execute("SELECT has_table_privilege(%s, %s, %s) AND has_table_privilege(%s, %s, 'SELECT')", (role, table, verb, role, table)).fetchone()[0]
                    )
                    # a role change of any membership is refused earlier by membership_shape_guard, whoever asks
                    lock = "protected|keeps its tenant, person and role" if "role_code" in sql else "protected"
                    expected = (psycopg.errors.RaiseException, lock) if granted else (psycopg.errors.InsufficientPrivilege, "permission denied")
                    with conn.transaction():
                        if role:
                            conn.execute(f"SET LOCAL ROLE {role}")
                        conn.execute("SET LOCAL search_path = mb, public")
                        conn.execute("SELECT set_config('app.owner_terminal', 'on', true)" if flag else "SELECT 1")
                        if role is None and not owner_su:
                            # a non-superuser owner without a role: FORCE RLS (0010) hides the row, or (sign-in tables
                            # without RLS) the guard's lock check is not granted to it; either way nothing changes
                            try:
                                with conn.transaction():
                                    assert conn.execute(sql, (a1,)).rowcount == 0, sql
                            except psycopg.errors.InsufficientPrivilege as e:
                                assert "is_protected_admin" in str(e), sql
                            continue
                        with pytest.raises(expected[0], match=expected[1]), conn.transaction():
                            conn.execute(sql, (a1,))
                        checked[granted] += 1
        assert checked[True] >= len(paths)  # the definer role, and a superuser owner, without the flag: every path reaches the lock
        # the owner credential with the owner's terminal flag (the bootstrap CLI) still can: the recovery path stays
        with _db(prod_db) as conn:
            conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
            conn.execute("DELETE FROM mb_auth.totp_factors WHERE user_id = %s", (a1,))
            conn.execute("UPDATE mb.users SET mfa_enrolled = false WHERE id = %s", (a1,))
            conn.rollback()
        # a first password where none exists is not refused (after the owner's recovery the setup link works)
        with _db(prod_db, autocommit=True) as conn, conn.transaction():
            conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
            conn.execute("DELETE FROM mb_auth.passwords WHERE user_id = %s", (a2,))
        with psycopg.connect(prod_db, autocommit=True) as conn, conn.transaction():
            conn.execute("SET LOCAL ROLE mb_auth")
            conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'staff_reset')", (a2, hash_password(GOOD_PW)))
        # adm_owner_terminal: the flag counts for the owner of schema mb or a superuser, and for that login having taken
        # mb_definer up itself (the bootstrap CLI on a non-superuser owner, FORCE RLS); never for a web role
        with psycopg.connect(prod_db, autocommit=True) as conn:
            for role in ("mb_app", "mb_auth", "mb_job"):
                with conn.transaction():
                    conn.execute(f"SET LOCAL ROLE {role}")
                    conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
                    assert conn.execute("SELECT mb.adm_owner_terminal()").fetchone()[0] is False, role
            for role in (None, "mb_definer"):
                with conn.transaction():
                    if role:
                        conn.execute(f"SET LOCAL ROLE {role}")
                    conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
                    assert conn.execute("SELECT mb.adm_owner_terminal()").fetchone()[0] is True, role
            # the hole 0070 closes: a web role that sets the flag and calls a SECURITY DEFINER function (current_user
            # mb_definer inside) gets false, and a protected write made inside such a function is refused
            probe = "mb.gaps_probe_" + uuid.uuid4().hex[:8]
            conn.execute(
                f"CREATE FUNCTION {probe}(p_sql text, p_user uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public"
                " AS $f$ BEGIN IF p_sql <> '' THEN EXECUTE p_sql USING p_user; END IF; RETURN mb.adm_owner_terminal(); END $f$"
            )
            try:
                conn.execute(f"ALTER FUNCTION {probe}(text, uuid) OWNER TO mb_definer")
                conn.execute(f"GRANT EXECUTE ON FUNCTION {probe}(text, uuid) TO mb_app")
                with conn.transaction():
                    conn.execute("SET LOCAL ROLE mb_app")
                    conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
                    assert conn.execute(f"SELECT {probe}('', %s)", (a1,)).fetchone()[0] is False
                for sql in paths:
                    lock = "protected|keeps its tenant, person and role" if "role_code" in sql else "protected"
                    with conn.transaction():
                        conn.execute("SET LOCAL ROLE mb_app")
                        conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
                        with pytest.raises(psycopg.errors.RaiseException, match=lock), conn.transaction():
                            conn.execute(f"SELECT {probe}(%s, %s)", (sql.replace("%s", "$1"), a1))
            finally:
                conn.execute(f"DROP FUNCTION {probe}(text, uuid)")
    finally:
        c.__exit__(None, None, None)


def test_protected_ids_allow_list_at_the_api_and_in_bootstrap(prod_db, monkeypatch, capsys):  # noqa: F811
    with pytest.raises(m10_flags.FlagError):
        m10_flags.protected_ids("not-a-uuid")
    with pytest.raises(m10_flags.FlagError):
        m10_flags.protected_ids(",".join(str(uuid.uuid4()) for _ in range(3)))
    target = str(uuid.uuid4())
    c, box, g = _client(monkeypatch, SAAS_PROTECTED_ADMIN_IDS=target.upper())
    try:
        h, admin = _admin(c, prod_db, "gaps.allow.admin@example.test")
        with _db(prod_db, autocommit=True) as conn:
            conn.execute(
                "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, 'gaps.listed@example.test', 'Listed', true)", (target, f"local:{target}")
            )
        _fresh(prod_db, admin)
        # the database lock is NOT armed here; the API still refuses the listed id
        assert _one(prod_db, "SELECT mb.platform_admin_lock_armed()")[0] is False
        r = c.post(f"/api/v2/admin/platform/lifecycle/accounts/{target}", json={"action": "suspend", "reason": WHY}, headers=h)
        assert r.status_code == 409 and r.json()["error"] == "protected_account"
        r = c.post("/api/v2/admin/platform/lifecycle/accounts/bulk-archive", json={"ids": [target], "reason": WHY}, headers=h)
        assert r.status_code == 409 and r.json()["error"] == "protected_account"
        assert [d for o, d in _audits(prod_db, "account.suspend") if o == "denied"][-1]["reason"] == "protected_account"
        assert _one(prod_db, "SELECT status::text FROM mb.users WHERE id = %s", (target,))[0] == "active"
    finally:
        c.__exit__(None, None, None)
    # bootstrap: the allow-list must name exactly the two active platform admins, or nothing changes
    monkeypatch.setattr(bootstrap.prod_guard, "require_database_role", lambda *_a, **_k: None)
    a1 = _staff(prod_db, "gaps.boot1@example.test", "platform_admin")
    with _db(prod_db, autocommit=True) as conn:
        conn.execute("UPDATE mb.users SET is_synthetic = false WHERE id IN (%s, %s)", (a1, admin))
        conn.execute("UPDATE mb.memberships SET status = 'suspended' WHERE role_code = 'platform_admin' AND user_id NOT IN (%s, %s)", (a1, admin))
    with pytest.raises(bootstrap.BootstrapError, match="SAAS_PROTECTED_ADMIN_IDS"):
        bootstrap.protect_platform_admins(prod_db, (a1, target))
    assert bootstrap.status(prod_db)["protected_admins"] == 0
    monkeypatch.setenv("SAAS_PROTECTED_ADMIN_IDS", "nope")
    assert bootstrap.main(["protect-platform-admins", "--confirm", bootstrap.CONFIRM_PROTECT]) == 2
    assert "SAAS_PROTECTED_ADMIN_IDS" in capsys.readouterr().err
    assert bootstrap.protect_platform_admins(prod_db, (admin, a1)) == 2


def test_protected_account_has_no_self_service_and_the_owner_terminal_recovers_it(prod_db, monkeypatch):  # noqa: F811
    """GAPS step 3 decision: a protected platform admin cannot change its own password, authenticator or passkey
    through the API, even fresh after step-up (the API sets the identity the database would have to trust and holds
    the TOTP key, so a database exception for "the account itself" would let the API bypass the lock). Recovery is
    the owner's terminal: bootstrap recover-platform-admin carries the owner's terminal flag, so it works on a
    protected account (before this fix the 0070 sign-in guard refused it), the account stays protected, the audit
    row is written, and the setup link lets it enrol again."""
    c, box, g = _client(monkeypatch)
    try:
        h1, a1 = _admin(c, prod_db, "gaps.self1@example.test")
        _h2, a2 = _admin(c, prod_db, "gaps.self2@example.test")
        with _db(prod_db, autocommit=True) as conn:
            conn.execute(
                "INSERT INTO mb_auth.webauthn_credentials (user_id, credential_id, public_key, label, rp_id) VALUES (%s, %s, %s, 'key', 'example.test')",
                (a1, b"gaps-self-credential-1", b"pk"),
            )
            kid = conn.execute("SELECT id FROM mb_auth.webauthn_credentials WHERE user_id = %s", (a1,)).fetchone()[0]
        _protect(prod_db, a1, a2)
        _fresh(prod_db, a1)
        before = _one(prod_db, "SELECT hash FROM mb_auth.passwords WHERE user_id = %s", (a1,))[0]
        r = c.post("/api/v2/auth/password/change", json={"current_password": GOOD_PW, "new_password": "Another-Synthetic-Pass-2026!"}, headers=h1)
        assert r.status_code == 409 and r.json()["error"] == "protected_account", r.text
        r = c.post("/api/v2/auth/mfa/remove", headers=h1)
        assert r.status_code == 409 and r.json()["error"] == "protected_account", r.text
        r = c.post(f"/api/v2/auth/passkeys/{kid}/remove", headers=h1)
        assert r.status_code in (404, 409), r.text  # the passkey switch may be off here; never removed either way
        assert _one(prod_db, "SELECT hash FROM mb_auth.passwords WHERE user_id = %s", (a1,))[0] == before
        assert _one(prod_db, "SELECT count(*) FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL", (a1,))[0] == 1
        routes = [d["route"] for o, d in _audits(prod_db, "protected.refused") if o == "denied"]
        assert "/api/v2/auth/password/change" in routes and "/api/v2/auth/mfa/remove" in routes, routes
    finally:
        c.__exit__(None, None, None)
    # the owner's terminal recovers the protected account
    monkeypatch.setattr(bootstrap.prod_guard, "require_database_role", lambda *_a, **_k: None)
    link = bootstrap.recover_platform_admin(prod_db, "gaps.self1@example.test", "https://medbridge.example.test", "lost the authenticator phone")
    assert link.startswith("https://medbridge.example.test/admin.html#/setup?t=")
    assert _one(prod_db, "SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = %s", (a1,))[0] == 0
    assert _one(prod_db, "SELECT count(*) FROM mb_auth.passwords WHERE user_id = %s", (a1,))[0] == 0
    assert _one(prod_db, "SELECT count(*) FROM mb_auth.webauthn_credentials WHERE user_id = %s AND revoked_at IS NULL", (a1,))[0] == 0
    assert _one(prod_db, "SELECT mfa_enrolled, status::text FROM mb.users WHERE id = %s", (a1,)) == (False, "active")
    assert _one(prod_db, "SELECT mb.is_protected_admin(%s)", (a1,))[0] is True
    assert _one(prod_db, "SELECT count(*) FROM mb.audit_log WHERE action = 'platform.break_glass_reset' AND entity_id = %s AND outcome = 'success'", (a1,))[0] == 1
    # the flag was local to the recovery: afterwards the same owner connection without it is refused again
    with _db(prod_db) as conn, pytest.raises(psycopg.errors.RaiseException, match="protected"):
        conn.execute("UPDATE mb.users SET email = 'moved.self1@example.test' WHERE id = %s", (a1,))


# ------------------------------------------------------------------ (c) job runner


def test_job_runner_is_refused_on_production_and_with_the_flag_off(prod_db, monkeypatch):  # noqa: F811
    f = m10_flags.Flags()
    with pytest.raises(jobs.JobsRefused, match="production"):
        jobs.run_due(prod_db, m10_flags.Flags(job_scheduler=True), "prod")
    with pytest.raises(jobs.JobsRefused, match="SAAS_FLAG_JOB_SCHEDULER"):
        jobs.run_due(prod_db, f, "review")
    assert _one(prod_db, "SELECT count(*) FROM mb.audit_log WHERE action = 'job.run'")[0] == 0
    monkeypatch.setenv("SAAS_ENV", "prod")
    monkeypatch.setenv("SAAS_FLAG_JOB_SCHEDULER", "on")
    assert jobs.main(["run-due"]) == 2


def test_jobs_registered_by_name_run_or_report_unavailable_and_audit_each_run(prod_db):  # noqa: F811
    f = m10_flags.Flags(job_scheduler=True, account_deletion=True)
    out = {x["job"]: x for x in jobs.run_due(prod_db, f, "test")}
    assert set(out) == {"retention_sweep", "account_deletion_due", "rec_purge_due", "audit_anchor"}
    assert out["retention_sweep"]["result"] == "ran" and out["retention_sweep"]["counts"] == {"erased": 0}
    assert out["account_deletion_due"]["result"] == "ran" and out["account_deletion_due"]["counts"] == {"executed": 0, "cancelled": 0}
    # P5.L and P5.S jobs: on a base without them they are reported unavailable by name (not skipped, not failed); on
    # saas-int, where P5.L (mb.rec_purge_due) and P5.S (mb.audit_anchor_take, security_jobs) are merged, the P5.L purge
    # runs and the anchor runs only with its key and file set (otherwise it is reported unavailable, saying why)
    has_rec = _one(prod_db, "SELECT to_regprocedure('mb.rec_purge_due(integer)') IS NOT NULL")[0]
    has_anchor = _one(prod_db, "SELECT to_regprocedure('mb.audit_anchor_take(text)') IS NOT NULL")[0]
    if has_rec:
        assert out["rec_purge_due"]["result"] == "ran"
    else:
        assert out["rec_purge_due"]["result"] == "unavailable" and "rec_purge_due" in out["rec_purge_due"]["reason"]
    anchor_runs = has_anchor and jobs._anchor_extra() is None
    assert out["audit_anchor"]["result"] == ("ran" if anchor_runs else "unavailable")
    rows = {r[0]: r[1] for r in _audits_job(prod_db)}
    assert rows == {
        "retention_sweep": "success",
        "account_deletion_due": "success",
        "rec_purge_due": "success" if has_rec else "denied",
        "audit_anchor": "success" if anchor_runs else "denied",
    }
    # the deletion job needs its own flag, and is never run on the review site
    out = {x["job"]: x for x in jobs.run_due(prod_db, m10_flags.Flags(job_scheduler=True, account_deletion=True), "review", only="account_deletion_due")}
    assert out["account_deletion_due"]["result"] == "unavailable" and "review" in out["account_deletion_due"]["reason"]
    with pytest.raises(jobs.JobsRefused, match="no such job"):
        jobs.run_due(prod_db, f, "test", only="nope")
    # the job role can run only its entry points
    acl = _one(
        prod_db,
        "SELECT has_function_privilege('mb_job', 'mb.job_retention_sweep()', 'EXECUTE'), has_function_privilege('mb_app', 'mb.job_retention_sweep()', 'EXECUTE'),"
        " has_function_privilege('mb_job', 'mb.account_deletion_execute_core(uuid, uuid)', 'EXECUTE'), has_function_privilege('mb_job', 'mb.rights_retention_sweep()', 'EXECUTE')",
    )
    assert acl == (True, False, False, False)


def _audits_job(url: str) -> list[tuple]:
    with _db(url) as conn:
        return conn.execute("SELECT entity_id, outcome FROM mb.audit_log WHERE action = 'job.run' ORDER BY id").fetchall()


# ------------------------------------------------------------------ (d) real-user deletion with a grace period


def test_account_deletion_request_notice_cancel_and_finish(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch, **ON)
    try:
        h, admin = _admin(c, prod_db, "gaps.delete.admin@example.test")
        p = _person(prod_db, "gaps.patient.te@example.test", lang="te")
        r = c.get(f"/api/v2/admin/platform/accounts/{p}/deletion", headers=h)
        assert r.status_code == 200 and r.json()["deletion"] is None and r.json()["blocker"] is None and r.json()["grace_days"] == 30
        assert r.json()["policy"]["export_before_delete"] is False
        # step-up and reason first
        assert c.post(f"/api/v2/admin/platform/accounts/{p}/deletion", json={"reason": "no"}, headers=h).status_code == 422
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '6 minutes', reauth_at = NULL WHERE user_id = %s", (admin,))
        r = c.post(f"/api/v2/admin/platform/accounts/{p}/deletion", json={"reason": WHY}, headers=h)
        assert r.status_code == 403 and r.json()["error"] == "step_up_required"
        _fresh(prod_db, admin)
        r = c.post(f"/api/v2/admin/platform/accounts/{p}/deletion", json={"reason": WHY}, headers=h)
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["status"] == "requested" and body["notice_sent"] is True and "email" not in body
        # suspended at once, sessions ended, the ledger row waits 30 days, the notice went out in Telugu
        assert _one(prod_db, "SELECT status::text FROM mb.users WHERE id = %s", (p,))[0] == "suspended"
        assert _one(prod_db, "SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (p,))[0] == 0
        st, noticed, waiting, res = _ledger(prod_db, p)
        assert (st, noticed, waiting) == ("requested", True, True) and res["previous_status"] == "active" and res["export"] == {"status": "not_required"}
        text = box.last("gaps.patient.te@example.test")
        assert "30" in text and "ఆరోగ్య సమాచారం లేదు" in text and "Gaps Person" not in text
        # a second request is refused; finishing before the grace period ends is refused
        _fresh(prod_db, admin)
        r = c.post(f"/api/v2/admin/platform/accounts/{p}/deletion", json={"reason": WHY}, headers=h)
        assert r.status_code == 409 and r.json()["error"] == "refused"
        r = c.post(f"/api/v2/admin/platform/deletions/{body['id']}/finish", headers=h)
        assert r.status_code == 409 and "grace period" in r.json()["message"]
        # cancel during the grace period: the earlier status comes back
        r = c.post(f"/api/v2/admin/platform/deletions/{body['id']}/cancel", json={"reason": "the person changed their mind"}, headers=h)
        assert r.status_code == 200 and r.json()["restored"] == "active", r.text
        assert _one(prod_db, "SELECT status::text FROM mb.users WHERE id = %s", (p,))[0] == "active"
        assert _ledger(prod_db, p)[0] == "cancelled"
        # again, then the grace period ends: the admin finishes it through the 0021 close path
        _fresh(prod_db, admin)
        d2 = c.post(f"/api/v2/admin/platform/accounts/{p}/deletion", json={"reason": WHY}, headers=h).json()["id"]
        _as_definer(prod_db, "UPDATE admin_account_deletions SET execute_after = now() - interval '1 minute' WHERE id = %s", (d2,))
        _fresh(prod_db, admin)
        r = c.post(f"/api/v2/admin/platform/deletions/{d2}/finish", headers=h)
        assert r.status_code == 200 and r.json()["status"] == "executed", r.text
        assert _one(prod_db, "SELECT status::text, email::text, display_name FROM mb.users WHERE id = %s", (p,)) == ("deleted", f"{p}@closed.invalid", "Closed account")
        assert _one(prod_db, "SELECT count(*) FROM mb.deletion_tombstones WHERE user_id = %s", (p,))[0] >= 1
        assert _ledger(prod_db, p)[0] == "executed"
        # executed is final: no cancel, and the ledger row cannot be changed
        r = c.post(f"/api/v2/admin/platform/deletions/{d2}/cancel", json={"reason": "too late to cancel"}, headers=h)
        assert r.status_code == 409
        with pytest.raises(psycopg.errors.RaiseException, match="executed"):
            _as_definer(prod_db, "UPDATE admin_account_deletions SET status = 'cancelled' WHERE id = %s", (d2,))
        for action in ("account.delete_request", "account.delete_notice", "account.delete_cancel", "account.delete_execute"):
            assert [o for o, _ in _audits(prod_db, action) if o == "success"], action
    finally:
        c.__exit__(None, None, None)


def test_account_deletion_refusals_job_finish_and_flag_off(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)  # flag off
    try:
        h, admin = _admin(c, prod_db, "gaps.off.admin@example.test")
        p = _person(prod_db, "gaps.off.patient@example.test")
        r = c.post(f"/api/v2/admin/platform/accounts/{p}/deletion", json={"reason": WHY}, headers=h)
        assert r.status_code == 404
        assert [d for o, d in _audits(prod_db, "account.delete_request") if o == "denied"][-1]["reason"] == "feature_off"
    finally:
        c.__exit__(None, None, None)
    c, box, g = _client(monkeypatch, **ON)
    try:
        h, admin = _admin(c, prod_db, "gaps.on.admin@example.test")
        doctor = _staff(prod_db, "gaps.doctor.staff@example.test", "tenant_admin")
        staff = c.get(f"/api/v2/admin/platform/accounts/{doctor}/deletion", headers=h).json()
        assert staff["blocker"] == "staff"
        _fresh(prod_db, admin)
        for target, code in ((admin, "refused"), (doctor, "refused"), (str(uuid.uuid4()), "not_found")):
            r = c.post(f"/api/v2/admin/platform/accounts/{target}/deletion", json={"reason": WHY}, headers=h)
            assert r.json()["error"] == code, r.text
        # a patient cannot ask for anyone's deletion; nor can the database be called without platform admin
        pat = _person(prod_db, "gaps.job.patient@example.test")
        back = _person(prod_db, "gaps.back.patient@example.test")
        _fresh(prod_db, admin)
        d1 = c.post(f"/api/v2/admin/platform/accounts/{pat}/deletion", json={"reason": WHY}, headers=h).json()["id"]
        _fresh(prod_db, admin)
        d2 = c.post(f"/api/v2/admin/platform/accounts/{back}/deletion", json={"reason": WHY}, headers=h).json()["id"]
        with psycopg.connect(prod_db, autocommit=True) as conn, conn.transaction():
            conn.execute("SET LOCAL ROLE mb_app")
            with pytest.raises(psycopg.errors.RaiseException, match="forbidden"), conn.transaction():
                conn.execute("SELECT mb.adm_account_delete_finish(%s)", (d1,))
        # the second account was reactivated meanwhile: the job does not delete it, the request ends as cancelled
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("UPDATE mb.users SET status = 'active' WHERE id = %s", (back,))
        _as_definer(prod_db, "UPDATE admin_account_deletions SET execute_after = now() - interval '1 minute' WHERE id IN (%s, %s)", (d1, d2))
        out = {x["job"]: x for x in jobs.run_due(prod_db, m10_flags.Flags(job_scheduler=True, account_deletion=True), "test", only="account_deletion_due")}
        assert out["account_deletion_due"]["counts"] == {"executed": 1, "cancelled": 1}
        assert _one(prod_db, "SELECT status::text FROM mb.users WHERE id = %s", (pat,))[0] == "deleted"
        assert _one(prod_db, "SELECT status::text FROM mb.users WHERE id = %s", (back,))[0] == "active"
        assert _ledger(prod_db, back)[0] == "cancelled" and _ledger(prod_db, back)[3]["cancel_reason"] == "reactivated"
        assert [d for o, d in _audits(prod_db, "account.delete_execute")][-1]["by"] == "job"
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ (e) restore rehearsal, 0070 round trip


def test_restore_rehearsal_replays_p43_and_gaps_deletions_and_runs_the_retention_purge(prod_db, monkeypatch):  # noqa: F811
    """P43-26: a backup taken before two deletions is restored as a new database; replaying the tombstone list of the
    live database removes both deleted accounts again (a P4.3 test-data deletion and a GAPS real-user deletion), and
    the retention purge runs on the restored copy through the job entry point."""
    c, box, g = _client(monkeypatch, **ON, SAAS_FLAG_ADMIN_DELETION="on")
    restored = "mb_gaps_restore_" + uuid.uuid4().hex[:8]
    try:
        h, admin = _admin(c, prod_db, "gaps.restore.admin@example.test")
        test_acct = _person(prod_db, "gaps.restore.test@example.test", status="suspended")
        real_acct = _person(prod_db, "gaps.restore.real@example.test")
        c.__exit__(None, None, None)
        with psycopg.connect(ADMIN_URL, autocommit=True) as conn:  # the "backup": a copy made before the deletions
            conn.execute(f"SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '{prod_db.rsplit('/', 1)[-1]}' AND pid <> pg_backend_pid()")
            conn.execute(f"CREATE DATABASE {restored} TEMPLATE {prod_db.rsplit('/', 1)[-1]}")
        c, box, g = _client(monkeypatch, **ON, SAAS_FLAG_ADMIN_DELETION="on")
        _fresh(prod_db, admin)
        pv = c.post("/api/v2/admin/platform/test-data/preview", json={"ids": [test_acct]}, headers=h)
        assert pv.status_code == 200 and pv.json()["deletable"] is True, pv.text
        _fresh(prod_db, admin)
        r = c.post(
            "/api/v2/admin/platform/test-data/delete", json={"ids": [test_acct], "token": pv.json()["token"], "phrase": pv.json()["phrases"]["en"], "reason": WHY}, headers=h
        )
        assert r.status_code == 200, r.text
        _fresh(prod_db, admin)
        d = c.post(f"/api/v2/admin/platform/accounts/{real_acct}/deletion", json={"reason": WHY}, headers=h).json()["id"]
        _as_definer(prod_db, "UPDATE admin_account_deletions SET execute_after = now() - interval '1 minute' WHERE id = %s", (d,))
        _fresh(prod_db, admin)
        assert c.post(f"/api/v2/admin/platform/deletions/{d}/finish", headers=h).json()["status"] == "executed"
        with _db(prod_db) as conn:
            tomb = conn.execute("SELECT mb.rights_tombstones_export()").fetchone()[0] if _has(conn, "mb.rights_tombstones_export()") else _tombstones(conn)
        rurl = _url(restored)
        # the restored copy still has both accounts, as the backup did
        assert _one(rurl, "SELECT count(*) FROM mb.users WHERE id IN (%s, %s) AND status <> 'deleted'", (test_acct, real_acct))[0] == 2
        with _db(rurl) as conn:
            conn.execute("SELECT mb.rights_replay_tombstones(%s::jsonb)", (json.dumps(tomb),))
            conn.commit()
        assert _one(rurl, "SELECT count(*) FROM mb.users WHERE id IN (%s, %s) AND status = 'deleted'", (test_acct, real_acct))[0] == 2
        assert _one(rurl, "SELECT count(*) FROM mb.users WHERE id IN (%s, %s) AND email::text LIKE '%%@closed.invalid'", (test_acct, real_acct))[0] == 2
        out = {x["job"]: x for x in jobs.run_due(rurl, m10_flags.Flags(job_scheduler=True), "test", only="retention_sweep")}
        assert out["retention_sweep"]["result"] == "ran"
        assert _one(rurl, "SELECT count(*) FROM mb.audit_log WHERE action = 'job.run' AND entity_id = 'retention_sweep' AND outcome = 'success'")[0] == 1
    finally:
        c.__exit__(None, None, None)
        with psycopg.connect(ADMIN_URL, autocommit=True) as conn:
            conn.execute(f"DROP DATABASE IF EXISTS {restored} WITH (FORCE)")


def _has(conn, sig: str) -> bool:
    return conn.execute("SELECT to_regprocedure(%s) IS NOT NULL", (sig,)).fetchone()[0]


def _tombstones(conn) -> list:
    """The tombstone list as the backup copies it out (scripts/review-export.sh reads mb.deletion_tombstones)."""
    conn.execute("SET LOCAL ROLE mb_definer")
    rows = conn.execute("SELECT to_jsonb(t) FROM mb.deletion_tombstones t ORDER BY created_at").fetchall()
    return [r[0] for r in rows]


def test_0070_adds_no_table_and_its_down_script_and_re_apply_round_trip(prod_db):  # noqa: F811
    def shape(conn) -> tuple:
        tables = conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth', 'mb_meta')").fetchone()[0]
        fns = conn.execute(
            "SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND (p.proname LIKE 'job\\_%' OR p.proname LIKE 'adm\\_account\\_delet%'"
            " OR p.proname IN ('account_deletion_execute_core', 'account_deletion_blocker', 'account_deletion_policy', 'protected_signin_guard'))"
        ).fetchone()[0]
        trg = conn.execute(
            "SELECT count(*) FROM pg_trigger WHERE tgname IN ('protected_totp_trg', 'protected_password_trg', 'protected_passkey_trg', 'protected_google_trg')"
        ).fetchone()[0]
        col = conn.execute(
            "SELECT count(*) FROM information_schema.columns WHERE table_schema = 'mb_auth' AND table_name = 'google_oidc_states' AND column_name = 'journey'"
        ).fetchone()[0]
        term = "mb_definer" in conn.execute("SELECT prosrc FROM pg_proc WHERE proname = 'adm_owner_terminal'").fetchone()[0]
        return tables, fns, trg, col, term

    with psycopg.connect(prod_db, autocommit=True) as conn:
        up = shape(conn)
        # saas-int: the table count is the whole head (94 on the GAPS base; P5.L, MaD, P5.1, P5.2, P5.C and P5.S tables
        # here); "0070 adds no table" is still asserted below, where the down script leaves the same count
        head = up[0]
        assert up == (head, 12, 4, 1, True)
        owners = {
            r[0] for r in conn.execute("SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE proname IN ('adm_account_delete_request', 'job_account_deletion_due', 'job_record')")
        }
        assert owners == {"mb_definer"}
        conn.execute(DOWN.read_text())
        assert shape(conn) == (head, 0, 0, 0, False)
        assert conn.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = 'migrations/0070_gaps_owner_lock_deletion_jobs.sql'").fetchone()[0] == 0
        with conn.transaction():
            conn.execute(MIGRATION.read_text())
        assert shape(conn) == up


def test_0070_down_refuses_while_a_deletion_is_waiting(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch, **ON)
    try:
        h, admin = _admin(c, prod_db, "gaps.down.admin@example.test")
        p = _person(prod_db, "gaps.down.patient@example.test")
        _fresh(prod_db, admin)
        assert c.post(f"/api/v2/admin/platform/accounts/{p}/deletion", json={"reason": WHY}, headers=h).status_code == 200
    finally:
        c.__exit__(None, None, None)
    with psycopg.connect(prod_db, autocommit=True) as conn:
        with pytest.raises(psycopg.errors.RaiseException, match="still waiting"):
            conn.execute(DOWN.read_text())
        conn.execute("ROLLBACK")
        assert conn.execute("SELECT to_regprocedure('mb.adm_account_delete_request(uuid, text, integer)') IS NOT NULL").fetchone()[0]
