"""P4.3 Platform Admin controlled test-data deletion (migration 0059, platform_admin.py; owner-approved consolidated
assessment 2026-12-28, P4 Phase 3 with the recommended options: verified test basis of decision 2, real-user deletion
after the pilot; admin-lifecycle PLAN.md sections 5, 7, 8, 9, 11 and 12). Production-shaped app (SAAS_ENV=prod,
invite pilot and open pilot on, a fake Resend and a fake Google); synthetic @example.test addresses only, plus
made-up addresses on reserved .invalid style domains for the "real person" side of the truth table.

Covers: the verified-test basis and every exclusion (truth table in the database); the Test tag and Delete flag on
the account list; SAAS_FLAG_ADMIN_DELETION off answers 404 with a denied audit row; preview (counts only, token only
when every account is deletable), delete (fresh step-up, typed phrase, token tied to admin, ids and digest; refused
when anything changed since the preview); the established close path (address closed, sign-in purged, tombstone,
audit kept, ledger row) and the proof that no live row is left; onboarding papers of the account removed; bulk cap,
duplicates, all or nothing, rate limits; non-admins refused at the API and in the database; the ledger is never
deleted or changed; retention sweep (view, step-up, reason, audit, limit); and the 0059 down script and re-apply
(94 to 93 to 94 tables), refused while an executed deletion exists."""

from __future__ import annotations

import time
import uuid
from pathlib import Path

import psycopg
import pytest

from medbridge.saas.platform_admin import check_token, preview_token
from medbridge.saas.review import hash_password

from . import later_migrations
from .access_support import PLATFORM, sign_in_and_enrol
from .m10_support import GOOD_PW
from .test_p4_1_platform_admin import _list, _staff, _tenant
from .test_pilot_open import _audits, _bearer, _client, _email_signup
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

ROOT = Path(__file__).resolve().parents[2]
MIGRATION = ROOT / "db" / "migrations" / "0059_p4_3_test_data_deletion.sql"
DOWN = ROOT / "db" / "rollback" / "0059_p4_3_test_data_deletion.down.sql"
WHY = "removing a synthetic test account"
ON = {"SAAS_FLAG_ADMIN_DELETION": "on"}
PREVIEW = "/api/v2/admin/platform/test-data/preview"
DELETE = "/api/v2/admin/platform/test-data/delete"


def _admin(c, url: str, email: str = "p43.admin@example.test") -> tuple[dict, str]:
    uid = _staff(url, email, "platform_admin", name="Platform admin P43")
    return {"Authorization": sign_in_and_enrol(c, email)["Authorization"]}, uid


def _user(url: str, email: str, name: str = "Test Person", status: str = "suspended", synthetic: bool = False) -> str:
    uid = str(uuid.uuid4())
    with _db(url, autocommit=True) as conn:
        conn.execute(
            "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic, status) VALUES (%s, %s, %s, %s, %s, %s)",
            (uid, f"local:{uid}", email, name, synthetic, status),
        )
        conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'staff_reset')", (uid, hash_password(GOOD_PW)))
    return uid


def _check(url: str, uid: str) -> dict:
    with _db(url) as conn:
        return conn.execute("SELECT mb.admin_test_check(%s)", (uid,)).fetchone()[0]


def _protect(url: str, uid: str) -> None:
    """The owner's terminal arms the platform admin lock for one account (as bootstrap protect-platform-admins)."""
    with _db(url, autocommit=True) as conn:
        with conn.transaction():
            conn.execute("SELECT set_config('app.owner_terminal', 'on', true)")
            conn.execute("INSERT INTO mb.admin_record_state (entity_kind, entity_id, protected, protected_at) VALUES ('account', %s, true, now())", (uid,))


def _preview(c, h, ids):
    return c.post(PREVIEW, json={"ids": ids}, headers=h)


def _delete(c, h, ids, token, phrase, reason: str = WHY):
    return c.post(DELETE, json={"ids": ids, "token": token, "phrase": phrase, "reason": reason}, headers=h)


