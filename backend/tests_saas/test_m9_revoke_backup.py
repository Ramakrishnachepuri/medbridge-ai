"""M9 revoke (migration 0024): revocations and deletions cannot come back from an older backup, and a
restored database stays closed to the API until they have been replayed.

Owner requirements (15 Dec 2026, m9/REVOCATION-BACKUP-REPORT.md):
* Every revocation (a doctor's access, a family link, a consent, a staff invitation, a voided prescription)
  writes an append-only revocation_records row (mb_definer's table; the API role can neither read nor
  write it), whichever path did it (pt_ functions, the v2 routes, the consent cascade).
* A restored database is sealed (scripts/review-restore-seal.sql, run by scripts/review-restore.sh before
  pg_restore). The API refuses to start on it, /api/v2/health answers 503 restore_pending and every
  request gets 503, until mb.restore_replay(ledger) has replayed the deletion tombstones and revocation
  records of the newest database, checked that each is in force and ended every restored session.
* Replay: twice = no change; expired-before-backup stays expired; revoked-after-backup is revoked after
  restore; a re-grant given after the revocation survives; a record never acts on another organisation's
  or person's row.
* Prescriptions: restored drafts stay drafts and need a fresh doctor sign-in + step-up to approve; a
  signed prescription voided after the backup stays voided; removing an item from a draft writes a
  tombstone that the replay applies.
Runs on a superuser and on the non-superuser owner. Synthetic data only.

An "older backup" is a copy of the seeded template (from before anything the test did); a "backup taken
during the test" is a copy of the test's own database at that moment (_copy of it)."""

from __future__ import annotations

import json
import re
import time
import uuid
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient

from medbridge.saas import settings

from .conftest import ADMIN_URL, EMAIL, P, Session, T, U, _drop_database, _url, as_user, is_superuser
from .test_clinical import APPT_ASHA, _add, _draft, encounter, med

ROOT = Path(__file__).resolve().parents[2]
SEAL_SQL = (ROOT / "scripts" / "review-restore-seal.sql").read_text()
LEDGER_SH = (ROOT / "scripts" / "review-ledger.sh").read_text()
GRANT_FARAH = "32000000-0000-0000-0000-000000000001"  # seed: Asha -> Dr Farah, City Clinic, active
GRANT_KIRAN = "32000000-0000-0000-0000-000000000002"  # seed: Ravi -> Dr Kiran, solo practice, active
LINK_MEENA = "31000000-0000-0000-0000-000000000001"  # seed: Asha shares with Meena, active
CONSENT_STORAGE = "30000000-0000-0000-0000-000000000001"  # seed: Asha, health_record_storage
CONSENT_FAMILY = "30000000-0000-0000-0000-000000000002"  # seed: Asha, family_sharing (Meena's link)
INVITE = "16000000-0000-0000-0000-000000000001"  # seed: City Clinic invites a front desk
REPORT_ASHA = "50000000-0000-0000-0000-000000000001"


def _ledger_sql() -> str:
    """The ledger query of scripts/review-ledger.sh, taken from the script so the two cannot drift."""
    m = re.search(r"\n(SELECT json_build_object\(.*?\);)\nSQL\n", LEDGER_SH, re.S)
    assert m, "ledger query not found in scripts/review-ledger.sh"
    return m.group(1)


def _opts(url: str) -> dict:
    return {} if is_superuser(url) else {"options": "-c role=mb_definer"}


def _q(url: str, sql: str, *args):
    """One short connection that sees every row (superuser, or mb_definer on the non-superuser owner)."""
    with psycopg.connect(url, autocommit=True, **_opts(url)) as c:
        c.execute("SET search_path = mb, public")
        cur = c.execute(sql, args or None)  # no parameters: simple protocol, so a few statements can run together
        while cur.nextset():  # the result of the last statement
            pass
        return cur.fetchall() if cur.description else None


def _one(url: str, sql: str, *args):
    return _q(url, sql, *args)[0][0]


def _ledger(url: str) -> dict:
    return _one(url, _ledger_sql())


