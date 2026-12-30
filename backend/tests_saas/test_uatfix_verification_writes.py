# ruff: noqa: F811 - the prod_db / prod_template fixtures are imported from test_prod_local_auth
"""UAT fix batch, track C: D5 verification WRITES on production (PROD_VERIFICATION_WRITES), the complete
removal of everything the verification run made, disable and revoke-sessions, and the guards that keep real
data and real tenants out of reach. Against PostgreSQL, on a production-shaped database (migrations only)."""

from __future__ import annotations

import hashlib
import time
import uuid
from datetime import UTC, datetime, timedelta
from pathlib import Path

import psycopg
import pytest
from fastapi.testclient import TestClient

from medbridge.saas import flags as flags_mod
from medbridge.saas import mailer as mailer_mod
from medbridge.saas import settings, totp, verification

from .test_prod_local_auth import ORIGIN, _app, _db, prod_db, prod_template  # noqa: F401 - fixtures

ROOT = Path(__file__).resolve().parents[2]
V = verification
T = V.TENANT


def _until(hours: float = 2) -> str:
    return (datetime.now(UTC) + timedelta(hours=hours)).strftime("%Y-%m-%dT%H:%M:%SZ")


class People:
    """Signs the six verification accounts in through the real API (password + authenticator code)."""

    def __init__(self, c, creds):
        self.c, self.by, self.tok, self.step = c, {x["account"]: x for x in creds}, {}, {}

    def code(self, k):
        s = max(totp.current_step(), self.step.get(k, 0) + 1)
        self.step[k] = s
        return totp.code_at(self.by[k]["totp_secret"], s)

    def login(self, k):
        cr = self.by[k]
        r = self.c.post("/api/v2/auth/verification/login", json={"email": cr["email"], "password": cr["password"], "code": self.code(k)}, headers={"Origin": ORIGIN})
        if r.status_code == 200:
            self.tok[k] = r.json()["access_token"]
        return r

    def h(self, k, tenant=None, **extra):
        h = {"Authorization": "Bearer " + self.tok[k], **extra}
        if tenant:
            h["X-MB-Tenant"] = tenant
        return h

    def post(self, k, path, body=None, tenant=None, **extra):
        return self.c.post(path, json=body if body is not None else {}, headers=self.h(k, tenant, **extra))

    def get(self, k, path, tenant=None):
        return self.c.get(path, headers=self.h(k, tenant))


@pytest.fixture
def writes_on(prod_db, monkeypatch):
    creds = V.create(prod_db, settings.get_saas_settings())
    monkeypatch.setenv("PROD_VERIFICATION_ACCOUNTS", "on")
    monkeypatch.setenv("PROD_VERIFICATION_WRITES", "on")
    monkeypatch.setenv("PROD_VERIFICATION_WRITES_UNTIL", _until())
    return creds


def _key():
    return "verify-" + uuid.uuid4().hex[:20]