def _fresh_step_up(url: str, uid: str) -> None:
    with _db(url, autocommit=True) as conn:
        conn.execute("UPDATE mb_auth.sessions SET mfa_at = now() WHERE user_id = %s", (uid,))


def _stale_step_up(url: str, uid: str) -> None:
    with _db(url, autocommit=True) as conn:
        conn.execute("UPDATE mb_auth.sessions SET mfa_at = now() - interval '6 minutes', reauth_at = NULL WHERE user_id = %s", (uid,))


def _user_row(url: str, uid: str) -> tuple:
    with _db(url) as conn:
        return conn.execute("SELECT status::text, email::text, display_name FROM mb.users WHERE id = %s", (uid,)).fetchone()


# ------------------------------------------------------------------ the verified-test basis (decision 2)


def test_verified_test_basis_and_every_exclusion_in_the_database(prod_db):  # noqa: F811
    owner = _user(prod_db, "owner.admin@medbridge-owner.invalid", "Owner admin", status="active")
    with _db(prod_db, autocommit=True) as conn:
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'platform_admin')", (PLATFORM, owner))
    synthetic = _user(prod_db, "someone@medbridge-owner.invalid", synthetic=True)
    example = _user(prod_db, "p43.example@example.test")
    real = _user(prod_db, "real.person@medbridge-owner.invalid")
    alias = _user(prod_db, "owner.admin+pilot1@medbridge-owner.invalid")
    other_alias = _user(prod_db, "someone.else+x@medbridge-owner.invalid")
    # before the owner arms the lock, a plus-alias is not a basis
    assert _check(prod_db, alias)["basis"] is None and _check(prod_db, alias)["verified"] is False
    _protect(prod_db, owner)
    assert _check(prod_db, synthetic)["basis"] == "synthetic"
    assert _check(prod_db, example)["basis"] == "example_test"
    assert _check(prod_db, alias)["basis"] == "admin_alias" and _check(prod_db, alias)["deletable"] is True
    assert _check(prod_db, other_alias)["basis"] is None  # alias of an address that is not a protected admin
    assert _check(prod_db, real)["basis"] is None and _check(prod_db, real)["deletable"] is False
    base = _check(prod_db, owner)  # the protected base address itself never qualifies
    assert base["basis"] is None and base["checks"]["not_protected"] is False and base["checks"]["not_platform_staff"] is False
    # state: an active test account is verified (Test tag) but not deletable
    active = _user(prod_db, "p43.active@example.test", status="active")
    assert _check(prod_db, active)["verified"] is True and _check(prod_db, active)["deletable"] is False
    # platform staff and the production verification accounts are excluded
    support = _user(prod_db, "p43.support@example.test")
    with _db(prod_db, autocommit=True) as conn:
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'platform_support')", (PLATFORM, support))
        conn.execute(
            "INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic, status) VALUES ('0000000f-0000-4000-8000-000000000001', 'local:verify', 'verify.patient@example.test', 'V', true, 'suspended')"
            " ON CONFLICT (id) DO UPDATE SET status = 'suspended'"
        )
    assert _check(prod_db, support)["checks"]["not_platform_staff"] is False
    assert _check(prod_db, "0000000f-0000-4000-8000-000000000001")["checks"]["not_verification_account"] is False
    # a membership in a real organisation excludes; one in a synthetic organisation does not
    test_clinic = _tenant(prod_db, "clinic", "Test P43 Clinic", "test-p43")
    with _db(prod_db, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")
        real_clinic = str(
            conn.execute("INSERT INTO mb.tenants (kind, name, slug, is_synthetic) VALUES ('clinic', 'Real P43 Clinic', 'real-p43', false) RETURNING id").fetchone()[0]
        )
    member_real = _user(prod_db, "p43.member.real@example.test")
    member_test = _user(prod_db, "p43.member.test@example.test")
    with _db(prod_db, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'front_desk')", (real_clinic, member_real))
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'front_desk')", (test_clinic, member_test))
    assert _check(prod_db, member_real)["checks"]["no_real_organisation"] is False and _check(prod_db, member_real)["deletable"] is False
    assert _check(prod_db, member_test)["checks"]["no_real_organisation"] is True and _check(prod_db, member_test)["deletable"] is True
    # an invitation from the test account to a real address excludes
    inviter = _user(prod_db, "p43.inviter@example.test")
    with _db(prod_db, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")
        conn.execute(
            "INSERT INTO mb.member_invitations (tenant_id, email, role_code, invited_by) VALUES (%s, 'friend@medbridge-owner.invalid', 'front_desk', %s)",
            (test_clinic, inviter),
        )
    assert _check(prod_db, inviter)["checks"]["no_real_invitation"] is False
    # a file under legal hold and a family share with a real person exclude
    holder = _user(prod_db, "p43.holder@example.test")
    sharer = _user(prod_db, "p43.sharer@example.test")
    with _db(prod_db, autocommit=True) as conn:
        conn.execute("SET search_path = mb, public")
        for owner_id in (holder, sharer):
            conn.execute(
                "INSERT INTO mb.patients (tenant_id, owner_user_id, display_name_enc, is_synthetic) VALUES (%s, %s, '\\x01'::bytea, false)",
                (PLATFORM, owner_id),
            )
        hp = conn.execute("SELECT id FROM mb.patients WHERE owner_user_id = %s", (holder,)).fetchone()[0]
        sp = conn.execute("SELECT id FROM mb.patients WHERE owner_user_id = %s", (sharer,)).fetchone()[0]
        conn.execute(
            "INSERT INTO mb.documents (tenant_id, patient_id, kind, object_key, storage_region, sha256, bytes, wrapped_dek, uploaded_by, legal_hold)"
            " VALUES (%s, %s, 'lab_report', 'p43/held', 'ap-south-1', '\\x00'::bytea, 1, '\\x01'::bytea, %s, true)",
            (PLATFORM, hp, holder),
        )
        conn.execute(
            "INSERT INTO mb.family_links (tenant_id, patient_id, member_user_id, relationship, scopes) VALUES (%s, %s, %s, 'sibling', ARRAY['view_summary'])", (PLATFORM, sp, real)
        )
    assert _check(prod_db, holder)["checks"]["no_legal_hold"] is False and _check(prod_db, holder)["deletable"] is False
    assert _check(prod_db, sharer)["checks"]["no_real_share"] is False and _check(prod_db, sharer)["deletable"] is False


# ------------------------------------------------------------------ the flag, the list, preview and delete


def test_flag_off_answers_not_found_and_writes_a_denied_row(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch)
    try:
        h, _me = _admin(c, prod_db)
        uid = _user(prod_db, "p43.off@example.test")
        assert _list(c, h, "accounts").json()["test_deletion"] is False
        assert _preview(c, h, [uid]).status_code == 404
        assert _delete(c, h, [uid], "1.abc.def0", "DELETE 1 TEST ACCOUNT").status_code == 404
        assert c.get("/api/v2/admin/platform/retention", headers=h).status_code == 404
        assert c.post("/api/v2/admin/platform/retention/sweep", json={"reason": WHY}, headers=h).status_code == 404
        assert {d["reason"] for o, d in _audits(prod_db, "test_data.preview") if o == "denied"} == {"feature_off"}
        assert _user_row(prod_db, uid)[0] == "suspended"
    finally:
        c.__exit__(None, None, None)


def test_preview_then_delete_one_test_account_through_the_close_path(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch, **ON)
    try:
        h, me = _admin(c, prod_db)
        r = _email_signup(c, box, "p43.person@example.test")
        assert r.status_code == 201, r.text
        person = _bearer(r)
        with _db(prod_db) as conn:
            uid = str(conn.execute("SELECT id FROM mb.users WHERE email = 'p43.person@example.test'").fetchone()[0])
        # the list: Test tag from the verified rule, not deletable while active
        row = next(i for i in _list(c, h, "accounts", q="p43.person").json()["items"] if i["id"] == uid)
        assert row["test"] == "example_test" and row["deletable"] is False
        assert _list(c, h, "accounts").json()["test_deletion"] is True
        own = next(i for i in _list(c, h, "accounts", q="p43.admin").json()["items"] if i["id"] == me)
        assert own["test"] is None  # platform staff never carry the Test tag
        # an active account: preview says no and gives no token
        p = _preview(c, h, [uid]).json()
        assert p["deletable"] is False and p["token"] is None and p["accounts"][0]["checks"]["basis"] is True
        assert "email" not in p["accounts"][0] and "digest" not in p
        # suspend (P4.2), then the preview gives a token and the phrases
        assert c.post(f"/api/v2/admin/platform/lifecycle/accounts/{uid}", json={"action": "suspend", "reason": WHY}, headers=h).status_code == 200
        p = _preview(c, h, [uid]).json()
        assert p["deletable"] is True and p["token"] and p["phrases"]["en"] == "DELETE 1 TEST ACCOUNT"
        assert set(p["phrases"]) == {"en", "te", "hi"} and p["accounts"][0]["counts"]["patient_profiles"] >= 0
        tok = p["token"]
        # the phrase, the reason, the token and a fresh step-up are each required
        assert _delete(c, h, [uid], tok, "DELETE").status_code == 409  # a refusal of the database, as every P4.2 change
        assert _delete(c, h, [uid], tok, p["phrases"]["en"], reason="x").status_code == 422
        assert _delete(c, h, [uid], tok[:-1] + ("0" if tok[-1] != "0" else "1"), p["phrases"]["en"]).json()["error"] == "preview_expired"
        assert _delete(c, h, [str(uuid.uuid4())], tok, p["phrases"]["en"]).json()["error"] == "preview_expired"  # other ids
        _stale_step_up(prod_db, me)
        assert _delete(c, h, [uid], tok, p["phrases"]["en"]).json()["error"] == "step_up_required"
        _fresh_step_up(prod_db, me)
        assert _user_row(prod_db, uid)[0] == "suspended"
        # anything changed since the preview: refused, nothing changed
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("INSERT INTO mb.onboarding_drafts (user_id, kind, details) VALUES (%s, 'doctor', '{}'::jsonb)", (uid,))
        r = _delete(c, h, [uid], tok, p["phrases"]["en"])
        assert r.status_code == 409 and "changed since the preview" in r.json()["message"]
        # a new preview, then the delete in Hindi words
        p = _preview(c, h, [uid]).json()
        r = _delete(c, h, [uid], p["token"], p["phrases"]["hi"])
        assert r.status_code == 200, r.text
        assert r.json()["ok"] is True and r.json()["deleted"] == 1 and r.json()["left"] == 0
        st, email, name = _user_row(prod_db, uid)
        assert st == "deleted" and email == f"{uid}@closed.invalid" and name == "Closed account"
        assert c.get("/api/v2/me", headers=person).status_code != 200
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (uid,)).fetchone()[0] == 0
            assert conn.execute("SELECT count(*) FROM mb.deletion_tombstones WHERE user_id = %s AND scope = 'account'", (uid,)).fetchone()[0] == 1
            led = conn.execute("SELECT kind, basis, status, requested_by, reason FROM mb.admin_account_deletions WHERE user_id = %s", (uid,)).fetchall()
            assert led == [("test_data", "example_test", "executed", uuid.UUID(me), WHY)]
            assert conn.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'account.close' AND entity_id = %s", (uid,)).fetchone()[0] == 1
        done = [d for o, d in _audits(prod_db, "test_data.delete") if o == "success"]
        assert len(done) == 1 and done[0]["rows"] == 1 and done[0]["left"] == 0 and "p43.person" not in str(done[0])
        assert {d["reason"] for o, d in _audits(prod_db, "test_data.delete") if o == "denied"} >= {"preview_expired", "step_up_required", "refused"}
        assert uid not in {i["id"] for i in _list(c, h, "accounts", status="all").json()["items"]}
        # the same preview again: the account is gone
        assert _preview(c, h, [uid]).status_code == 404
        assert _delete(c, h, [uid], p["token"], p["phrases"]["en"]).status_code in (404, 409)
    finally:
        c.__exit__(None, None, None)


