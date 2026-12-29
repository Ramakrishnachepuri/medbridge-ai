"""M13 (migration 0053): approving a "Work with Us" doctor application never verifies the doctor on one platform
admin's decision. The approval makes the doctors row 'under_review' (council and registration number copied);
the doctor is verified only through the existing two-reviewer flow (one platform admin records the checks, a
different one verifies). One admin alone cannot, the same admin twice cannot, two different admins can. The
insert path cannot be used to bypass the guard. Seeded verified doctors stay as they were, and 0053 applies on a
copy of the schema that already holds 0052 rows without changing them. Synthetic @example.test data only."""

from __future__ import annotations

import uuid

import psycopg
import pytest

from medbridge.saas import migrate

from .conftest import ADMIN_URL, Session, T, U, _drop_database, _url, is_superuser
from .m10_support import FLAGS_ON, captured, m10, register  # noqa: F401
from .test_m12_applications import doctor

ON = {**FLAGS_ON, "SAAS_FLAG_DOCTOR_APPLICATIONS": "on", "SAAS_FLAG_CLINIC_APPLICATIONS": "on"}
REQUIRED = ["nmr_search", "smc_certificate", "govt_id", "degree", "telemedicine_course", "blacklist_check"]


def _approved_doctor(c, owner, email: str) -> tuple[str, str, Session]:
    register(c, email)  # an existing (patient) account, so approval makes the doctors row at once
    assert c.post("/api/v2/applications/doctor", json=doctor(email)).status_code == 202
    s = Session(c, "padmin1", T["platform"]).mfa()
    aid = s.get("/api/v2/admin/applications").json()["items"][0]["id"]
    r = s.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve", "note": "Registration checked (synthetic)"})
    assert r.status_code == 200 and r.json()["membership"] is True, r.text
    uid = owner.execute("SELECT id::text FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    did = owner.execute("SELECT id::text FROM mb.doctors WHERE user_id = %s", (uid,)).fetchone()[0]
    return uid, did, s  # s: padmin1, enrolled and with a fresh authenticator step


def _status(owner, did: str):
    return owner.execute("SELECT status::text, verified_at, council, registration_number FROM mb.doctors WHERE id = %s", (did,)).fetchone()


def test_approval_alone_leaves_the_doctor_under_review_and_without_patient_access(m10, owner):  # noqa: F811
    c = m10(**ON)
    _uid, did, _s = _approved_doctor(c, owner, "dr.onereview@example.test")
    assert _status(owner, did) == ("under_review", None, "Synthetic Medical Council", "SYN-REG-0001")
    assert owner.execute("SELECT mb.doctor_checks_complete(%s)", (did,)).fetchone()[0] is False


def test_a_single_platform_admin_cannot_verify_even_by_trying_twice(m10, owner):  # noqa: F811
    c = m10(**ON)
    _uid, did, p1 = _approved_doctor(c, owner, "dr.single@example.test")
    # verifying straight after approval: no checks yet
    assert p1.post(f"/api/v2/admin/doctors/{did}/verify").status_code == 409
    for k in REQUIRED:
        r = p1.post(f"/api/v2/admin/doctors/{did}/verification-checks", {"check_kind": k, "result": "pass", "source_url": "https://example.test/synthetic/check"})
        assert r.status_code == 201, r.text
    assert p1.post(f"/api/v2/admin/doctors/{did}/verify").status_code == 409  # the checker cannot be the second reviewer
    # the same admin again, with every check recorded a second time: still no
    for k in REQUIRED:
        assert p1.post(f"/api/v2/admin/doctors/{did}/verification-checks", {"check_kind": k, "result": "pass"}).status_code == 201
    assert p1.post(f"/api/v2/admin/doctors/{did}/verify").status_code == 409
    assert _status(owner, did)[0] == "under_review"


def test_two_different_platform_admins_verify_the_approved_doctor(m10, owner):  # noqa: F811
    c = m10(**ON)
    _uid, did, p1 = _approved_doctor(c, owner, "dr.tworeview@example.test")
    p2 = Session(c, "padmin2", T["platform"]).mfa()
    for k in REQUIRED:
        assert (
            p1.post(f"/api/v2/admin/doctors/{did}/verification-checks", {"check_kind": k, "result": "pass", "source_url": "https://example.test/synthetic/check"}).status_code
            == 201
        )
    r = p2.post(f"/api/v2/admin/doctors/{did}/verify")
    assert r.status_code == 200 and r.json()["status"] == "verified", r.text
    st = _status(owner, did)
    assert st[0] == "verified" and st[1] is not None
    rows = owner.execute("SELECT checked_by::text, second_reviewer::text FROM mb.doctor_verifications WHERE doctor_id = %s", (did,)).fetchall()
    assert rows and all(cb == U["padmin1"] for cb, _ in rows) and {sr for _, sr in rows} <= {U["padmin2"], None}
    assert U["padmin2"] in {sr for _, sr in rows}


def test_the_insert_path_cannot_make_a_verified_doctor(m10, owner):  # noqa: F811
    c = m10(**ON)
    uid, did, _s = _approved_doctor(c, owner, "dr.insert@example.test")
    tid = owner.execute("SELECT tenant_id::text FROM mb.doctors WHERE id = %s", (did,)).fetchone()[0]
    # (a) the guard's own rule for an approved applicant, called on a row shaped like one (the 0053 rewrite of
    # onboarding_doctor_verified already turns such a row into 'under_review' before the guard runs)
    owner.execute("CREATE TEMP TABLE probe (LIKE mb.doctors)")
    owner.execute("CREATE TRIGGER probe_guard BEFORE INSERT ON probe FOR EACH ROW EXECUTE FUNCTION mb.doctor_verify_insert_guard()")
    with pytest.raises(psycopg.errors.RaiseException, match="two different platform admins"):
        owner.execute("INSERT INTO probe (id, tenant_id, user_id, display_name, status, is_synthetic) VALUES (gen_random_uuid(), %s, %s, 'x', 'verified', true)", (tid, uid))
    # (b) any insert made inside a signed-in request context (a definer function) as verified: refused
    owner.execute("SELECT set_config('app.user_id', %s, false)", (U["padmin1"],))
    try:
        with pytest.raises(psycopg.errors.RaiseException, match="incomplete or not second-reviewed"):
            owner.execute(
                "INSERT INTO mb.doctors (tenant_id, user_id, display_name, status, verified_at, is_synthetic) VALUES (%s, %s, 'y', 'verified', now(), true)",
                (T["clinic"], U["stranger"]),
            )
    finally:
        owner.execute("SELECT set_config('app.user_id', '', false)")
    # an applied row in a request context is still fine (the invitation accept path)
    assert _status(owner, did)[0] == "under_review"


def test_seeded_verified_doctors_are_untouched(owner):
    rows = dict(owner.execute("SELECT user_id::text, status::text FROM mb.doctors WHERE user_id = ANY(%s::uuid[])", ([U["kiran"], U["farah"]],)).fetchall())
    assert rows == {U["kiran"]: "verified", U["farah"]: "verified"}


def test_0053_applies_on_a_copy_that_holds_0052_rows_and_changes_none(monkeypatch, tmp_path):
    """Build the schema up to 0052 (plus the synthetic seed), add an approved doctor application and a verified
    doctor as 0052 left them, then apply 0053: every existing row keeps its values."""
    name = "mb_saas_m13_" + uuid.uuid4().hex[:10]
    with psycopg.connect(ADMIN_URL, autocommit=True) as c:
        c.execute(f"CREATE DATABASE {name}")
    url = _url(name)
    try:
        part = tmp_path / "migrations"
        part.mkdir()
        for f in sorted(migrate.MIGRATIONS_DIR.glob("*.sql")):
            if f.name[:4].isdigit() and f.name < "0053":
                (part / f.name).write_text(f.read_text(encoding="utf-8"), encoding="utf-8")
        real = migrate.MIGRATIONS_DIR
        monkeypatch.setattr(migrate, "MIGRATIONS_DIR", part)
        applied = migrate.apply(url, seed=True)
        assert applied[-1].startswith("seed/") and not any("0053" in a for a in applied)
        # like the owner fixture: a non-superuser owner (CI Render-like job) sees and writes FORCE RLS rows as mb_definer
        opts = {} if is_superuser(url) else {"options": "-c role=mb_definer"}
        with psycopg.connect(url, autocommit=True, **opts) as c:
            c.execute("SET search_path = mb, public")
            c.execute(
                "INSERT INTO mb.onboarding_applications (id, kind, email, details, status, reviewed_by, reviewed_at, granted_tenant_id, granted_role) "
                "VALUES (gen_random_uuid(), 'doctor', 'old.approved@example.test', '{\"council\": \"C\", \"registration_number\": \"OLD-1\"}'::jsonb, 'approved', %s, now(), %s, 'doctor')",
                (U["padmin1"], T["solo"]),
            )
            before = c.execute("SELECT id::text, status::text, verified_at, council, registration_number FROM mb.doctors ORDER BY id").fetchall()
            apps = c.execute("SELECT id::text, status, granted_role FROM mb.onboarding_applications ORDER BY id").fetchall()
        monkeypatch.setattr(migrate, "MIGRATIONS_DIR", real)
        later = migrate.apply(url, seed=True)
        assert later[0] == "migrations/0053_m13_two_admin_doctor_approval.sql" and all(p.startswith("migrations/") and p.removeprefix("migrations/") >= "0053" for p in later)
        with psycopg.connect(url, autocommit=True, **opts) as c:
            assert c.execute("SELECT id::text, status::text, verified_at, council, registration_number FROM mb.doctors ORDER BY id").fetchall() == before
            assert c.execute("SELECT id::text, status, granted_role FROM mb.onboarding_applications ORDER BY id").fetchall() == apps
            assert c.execute("SELECT count(*) FROM pg_trigger WHERE tgname = 'zz_doctor_verify_insert_guard'").fetchone()[0] == 1
            assert any(s == "verified" for _, s, *_ in before)
    finally:
        _drop_database(name)