def _workflow(p: People) -> dict:
    """The owner's workflow in miniature: hours, open times, booking, consultation, signed note and
    amendment, follow-up, signed and issued prescription, Finish visit."""
    for k in V.ACCOUNTS:
        assert p.login(k.key).status_code == 200, k.key
    wd = datetime.now(UTC).isoweekday() % 7 + 1
    s = p.post(
        "clinic_admin",
        "/api/v2/admin/schedules",
        {"doctor_id": V.DOCTOR, "clinic_id": V.CLINIC, "weekday": wd, "start_local": "10:00", "end_local": "11:00", "slot_minutes": 30, "modes": ["video"], "fee_paise": 10000},
        T,
    )
    assert s.status_code == 201, s.text
    assert p.post("clinic_admin", "/api/v2/admin/schedules/generate", {"weeks": 2, "schedule_id": s.json()["id"]}, T).status_code == 200
    assert p.c.get(f"/api/v2/directory/doctors/{V.DOCTOR}/slots").status_code == 404  # never for anyone else
    slots = p.get("patient", f"/api/v2/directory/doctors/{V.DOCTOR}/slots").json()["items"]
    slot = next(x for x in slots if x.get("status", "open") == "open")
    key = _key()
    book = {"slot_id": slot["id"], "consent": True, "language": "en", "share_reports": False, "share_medicines": False}
    a1 = p.post("patient", f"/api/v2/patient/{V.PATIENT}/appointments", book, **{"Idempotency-Key": key})
    a2 = p.post("patient", f"/api/v2/patient/{V.PATIENT}/appointments", book, **{"Idempotency-Key": key})
    assert a1.status_code == 201 and a2.status_code == 201 and a1.json()["id"] == a2.json()["id"] and a2.json()["replayed"], a1.text
    aid = a1.json()["id"]
    e = p.post("doctor", "/api/v2/encounters", {"patient_id": V.PATIENT, "mode": "video", "appointment_id": aid}, T)
    assert e.status_code == 201, e.text
    eid = e.json()["id"]
    n = p.post("doctor", f"/api/v2/encounters/{eid}/notes", {"subjective": "Verification", "plan": "Rest"}, T)
    assert n.status_code == 201, n.text
    nid = n.json()["id"]
    assert p.post("doctor", f"/api/v2/encounters/{eid}/care-plan", {"note_id": nid, "kind": "follow_up", "title": "Follow-up in 7 days"}, T).status_code == 201
    assert p.post("doctor", f"/api/v2/notes/{nid}/approve", None, T).json()["status"] == "signed"
    v2 = p.post("doctor", f"/api/v2/notes/{nid}/amend", {"subjective": "Verification v2", "plan": "Rest"}, T).json()["id"]
    assert p.post("doctor", f"/api/v2/notes/{v2}/approve", None, T).json()["status"] == "signed"
    med = next(m["id"] for m in p.get("doctor", "/api/v2/medicine-catalog", T).json()["items"] if m["generic_name"] == "paracetamol")
    rid = p.post("doctor", "/api/v2/prescriptions", {"encounter_id": eid, "diagnosis": "Synthetic"}, T).json()["id"]
    assert p.post("doctor", f"/api/v2/prescriptions/{rid}/items", {"medicine_id": med, "dose": "1 tablet", "frequency": "Once a day", "days": 3}, T).status_code == 201
    assert p.post("doctor", f"/api/v2/prescriptions/{rid}/approve", {"acknowledge_checks": True}, T).json()["status"] == "signed"
    pdf = p.get("doctor", f"/api/v2/prescriptions/{rid}/pdf", T)
    assert pdf.content[:5] == b"%PDF-" and pdf.headers["x-mb-sha256"] == hashlib.sha256(pdf.content).hexdigest()
    iss = p.post("doctor", f"/api/v2/prescriptions/{rid}/issue", {"pdf_sha256": hashlib.sha256(pdf.content).hexdigest(), "pdf_bytes": len(pdf.content)}, T)
    assert iss.json()["status"] == "issued", iss.text
    assert (
        p.get("doctor", f"/api/v2/prescriptions/{rid}/verification", T).json()["verify_code"] == p.get("patient", f"/api/v2/prescriptions/{rid}/verification").json()["verify_code"]
    )
    assert p.get("doctor", f"/api/v2/prescriptions/{rid}/notify-status", T).json()["email"] in (None, "email_off")  # in-app only
    assert p.post("doctor", f"/api/v2/encounters/{eid}/close", None, T).status_code == 200
    clin = p.get("patient", f"/api/v2/patients/{V.PATIENT}/clinical").json()
    assert [r["id"] for r in clin["prescriptions"]] == [rid]
    fam = p.get("family", f"/api/v2/patients/{V.PATIENT}/clinical").json()
    assert len(fam["care_plan"]) == 1 and fam["prescriptions"] == []
    return {"aid": aid, "eid": eid, "nid": nid, "rid": rid, "slot": slot["id"]}


