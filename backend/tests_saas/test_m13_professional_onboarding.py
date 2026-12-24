"""M13 item 4/5: Google-first doctor and clinic onboarding (SAAS_FLAG_PROFESSIONAL_ONBOARDING, off by default;
onboarding.py, migration 0054). Continue with Google from "Apply as a doctor / clinic" creates an applicant
account with NO membership and no role, even with public registration and real patient onboarding off and even
when the Google token claims roles; without the flag it creates nothing. The applicant keeps a draft, submits it
to the platform admin's existing Applications list, follows its status, and reaches no clinical or admin route.
Approval gives the role through the existing rules: a doctor stays under review for two different platform admins
(0053) and the authenticator is required before anything clinical. Synthetic @example.test data only."""

from __future__ import annotations

import pytest

from .conftest import Session, T
from .m10_support import FLAGS_ON, FakeIssuer, Tokens, cookie_from, google_nonce, m10  # noqa: F401
from .test_m10_integ import oidc_app

# production-like switches: no public registration, no patient accounts; Google on; onboarding on
CLOSED = {**FLAGS_ON, "SAAS_FLAG_PUBLIC_REGISTRATION": "off", "SAAS_FLAG_REAL_PATIENT_ONBOARDING": "off"}
CLOSED.pop("SAAS_PUBLIC_REGISTRATION_APPROVAL", None)
ON = {**CLOSED, "SAAS_FLAG_PROFESSIONAL_ONBOARDING": "on"}
STAFF = {"doctor", "tenant_admin", "platform_admin", "platform_support", "auditor", "front_desk", "doctor_assistant", "billing_admin", "patient", "family_member"}

DOCTOR = {
    "full_name": "Dr Onboarda Synthetica",
    "mobile": "+91 90000 00011",
    "council": "Synthetic Medical Council",
    "registration_number": "SYN-ONB-0001",
    "qualifications": [
        {"degree": "MBBS", "institution": "Synthetic Medical College", "year": 2012},
        {"degree": "MD General Medicine", "institution": "Synthetic Institute", "year": 2016},
    ],
    "specialization": "General medicine",
    "years_experience": 9,
    "consultation_fee_inr": 500,
    "consultation_type": "both",
    "availability": [{"day": "tue", "start": "14:00", "end": "17:00"}, {"day": "mon", "start": "09:00", "end": "13:00"}],
    "languages": ["English", "Telugu"],
    "practice_name": "Synthetic Onboarding Clinic",
    "city": "Hyderabad",
    "country": "India",
}
CLINIC = {
    "clinic_name": "Synthetic Onboarding Partner Clinic",
    "contact_person": "Partnera Onboarda",
    "mobile": "+91 90000 00012",
    "registration_number": "SYN-CLN-42",
    "issuing_authority": "Synthetic Health Department",
    "address": "2 Example Road",
    "city": "Vijayawada",
    "state": "Andhra Pradesh",
    "postal_code": "520001",
    "country": "India",
    "services": ["General medicine", "Paediatrics", "General medicine"],
    "doctors": [{"name": "Dr One Synthetic", "registration_number": "SYN-D-1"}, {"name": "Dr Two Synthetic", "registration_number": "SYN-D-2"}],
}


def _google(c, issuer, intent="", accept_terms=True, **claims):
    nonce, bind = google_nonce(c)
    tok = issuer.mint(nonce, **claims)
    body = {"credential": tok, "accept_terms": accept_terms}
    if intent:
        body["intent"] = intent
    return c.post("/api/v2/auth/google/signin", json=body, headers={"Cookie": f"mb_gbind={bind}"})


def _app(m10, **env):  # noqa: F811
    c = m10(**env)
    issuer = FakeIssuer()
    c.app_ref.state.google_verifier.transport = issuer.transport()
    return c, issuer


def _roles(owner, sub: str) -> set:
    uid = owner.execute("SELECT user_id::text FROM mb_auth.google_identities WHERE sub = %s", (sub,)).fetchone()[0]
    return set(owner.execute("SELECT coalesce(array_agg(role_code), '{}') FROM mb.memberships WHERE user_id = %s", (uid,)).fetchone()[0])