def _copy(template: str, tag: str) -> tuple[str, str]:
    """A copy of a database (the seeded template = an older backup, or the test's own database = a backup
    taken now). CREATE DATABASE ... TEMPLATE needs the source to have no other connection: the test client
    keeps none once its idle pool is closed (db.pool_clear), and an autovacuum worker that is briefly on the source is waited out
    (bounded), the same way conftest._drop_database waits before a drop."""
    name = f"mb_saas_rv{tag}_" + uuid.uuid4().hex[:8]
    from medbridge.saas import db as _db

    _db.pool_clear()  # login latency (2026-12-27): the API keeps up to 5 idle connections; close them first
    deadline = time.monotonic() + 30
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        while True:
            busy = c.execute("SELECT count(*) FROM pg_stat_activity WHERE datname = %s AND pid <> pg_backend_pid()", (template,)).fetchone()[0]
            if busy == 0:
                try:
                    c.execute(f"CREATE DATABASE {name} TEMPLATE {template}")
                    break
                except psycopg.errors.ObjectInUse:
                    if time.monotonic() > deadline:
                        raise
            elif time.monotonic() > deadline:
                raise AssertionError(f"{template} still has {busy} other connection(s)")
            time.sleep(0.1)
    return name, _url(name)


def _dbname(url: str) -> str:
    return url.rsplit("/", 1)[1]


def _seal(url: str) -> None:
    """What scripts/review-restore.sh does before pg_restore, as the plain database owner."""
    with psycopg.connect(url, autocommit=True) as c:
        c.execute(SEAL_SQL)


def _replay(url: str, ledger) -> dict:
    return _one(url, "SELECT mb.restore_replay(%s::jsonb)", json.dumps(ledger))


def _sealed(url: str) -> bool:
    return not _one(url, "SELECT mb.restore_gate_open()")


@pytest.fixture
def restored(monkeypatch):
    """Points the API settings at a restored copy; yields a factory for a TestClient on it."""

    def make(url: str):
        monkeypatch.setenv("SAAS_DATABASE_URL", url)
        settings.get_saas_settings.cache_clear()
        from medbridge.saas.app import create_app

        return create_app()

    yield make
    settings.get_saas_settings.cache_clear()


def _state(url: str) -> tuple:
    """Everything a replay may change, as one comparable value."""
    return _q(
        url,
        "SELECT (SELECT json_agg(json_build_object('id', id, 's', status, 'r', revoked_at) ORDER BY id) FROM access_grants),"
        " (SELECT json_agg(json_build_object('id', id, 's', status, 'r', revoked_at, 'i', invited_at) ORDER BY id) FROM family_links),"
        " (SELECT json_agg(json_build_object('id', id, 'w', withdrawn_at) ORDER BY id) FROM consents),"
        " (SELECT json_agg(json_build_object('id', id, 's', status, 'r', revoked_at) ORDER BY id) FROM member_invitations),"
        " (SELECT json_agg(json_build_object('id', id, 's', status) ORDER BY id) FROM prescriptions),"
        " (SELECT count(*) FROM prescription_items), (SELECT count(*) FROM reports), (SELECT count(*) FROM patient_medications),"
        " (SELECT count(*) FROM revocation_records), (SELECT count(*) FROM deletion_tombstones)",
    )[0]


# ----------------------------------------------------------------------------- 1. records are written
def test_every_revocation_path_writes_one_append_only_record(login, owner):
    asha = login("asha")
    # the patient workspace functions
    assert asha.post(f"/api/v2/patient/grants/{GRANT_FARAH}/revoke").status_code == 200
    assert asha.post(f"/api/v2/patient/family/{LINK_MEENA}/revoke").status_code == 200
    assert asha.post(f"/api/v2/patient/consents/{CONSENT_STORAGE}/withdraw").status_code == 200
    # the v2 route (direct UPDATE), Ravi's own grant
    assert login("ravi").post(f"/api/v2/grants/{GRANT_KIRAN}/revoke").status_code == 200
    # the clinic admin withdraws the open invitation
    ca = login("clinicadmin", T["clinic"], mfa=True)
    assert ca.post(f"/api/v2/admin/invitations/{INVITE}/revoke").status_code == 200
    rows = owner.execute("SELECT kind, target_id::text, tenant_id::text, patient_id::text, revoked_by::text FROM revocation_records ORDER BY recorded_at").fetchall()
    assert rows == [
        ("access_grant", GRANT_FARAH, T["clinic"], P["asha"], U["asha"]),
        ("family_link", LINK_MEENA, T["platform"], P["asha"], U["asha"]),
        ("consent", CONSENT_STORAGE, T["platform"], P["asha"], U["asha"]),
        ("access_grant", GRANT_KIRAN, T["solo"], P["ravi"], U["ravi"]),
        ("invitation", INVITE, T["clinic"], None, U["clinicadmin"]),
    ]
    # the record's time is the row's own revocation time
    for kind, table, col in (
        ("access_grant", "access_grants", "revoked_at"),
        ("family_link", "family_links", "revoked_at"),
        ("consent", "consents", "withdrawn_at"),
        ("invitation", "member_invitations", "revoked_at"),
    ):
        bad = owner.execute(f"SELECT count(*) FROM revocation_records r JOIN {table} t ON t.id = r.target_id WHERE r.kind = %s AND r.revoked_at <> t.{col}", (kind,)).fetchone()[0]
        assert bad == 0, kind
    # no health details in a record
    assert all(
        set(r) == {"id", "tenant_id", "kind", "target_id", "patient_id", "revoked_at", "revoked_by", "recorded_at"}
        for (r,) in owner.execute("SELECT to_jsonb(r) FROM revocation_records r")
    )