# ---------------------------------------------------------------- flags
def test_writes_flag_is_production_only_needs_accounts_and_a_short_future_end(monkeypatch):
    for k in ("PROD_VERIFICATION_ACCOUNTS", "PROD_VERIFICATION_WRITES", "PROD_VERIFICATION_WRITES_UNTIL"):
        monkeypatch.delenv(k, raising=False)
    assert flags_mod.load("prod").verification_writes is False  # default off
    monkeypatch.setenv("PROD_VERIFICATION_WRITES", "on")
    with pytest.raises(flags_mod.FlagError, match="production only"):
        flags_mod.load("review")
    with pytest.raises(flags_mod.FlagError, match="needs PROD_VERIFICATION_ACCOUNTS"):
        flags_mod.load("prod")
    monkeypatch.setenv("PROD_VERIFICATION_ACCOUNTS", "on")
    with pytest.raises(flags_mod.FlagError, match="UNTIL"):
        flags_mod.load("prod")
    for bad, msg in (("2027-01-07T20:00:00", "zone"), (_until(-1), "has passed"), (_until(30), "more than 24 hours")):
        monkeypatch.setenv("PROD_VERIFICATION_WRITES_UNTIL", bad)
        with pytest.raises(flags_mod.FlagError, match=msg):
            flags_mod.load("prod")
    monkeypatch.setenv("PROD_VERIFICATION_WRITES_UNTIL", _until(2))
    f = flags_mod.load("prod")
    assert f.verification_writes and f.verification_writes_until > time.time()


def test_render_production_pins_the_writes_flag_off():
    y = (ROOT / "render.production.yaml").read_text()
    i = y.index("key: PROD_VERIFICATION_WRITES\n")
    assert 'value: "off"' in y[i : i + 80]
    assert "key: PROD_VERIFICATION_WRITES_UNTIL" not in y  # set only by the owner for the window


def test_write_refusal_policy_fails_closed():
    on = flags_mod.Flags(verification_accounts=True, verification_writes=True, verification_writes_until=time.time() + 600)
    enc = "/api/v2/encounters"
    assert V.write_refusal(flags_mod.Flags(), "POST", enc, T)[0] == "verification_read_only"
    assert (
        V.write_refusal(flags_mod.Flags(verification_accounts=True, verification_writes=True, verification_writes_until=time.time() - 1), "POST", enc, T)[0]
        == "verification_writes_expired"
    )
    assert V.write_refusal(on, "POST", enc, T) is None
    assert V.write_refusal(on, "POST", enc, str(uuid.uuid4()))[0] == "verification_scope"  # any other tenant
    assert V.write_refusal(on, "POST", f"/api/v2/patient/{uuid.uuid4()}/appointments", "")[0] == "verification_scope"  # another record
    for path in (
        "/api/v2/auth/mfa/enrol",
        "/api/v2/auth/password/change",
        "/api/v2/patient/profiles",
        "/api/v2/admin/tenants",
        "/api/v2/patient/erase",
        "/api/v2/admin/members/invite",
    ):
        assert V.write_refusal(on, "POST", path, T)[0] == "verification_scope", path
    assert V.write_refusal(on, "DELETE", f"/api/v2/notes/{uuid.uuid4()}", T)[0] == "verification_scope"
    # integration of the UAT fix tracks: the new workflow routes are on the list, nothing broader
    u = uuid.uuid4()
    assert V.write_refusal(on, "DELETE", f"/api/v2/care-plan/{u}", T) is None  # remove a follow-up before signing
    assert V.write_refusal(on, "POST", f"/api/v2/admin/schedules/{u}/open-times", T) is None
    assert V.write_refusal(on, "POST", f"/api/v2/admin/schedules/{u}/remove", T) is None
    assert V.write_refusal(on, "DELETE", f"/api/v2/care-plan/{u}/status", T)[0] == "verification_scope"
    assert V.write_refusal(on, "POST", f"/api/v2/admin/schedules/{u}/open-times", str(uuid.uuid4()))[0] == "verification_scope"
    assert V.write_refusal(flags_mod.Flags(), "DELETE", f"/api/v2/care-plan/{u}", T)[0] == "verification_read_only"
    assert V.booking_env("prod", flags_mod.Flags(), "verify.patient@example.test") == "prod"
    assert V.booking_env("prod", on, "someone@example.com") == "prod"
    assert V.booking_env("prod", on, "verify.patient@example.test") == "prod_verification"


def test_no_email_to_a_verification_address_on_production():
    m = mailer_mod.Mailer(flags_mod.Flags(), "prod")
    assert not any(m.accepts(e) for e in V.EMAILS)
    assert m.accepts("someone@example.com")


