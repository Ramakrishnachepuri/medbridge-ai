"""M10 final, links track: every account and appointment link in an email opens a SaaS workspace page, never
the site root (on production the root is the frozen v1.1.1 app, which reads none of these links). The one-time
token stays in the URL fragment. Covered in dev (capture mailer) and production (fake Resend): the email
confirmation link (patient page; clinic staff page for a staff invitation), the "you already have an account"
email, forgot password (the account's own page: patient or family), the recovery cancel link, the booking
notice and the doctor's calendar event. Synthetic data only."""

from __future__ import annotations

import re
import uuid

from medbridge.saas import totp
from medbridge.saas.links import WORKSPACE_PAGES, page_for_roles

from .access_support import ADMIN_EMAIL, PROD_INVITES, code_in, make_platform_admin, prod_client, sign_in_and_enrol
from .conftest import EMAIL, P, Session
from .m10_support import GOOD_PW, ORIGIN, captured, m10, register  # noqa: F401
from .test_prod_local_auth import ORIGIN as PROD_ORIGIN
from .test_prod_local_auth import _app, _db, prod_db, prod_template  # noqa: F401

SLOT_A = "12000000-0000-0000-0000-000000000510"  # seed 0004: Dr Farah, in clinic
LINK = re.compile(r"https://[^\s]+")


def fresh(tag: str, domain: str = "example.test") -> str:
    return f"{tag}.{uuid.uuid4().hex[:8]}@{domain}"


def assert_page_link(link: str, origin: str, page: str, path: str | None) -> str:
    """The link is <origin>/<page> (with #/<path>?t=<token> when it carries one), never the site root."""
    assert not link.startswith(f"{origin}/#") and link != f"{origin}/", link
    if path is None:
        assert link == f"{origin}/{page}", link
        return ""
    m = re.fullmatch(re.escape(f"{origin}/{page}#/{path}?t=") + r"([A-Za-z0-9_-]{16,200})", link)
    assert m, link
    return m.group(1)


# ---------------------------------------------------------------- the page rule itself
def test_page_for_roles_picks_the_accounts_own_workspace_page():
    assert page_for_roles(["patient"]) == "patient.html"
    assert page_for_roles([]) == "patient.html"  # a new account (a staff account has no role until it accepts)
    assert page_for_roles(None) == "patient.html"
    assert page_for_roles(["family_member"]) == "family.html"
    assert page_for_roles(["family_member", "patient"]) == "patient.html"
    assert page_for_roles(["doctor"], staff=True) == "doctor.html"
    assert page_for_roles(["tenant_admin", "doctor"], staff=True) == "doctor.html"
    assert page_for_roles(["tenant_admin"], staff=True) == "admin.html"
    assert page_for_roles(["platform_admin"]) == "admin.html"
    assert page_for_roles(["front_desk"], staff=True) == "admin.html"
    for roles in (["patient"], ["family_member"], ["doctor"], ["tenant_admin"], ["auditor"], ["__proto__"]):
        assert page_for_roles(roles) in WORKSPACE_PAGES


# ---------------------------------------------------------------- dev (capture mailer)
def test_dev_email_confirmation_link_opens_the_patient_page_and_still_needs_the_browsers_flow(m10):  # noqa: F811
    c = m10()
    email = fresh("verify")
    start = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW}).json()
    token = assert_page_link(captured(c, email)["params"]["link"], ORIGIN, "patient.html", "create/verify")
    # the token alone (a forwarded link) is useless: it works only with the flow id the asking browser holds
    assert c.post("/api/v2/auth/register/verify", json={"flow_id": str(uuid.uuid4()), "link": token}).status_code == 400
    ok = c.post("/api/v2/auth/register/verify", json={"flow_id": start["flow_id"], "link": token})
    assert ok.status_code == 201, ok.text


def test_dev_staff_invitation_confirmation_link_opens_the_clinic_staff_page(m10):  # noqa: F811
    c = m10(SAAS_FLAG_PUBLIC_REGISTRATION="invite", SAAS_EMAIL_SENDER="capture", SAAS_APP_BASE_URL=ORIGIN)
    email = fresh("staffv")
    pa = Session(c, "padmin1").mfa()
    assert pa.post("/api/v2/admin/registration-invites", {"email": email, "kind": "staff"}).status_code == 201
    invite = assert_page_link(captured(c, email)["params"]["link"], ORIGIN, "admin.html", "create")
    start = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": GOOD_PW, "invite": invite}).json()
    token = assert_page_link(captured(c, email)["params"]["link"], ORIGIN, "admin.html", "create/verify")
    assert c.post("/api/v2/auth/register/verify", json={"flow_id": start["flow_id"], "link": token}).status_code == 201