def test_onboarding_papers_go_and_a_real_link_blocks_the_whole_request(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch, **ON)
    try:
        h, me = _admin(c, prod_db)
        applicant = _user(prod_db, "p43.applicant@example.test")
        plain = _user(prod_db, "p43.plain@example.test", synthetic=True)
        real = _user(prod_db, "real.two@medbridge-owner.invalid")
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("SET search_path = mb, public")
            conn.execute(
                "INSERT INTO mb.onboarding_applications (id, tenant_id, kind, email, details) VALUES (%s, %s, 'doctor', 'p43.applicant@example.test', '{\"full_name\": \"Dr P43\"}'::jsonb)",
                (str(uuid.uuid4()), PLATFORM),
            )
            conn.execute("INSERT INTO mb.onboarding_drafts (user_id, kind, details) VALUES (%s, 'doctor', '{}'::jsonb)", (applicant,))
        # a real account in the request: no token for anyone, nothing deleted
        p = _preview(c, h, [applicant, plain, real]).json()
        assert p["deletable"] is False and p["token"] is None
        assert [a["deletable"] for a in sorted(p["accounts"], key=lambda a: a["id"])] == [a["deletable"] for a in p["accounts"]]  # id order
        assert {a["id"]: a["deletable"] for a in p["accounts"]}[real] is False
        # a token made for two accounts does not carry a third
        p = _preview(c, h, [applicant, plain]).json()
        assert (
            p["deletable"] is True
            and p["phrases"]["en"] == "DELETE 2 TEST ACCOUNTS"
            and p["accounts"][0]["counts"]["applications"] + p["accounts"][1]["counts"]["applications"] == 1
        )
        assert _delete(c, h, [applicant, plain, real], p["token"], "DELETE 3 TEST ACCOUNTS").json()["error"] == "preview_expired"
        r = _delete(c, h, [plain, applicant], p["token"], p["phrases"]["te"])  # any order of the same ids; Telugu words
        assert r.status_code == 200, r.text
        assert r.json()["counts"]["applications"] == 1 and r.json()["counts"]["onboarding_drafts"] == 1
        with _db(prod_db) as conn:
            assert conn.execute("SELECT count(*) FROM mb.onboarding_applications WHERE email = 'p43.applicant@example.test'").fetchone()[0] == 0
            assert conn.execute("SELECT count(*) FROM mb.onboarding_drafts WHERE user_id = %s", (applicant,)).fetchone()[0] == 0
        assert _user_row(prod_db, real)[0] == "suspended"
        # caps and duplicates
        many = [str(uuid.uuid4()) for _ in range(11)]
        assert _preview(c, h, many).status_code == 422
        assert _preview(c, h, [real, real]).status_code == 422
        assert _preview(c, h, ["not-a-uuid"]).status_code == 404
    finally:
        c.__exit__(None, None, None)