def test_the_consent_cascade_and_a_scope_change_are_recorded_too(login, owner):
    asha = login("asha")
    # changing what Meena sees records a new consent and withdraws the old one (0014 pt_family_scopes)
    assert asha.post(f"/api/v2/patient/family/{LINK_MEENA}/scopes", {"scopes": ["view_summary"]}).status_code == 200
    new = str(owner.execute("SELECT consent_id FROM family_links WHERE id = %s", (LINK_MEENA,)).fetchone()[0])
    assert new != CONSENT_FAMILY
    # withdrawing the new family-sharing consent ends Meena's link through the consent cascade (0003)
    assert asha.post(f"/api/v2/patient/consents/{new}/withdraw").status_code == 200
    assert owner.execute("SELECT status::text FROM family_links WHERE id = %s", (LINK_MEENA,)).fetchone()[0] == "revoked"
    rows = owner.execute("SELECT kind, target_id::text FROM revocation_records").fetchall()
    assert sorted(rows) == sorted([("consent", CONSENT_FAMILY), ("consent", new), ("family_link", LINK_MEENA)])


def test_revocation_records_are_append_only_owned_by_mb_definer_and_closed_to_the_api_role(login, owner):
    assert login("asha").post(f"/api/v2/patient/grants/{GRANT_FARAH}/revoke").status_code == 200
    assert owner.execute("SELECT pg_get_userbyid(relowner), relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'mb.revocation_records'::regclass").fetchone() == (
        "mb_definer",
        True,
        True,
    )
    assert owner.execute("SELECT array_agg(policyname || ':' || roles::text ORDER BY policyname) FROM pg_policies WHERE tablename = 'revocation_records'").fetchone()[0] == [
        "zz_definer_all:{mb_definer}"
    ]
    for role in ("mb_app", "mb_ai", "mb_job", "mb_auth", "mb_api"):
        for priv in ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE"):
            assert not owner.execute("SELECT has_table_privilege(%s, 'mb.revocation_records', %s)", (role, priv)).fetchone()[0], (role, priv)
    # even the owner of the table cannot change or remove a record
    for q in ("UPDATE revocation_records SET revoked_by = NULL", "DELETE FROM revocation_records", "TRUNCATE revocation_records"):
        with pytest.raises(psycopg.errors.InsufficientPrivilege, match="append-only"):
            with owner.transaction():
                owner.execute(q)
    # members of every organisation, through the API role: no access at all, not even to their own records
    for who, tenant in (("asha", T["platform"]), ("clinicadmin", T["clinic"]), ("farah", T["clinic"]), ("kiran", T["solo"])):
        as_user(owner, U[who], tenant, "aal2")
        try:
            for q in (
                "SELECT count(*) FROM mb.revocation_records",
                f"INSERT INTO mb.revocation_records (tenant_id, kind, target_id, revoked_at) VALUES ('{tenant}', 'access_grant', gen_random_uuid(), now())",
                "SELECT mb.revocations_replay('[]')",
                "SELECT mb.restore_replay('{}')",
                "SELECT mb.restore_unreplayed()",
                "DELETE FROM mb_gate.restore_seal",
            ):
                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    with owner.transaction():
                        owner.execute(q)
        finally:
            owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM revocation_records").fetchone()[0] == 1