def test_dev_you_already_have_an_account_links_to_that_accounts_page(m10):  # noqa: F811
    c = m10()
    for who, page in (("asha", "patient.html"), ("meena", "patient.html"), ("farah", "doctor.html"), ("clinicadmin", "admin.html")):
        assert c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": EMAIL[who], "password": GOOD_PW}).status_code == 202
        m = captured(c, EMAIL[who])
        assert m["template"] == "register_exists", who
        assert_page_link(m["params"]["link"], ORIGIN, page, None)


def test_dev_forgot_password_link_opens_the_accounts_own_page(m10, owner):  # noqa: F811
    c = m10()
    patient = fresh("fpat")
    register(c, patient)
    family = fresh("ffam")
    register(c, family)
    # a family member who is not also a patient: add the family role, end the patient one
    fid = owner.execute("SELECT id FROM mb.users WHERE email = %s", (family,)).fetchone()[0]
    owner.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) SELECT tenant_id, user_id, 'family_member' FROM mb.memberships WHERE user_id = %s", (fid,))
    owner.execute("UPDATE mb.memberships SET status = 'suspended' WHERE user_id = %s AND role_code = 'patient'", (fid,))
    for email, page in ((patient, "patient.html"), (family, "family.html")):
        f = c.post("/api/v2/auth/password/forgot", json={"email": email}).json()
        m = captured(c, email)
        assert m["template"] == "reset_code", email
        token = assert_page_link(m["params"]["link"], ORIGIN, page, "forgot/reset")
        r = c.post("/api/v2/auth/password/reset", json={"flow_id": f["flow_id"], "link": token, "new_password": "Brand new pass 2026"})
        assert r.status_code == 200, r.text


def test_dev_recovery_cancel_link_opens_the_accounts_own_page(m10):  # noqa: F811
    c = m10()
    email = fresh("rcancel")
    t = register(c, email)
    secret = t.post("/api/v2/auth/mfa/enrol").json()["secret"]
    t.post("/api/v2/auth/mfa/verify", {"code": totp.code_at(secret, totp.current_step())})
    f = c.post("/api/v2/auth/password/forgot", json={"email": email}).json()
    code = captured(c, email)["params"]["code"]
    rec = c.post("/api/v2/auth/password/reset", json={"flow_id": f["flow_id"], "code": code, "new_password": "Recovered pass 2026", "lost_factor": True})
    assert rec.status_code == 202, rec.text
    m = captured(c, email)
    assert m["template"] == "recovery_requested" and "page" not in rec.json() and "cancel" not in rec.json()
    token = assert_page_link(m["params"]["link"], ORIGIN, "patient.html", "recovery/cancel")
    assert c.post("/api/v2/auth/recovery/cancel", json={"token": token}).status_code == 200


def test_dev_booking_notice_links_to_the_patients_page(m10):  # noqa: F811
    c = m10()
    asha = Session(c, "asha")
    r = asha.post(f"/api/v2/patient/{P['asha']}/appointments", {"slot_id": SLOT_A, "consent": True, "language": "en"}, headers={"Idempotency-Key": "k-" + uuid.uuid4().hex[:20]})
    assert r.status_code == 201, r.text
    m = captured(c, EMAIL["asha"])
    assert m["template"] == "appointment_update"
    assert_page_link(m["params"]["link"], ORIGIN, "patient.html", None)


def test_no_email_template_text_points_at_the_site_root():
    from medbridge.saas import mailer

    for name, (subject, body) in mailer.TEMPLATES.items():
        assert "/#/" not in body and "/#/" not in subject, name


# ---------------------------------------------------------------- production (fake Resend)
def _links(text: str) -> list[str]:
    return LINK.findall(text)


def _prod_account(url: str, email: str, role: str) -> str:
    uid = str(uuid.uuid4())
    with _db(url, autocommit=True) as conn:
        from medbridge.saas.review import hash_password

        conn.execute("INSERT INTO mb.users (id, idp_subject, email, display_name, is_synthetic) VALUES (%s, %s, %s, 'Test account', false)", (uid, f"local:{uid}", email))
        conn.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code) SELECT id, %s, %s FROM mb.tenants WHERE kind = 'platform'", (uid, role))
        conn.execute("INSERT INTO mb_auth.passwords (user_id, hash, set_reason) VALUES (%s, %s, 'register')", (uid, hash_password(GOOD_PW)))
    return uid