def _applicant(c, issuer, email, sub, intent="doctor") -> Tokens:
    r = _google(c, issuer, intent, sub=sub, email=email, roles=["doctor", "platform_admin"])
    assert r.status_code == 201, r.text
    return Tokens(c, r, email)


def put(t: Tokens, kind: str, details: dict):
    return t.c.put(f"/api/v2/onboarding/{kind}", json={"details": details}, headers=t.h())


def test_flag_off_no_routes_and_google_with_an_intent_creates_nothing(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **CLOSED)
    assert c.get("/api/v2/auth/options").json()["professional_onboarding"] is False
    r = _google(c, issuer, "doctor", sub="m13-off-1", email="off.applicant@example.test")
    assert r.status_code == 403 and r.json()["error"] == "registration_closed", r.text
    assert owner.execute("SELECT count(*) FROM mb.users WHERE email = 'off.applicant@example.test'").fetchone()[0] == 0
    assert c.get("/api/v2/onboarding").status_code == 404
    assert c.put("/api/v2/onboarding/doctor", json={"details": {}}).status_code == 404


def test_google_creates_a_role_less_applicant_only_with_the_intent_and_the_terms(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **ON)
    assert c.get("/api/v2/auth/options").json()["professional_onboarding"] is True
    # no intent: still the closed patient registration
    r = _google(c, issuer, "", sub="m13-a-0", email="plain.person@example.test")
    assert r.status_code == 403 and r.json()["error"] == "registration_closed"
    # intent without the terms: refused, nothing stored
    r = _google(c, issuer, "doctor", accept_terms=False, sub="m13-a-1", email="no.terms@example.test")
    assert r.status_code == 422 and r.json()["error"] == "terms_required"
    assert owner.execute("SELECT count(*) FROM mb.users WHERE email = 'no.terms@example.test'").fetchone()[0] == 0
    # intent and terms: an applicant account with no membership at all, whatever the token claims
    t = _applicant(c, issuer, "g.applicant@example.test", "m13-a-2")
    assert t.data["aal"] == "aal1"
    assert _roles(owner, "m13-a-2") == set()
    # signing in again reaches the same account, still with no role
    again = _google(c, issuer, "clinic", sub="m13-a-2", email="g.applicant@example.test")
    assert again.status_code == 200, again.text
    assert _roles(owner, "m13-a-2") == set()
    # the applicant reaches nothing clinical or administrative
    for path in ("/api/v2/admin/overview", "/api/v2/admin/applications", "/api/v2/admin/members"):
        assert t.get(path).status_code in (401, 403, 404), path
    assert t.get("/api/v2/admin/overview", tenant=T["clinic"]).status_code == 403


def test_an_unknown_intent_is_refused(m10):  # noqa: F811
    c, issuer = _app(m10, **ON)
    nonce, bind = google_nonce(c)
    r = c.post(
        "/api/v2/auth/google/signin",
        json={"credential": issuer.mint(nonce, sub="m13-x", email="x.m13@example.test"), "accept_terms": True, "intent": "platform_admin"},
        headers={"Cookie": f"mb_gbind={bind}"},
    )
    assert r.status_code == 422