# ----------------------------------------------------------------------------- 2. the restore gate
def test_a_sealed_restore_keeps_the_api_closed_until_the_replay_opens_it(login, db_url, template_db, restored):
    asha = login("asha")
    assert asha.post(f"/api/v2/patient/grants/{GRANT_FARAH}/revoke").status_code == 200
    ledger = _ledger(db_url)
    name, url = _copy(template_db, "gate")
    try:
        _seal(url)
        assert _sealed(url)
        app = restored(url)
        # the API refuses to start on a sealed database ...
        with pytest.raises(RuntimeError, match="restore_pending"):
            with TestClient(app):
                pass
        # ... and, served anyway (no start-up hook), answers nothing but 503
        c = TestClient(app)
        h = c.get("/api/v2/health")
        assert h.status_code == 503 and h.json() == {"status": "restore_pending", "env": "test", "database": "sealed"}
        for method, path, body in (("post", "/api/v2/auth/otp/start", {"email": EMAIL["asha"]}), ("get", "/api/v2/me", None), ("get", "/api/v2/dev/mailbox", None)):
            r = getattr(c, method)(path, **({"json": body} if body else {}))
            assert r.status_code == 503 and r.json()["error"] == "restore_pending", path
            assert r.headers["X-Content-Type-Options"] == "nosniff" and r.headers["Cache-Control"] == "no-store"
        # a ledger that is not one is refused, and the database stays sealed and unchanged
        before = _state(url)
        for bad in ({}, {"format": "medbridge-restore-ledger", "version": 1, "tombstones": []}, {**ledger, "version": 2}):
            with pytest.raises(psycopg.errors.RaiseException, match="not a MedBridge restore ledger"):
                _replay(url, bad)
        with pytest.raises(psycopg.errors.RaiseException, match="incomplete"):
            _replay(url, {**ledger, "revocations": ledger["revocations"] + [{"id": str(uuid.uuid4()), "kind": "access_grant"}]})
        assert _sealed(url) and _state(url) == before
        # the replay opens it
        out = _replay(url, ledger)
        assert out["was_sealed"] is True and out["gate"] == "open" and out["revocations"]["applied"] == 1
        assert not _sealed(url)
        with TestClient(app) as c2:
            assert c2.get("/api/v2/health").json() == {"status": "ok", "env": "test", "database": "ok"}
            s = Session(c2, "asha")
            assert s.get("/api/v2/me").status_code == 200
        assert _one(url, "SELECT status::text FROM access_grants WHERE id = %s", GRANT_FARAH) == "revoked"
        assert _one(url, "SELECT count(*) FROM audit_log WHERE action = 'restore.replay'") == 1
    finally:
        _drop_database(name)


def test_a_replay_that_cannot_put_everything_in_force_changes_nothing_and_stays_sealed(login, db_url, template_db):
    """restore_unreplayed() is checked before the seal goes: a revocation the replay could not apply (here a
    backup copy whose revocation record exists but whose grant was made live again by hand) keeps it closed."""
    assert login("asha").post(f"/api/v2/patient/grants/{GRANT_FARAH}/revoke").status_code == 200
    ledger = _ledger(db_url)
    name, url = _copy(template_db, "fail")
    try:
        _seal(url)
        assert _replay(url, ledger)["gate"] == "open"  # first replay: fine
        _seal(url)
        _q(url, "UPDATE access_grants SET status = 'active', revoked_at = NULL WHERE id = %s", GRANT_FARAH)  # tampered copy
        before = _state(url)
        with pytest.raises(psycopg.errors.RaiseException, match="still not in force"):
            _replay(url, ledger)
        assert _sealed(url) and _state(url) == before
    finally:
        _drop_database(name)


def test_an_unreachable_database_fails_closed_without_blocking_the_start(db_url, restored):
    """The gate cannot be read: the API still starts (a database outage is not a restore), but no request is
    served until it can read an open gate."""
    app = restored(db_url.rsplit("/", 1)[0] + "/mb_saas_no_such_database_" + uuid.uuid4().hex[:6])
    with TestClient(app) as c:
        r = c.get("/api/v2/me")
        assert r.status_code == 503 and r.json()["error"] == "database_unavailable"
        h = c.get("/api/v2/health")
        assert h.status_code == 503 and h.json()["database"] == "unavailable"