def test_prod_account_links_open_saas_pages_never_the_v1_root(prod_db, monkeypatch):  # noqa: F811
    make_platform_admin(prod_db)
    c, box = prod_client(monkeypatch, **PROD_INVITES)
    try:
        h = {"Authorization": sign_in_and_enrol(c, ADMIN_EMAIL)["Authorization"]}
        # staff invitation, then the email confirmation link: both on the clinic staff page
        email = "new.staff@example.com"
        assert c.post("/api/v2/admin/registration-invites", json={"email": email, "kind": "staff"}, headers=h).status_code == 201
        [invite_link] = _links(box.last(email))
        invite = assert_page_link(invite_link, PROD_ORIGIN, "admin.html", "create")
        start = c.post("/api/v2/auth/register/start", json={"email": email, "password": GOOD_PW, "accept_terms": True, "invite": invite})
        assert start.status_code == 202, start.text
        text = box.last(email)
        [verify_link] = _links(text)
        token = assert_page_link(verify_link, PROD_ORIGIN, "admin.html", "create/verify")
        v = c.post("/api/v2/auth/register/verify", json={"flow_id": start.json()["flow_id"], "link": token})
        assert v.status_code == 201, v.text
        # existing patient and family accounts (made outside registration here: patient onboarding is off)
        patient, family = "pat.one@example.com", "fam.one@example.com"
        _prod_account(prod_db, patient, "patient")
        _prod_account(prod_db, family, "family_member")
        for addr, page in ((patient, "patient.html"), (family, "family.html")):
            f = c.post("/api/v2/auth/password/forgot", json={"email": addr})
            assert f.status_code == 202, f.text
            [reset_link] = _links(box.last(addr))
            tok = assert_page_link(reset_link, PROD_ORIGIN, page, "forgot/reset")
            r = c.post("/api/v2/auth/password/reset", json={"flow_id": f.json()["flow_id"], "link": tok, "new_password": "Brand new pass 2026"})
            assert r.status_code == 200, r.text
        # a staff account's forgot password email has no link at all (their clinic admin resets it)
        assert c.post("/api/v2/auth/password/forgot", json={"email": ADMIN_EMAIL}).status_code == 202
        assert not [x for x in _links(box.last(ADMIN_EMAIL)) if "#/" in x]
        # "you already have an account" (an invitation sent to an address that already has one): that account's page
        assert c.post("/api/v2/admin/registration-invites", json={"email": patient, "kind": "staff"}, headers=h).status_code == 201
        inv = assert_page_link(_links(box.last(patient))[0], PROD_ORIGIN, "admin.html", "create")
        assert c.post("/api/v2/auth/register/start", json={"email": patient, "password": GOOD_PW, "accept_terms": True, "invite": inv}).status_code == 202
        [exists_link] = _links(box.last(patient))
        assert_page_link(exists_link, PROD_ORIGIN, "patient.html", None)
        for m in box.sent:
            for link in _links(m["text"]):
                assert not link.startswith(f"{PROD_ORIGIN}/#") and link.rstrip("/") != PROD_ORIGIN, link
    finally:
        c.__exit__(None, None, None)


def test_prod_recovery_cancel_link_opens_the_patient_page(prod_db, monkeypatch):  # noqa: F811
    c, box = prod_client(monkeypatch, **PROD_INVITES)
    try:
        email = "pat.two@example.com"
        uid = _prod_account(prod_db, email, "patient")
        secret = "JBSWY3DPEHPK3PXP"
        with _db(prod_db, autocommit=True) as conn:
            conn.execute("INSERT INTO mb_auth.totp_factors (user_id, secret_b32, confirmed_at) VALUES (%s, %s, now())", (uid, secret))
        f = c.post("/api/v2/auth/password/forgot", json={"email": email})
        assert f.status_code == 202, f.text
        code = code_in(box.last(email))
        rec = c.post("/api/v2/auth/password/reset", json={"flow_id": f.json()["flow_id"], "code": code, "new_password": "Recovered pass 2026", "lost_factor": True})
        assert rec.status_code == 202, rec.text
        [cancel_link] = _links(box.last(email))
        token = assert_page_link(cancel_link, PROD_ORIGIN, "patient.html", "recovery/cancel")
        assert c.post("/api/v2/auth/recovery/cancel", json={"token": token}).status_code == 200
    finally:
        c.__exit__(None, None, None)


def test_no_link_builder_points_at_the_site_root():
    """Guard: the modules that put a link in an email or a calendar event never build one on the site root."""
    from pathlib import Path

    root = Path(__file__).resolve().parents[1] / "medbridge/saas"
    for name in ("accounts.py", "scheduling.py", "rxnotify.py", "bootstrap.py"):
        src = (root / name).read_text()
        assert not re.search(r"app_base_url\}/#|\{base\}/#", src), name
    accounts = (root / "accounts.py").read_text()
    assert "def link_for(path: str, token: str, page: str) -> str:" in accounts  # a page is required
    for path in ("create/verify", "forgot/reset", "recovery/cancel", "staff/reset", "create"):
        assert re.search(r'link_for\("' + re.escape(path) + r'", [^\n]+, [^\n]+\)', accounts), path
