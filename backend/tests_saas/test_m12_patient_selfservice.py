"""M12 self-service, end to end with every M12 flag on: a patient creates their own account by email code, signs
in again with the password, and what the common sign-in page reads (/api/v2/me) says patient only; a second
patient creates one with Google (local fake issuer); a second sign-up for a taken address creates nothing; Google
for an address that already has an account asks for linking and creates nothing; a pending doctor application
for the same address gives no staff role. Synthetic @example.test data only."""

from __future__ import annotations

from .m10_support import FLAGS_ON, FakeIssuer, Tokens, captured, google_signin, m10, password_login, register  # noqa: F401

ON = {**FLAGS_ON, "SAAS_FLAG_DOCTOR_APPLICATIONS": "on", "SAAS_FLAG_CLINIC_APPLICATIONS": "on"}
STAFF = {"doctor", "tenant_admin", "platform_admin", "platform_support", "auditor", "front_desk", "doctor_assistant", "billing_admin"}


def _roles(owner, uid: str) -> set:
    return set(owner.execute("SELECT coalesce(array_agg(role_code), '{}') FROM mb.memberships WHERE user_id = %s", (uid,)).fetchone()[0])


def _me_is_patient_only(t: Tokens) -> None:
    me = t.get("/api/v2/me")
    assert me.status_code == 200, me.text
    d = me.json()
    assert d["workspaces"] == ["patient"]
    assert [m["role"] for m in d["memberships"]] == ["patient"]
    assert d["mfa_required"] is False and d["mfa_satisfied"] is True


def test_patient_self_service_by_email_and_by_google_with_flags_on(m10, owner):  # noqa: F811
    c = m10(**ON)
    issuer = FakeIssuer()
    c.app_ref.state.google_verifier.transport = issuer.transport()

    # 1. email sign-up: code by email, then an empty patient account, signed in
    email = "self.service.patient@example.test"
    t = register(c, email, display_name="Selfa Synthetica")
    uid = owner.execute("SELECT id::text FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    assert _roles(owner, uid) == {"patient"}
    _me_is_patient_only(t)
    assert t.get("/api/v2/patient/profiles").json()["items"] == []

    # 2. signing in again on the same browser with the password lands on the same patient account
    again = Tokens(c, password_login(c, email, device=t.device), email)
    _me_is_patient_only(again)

    # 3. a second sign-up for the same address answers the same and creates no second account
    dup = c.post("/api/v2/auth/register/start", json={"accept_terms": True, "email": email, "password": "Another long pass 77"})
    assert dup.status_code == 202
    assert captured(c, email)["template"] == "register_exists"
    assert owner.execute("SELECT count(*) FROM mb.users WHERE lower(email) = lower(%s)", (email,)).fetchone()[0] == 1

    # 4. Google for that address does not create or join anything until the account's own sign-in links it
    g = google_signin(c, issuer, sub="m12-self-1", email=email)
    assert g.status_code == 200 and g.json()["step"] == "link_required"
    assert owner.execute("SELECT count(*) FROM mb_auth.google_identities WHERE sub = 'm12-self-1'").fetchone()[0] == 0

    # 5. Google for a new address creates a patient account; claims asking for staff roles are ignored
    g2 = google_signin(c, issuer, sub="m12-self-2", email="self.google@example.test", roles=["doctor", "platform_admin"])
    assert g2.status_code == 201, g2.text
    gt = Tokens(c, g2, "self.google@example.test")
    guid = owner.execute("SELECT user_id::text FROM mb_auth.google_identities WHERE sub = 'm12-self-2'").fetchone()[0]
    assert _roles(owner, guid) == {"patient"}
    _me_is_patient_only(gt)

    # 6. a pending doctor application for the patient's address changes nothing about their roles
    app = {
        "full_name": "Selfa Synthetica",
        "email": email,
        "mobile": "+91 90000 00009",
        "qualification": "MBBS (synthetic)",
        "specialization": "General medicine",
        "council": "Synthetic Medical Council",
        "registration_number": "SYN-SELF-0009",
        "years_experience": 3,
        "practice_name": "Synthetic Self Clinic",
        "city": "Guntur",
        "country": "India",
        "consultation_type": "online",
        "accept_terms": True,
    }
    assert c.post("/api/v2/applications/doctor", json=app).status_code == 202
    assert not _roles(owner, uid) & STAFF
    _me_is_patient_only(Tokens(c, password_login(c, email, device=t.device), email))
