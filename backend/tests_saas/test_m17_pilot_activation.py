"""M17 (owner, 2026-12-25): the full doctor and clinic admin activation on the production-shaped invite-only pilot
(SAAS_ENV=prod, SAAS_FLAG_INVITE_PILOT=on, registration off, Resend sender, a fake Resend), synthetic
@example.test addresses only: apply with email, the application, approval (a clinic by two different platform
admins; a doctor verified by two different platform admins after approval), the approval email, the sign-in with
the authenticator set up, the right role only (doctor membership only, never a patient role; tenant_admin only for
the clinic) and the workspace opening."""

from __future__ import annotations

from medbridge.saas import totp
from medbridge.saas.pilot import NOTICE_VERSION

from .access_support import PLATFORM, make_platform_admin, prod_client, sign_in_and_enrol
from .m10_support import GOOD_PW
from .test_m13_professional_onboarding import CLINIC, DOCTOR
from .test_m13_two_admin_approval import REQUIRED
from .test_m15_pilot import _clear, _code, _pilot
from .test_prod_local_auth import _db, prod_db, prod_template  # noqa: F401

DOC = "pilot.doctor@example.test"
CLN = "pilot.staff@example.test"  # on the pilot list of _pilot()
A1, A2 = "pilot.admin.one@example.test", "pilot.admin.two@example.test"


def _apply(c, box, email: str, intent: str) -> dict:
    body = {"email": email, "password": GOOD_PW, "display_name": "Pilot Applicant", "accept_terms": True, "intent": intent}
    r = c.post("/api/v2/auth/register/start", json=body)
    assert r.status_code == 202, r.text
    ok = c.post("/api/v2/auth/register/verify", json={"flow_id": r.json()["flow_id"], "code": _code(box.last(email))})
    assert ok.status_code == 201, ok.text
    h = {"Authorization": f"Bearer {ok.json()['access_token']}"}
    assert c.post("/api/v2/me/pilot/accept", json={"version": NOTICE_VERSION}, headers=h).status_code == 200
    assert c.get("/api/v2/me", headers=h).json()["memberships"] == []  # an applicant: no role, never a patient
    return h


def _roles(url: str, email: str) -> list[str]:
    with _db(url) as conn:
        return sorted(r[0] for r in conn.execute("SELECT m.role_code FROM mb.memberships m JOIN mb.users u ON u.id = m.user_id WHERE u.email = %s", (email,)).fetchall())


def _signin_with_new_authenticator(c, email: str) -> dict:
    r = c.post("/api/v2/auth/password/login", json={"email": email, "password": GOOD_PW})
    assert r.status_code == 200 and r.json()["mfa"] == "enrol_required", r.text  # staff set up the authenticator first
    h = {"Authorization": f"Bearer {r.json()['access_token']}"}
    secret = c.post("/api/v2/auth/mfa/enrol", headers=h).json()["secret"]
    v = c.post("/api/v2/auth/mfa/verify", json={"code": totp.code_at(secret, totp.current_step())}, headers=h)
    assert v.status_code == 200 and v.json()["aal"] == "aal2", v.text
    return {"Authorization": f"Bearer {v.json()['access_token']}"}