# ----------------------------------------------------------------------------- 3. replay semantics
def test_revoked_after_the_backup_is_revoked_after_the_restore_and_a_second_replay_changes_nothing(login, db_url, template_db):
    asha = login("asha")
    assert asha.post(f"/api/v2/patient/grants/{GRANT_FARAH}/revoke").status_code == 200
    assert asha.post(f"/api/v2/patient/family/{LINK_MEENA}/revoke").status_code == 200
    assert asha.post(f"/api/v2/patient/consents/{CONSENT_STORAGE}/withdraw").status_code == 200
    assert login("clinicadmin", T["clinic"], mfa=True).post(f"/api/v2/admin/invitations/{INVITE}/revoke").status_code == 200
    assert asha.post(f"/api/v2/patient/reports/{REPORT_ASHA}/delete").status_code == 200  # a tombstone in the same ledger
    ledger = _ledger(db_url)
    assert [r["kind"] for r in ledger["revocations"]] == ["access_grant", "family_link", "consent", "invitation"]
    name, url = _copy(template_db, "after")
    try:
        _seal(url)
        # the older backup still has all of it
        assert _one(url, "SELECT status::text FROM access_grants WHERE id = %s", GRANT_FARAH) == "active"
        assert _one(url, "SELECT status::text FROM family_links WHERE id = %s", LINK_MEENA) == "active"
        assert _one(url, "SELECT withdrawn_at IS NULL FROM consents WHERE id = %s", CONSENT_STORAGE) is True
        assert _one(url, "SELECT status::text FROM member_invitations WHERE id = %s", INVITE) == "invited"
        assert _one(url, "SELECT mb.restore_unreplayed()") == 0  # nothing recorded in the copy yet
        out = _replay(url, ledger)
        assert out["revocations"] == {"applied": 4, "kept": 0, "newer": 0, "skipped": 0, "refused": 0}
        assert out["tombstones"] == {"replayed": 1, "skipped": 0}
        assert _one(url, "SELECT status::text FROM access_grants WHERE id = %s", GRANT_FARAH) == "revoked"
        assert _one(url, "SELECT status::text FROM family_links WHERE id = %s", LINK_MEENA) == "revoked"
        assert _one(url, "SELECT withdrawn_at IS NOT NULL FROM consents WHERE id = %s", CONSENT_STORAGE) is True
        assert _one(url, "SELECT status::text FROM member_invitations WHERE id = %s", INVITE) == "revoked"
        assert _one(url, "SELECT count(*) FROM reports WHERE id = %s", REPORT_ASHA) == 0
        # each row carries the original revocation time, and the copy now holds the same records (same ids)
        assert _one(url, "SELECT revoked_at FROM access_grants WHERE id = %s", GRANT_FARAH) == _one(db_url, "SELECT revoked_at FROM access_grants WHERE id = %s", GRANT_FARAH)
        assert {r["id"] for r in _ledger(url)["revocations"]} == {r["id"] for r in ledger["revocations"]}
        assert _one(url, "SELECT mb.restore_unreplayed()") == 0
        # Dr Farah's access is gone in the restored copy too
        assert (
            _one(
                url,
                f"SET LOCAL ROLE mb_app; SELECT set_config('app.user_id', '{U['farah']}', true), set_config('app.tenant_id', '{T['clinic']}', true); SELECT mb.has_grant('{P['asha']}', 'reports')",
            )
            is False
        )
        # a second (and third) replay changes nothing
        state = _state(url)
        for _ in range(2):
            again = _replay(url, ledger)
            assert again["revocations"] == {"applied": 0, "kept": 0, "newer": 0, "skipped": 4, "refused": 0}
            assert again["tombstones"] == {"replayed": 0, "skipped": 1}
            assert again["was_sealed"] is False and again["sessions_ended"] == 0
            assert _state(url) == state
    finally:
        _drop_database(name)


def test_access_that_expired_before_the_backup_stays_expired(login, db_url, template_db):
    name, url = _copy(template_db, "exp")
    try:
        # the backup holds a grant that had already run out (Kiran's for Ravi) and one marked expired
        _q(url, "UPDATE access_grants SET valid_from = now() - interval '3 days', valid_until = now() - interval '1 day' WHERE id = %s", GRANT_KIRAN)
        _q(url, "UPDATE access_grants SET status = 'expired' WHERE id = %s", GRANT_FARAH)
        _seal(url)
        before = _state(url)
        out = _replay(url, _ledger(db_url))  # the live database recorded nothing
        assert out["revocations"]["applied"] == 0 and out["gate"] == "open"
        assert _state(url)[0] == before[0]  # grants untouched: nothing comes back to life
        for doctor, tenant, pid in (("kiran", T["solo"], P["ravi"]), ("farah", T["clinic"], P["asha"])):
            sql = f"SET LOCAL ROLE mb_app; SELECT set_config('app.user_id', '{U[doctor]}', true), set_config('app.tenant_id', '{tenant}', true); SELECT mb.has_grant('{pid}', 'reports')"
            assert _one(url, sql) is False, doctor
    finally:
        _drop_database(name)