def test_rate_limits_hourly_and_daily(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch, **ON)
    try:
        h, me = _admin(c, prod_db)
        uid = _user(prod_db, "p43.limit@example.test")
        with _db(prod_db, autocommit=True) as conn:
            for _ in range(5):
                conn.execute(
                    "INSERT INTO mb.audit_log (tenant_id, actor_user_id, action, entity_type, outcome, details) VALUES (%s, %s, 'test_data.delete', 'account', 'success', '{}'::jsonb)",
                    (PLATFORM, me),
                )
        p = _preview(c, h, [uid]).json()
        r = _delete(c, h, [uid], p["token"], p["phrases"]["en"])
        assert r.status_code == 429 and r.json()["error"] == "rate_limited" and _user_row(prod_db, uid)[0] == "suspended"
        # the daily cap of 50 accounts is counted from the ledger
        with _db(prod_db, autocommit=True) as conn:
            fillers = []
            for _i in range(50):
                f = str(uuid.uuid4())
                fillers.append(f)
                conn.execute(
                    "INSERT INTO mb.users (id, idp_subject, email, display_name, status) VALUES (%s, %s, %s, 'Closed account', 'deleted')", (f, f"local:{f}", f"{f}@closed.invalid")
                )
                conn.execute(
                    "INSERT INTO mb.admin_account_deletions (user_id, kind, basis, requested_by, approved_by, reason, status, executed_at) VALUES (%s, 'test_data', 'synthetic', %s, %s, 'earlier test run', 'executed', now())",
                    (f, me, me),
                )
        other_h, other = _admin(c, prod_db, "p43.admin2@example.test")
        r = _delete(c, h, [uid], _preview(c, h, [uid]).json()["token"], "DELETE 1 TEST ACCOUNT")
        assert r.status_code == 429
        # another admin is not limited by the first one's counts
        p = _preview(c, other_h, [uid]).json()
        assert _delete(c, other_h, [uid], p["token"], p["phrases"]["en"]).status_code == 200
    finally:
        c.__exit__(None, None, None)


