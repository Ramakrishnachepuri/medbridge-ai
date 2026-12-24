"""M14: scripts/prod/cleanup-onboarding-test.sql removes only the listed synthetic test applicants of an
onboarding window (documents, drafts, applications, the clinic an approval made, the account), after a dry
run that changes nothing. It refuses a platform admin and any account that belongs elsewhere, never touches
other applicants or records, and keeps every audit row. Runs the real script with psql, as the test database
owner (a non-superuser owner in the Render-like CI job). Synthetic @example.test data only."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

from .conftest import EMAIL, Session, T
from .m10_support import m10  # noqa: F401
from .test_m13_onboarding_documents import PDF, up
from .test_m13_professional_onboarding import CLINIC, DOCTOR, ON, _app, _applicant, put

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/prod/cleanup-onboarding-test.sql"
PSQL = shutil.which("psql") or os.environ.get("PSQL", "psql")


def run(db_url: str, emails: str, *extra: str) -> subprocess.CompletedProcess:
    return subprocess.run(
        [PSQL, db_url, "-X", "-v", "ON_ERROR_STOP=1", "-v", f"emails={emails}", *extra, "-f", str(SCRIPT)],
        capture_output=True,
        text=True,
        timeout=60,
    )


def counts(owner, emails: list[str]) -> dict:
    q = {
        "users": "SELECT count(*) FROM mb.users WHERE email = ANY(%s) AND status = 'active'",
        "apps": "SELECT count(*) FROM mb.onboarding_applications WHERE email = ANY(%s)",
        "drafts": "SELECT count(*) FROM mb.onboarding_drafts d JOIN mb.users u ON u.id = d.user_id WHERE u.email = ANY(%s)",
        "docs": "SELECT count(*) FROM mb.onboarding_documents d JOIN mb.users u ON u.id = d.user_id WHERE u.email = ANY(%s)",
    }
    return {k: owner.execute(v, (emails,)).fetchone()[0] for k, v in q.items()}


def test_cleanup_dry_run_then_apply_removes_only_the_listed_test_applicants(m10, owner, db_url):  # noqa: F811
    c, issuer = _app(m10, **ON)
    doc = _applicant(c, issuer, "test.doctor.one@example.test", "m14-cl-1")
    assert put(doc, "doctor", {**DOCTOR, "registration_number": "SYN-CL-0001"}).status_code == 200
    assert up(doc, "doctor", PDF, "application/pdf").status_code == 201
    assert doc.post("/api/v2/onboarding/doctor/submit", {"accept_terms": True}).status_code == 201
    clinic = _applicant(c, issuer, "test.clinic.one@example.test", "m14-cl-2", "clinic")
    assert put(clinic, "clinic", CLINIC).status_code == 200
    assert clinic.post("/api/v2/onboarding/clinic/submit", {"accept_terms": True}).status_code == 201
    drafty = _applicant(c, issuer, "test.doctor.two@example.test", "m14-cl-4")  # on the list, never submitted
    assert put(drafty, "doctor", {**DOCTOR, "registration_number": "SYN-CL-0004"}).status_code == 200
    keep = _applicant(c, issuer, "real.applicant.keep@example.test", "m14-cl-3")  # not on the list
    assert put(keep, "doctor", {**DOCTOR, "registration_number": "SYN-CL-0003"}).status_code == 200
    admin = Session(c, "padmin1", T["platform"]).mfa()
    items = admin.get("/api/v2/admin/applications").json()["items"]
    cid = next(a["id"] for a in items if a["email"] == "test.clinic.one@example.test")
    # M15 (0056): a clinic is approved by two different platform admins (first approval, then the second)
    assert admin.post(f"/api/v2/admin/applications/{cid}/decision", {"decision": "approve"}).json()["next"] == "second_admin_needed"
    d = Session(c, "padmin2", T["platform"]).mfa().post(f"/api/v2/admin/applications/{cid}/decision", {"decision": "approve"}).json()
    tid = d["tenant_id"]
    listed = ["test.doctor.one@example.test", "test.clinic.one@example.test", "test.doctor.two@example.test"]
    before = counts(owner, listed)
    assert before == {"users": 3, "apps": 2, "drafts": 1, "docs": 1}  # a submitted draft becomes the application
    audit_before = owner.execute("SELECT count(*), max(id) FROM mb.audit_log").fetchone()
    others_before = owner.execute("SELECT count(*) FROM mb.users WHERE status = 'active'").fetchone()[0]

    # 1. dry run: prints the counts and changes nothing
    r = run(db_url, ",".join(listed))
    assert r.returncode == 0, r.stderr
    assert "DRY RUN" in r.stdout and "accounts 3" in r.stdout and "applications 2" in r.stdout and "tenants 1" in r.stdout
    assert counts(owner, listed) == before
    assert owner.execute("SELECT count(*) FROM mb.audit_log").fetchone()[0] == audit_before[0]
    # apply without the confirm phrase is still a dry run
    assert "DRY RUN" in run(db_url, ",".join(listed), "-v", "apply=on").stdout
    assert counts(owner, listed) == before

    # 2. a platform admin on the list: refused, nothing changed
    bad = run(db_url, ",".join([*listed, EMAIL["padmin1"]]), "-v", "apply=on", "-v", "confirm=remove-onboarding-test-applicants")
    assert bad.returncode != 0 and "platform role" in bad.stderr
    assert counts(owner, listed) == before
    # an account with another membership (a clinic doctor): refused
    bad2 = run(db_url, EMAIL["farah"], "-v", "apply=on", "-v", "confirm=remove-onboarding-test-applicants")
    assert bad2.returncode != 0 and "another clinic" in bad2.stderr
    assert run(db_url, "", "-v", "apply=on").returncode != 0  # an empty list is refused

    # 3. apply
    ok = run(
        db_url, " Test.Doctor.One@example.test , test.clinic.one@example.test,test.doctor.two@example.test", "-v", "apply=on", "-v", "confirm=remove-onboarding-test-applicants"
    )
    assert ok.returncode == 0, ok.stderr
    assert "APPLIED" in ok.stdout
    assert counts(owner, listed) == {"users": 0, "apps": 0, "drafts": 0, "docs": 0}
    closed = owner.execute(
        "SELECT status::text, email::text FROM mb.users WHERE idp_subject IN (SELECT 'local:' || user_id::text FROM mb_auth.google_identities) OR email LIKE '%%@closed.invalid'"
    ).fetchall()
    assert sum(1 for s, e in closed if s == "deleted" and e.endswith("@closed.invalid")) >= 3
    assert owner.execute("SELECT count(*) FROM mb_auth.google_identities WHERE sub IN ('m14-cl-1', 'm14-cl-2', 'm14-cl-4')").fetchone()[0] == 0  # sign-in purged
    assert owner.execute("SELECT status::text FROM mb.tenants WHERE id = %s", (tid,)).fetchone()[0] == "deleted"
    assert owner.execute("SELECT count(*) FROM mb.memberships WHERE tenant_id = %s AND status = 'active'", (tid,)).fetchone()[0] == 0
    # everything else is untouched: the other applicant, the platform admins, every audit row (one summary added)
    assert counts(owner, ["real.applicant.keep@example.test"]) == {"users": 1, "apps": 0, "drafts": 1, "docs": 0}
    assert (
        owner.execute(
            "SELECT count(*) FROM mb.memberships WHERE user_id IN (SELECT id FROM mb.users WHERE email = ANY(%s)) AND status = 'active'", ([EMAIL["padmin1"], EMAIL["padmin2"]],)
        ).fetchone()[0]
        >= 2
    )
    assert owner.execute("SELECT count(*) FROM mb.users WHERE status = 'active'").fetchone()[0] == others_before - 3
    n, mx = owner.execute("SELECT count(*), max(id) FROM mb.audit_log WHERE id <= %s", (audit_before[1],)).fetchone()
    assert (n, mx) == audit_before  # no audit row removed or changed in number
    summary = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'platform.cleanup_onboarding_test'").fetchall()
    assert len(summary) == 1 and summary[0][0]["accounts"] == 3 and "test.doctor" not in str(summary[0][0])
    # running it again finds nothing more
    again = run(db_url, ",".join(listed))
    assert again.returncode == 0 and "accounts 0" in again.stdout