def test_a_regrant_given_after_the_revocation_survives_the_replay(login, db_url, template_db):
    asha = login("asha")
    # revoke, then give again: Meena is invited again on the same link row (0014 reuses it) and accepts;
    # the storage consent is withdrawn and given again (a new consent row)
    assert asha.post(f"/api/v2/patient/family/{LINK_MEENA}/revoke").status_code == 200
    r = asha.post(f"/api/v2/patient/{P['asha']}/family/invite", {"email": EMAIL["meena"], "relationship": "daughter", "scopes": ["view_summary"], "is_nri": False})
    assert r.status_code == 201 and r.json()["id"] == LINK_MEENA, r.text
    assert login("meena").post(f"/api/v2/family/links/{LINK_MEENA}/accept").status_code == 200
    assert asha.post(f"/api/v2/patient/consents/{CONSENT_STORAGE}/withdraw").status_code == 200
    r = asha.post(f"/api/v2/patient/{P['asha']}/consents", {"purpose": "health_record_storage", "language": "en"})
    assert r.status_code == 201, r.text
    new_consent = r.json()["id"]
    ledger = _ledger(db_url)
    assert {x["kind"] for x in ledger["revocations"]} == {"family_link", "consent"}
    # (a) a backup taken after the re-grant: the replay leaves the re-grant alone
    name, url = _copy(_dbname(db_url), "newer")
    try:
        _seal(url)
        out = _replay(url, ledger)
        assert out["revocations"]["applied"] == 0 and out["gate"] == "open"
        assert _one(url, "SELECT status::text FROM family_links WHERE id = %s", LINK_MEENA) == "active"
        assert _one(url, "SELECT withdrawn_at IS NULL FROM consents WHERE id = %s", new_consent) is True
        assert _one(url, "SELECT withdrawn_at IS NOT NULL FROM consents WHERE id = %s", CONSENT_STORAGE) is True
    finally:
        _drop_database(name)
    # (b) a copy that has the re-grant but not the record (defence in depth: the rule is by time, not by
    # the record being there): a row invited, given or created after the revocation time is 'newer'
    name, url = _copy(template_db, "regrant")
    try:
        link_at = next(x["revoked_at"] for x in ledger["revocations"] if x["kind"] == "family_link")
        _q(url, "UPDATE family_links SET invited_at = %s::timestamptz + interval '1 second' WHERE id = %s", link_at, LINK_MEENA)
        g_new = str(uuid.uuid4())
        _q(
            url,
            "INSERT INTO access_grants (id, tenant_id, patient_id, grantee_user_id, grantee_role, source, appointment_id, consent_id, scopes, valid_from, valid_until, status, created_at)"
            " SELECT %s, tenant_id, patient_id, grantee_user_id, grantee_role, source, appointment_id, consent_id, scopes, now(), now() + interval '2 days', 'active', now() + interval '1 minute' FROM access_grants WHERE id = %s",
            g_new,
            GRANT_FARAH,
        )
        forged_old = {
            "id": str(uuid.uuid4()),
            "tenant_id": T["clinic"],
            "kind": "access_grant",
            "target_id": g_new,
            "patient_id": P["asha"],
            "revoked_at": link_at,
            "revoked_by": U["asha"],
        }
        _seal(url)
        out = _replay(url, {**ledger, "revocations": ledger["revocations"] + [forged_old]})
        assert out["revocations"]["newer"] == 2 and out["gate"] == "open"  # Meena's re-invite and the newer grant
        assert _one(url, "SELECT status::text FROM family_links WHERE id = %s", LINK_MEENA) == "active"
        assert _one(url, "SELECT status::text FROM access_grants WHERE id = %s", g_new) == "active"
        assert _one(url, "SELECT withdrawn_at IS NOT NULL FROM consents WHERE id = %s", CONSENT_STORAGE) is True  # the consent itself: replayed
    finally:
        _drop_database(name)


def test_a_record_never_acts_on_another_organisations_or_persons_row(login, db_url, template_db):
    name, url = _copy(template_db, "xt")
    try:
        at = "2030-01-01T00:00:00+00:00"
        forged = [
            # Dr Farah's grant is City Clinic's: a record claiming the solo practice is refused
            {"id": str(uuid.uuid4()), "tenant_id": T["solo"], "kind": "access_grant", "target_id": GRANT_FARAH, "patient_id": P["asha"], "revoked_at": at},
            # the right organisation but another person
            {"id": str(uuid.uuid4()), "tenant_id": T["clinic"], "kind": "access_grant", "target_id": GRANT_FARAH, "patient_id": P["ravi"], "revoked_at": at},
            # City Clinic's invitation claimed by the group's clinic
            {"id": str(uuid.uuid4()), "tenant_id": T["orgclinic"], "kind": "invitation", "target_id": INVITE, "revoked_at": at},
            # an organisation that does not exist
            {"id": str(uuid.uuid4()), "tenant_id": str(uuid.uuid4()), "kind": "family_link", "target_id": LINK_MEENA, "patient_id": P["asha"], "revoked_at": at},
        ]
        _seal(url)
        before = _state(url)
        out = _replay(url, {"format": "medbridge-restore-ledger", "version": 1, "tombstones": [], "revocations": forged})
        assert out["revocations"] == {"applied": 0, "kept": 0, "newer": 0, "skipped": 0, "refused": 4}
        after = _state(url)
        assert after[0] == before[0] and after[1] == before[1] and after[3] == before[3]
        assert _one(url, "SELECT count(*) FROM revocation_records") == 0  # a refused record is not stored either
    finally:
        _drop_database(name)
    # and each organisation's own revocations are recorded under that organisation only
    assert login("asha").post(f"/api/v2/patient/grants/{GRANT_FARAH}/revoke").status_code == 200
    assert login("ravi").post(f"/api/v2/patient/grants/{GRANT_KIRAN}/revoke").status_code == 200
    assert _q(db_url, "SELECT tenant_id::text, target_id::text FROM revocation_records ORDER BY recorded_at") == [(T["clinic"], GRANT_FARAH), (T["solo"], GRANT_KIRAN)]