def test_draft_submit_status_and_privacy_for_a_doctor(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **ON)
    t = _applicant(c, issuer, "dr.onb@example.test", "m13-d-1")
    mine = t.get("/api/v2/onboarding").json()
    assert mine["drafts"] == {} and mine["applications"] == [] and mine["email"] == "dr.onb@example.test"
    # a partial draft is fine; submitting it is not
    assert put(t, "doctor", {"full_name": "Dr Onboarda Synthetica"}).status_code == 200
    sub = t.post("/api/v2/onboarding/doctor/submit", {"accept_terms": True})
    assert sub.status_code == 422 and sub.json()["error"] == "field_required", sub.text
    # bad values are refused
    assert put(t, "doctor", {**DOCTOR, "full_name": "<script>"}).status_code == 422
    assert put(t, "doctor", {**DOCTOR, "availability": [{"day": "mon", "start": "13:00", "end": "09:00"}]}).status_code == 422
    assert put(t, "doctor", {**DOCTOR, "consultation_fee_inr": -1}).status_code == 422
    assert put(t, "doctor", {**DOCTOR, "qualifications": [{"degree": "x"}] * 6}).status_code == 422
    assert t.c.put("/api/v2/onboarding/hospital", json={"details": {}}, headers=t.h()).status_code == 404
    # the complete draft, then submit (terms needed)
    assert put(t, "doctor", DOCTOR).status_code == 200
    d = t.get("/api/v2/onboarding").json()["drafts"]["doctor"]["details"]
    assert [s["day"] for s in d["availability"]] == ["mon", "tue"] and d["qualification"] == "MBBS, MD General Medicine"
    assert t.post("/api/v2/onboarding/doctor/submit", {"accept_terms": False}).status_code == 422
    ok = t.post("/api/v2/onboarding/doctor/submit", {"accept_terms": True})
    assert ok.status_code == 201 and ok.json()["status"] == "pending", ok.text
    mine = t.get("/api/v2/onboarding").json()
    assert mine["drafts"] == {} and [(a["kind"], a["status"]) for a in mine["applications"]] == [("doctor", "pending")]
    # once submitted it cannot be changed or sent twice
    assert put(t, "doctor", DOCTOR).status_code == 409
    assert t.post("/api/v2/onboarding/doctor/submit", {"accept_terms": True}).status_code == 404
    # the row is the ordinary 0052 pending application, linked to the account; no role was given
    row = owner.execute(
        "SELECT kind, email, status, user_id::text, details->>'consultation_fee_inr' FROM mb.onboarding_applications WHERE email = 'dr.onb@example.test'"
    ).fetchone()
    uid = owner.execute("SELECT id::text FROM mb.users WHERE email = 'dr.onb@example.test'").fetchone()[0]
    assert row == ("doctor", "dr.onb@example.test", "pending", uid, "500")
    assert _roles(owner, "m13-d-1") == set()
    # another person sees nothing of it
    other = _applicant(c, issuer, "other.onb@example.test", "m13-d-2", "clinic")
    o = other.get("/api/v2/onboarding").json()
    assert o["applications"] == [] and o["drafts"] == {}
    # the platform admin sees it in the existing list
    admin = Session(c, "padmin1", T["platform"]).mfa()
    items = admin.get("/api/v2/admin/applications").json()["items"]
    assert [(i["kind"], i["email"]) for i in items] == [("doctor", "dr.onb@example.test")]


def test_approval_of_an_onboarding_doctor_leaves_two_admin_verification_and_the_authenticator(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **ON)
    t = _applicant(c, issuer, "dr.approve@example.test", "m13-d-3")
    assert put(t, "doctor", {**DOCTOR, "registration_number": "SYN-ONB-0003"}).status_code == 200
    assert t.post("/api/v2/onboarding/doctor/submit", {"accept_terms": True}).status_code == 201
    admin = Session(c, "padmin1", T["platform"]).mfa()
    aid = admin.get("/api/v2/admin/applications").json()["items"][0]["id"]
    r = admin.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"})
    assert r.status_code == 200 and r.json()["membership"] is True, r.text
    a = t.get("/api/v2/onboarding").json()["applications"][0]
    assert (a["status"], a["role"], a["doctor_status"], a["membership"]) == ("approved", "doctor", "under_review", True)
    assert t.get("/api/v2/onboarding").json()["mfa_enrolled"] is False
    # the next Google sign-in must set up the authenticator before any clinic screen
    nxt = _google(c, issuer, "", sub="m13-d-3", email="dr.approve@example.test")
    assert nxt.status_code == 200 and nxt.json()["mfa"] == "enrol_required", nxt.text
    tid = r.json()["tenant_id"]
    blocked = Tokens(c, nxt).get("/api/v2/admin/overview", tenant=tid)
    assert blocked.status_code == 403 and blocked.json()["error"] == "mfa_required"