def test_m17_doctor_and_clinic_admin_activation_on_the_pilot(prod_db, monkeypatch):  # noqa: F811
    _clear(monkeypatch)
    c, box = prod_client(monkeypatch, **_pilot())
    try:
        assert c.get("/api/v2/auth/options").json()["registration"] == "off"
        for a in (A1, A2):
            make_platform_admin(prod_db, a)
        p1 = {"Authorization": sign_in_and_enrol(c, A1)["Authorization"], "X-MB-Tenant": PLATFORM}
        p2 = {"Authorization": sign_in_and_enrol(c, A2)["Authorization"], "X-MB-Tenant": PLATFORM}

        # doctor: apply with email, the application, approval by platform admin 1
        dh = _apply(c, box, DOC, "doctor")
        assert c.put("/api/v2/onboarding/doctor", json={"details": {**DOCTOR, "registration_number": "SYN-M17-0001"}}, headers=dh).status_code == 200
        assert c.post("/api/v2/onboarding/doctor/submit", json={"accept_terms": True}, headers=dh).status_code == 201
        items = c.get("/api/v2/admin/applications", headers=p1).json()["items"]
        aid = next(i["id"] for i in items if i["email"] == DOC)
        sent_before = len(box.sent)
        r = c.post(f"/api/v2/admin/applications/{aid}/decision", json={"decision": "approve"}, headers=p1)
        assert r.status_code == 200 and r.json()["membership"] is True, r.text
        mail = [m for m in box.sent[sent_before:] if m["to"] == [DOC]]
        assert mail and "MedBridge" in mail[-1]["subject"], box.sent[sent_before:]  # the approval email went out (Resend)
        # the email is the invitation: an applicant with an account gets the role at approval and signs in from this link
        assert "https://medbridge.rsprsai.com/signin.html" in mail[-1]["text"] and "authenticator" in mail[-1]["text"]
        assert _roles(prod_db, DOC) == ["doctor"]  # the doctor membership only, no patient role
        # the two-admin verification: admin 1 records every check, admin 2 (a different admin) verifies
        with _db(prod_db) as conn:
            did = conn.execute("SELECT d.id::text FROM mb.doctors d JOIN mb.users u ON u.id = d.user_id WHERE u.email = %s", (DOC,)).fetchone()[0]
        for k in REQUIRED:
            ck = c.post(
                f"/api/v2/admin/doctors/{did}/verification-checks", json={"check_kind": k, "result": "pass", "source_url": "https://example.test/synthetic/check"}, headers=p1
            )
            assert ck.status_code == 201, ck.text
        assert c.post(f"/api/v2/admin/doctors/{did}/verify", headers=p1).status_code == 409  # never the same admin
        v = c.post(f"/api/v2/admin/doctors/{did}/verify", headers=p2)
        assert v.status_code == 200 and v.json()["status"] == "verified", v.text
        # the doctor signs in, sets up the authenticator, and opens the Doctor workspace only
        dd = _signin_with_new_authenticator(c, DOC)
        me = c.get("/api/v2/me", headers=dd).json()
        assert [m["role"] for m in me["memberships"]] == ["doctor"] and "patient" not in me["workspaces"], me
        tid = me["memberships"][0]["tenant_id"]
        assert c.get("/api/v2/workspaces/doctor", headers={**dd, "X-MB-Tenant": tid}).status_code == 200
        assert c.get("/api/v2/workspaces/patient", headers={**dd, "X-MB-Tenant": tid}).status_code == 403

        # clinic admin: apply with email, approval by two different platform admins
        ch = _apply(c, box, CLN, "clinic")
        assert c.put("/api/v2/onboarding/clinic", json={"details": CLINIC}, headers=ch).status_code == 200
        assert c.post("/api/v2/onboarding/clinic/submit", json={"accept_terms": True}, headers=ch).status_code == 201
        cid = next(i["id"] for i in c.get("/api/v2/admin/applications", headers=p1).json()["items"] if i["email"] == CLN)
        first = c.post(f"/api/v2/admin/applications/{cid}/decision", json={"decision": "approve"}, headers=p1)
        assert first.status_code == 200 and first.json()["next"] == "second_admin_needed", first.text
        assert _roles(prod_db, CLN) == []  # nothing before the second admin
        same = c.post(f"/api/v2/admin/applications/{cid}/decision", json={"decision": "approve"}, headers=p1)
        assert same.status_code == 422 and same.json()["error"] == "refused", same.text  # never the same admin twice
        assert _roles(prod_db, CLN) == []
        sent_before = len(box.sent)
        second = c.post(f"/api/v2/admin/applications/{cid}/decision", json={"decision": "approve"}, headers=p2)
        assert second.status_code == 200 and (second.json()["role"], second.json()["membership"]) == ("tenant_admin", True), second.text
        assert [m for m in box.sent[sent_before:] if m["to"] == [CLN]], box.sent[sent_before:]
        assert _roles(prod_db, CLN) == ["tenant_admin"]
        ca = _signin_with_new_authenticator(c, CLN)
        me = c.get("/api/v2/me", headers=ca).json()
        assert [m["role"] for m in me["memberships"]] == ["tenant_admin"] and "patient" not in me["workspaces"], me
        ctid = me["memberships"][0]["tenant_id"]
        assert c.get("/api/v2/admin/overview", headers={**ca, "X-MB-Tenant": ctid}).status_code == 200
    finally:
        c.__exit__(None, None, None)