def test_non_admins_and_the_database_refuse_and_the_ledger_is_never_changed(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch, **ON)
    try:
        h, me = _admin(c, prod_db)
        uid = _user(prod_db, "p43.target@example.test")
        clinic = _tenant(prod_db, "clinic", "Refused P43 Clinic", "refused-p43")
        others = {}
        for role, tenant in (("platform_support", PLATFORM), ("auditor", PLATFORM), ("tenant_admin", clinic)):
            email = f"p43.{role}@example.test"
            _staff(prod_db, email, role, tenant)
            others[role] = {"Authorization": sign_in_and_enrol(c, email)["Authorization"], "X-MB-Tenant": tenant}
        others["patient"] = _bearer(_email_signup(c, box, "p43.patient@example.test"))
        for who, hh in others.items():
            assert _preview(c, hh, [uid]).status_code == 403, who
            assert _delete(c, hh, [uid], "1.abc.def0", "DELETE 1 TEST ACCOUNT").status_code == 403, who
            assert c.get("/api/v2/admin/platform/retention", headers=hh).status_code == 403, who
        assert _preview(c, {}, [uid]).status_code == 401
        with _db(prod_db) as conn:
            support = conn.execute("SELECT id FROM mb.users WHERE email = 'p43.platform_support@example.test'").fetchone()[0]
        digest = _check(prod_db, uid)  # any value: the database refuses before comparing
        with psycopg.connect(prod_db, autocommit=True) as conn:
            for user, aal, step, want in (
                (support, "aal2", "on", "forbidden"),
                (me, "aal1", "on", "forbidden"),
                (me, "aal2", "off", "step_up_required"),
            ):
                with conn.transaction():
                    conn.execute("SET LOCAL ROLE mb_app")
                    conn.execute(
                        "SELECT set_config('app.user_id', %s, true), set_config('app.tenant_id', %s, true), set_config('app.aal', %s, true), set_config('app.step_up', %s, true)",
                        (str(user), PLATFORM, aal, step),
                    )
                    for sql, args in (
                        ("SELECT mb.adm_test_delete(ARRAY[%s]::uuid[], %s, 'DELETE 1 TEST ACCOUNT', 'database check')", (uid, "0" * 32)),
                        ("SELECT mb.adm_retention_sweep('database check')", ()),
                    ):
                        try:
                            with conn.transaction():
                                conn.execute(sql, args)
                            raise AssertionError("the database must refuse")
                        except psycopg.errors.RaiseException as e:
                            assert str(e.diag.message_primary).startswith(want), (user, aal, step, e.diag.message_primary)
                    for sql in ("SELECT * FROM mb.admin_account_deletions", "SELECT mb.admin_test_check(gen_random_uuid())"):
                        with pytest.raises(psycopg.errors.InsufficientPrivilege):
                            with conn.transaction():
                                conn.execute(sql)
            # a wrong digest is refused even with every right in place
            with conn.transaction():
                conn.execute("SET LOCAL ROLE mb_app")
                conn.execute(
                    "SELECT set_config('app.user_id', %s, true), set_config('app.tenant_id', %s, true), set_config('app.aal', 'aal2', true), set_config('app.step_up', 'on', true)",
                    (me, PLATFORM),
                )
                with pytest.raises(psycopg.errors.RaiseException, match="changed since the preview"):
                    with conn.transaction():
                        conn.execute("SELECT mb.adm_test_delete(ARRAY[%s]::uuid[], %s, 'DELETE 1 TEST ACCOUNT', 'database check')", (uid, "0" * 32))
        assert digest["deletable"] is True and _user_row(prod_db, uid)[0] == "suspended"
        # the ledger: never deleted, an executed row never changed (even by the owner)
        p = _preview(c, h, [uid]).json()
        assert _delete(c, h, [uid], p["token"], p["phrases"]["en"]).status_code == 200
        with _db(prod_db, autocommit=True) as conn:  # as a DBA, who sees every row
            for sql in ("DELETE FROM mb.admin_account_deletions", "UPDATE mb.admin_account_deletions SET reason = 'changed later'"):
                with pytest.raises(psycopg.errors.RaiseException):
                    with conn.transaction():
                        conn.execute(sql)
            assert conn.execute("SELECT count(*) FROM mb.admin_account_deletions").fetchone()[0] == 1
    finally:
        c.__exit__(None, None, None)