def test_clinic_onboarding_draft_and_submit(m10, owner):  # noqa: F811
    c, issuer = _app(m10, **ON)
    t = _applicant(c, issuer, "clinic.onb@example.test", "m13-c-1", "clinic")
    assert put(t, "clinic", {**CLINIC, "services": []}).status_code == 200
    assert t.post("/api/v2/onboarding/clinic/submit", {"accept_terms": True}).status_code == 422  # a service is needed
    assert put(t, "clinic", CLINIC).status_code == 200
    assert t.post("/api/v2/onboarding/clinic/submit", {"accept_terms": True}).status_code == 201
    det = owner.execute("SELECT details FROM mb.onboarding_applications WHERE email = 'clinic.onb@example.test'").fetchone()[0]
    assert det["services"] == ["General medicine", "Paediatrics"] and det["doctors_count"] == 2 and det["registration_number"] == "SYN-CLN-42"
    admin = Session(c, "padmin1", T["platform"]).mfa()
    aid = admin.get("/api/v2/admin/applications").json()["items"][0]["id"]
    # M15 (0056): a clinic is approved by two different platform admins (first approval, then the second)
    assert admin.post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"}).json()["next"] == "second_admin_needed"
    d = Session(c, "padmin2", T["platform"]).mfa().post(f"/api/v2/admin/applications/{aid}/decision", {"decision": "approve"}).json()
    assert (d["role"], d["membership"]) == ("tenant_admin", True)
    assert _roles(owner, "m13-c-1") == {"tenant_admin"}


def test_the_redirect_flow_keeps_the_intent_with_the_state(m10, owner):  # noqa: F811
    c, g = oidc_app(
        m10,
        **{"SAAS_FLAG_PUBLIC_REGISTRATION": "off", "SAAS_FLAG_REAL_PATIENT_ONBOARDING": "off", "SAAS_PUBLIC_REGISTRATION_APPROVAL": "", "SAAS_FLAG_PROFESSIONAL_ONBOARDING": "on"},
    )
    r = c.post("/api/v2/auth/google/start", json={"accept_terms": True, "intent": "doctor"})
    assert r.status_code == 200, r.text
    url, bind = r.json()["auth_url"], cookie_from(r, "mb_goidc")
    assert "intent" not in url and "doctor" not in url  # never carried in Google's address
    assert owner.execute("SELECT intent FROM mb_auth.google_oidc_states ORDER BY created_at DESC LIMIT 1").fetchone()[0] == "doctor"
    code, state = g.authorize(url, sub="m13-r-1", email="redirect.applicant@example.test", roles=["platform_admin"])
    cb = c.post("/api/v2/auth/google/callback", json={"code": code, "state": state}, headers={"Cookie": f"mb_goidc={bind}"})
    assert cb.status_code == 201, cb.text
    assert _roles(owner, "m13-r-1") == set()
    # a start without the intent still goes to the closed patient registration
    r2 = c.post("/api/v2/auth/google/start", json={"accept_terms": True})
    url2, bind2 = r2.json()["auth_url"], cookie_from(r2, "mb_goidc")
    code2, state2 = g.authorize(url2, sub="m13-r-2", email="redirect.plain@example.test")
    cb2 = c.post("/api/v2/auth/google/callback", json={"code": code2, "state": state2}, headers={"Cookie": f"mb_goidc={bind2}"})
    assert cb2.status_code == 403 and cb2.json()["error"] == "registration_closed"


@pytest.mark.parametrize("fn", ["onboarding_mine()", "onboarding_save_draft('doctor', '{}'::jsonb)", "onboarding_submit('doctor', '{}'::jsonb)"])
def test_the_database_functions_need_a_signed_in_person_and_the_api_role_cannot_read_drafts(owner, fn):
    import psycopg

    owner.execute("RESET ROLE")
    owner.execute("SET ROLE mb_app")
    owner.execute("SELECT set_config('app.user_id', '', false)")
    with pytest.raises(psycopg.errors.RaiseException, match="please sign in"):
        owner.execute(f"SELECT mb.{fn}")
    with pytest.raises(psycopg.errors.InsufficientPrivilege):
        owner.execute("SELECT * FROM mb.onboarding_drafts")
    owner.execute("RESET ROLE")