def test_a_staff_member_suspended_after_the_backup_stays_suspended_and_a_later_reactivation_survives(login, db_url, template_db):
    mid = _one(db_url, "SELECT id::text FROM memberships WHERE user_id = %s AND tenant_id = %s AND role_code = 'front_desk'", U["frontdesk"], T["clinic"])
    ca = login("clinicadmin", T["clinic"], mfa=True)
    assert ca.post(f"/api/v2/admin/members/{mid}/status", {"status": "suspended"}).status_code == 200
    ledger = _ledger(db_url)
    assert [(x["kind"], x["target_id"], x["tenant_id"]) for x in ledger["revocations"]] == [("membership", mid, T["clinic"])]
    name, url = _copy(template_db, "mem")
    try:
        assert _one(url, "SELECT status::text FROM memberships WHERE id = %s", mid) == "active"
        _seal(url)
        assert _replay(url, ledger)["revocations"]["applied"] == 1
        assert _one(url, "SELECT status::text FROM memberships WHERE id = %s", mid) == "suspended"
        assert _replay(url, ledger)["revocations"]["skipped"] == 1
    finally:
        _drop_database(name)
    # a copy in which the clinic switched the member back on after the suspension keeps them on
    name, url = _copy(template_db, "mem2")
    try:
        # the clinic's switch back on (adm_member_set_status 'active') touches updated_at (memberships_touch, 0001)
        _q(url, "UPDATE memberships SET status = 'active' WHERE id = %s", mid)
        assert _one(url, "SELECT updated_at > %s::timestamptz FROM memberships WHERE id = %s", ledger["revocations"][0]["revoked_at"], mid) is True
        _seal(url)
        out = _replay(url, ledger)
        assert out["revocations"]["newer"] == 1 and out["gate"] == "open"
        assert _one(url, "SELECT status::text FROM memberships WHERE id = %s", mid) == "active"
    finally:
        _drop_database(name)


# ----------------------------------------------------------------------------- 4. prescriptions
def test_restored_drafts_stay_drafts_and_approving_needs_a_fresh_doctor_sign_in(login, db_url, restored):
    farah = login("farah", T["clinic"], mfa=True)
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid, "Fever")
    assert _add(farah, rid, med(farah, "paracetamol")).status_code == 201
    old_token = farah.tokens["access_token"]
    name, url = _copy(_dbname(db_url), "draft")  # the backup holds the draft and Dr Farah's live session
    try:
        _seal(url)
        out = _replay(url, _ledger(db_url))
        assert out["sessions_ended"] >= 1
        assert _one(url, "SELECT status::text FROM prescriptions WHERE id = %s", rid) == "draft"
        assert _one(url, "SELECT count(*) FROM mb_auth.sessions WHERE revoked_at IS NULL") == 0
        # nothing in the database approves it without a fresh two-step check and step-up
        with pytest.raises(psycopg.errors.RaiseException, match="fresh two-step check"):
            _q(
                url,
                f"SET LOCAL ROLE mb_app; SELECT set_config('app.user_id', '{U['farah']}', true), set_config('app.tenant_id', '{T['clinic']}', true), set_config('app.aal', 'aal2', true);"
                f" SELECT mb.rx_approve_sign('{rid}', true)",
            )
        with TestClient(restored(url)) as c:
            # the session that came back with the backup is over
            r = c.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True}, headers={"Authorization": f"Bearer {old_token}", "X-MB-Tenant": T["clinic"]})
            assert r.status_code == 401
            assert _one(url, "SELECT status::text FROM prescriptions WHERE id = %s", rid) == "draft"
            # a fresh sign-in with the authenticator is the doctor's own new action, and it approves
            fresh = Session(c, "farah", T["clinic"])
            fresh.secret, fresh.last_step = farah.secret, farah.last_step  # her authenticator came back with the backup
            fresh.mfa()
            r = fresh.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True})
            assert r.status_code == 200, r.text
        assert _one(url, "SELECT status::text FROM prescriptions WHERE id = %s", rid) == "signed"
    finally:
        _drop_database(name)