def test_preview_token_is_bound_to_admin_ids_digest_and_time():
    d = "0123456789abcdef0123456789abcdef"
    t = preview_token("s" * 40, "admin-a", ["b", "a"], d, int(time.time()) + 60)
    assert check_token("s" * 40, "admin-a", ["a", "b"], t) == d
    assert check_token("s" * 40, "admin-b", ["a", "b"], t) is None
    assert check_token("s" * 40, "admin-a", ["a"], t) is None
    assert check_token("t" * 40, "admin-a", ["a", "b"], t) is None
    assert check_token("s" * 40, "admin-a", ["a", "b"], t, now=time.time() + 120) is None
    assert check_token("s" * 40, "admin-a", ["a", "b"], "garbage") is None


# ------------------------------------------------------------------ retention sweep


def test_retention_sweep_view_step_up_reason_audit_and_limit(prod_db, monkeypatch):  # noqa: F811
    c, box, g = _client(monkeypatch, **ON)
    try:
        h, me = _admin(c, prod_db)
        v = c.get("/api/v2/admin/platform/retention", headers=h)
        assert v.status_code == 200 and v.json()["due"] == 0 and v.json()["kept"] == 0 and v.json()["last_run"] is None
        sweep = "/api/v2/admin/platform/retention/sweep"
        assert c.post(sweep, json={"reason": "x"}, headers=h).status_code == 422
        _stale_step_up(prod_db, me)
        assert c.post(sweep, json={"reason": WHY}, headers=h).json()["error"] == "step_up_required"
        _fresh_step_up(prod_db, me)
        r = c.post(sweep, json={"reason": WHY}, headers=h)
        assert r.status_code == 200 and r.json() == {"ok": True, "erased": 0}
        assert c.get("/api/v2/admin/platform/retention", headers=h).json()["last_run"] is not None
        assert [d["erased"] for o, d in _audits(prod_db, "retention.sweep") if o == "success"] == [0]
        for _ in range(9):
            assert c.post(sweep, json={"reason": WHY}, headers=h).status_code == 200
        assert c.post(sweep, json={"reason": WHY}, headers=h).status_code == 429
    finally:
        c.__exit__(None, None, None)