# ---------------------------------------------------------------- API
def test_full_workflow_writes_only_in_the_verification_clinic(writes_on, prod_db):
    with TestClient(_app()) as c:
        p = People(c, writes_on)
        ids = _workflow(p)
        # scope: never another tenant, never the platform tenant for staff, never another record
        other = str(uuid.uuid4())
        r = p.post("doctor", "/api/v2/encounters", {"patient_id": V.PATIENT, "mode": "video"}, other)
        assert r.status_code == 403 and r.json()["error"] == "verification_scope"
        assert p.post("doctor", "/api/v2/encounters", {"patient_id": V.PATIENT, "mode": "video"}, V.PLATFORM_TENANT).status_code == 403
        assert (
            p.post(
                "clinic_admin",
                "/api/v2/admin/schedules",
                {"doctor_id": V.DOCTOR, "weekday": 1, "start_local": "12:00", "end_local": "13:00", "slot_minutes": 30, "modes": ["video"]},
                V.PLATFORM_TENANT,
            ).status_code
            == 403
        )
        assert (
            p.post("patient", f"/api/v2/patient/{uuid.uuid4()}/appointments", {"slot_id": ids["slot"], "consent": True}, **{"Idempotency-Key": _key()}).json()["error"]
            == "verification_scope"
        )
        assert p.post("patient", "/api/v2/auth/mfa/enrol").json()["error"] == "verification_scope"
        assert p.get("platform_probe", "/api/v2/admin/tenants", V.PLATFORM_TENANT).status_code == 403
        assert V.DOCTOR not in c.get("/api/v2/directory/doctors").text
    with _db(prod_db) as conn:
        assert conn.execute("SELECT count(*) FROM mb.prescriptions WHERE tenant_id = %s AND status = 'issued'", (T,)).fetchone()[0] == 1
        assert (
            conn.execute(
                "SELECT count(*) FROM mb.memberships m JOIN mb.roles r ON r.code = m.role_code WHERE m.user_id = ANY(%s::uuid[]) AND m.role_code LIKE 'platform%%'",
                (list(V.USER_IDS),),
            ).fetchone()[0]
            == 0
        )


def test_flag_off_keeps_verification_sessions_read_only(prod_db, monkeypatch):
    creds = V.create(prod_db, settings.get_saas_settings())
    monkeypatch.setenv("PROD_VERIFICATION_ACCOUNTS", "on")
    with TestClient(_app()) as c:
        p = People(c, creds)
        assert p.login("doctor").status_code == 200 and p.login("patient").status_code == 200
        r = p.post("doctor", "/api/v2/encounters", {"patient_id": V.PATIENT, "mode": "video"}, T)
        assert r.status_code == 403 and r.json()["error"] == "verification_read_only"
        assert p.get("patient", f"/api/v2/directory/doctors/{V.DOCTOR}/slots").status_code == 404  # booking env stays prod
        assert p.get("doctor", "/api/v2/me").status_code == 200


def test_writes_window_over_refuses_writes_while_running(writes_on, monkeypatch):
    monkeypatch.setenv("PROD_VERIFICATION_WRITES_UNTIL", (datetime.now(UTC) + timedelta(seconds=4)).isoformat())
    with TestClient(_app()) as c:
        p = People(c, writes_on)
        assert p.login("doctor").status_code == 200
        time.sleep(5)  # the window ends while the API keeps running
        r = p.post("doctor", "/api/v2/encounters", {"patient_id": V.PATIENT, "mode": "video"}, T)
        assert r.status_code == 403 and r.json()["error"] == "verification_writes_expired"
        assert p.get("patient" if "patient" in p.tok else "doctor", "/api/v2/me").status_code == 200  # reads still work
    with pytest.raises(flags_mod.FlagError, match="has passed"):  # and a restart is refused
        flags_mod.load("prod")


def test_api_refuses_to_start_with_writes_on_after_removal(writes_on, prod_db):
    assert V.remove(prod_db)["removed"]
    with pytest.raises(RuntimeError, match="PROD_VERIFICATION_WRITES is on but the verification clinic does not exist"):
        with TestClient(_app()):
            pass