def test_a_signed_prescription_voided_after_the_backup_stays_voided(login, db_url):
    from .test_integrations_api import _issued_rx

    farah = login("farah", T["clinic"], mfa=True)
    rid = _issued_rx(farah)
    name, url = _copy(_dbname(db_url), "void")  # the backup holds the issued (approved and signed) prescription
    try:
        _q(db_url, "UPDATE prescriptions SET status = 'revoked', revoked_at = now() WHERE id = %s", rid)  # voided afterwards
        ledger = _ledger(db_url)
        assert [(x["kind"], x["target_id"]) for x in ledger["revocations"]] == [("prescription", rid)]
        assert _one(url, "SELECT status::text FROM prescriptions WHERE id = %s", rid) == "issued"
        _seal(url)
        out = _replay(url, ledger)
        assert out["revocations"]["applied"] == 1
        assert _one(url, "SELECT status::text FROM prescriptions WHERE id = %s", rid) == "revoked"
        h = _one(url, "SELECT signature_ref FROM prescriptions WHERE id = %s", rid)
        assert _one(url, "SELECT mb.rx_verify(%s, %s)", rid, h) is False
        assert _replay(url, ledger)["revocations"]["skipped"] == 1
        assert _one(url, "SELECT status::text FROM prescriptions WHERE id = %s", rid) == "revoked"
    finally:
        _drop_database(name)


def test_removing_an_item_from_a_draft_writes_a_tombstone_and_the_replay_removes_it(login, db_url):
    farah = login("farah", T["clinic"], mfa=True)
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid, "Fever")
    assert _add(farah, rid, med(farah, "paracetamol")).status_code == 201
    assert _add(farah, rid, med(farah, "cetirizine")).status_code == 201
    items = [str(i) for (i,) in _q(db_url, "SELECT id FROM prescription_items WHERE prescription_id = %s ORDER BY name_as_written", rid)]
    name, url = _copy(_dbname(db_url), "item")  # the backup holds both items
    try:
        r = farah.c.delete(f"/api/v2/prescriptions/{rid}/items/{items[0]}", headers=farah.h())
        assert r.status_code == 200 and [i["id"] for i in r.json()["items"]] == [items[1]]
        # removing it again (nothing there) writes no second tombstone
        assert farah.c.delete(f"/api/v2/prescriptions/{rid}/items/{items[0]}", headers=farah.h()).status_code == 200
        stones = _q(db_url, "SELECT scope, patient_id::text, record_id::text, kinds, requested_by::text FROM deletion_tombstones")
        assert stones == [("record", P["asha"], items[0], ["rx_item"], U["farah"])]
        _seal(url)
        ledger = _ledger(db_url)
        out = _replay(url, ledger)
        assert out["tombstones"] == {"replayed": 1, "skipped": 0}
        assert [str(i) for (i,) in _q(url, "SELECT id FROM prescription_items WHERE prescription_id = %s", rid)] == [items[1]]
        assert _one(url, "SELECT status::text FROM prescriptions WHERE id = %s", rid) == "draft"
        state = _state(url)
        assert _replay(url, ledger)["tombstones"] == {"replayed": 0, "skipped": 1}
        assert _state(url) == state
    finally:
        _drop_database(name)


def test_the_rx_item_tombstone_function_refuses_everyone_but_the_treating_doctor(login, owner):
    farah = login("farah", T["clinic"], mfa=True)
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid, "Fever")
    assert _add(farah, rid, med(farah, "paracetamol")).status_code == 201
    item = str(owner.execute("SELECT id FROM prescription_items WHERE prescription_id = %s", (rid,)).fetchone()[0])
    gone = str(uuid.uuid4())
    cases = (
        (U["farah"], T["clinic"], item, "still on the prescription"),  # the item is not deleted
        (U["kiran"], T["solo"], gone, "no such prescription"),  # another organisation's doctor
        (U["kiran"], T["clinic"], gone, "no such prescription"),  # claims City Clinic, not a member
        (U["asha"], T["platform"], gone, "no such prescription"),  # the patient
        (U["clinicadmin"], T["clinic"], gone, "no such prescription"),  # a member, not a doctor
    )
    for user, tenant, iid, msg in cases:
        as_user(owner, user, tenant, "aal2")
        try:
            with pytest.raises(psycopg.errors.RaiseException, match=msg):
                with owner.transaction():
                    owner.execute("SELECT mb.rx_item_tombstone(%s, %s)", (rid, iid))
        finally:
            owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM deletion_tombstones").fetchone()[0] == 0