# ------------------------------------------------------------------ migration


def _shape(conn) -> tuple:
    mb = conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth', 'mb_meta')").fetchone()[0]
    fns = sorted(
        r[0]
        for r in conn.execute(
            "SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'mb' AND p.proname IN ("
            "'admin_test_basis_of', 'admin_test_basis', 'admin_patient_is_test', 'admin_doctor_is_test', 'admin_test_check', 'admin_test_phrases',"
            " 'admin_test_preview_core', 'adm_test_delete_preview', 'adm_test_delete', 'adm_retention_view', 'adm_retention_sweep', 'admin_account_deletions_guard')"
        )
    )
    trg = conn.execute("SELECT count(*) FROM pg_trigger WHERE tgname = 'admin_account_deletions_guard_trg'").fetchone()[0]
    return mb, fns, trg


def test_0059_adds_one_table_and_its_down_script_and_re_apply_round_trip(prod_db):  # noqa: F811
    with psycopg.connect(prod_db, autocommit=True) as conn:
        # saas-int: migrations of other milestones after 0059 (0060 and later) come off first, newest first, with their
        # own down scripts, and go back at the end (later_migrations.py); every assertion below is unchanged
        head = conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth', 'mb_meta')").fetchone()[0]
        rest = later_migrations.take_off(conn, "0059")
        up = _shape(conn)
        assert up[0] == 94 and len(up[1]) == 12 and up[2] == 1  # 93 tables at 0058 (backup count), plus admin_account_deletions
        assert conn.execute("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'mb.admin_account_deletions'::regclass").fetchone() == (True, True)
        assert "admin_test_check" in conn.execute("SELECT prosrc FROM pg_proc WHERE proname = 'adm_platform_list'").fetchone()[0]
        conn.execute(DOWN.read_text())
        assert _shape(conn) == (93, [], 0)
        src = conn.execute("SELECT prosrc FROM pg_proc WHERE proname = 'adm_platform_list'").fetchone()[0]
        assert "admin_test_check" not in src and "archived" in src  # the 0058 list function is back
        assert conn.execute("SELECT count(*) FROM mb_meta.schema_migrations WHERE version = 'migrations/0059_p4_3_test_data_deletion.sql'").fetchone()[0] == 0
        with conn.transaction():
            conn.execute(MIGRATION.read_text())
        assert _shape(conn) == up
        owners = {r[0] for r in conn.execute("SELECT pg_get_userbyid(p.proowner) FROM pg_proc p WHERE p.proname IN ('adm_test_delete', 'adm_platform_list', 'admin_test_check')")}
        assert owners == {"mb_definer"}
        acl = conn.execute(
            "SELECT has_function_privilege('mb_app', 'mb.adm_test_delete(uuid[], text, text, text)', 'EXECUTE'),"
            " has_function_privilege('mb_auth', 'mb.adm_test_delete(uuid[], text, text, text)', 'EXECUTE'),"
            " has_function_privilege('mb_app', 'mb.admin_test_check(uuid)', 'EXECUTE'), has_table_privilege('mb_app', 'mb.admin_account_deletions', 'SELECT')"
        ).fetchone()
        assert acl == (True, False, False, False)
        # with an executed deletion the down script refuses and changes nothing
        f = str(uuid.uuid4())
        with _db(prod_db, autocommit=True) as dba:  # rows are written as a DBA (FORCE RLS applies to a non-superuser owner)
            dba.execute(
                "INSERT INTO mb.users (id, idp_subject, email, display_name, status) VALUES (%s, %s, %s, 'Closed account', 'deleted')", (f, f"local:{f}", f"{f}@closed.invalid")
            )
            dba.execute(
                "INSERT INTO mb.admin_account_deletions (user_id, kind, basis, requested_by, approved_by, reason, status, executed_at) VALUES (%s, 'test_data', 'synthetic', %s, %s, 'earlier test run', 'executed', now())",
                (f, f, f),
            )
        with pytest.raises(psycopg.errors.RaiseException, match="executed deletions exist"):
            conn.execute(DOWN.read_text())
        conn.execute("ROLLBACK")
        assert _shape(conn) == up
        later_migrations.put_back(conn, rest)
        assert conn.execute("SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth', 'mb_meta')").fetchone()[0] == head
        # GAPS: 0070 is back (put back above with the other later migrations)
        assert conn.execute("SELECT to_regprocedure('mb.account_deletion_policy()') IS NOT NULL").fetchone()[0]