# ---------------------------------------------------------------- disable, revoke, remove
def test_disable_and_revoke_sessions_end_access_now(writes_on, prod_db):
    with TestClient(_app()) as c:
        p = People(c, writes_on)
        for k in ("doctor", "patient"):
            assert p.login(k).status_code == 200
        out = V.revoke_sessions(prod_db)
        assert out["sessions_revoked"] == 2
        assert p.get("doctor", "/api/v2/me").status_code == 401 and p.get("patient", "/api/v2/me").status_code == 401
        assert p.login("doctor").status_code == 200  # revoke-sessions alone leaves sign-in on
        d = V.disable(prod_db)
        assert d["accounts_disabled"] == 6 and d["sessions_revoked"] == 1
        assert p.get("doctor", "/api/v2/me").status_code == 401
        for k in ("doctor", "patient", "family"):
            assert p.login(k).status_code == 400
        assert V.disable(prod_db) == {"accounts_disabled": 0, "sessions_revoked": 0, "devices_revoked": 0}  # idempotent
    st = V.status(prod_db)
    assert st["accounts_active"] == 0 and st["open_sessions"] == 0
    with _db(prod_db) as conn:
        assert conn.execute("SELECT count(*) FROM mb.audit_log WHERE action IN ('verification.accounts.disable', 'verification.sessions.revoke')").fetchone()[0] >= 2


def _immutable_guards(conn, ids):
    """The append-only and signed-record rules hold (here on the synthetic rows; the same triggers guard
    real rows): a signed prescription item cannot be deleted without the 0021 erasure context, a signed
    note cannot be changed, the audit log cannot be changed."""
    with pytest.raises(psycopg.errors.RaiseException, match="locked"):
        with conn.transaction():
            conn.execute("DELETE FROM mb.prescription_items WHERE prescription_id = %s", (ids["rid"],))
    with pytest.raises(psycopg.Error):
        with conn.transaction():
            conn.execute("UPDATE mb.clinical_notes SET body_enc = convert_to('x', 'UTF8') WHERE id = %s", (ids["nid"],))
    with pytest.raises(psycopg.Error):
        with conn.transaction():
            conn.execute("DELETE FROM mb.audit_log WHERE tenant_id = %s", (T,))


def _defs(conn) -> str:
    return hashlib.sha256(
        "".join(
            r[0]
            for r in conn.execute(
                "SELECT p.proname || p.prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname IN ('mb','mb_auth') ORDER BY 1"
            ).fetchall()
        ).encode()
    ).hexdigest()


def test_remove_deletes_every_verification_row_and_leaves_real_data(writes_on, prod_db):
    before = V.status(prod_db)
    with TestClient(_app()) as c:
        ids = _workflow(People(c, writes_on))
    mid = V.status(prod_db)
    assert mid["rows_in_scope"] > 50 and mid["real_rows_total"] == before["real_rows_total"]
    for t in (
        "mb.appointments",
        "mb.slots",
        "mb.schedules",
        "mb.encounters",
        "mb.clinical_notes",
        "mb.care_plan_items",
        "mb.prescriptions",
        "mb.prescription_items",
        "mb.documents",
        "mb.consents",
        "mb.access_grants",
        "mb_auth.sessions",
        "mb_auth.totp_factors",
        "mb_auth.rx_verifications",
    ):
        assert mid["tables_with_rows"].get(t, 0) >= 1, t
    with _db(prod_db, autocommit=True, options="-c search_path=mb,public") as conn:
        _immutable_guards(conn, ids)
        defs = _defs(conn)
        audit_n = conn.execute("SELECT count(*) FROM mb.audit_log").fetchone()[0]
    out = V.remove(prod_db)
    assert sum(out["removed"].values()) == mid["rows_in_scope"]
    after = V.status(prod_db)
    # table by table: zero verification rows everywhere, nothing left in any uuid column
    assert after["rows_in_scope"] == 0 and after["tables_with_rows"] == {} and after["residue"] == {}
    assert after["tenant"] is False and after["accounts"] == 0 and after["open_sessions"] == 0
    assert after["real_rows_by_table"] == before["real_rows_by_table"]  # real data untouched
    with _db(prod_db) as conn:
        assert _defs(conn) == defs  # no guard, trigger or function was changed
        assert conn.execute("SELECT count(*) FROM mb.audit_log").fetchone()[0] == audit_n + 1  # kept, plus the removal row
        row = conn.execute("SELECT details FROM mb.audit_log WHERE action = 'verification.accounts.remove'").fetchone()[0]
        assert row["rows"] == sum(out["removed"].values()) and "mb.prescriptions" in row["tables"]
        assert conn.execute("SELECT current_setting('app.erasing', true)").fetchone()[0] in (None, "")


def test_remove_refuses_and_changes_nothing_when_a_real_row_references_the_clinic(writes_on, prod_db):
    with _db(prod_db, autocommit=True, options="-c search_path=mb,public") as conn:
        real = str(uuid.uuid4())
        conn.execute("INSERT INTO mb.tenants (id, kind, name, slug, is_synthetic) VALUES (%s, 'clinic', 'A real clinic', %s, false)", (real, "real-" + real[:8]))
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) VALUES (%s, %s, 'doctor')", (real, V.ACCOUNTS[2].user_id))
    before = V.status(prod_db)
    with pytest.raises(V.VerificationError, match="real rows point at the verification clinic"):
        V.remove(prod_db)
    assert V.status(prod_db) == before  # nothing removed
    with _db(prod_db, autocommit=True) as conn:
        conn.execute("DELETE FROM mb.memberships WHERE tenant_id = %s", (real,))
    assert V.remove(prod_db)["removed"]
    st = V.status(prod_db)
    assert st["rows_in_scope"] == 0 and st["real_rows_by_table"]["mb.tenants"] == 2  # the real clinic is still there


def test_cli_disable_revoke_status(writes_on, prod_db, capsys):
    assert V.main(["revoke-sessions"]) == 0
    assert V.main(["disable"]) == 0
    assert V.main(["remove"]) == 2  # still needs --confirm
    assert V.main(["remove", "--confirm", V.NAME]) == 0
    capsys.readouterr()
    assert V.main(["status"]) == 0
    out = capsys.readouterr().out
    assert '"rows_in_scope": 0' in out
    assert not any(c["password"] in out or c["totp_secret"] in out for c in writes_on)  # no secret is ever printed


def test_every_verification_command_works_without_temporary_on_the_database(prod_db, monkeypatch, capsys):
    """Production grants (scripts/prod/neon-owner.sql): CONNECT and TEMPORARY ON DATABASE are revoked from PUBLIC
    and granted to mb_owner only, so mb_definer (the role status and remove run as) may not create a temp
    table. Found by the local production rehearsal (section H: remove failed with InsufficientPrivilege).
    Every command of the owner script must work under exactly these grants."""
    name = psycopg.conninfo.conninfo_to_dict(prod_db)["dbname"]
    with psycopg.connect(prod_db, autocommit=True) as c:
        me = c.execute("SELECT current_user").fetchone()[0]
        c.execute(f"REVOKE CONNECT, TEMPORARY ON DATABASE {name} FROM PUBLIC")
        c.execute(f'GRANT CONNECT, TEMPORARY ON DATABASE {name} TO "{me}"')
    with psycopg.connect(prod_db, options="-c role=mb_definer") as c:
        assert c.execute("SELECT has_database_privilege(current_database(), 'TEMPORARY')").fetchone()[0] is False
    from medbridge.saas import bootstrap  # the first platform admin (R6b) runs under the same grants

    assert bootstrap.status(prod_db) == {"platform_tenant": True, "platform_admins": 0, "protected_admins": 0}  # P4.2 (0058): status also counts protected admins
    assert "#" in bootstrap.create_owner(prod_db, "owner.notemp@medbridge-test.invalid", "Owner Notemp", ORIGIN)
    assert "#" in bootstrap.new_setup_link(prod_db, "owner.notemp@medbridge-test.invalid", ORIGIN)
    assert bootstrap.status(prod_db)["platform_admins"] == 1
    creds = V.create(prod_db, settings.get_saas_settings())
    monkeypatch.setenv("PROD_VERIFICATION_ACCOUNTS", "on")
    with TestClient(_app()) as c:
        assert People(c, creds).login("patient").status_code == 200
    mid = V.status(prod_db)
    assert mid["accounts"] == 6 and mid["rows_in_scope"] > 6 and mid["open_sessions"] >= 1
    assert V.main(["status"]) == 0
    assert V.main(["revoke-sessions"]) == 0
    assert V.main(["disable"]) == 0
    assert V.main(["remove", "--confirm", V.NAME]) == 0
    capsys.readouterr()
    assert V.main(["status"]) == 0
    out = capsys.readouterr().out
    assert '"rows_in_scope": 0' in out and '"accounts": 0' in out
    after = V.status(prod_db)
    assert after["residue"] == {} and after["real_rows_by_table"] == mid["real_rows_by_table"]
