"""M14: forgot password and account recovery for every kind of account. The forgot answer is the same for
every address (enumeration-safe); the email says what to do: an account that may reset itself (patient,
family member) gets a working, expiring, single-use code and link; every requires_mfa role gets no code
and no link, only who can help, with wording for its own kind (a platform admin never reads clinic wording).
Google-linked accounts are told Google still works. English, Telugu and Hindi. A reset never bypasses staff
MFA: after an admin reset or the owner's break-glass the person must add an authenticator first. Synthetic
@example.test data only."""

from __future__ import annotations

import re

from medbridge.saas import mailer, totp

from .conftest import EMAIL, Session, T, U
from .m10_support import FakeIssuer, Tokens, all_mail, captured, give_password, google_signin, m10, password_login, register, staff_with_totp  # noqa: F401

HEALTH_WORDS = re.compile(r"(?i)diabet|sugar|cardio|symptom|medicine|prescri|diagnos|fever|pain|report")
CLINIC_WORDS = re.compile(r"(?i)clinic|క్లినిక్|क्लिनिक")
FORGOT = "/api/v2/auth/password/forgot"
RESET = "/api/v2/auth/password/reset"


def fresh(tag: str) -> str:
    import uuid

    return f"{tag}.{uuid.uuid4().hex[:8]}@example.test"


def forgot(c, email: str, lang: str = ""):
    return c.post(FORGOT, json={"email": email, **({"lang": lang} if lang else {})})


# ---------------------------------------------------------------- the right email for every kind of account
def test_every_kind_of_account_gets_its_own_email_and_the_same_answer(m10, owner):  # noqa: F811
    c = m10()
    patient = fresh("pt")
    register(c, patient)
    want = {
        patient: "reset_code",
        EMAIL["meena"]: "reset_code",  # family member: resets by email like a patient
        EMAIL["farah"]: "reset_staff",  # doctor
        EMAIL["frontdesk"]: "reset_staff",  # front desk
        EMAIL["clinicadmin"]: "reset_clinic_admin",
        EMAIL["padmin1"]: "reset_platform_admin",
        EMAIL["auditor"]: "reset_platform_team",
    }
    answers = []
    for email, template in want.items():
        r = forgot(c, email)
        assert r.status_code == 202, (email, r.text)
        answers.append(r.json())
        m = captured(c, email)
        assert m["template"] == template, (email, m["template"])
        assert not HEALTH_WORDS.search(m["text"]) and "MedBridge" in m["subject"]
        if template == "reset_code":
            assert re.fullmatch(r"\d{6}", m["params"]["code"]) and "t=" in m["params"]["link"]
        else:  # no code and no link for a staff account: a reset never skips the authenticator
            assert m["params"] == {} and not re.search(r"\b\d{6}\b", m["text"]) and "http" not in m["text"]
            assert "authenticator" in m["text"] and "no code" in m["text"]
    unknown = forgot(c, "nobody.at.all@example.test")
    assert unknown.status_code == 202
    answers.append(unknown.json())
    # enumeration-safe: the same keys, the same message and expiry for every address, known or not, any role
    assert len({(tuple(sorted(a)), a["message"], a["expires_in"]) for a in answers}) == 1
    assert answers[0]["message"] == "If an account uses this email, we sent instructions to it. Please follow the email."
    assert not [m for m in all_mail(c) if m["to"] == "nobody.at.all@example.test"]
    # the family member's link opens a workspace page, never the site root (the frozen v1.1.1 app on production)
    assert re.match(r"^https://app\.example\.test/(patient|family)\.html#/forgot/reset\?t=", captured(c, EMAIL["meena"])["params"]["link"])


def test_platform_admin_email_has_no_clinic_wording_and_names_the_platform_path(m10):  # noqa: F811
    c = m10()
    for lang in ("", "te", "hi"):
        forgot(c, EMAIL["padmin2"], lang)
        m = captured(c, EMAIL["padmin2"])
        assert m["template"] == ("reset_platform_admin" + (f"_{lang}" if lang else ""))
        assert not CLINIC_WORDS.search(m["text"]), m["text"]
        assert "Members, Reset sign-in" in m["text"] and "MedBridge" in m["text"]
    en = mailer.render("reset_platform_admin", {})[1]
    assert "another MedBridge platform admin" in en and "platform admin recovery procedure" in en


def test_staff_flow_never_resets_and_a_staff_reset_link_still_needs_the_authenticator(m10, owner):  # noqa: F811
    c = m10()
    Session(c, "farah").mfa()
    give_password(owner, "farah")
    r = forgot(c, EMAIL["farah"])
    for code in ("000000", "123456"):
        bad = c.post(RESET, json={"flow_id": r.json()["flow_id"], "code": code, "new_password": "Brand new pass 123"})
        assert bad.status_code == 400 and bad.json()["error"] == "code_invalid"
    assert owner.execute("SELECT count(*) FROM mb_auth.email_tokens WHERE purpose = 'reset' AND user_id = %s", (U["farah"],)).fetchone()[0] == 0
    acts = owner.execute("SELECT outcome, details FROM mb.audit_log WHERE action = 'password.forgot' AND actor_user_id = %s", (U["farah"],)).fetchall()
    assert acts and acts[-1][0] == "denied" and acts[-1][1]["kind"] == "staff"


def test_second_platform_admin_resets_the_first_who_must_add_an_authenticator_again(m10, owner):  # noqa: F811
    c = m10()
    Session(c, "padmin1").mfa()
    give_password(owner, "padmin1")
    pa2 = Session(c, "padmin2").mfa()
    r = pa2.post(f"/api/v2/admin/staff/{U['padmin1']}/reset-sign-in", {"reason": "lost phone, checked on a video call", "identity_checked": True})
    assert r.status_code == 200, r.text
    assert owner.execute("SELECT count(*) FROM mb_auth.totp_factors WHERE user_id = %s", (U["padmin1"],)).fetchone()[0] == 0
    assert owner.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (U["padmin1"],)).fetchone()[0] == 0
    m = captured(c, EMAIL["padmin1"])
    assert m["template"] == "staff_reset" and "/admin.html#/staff/reset?t=" in m["params"]["link"]
    token = m["params"]["link"].split("t=", 1)[1]
    assert c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": "Platform new pass 2026"}).status_code == 200
    assert c.post("/api/v2/auth/staff-reset/complete", json={"token": token, "new_password": "Platform new pass 2027"}).status_code == 400  # once
    t = Tokens(c, password_login(c, EMAIL["padmin1"], "Platform new pass 2026"))
    assert t.data["aal"] == "aal1" and t.data["mfa"] == "enrol_required"  # MFA is never skipped
    assert t.get("/api/v2/admin/overview").status_code == 403
    assert t.get("/api/v2/admin/applications").status_code in (403, 404)
    audit = [a for (a,) in owner.execute("SELECT action FROM mb.audit_log WHERE actor_user_id = %s", (U["padmin2"],)).fetchall()]
    assert "staff.reset" in audit


# ---------------------------------------------------------------- the code: once, expiry, wrong, reuse, lock
def test_reset_code_works_once_and_wrong_expired_and_reused_codes_are_refused(m10, owner):  # noqa: F811
    c = m10()
    email = fresh("once")
    register(c, email)
    f = forgot(c, email).json()
    code = captured(c, email)["params"]["code"]
    wrong = f"{(int(code) + 1) % 10**6:06d}"
    w = c.post(RESET, json={"flow_id": f["flow_id"], "code": wrong, "new_password": "A fresh password 41"})
    assert w.status_code == 400 and w.json()["error"] == "code_invalid"
    ok = c.post(RESET, json={"flow_id": f["flow_id"], "code": code, "new_password": "A fresh password 41"})
    assert ok.status_code == 200, ok.text
    again = c.post(RESET, json={"flow_id": f["flow_id"], "code": code, "new_password": "Another password 42"})
    assert again.status_code == 400 and again.json()["error"] == "code_invalid"  # reuse
    assert password_login(c, email, "Another password 42").status_code == 400  # the reused code changed nothing
    # expiry: the code is refused after 10 minutes, the link after 15 (even inside the row's own window)
    f2 = forgot(c, email).json()
    m2 = captured(c, email)["params"]
    owner.execute("UPDATE mb_auth.email_tokens SET created_at = now() - interval '11 minutes', expires_at = now() + interval '4 minutes' WHERE flow_id = %s", (f2["flow_id"],))
    late = c.post(RESET, json={"flow_id": f2["flow_id"], "code": m2["code"], "new_password": "A fresh password 43"})
    assert late.status_code == 400 and late.json()["error"] == "code_expired"
    link = m2["link"].split("t=", 1)[1]
    assert c.post(RESET, json={"flow_id": f2["flow_id"], "link": link, "new_password": "A fresh password 43"}).status_code == 200  # link: 15 min
    f3 = forgot(c, email).json()
    link3 = captured(c, email)["params"]["link"].split("t=", 1)[1]
    owner.execute("UPDATE mb_auth.email_tokens SET created_at = now() - interval '16 minutes', expires_at = now() - interval '1 minute' WHERE flow_id = %s", (f3["flow_id"],))
    late_link = c.post(RESET, json={"flow_id": f3["flow_id"], "link": link3, "new_password": "A fresh password 44"})
    assert late_link.status_code == 400 and late_link.json()["error"] == "code_expired"


def test_five_wrong_codes_lock_the_reset_and_a_new_request_replaces_the_old_code(m10):  # noqa: F811
    c = m10()
    email = fresh("lock")
    register(c, email)
    f = forgot(c, email).json()
    code = captured(c, email)["params"]["code"]
    wrong = f"{(int(code) + 7) % 10**6:06d}"
    for _ in range(5):
        assert c.post(RESET, json={"flow_id": f["flow_id"], "code": wrong, "new_password": "A fresh password 51"}).json()["error"] == "code_invalid"
    assert c.post(RESET, json={"flow_id": f["flow_id"], "code": code, "new_password": "A fresh password 51"}).json()["error"] == "code_locked"
    f2 = forgot(c, email).json()
    code2 = captured(c, email)["params"]["code"]
    assert c.post(RESET, json={"flow_id": f["flow_id"], "code": code, "new_password": "A fresh password 51"}).status_code == 400  # replaced
    assert c.post(RESET, json={"flow_id": f2["flow_id"], "code": code2, "new_password": "A fresh password 51"}).status_code == 200


def test_reset_ends_every_session_and_is_audited(m10, owner):  # noqa: F811
    c = m10()
    email = fresh("sess")
    t = register(c, email)
    assert t.get("/api/v2/me").status_code == 200
    f = forgot(c, email).json()
    code = captured(c, email)["params"]["code"]
    assert c.post(RESET, json={"flow_id": f["flow_id"], "code": code, "new_password": "A fresh password 61"}).status_code == 200
    uid = owner.execute("SELECT id FROM mb.users WHERE email = %s", (email,)).fetchone()[0]
    assert owner.execute("SELECT count(*) FROM mb_auth.sessions WHERE user_id = %s AND revoked_at IS NULL", (uid,)).fetchone()[0] == 0
    assert owner.execute("SELECT count(*) FROM mb_auth.known_devices WHERE user_id = %s AND revoked_at IS NULL", (uid,)).fetchone()[0] == 0
    assert t.get("/api/v2/me").status_code == 401
    acts = [a for (a,) in owner.execute("SELECT action FROM mb.audit_log WHERE actor_user_id = %s", (uid,)).fetchall()]
    assert "password.forgot" in acts and "password.reset" in acts


def test_forgot_rate_limit_is_the_same_for_patients_staff_platform_admins_and_unknown(m10):  # noqa: F811
    c = m10()
    # (patients and unknown addresses: test_m10_accounts; 10 forgot requests per IP an hour, so two addresses here)
    for who in (EMAIL["farah"], EMAIL["padmin1"]):
        for _ in range(3):
            assert forgot(c, who).status_code == 202
        r = forgot(c, who)
        assert r.status_code == 429, who


# ---------------------------------------------------------------- Google-linked accounts
def test_google_linked_patient_is_told_google_still_works_and_can_still_reset(m10, owner):  # noqa: F811
    c = m10()
    issuer = FakeIssuer()
    c.app_ref.state.google_verifier.transport = issuer.transport()
    email = fresh("goog")
    r = google_signin(c, issuer, sub="g-m14-1", email=email)
    assert r.status_code == 201, r.text
    f = forgot(c, email).json()
    m = captured(c, email)
    assert m["template"] == "reset_code_google" and "Continue with Google" in m["text"] and m["params"]["code"]
    ok = c.post(RESET, json={"flow_id": f["flow_id"], "code": m["params"]["code"], "new_password": "Google user pass 71"})
    assert ok.status_code == 200, ok.text
    forgot(c, email, "hi")
    assert captured(c, email)["template"] == "reset_code_google_hi"
    # a Google-linked staff member gets the staff email (no code) with the Google line
    staff = mailer.render("reset_staff", {})[1]
    assert "Continue with Google" in staff and "authenticator" in staff


# ---------------------------------------------------------------- English, Telugu and Hindi
def test_recovery_emails_come_in_telugu_and_hindi(m10, owner):  # noqa: F811
    c = m10()
    email = fresh("lang")
    register(c, email)
    for lang, script in (("te", r"[\u0C00-\u0C7F]"), ("hi", r"[\u0900-\u097F]")):
        f = forgot(c, email, lang).json()
        m = captured(c, email)
        assert m["template"] == f"reset_code_{lang}" and re.search(script, m["subject"]) and re.search(script, m["text"])
        assert m["params"]["code"] in m["text"] and "MedBridge" in m["text"]
        assert "automatic message" not in m["text"]  # footer in the same language
        for kind in ("staff", "clinic_admin", "platform_admin", "platform_team"):
            _, body = mailer.render(f"reset_{kind}_{lang}", {})
            assert re.search(script, body) and not re.search(r"\b\d{6}\b", body)
    # the change notice after a reset follows the language of the request
    assert c.post(RESET, json={"flow_id": f["flow_id"], "code": m["params"]["code"], "new_password": "Hindi reset pass 81"}).status_code == 200
    n = captured(c, email)
    assert n["template"] == "account_changed_hi" and n["params"]["what"] == mailer.CHANGES_L["hi"]["password"]
    assert forgot(c, email, "fr").status_code == 422  # only en, te, hi
    for t in mailer.LOCALIZED:
        for lang in ("te", "hi"):
            assert mailer.TEMPLATE_PARAMS[f"{t}_{lang}"] == mailer.TEMPLATE_PARAMS[t]
            assert "\u2014" not in mailer.TEMPLATES[f"{t}_{lang}"][1] and "\u2013" not in mailer.TEMPLATES[f"{t}_{lang}"][1]


def test_lost_authenticator_recovery_in_telugu_keeps_the_delay(m10, owner):  # noqa: F811
    c = m10()
    email = fresh("telost")
    t = register(c, email)
    secret = t.post("/api/v2/auth/mfa/enrol").json()["secret"]
    t.post("/api/v2/auth/mfa/verify", {"code": totp.code_at(secret, totp.current_step())})
    f = forgot(c, email, "te").json()
    code = captured(c, email)["params"]["code"]
    rec = c.post(RESET, json={"flow_id": f["flow_id"], "code": code, "new_password": "Telugu lost pass 91", "lost_factor": True})
    assert rec.status_code == 202 and captured(c, email)["template"] == "recovery_requested_te"
    rid = rec.json()["recovery_id"]
    assert c.post("/api/v2/auth/recovery/finish/start", json={"recovery_id": rid}).status_code == 409  # still waiting
    owner.execute("UPDATE mb_auth.recoveries SET not_before = now() - interval '1 second', created_at = now() - interval '1 day' WHERE id = %s", (rid,))
    assert c.post("/api/v2/auth/recovery/finish/start", json={"recovery_id": rid}).status_code == 200
    m = captured(c, email)
    assert m["template"] == "recovery_code_te"
    assert c.post("/api/v2/auth/recovery/finish/verify", json={"recovery_id": rid, "code": "000000"}).status_code == 400
    assert c.post("/api/v2/auth/recovery/finish/verify", json={"recovery_id": rid, "code": m["params"]["code"]}).status_code == 200
    assert captured(c, email)["template"] == "account_changed_te"


def test_staff_templates_are_fixed_and_take_no_parameters():
    for t in ("reset_staff", "reset_clinic_admin", "reset_platform_admin", "reset_platform_team"):
        assert mailer.TEMPLATE_PARAMS[t] == frozenset()
        try:
            mailer.render(t, {"code": "123456"})
        except mailer.EmailUnavailable as e:
            assert e.code == "bad_template_params"
        else:
            raise AssertionError("a staff email took a code")
    assert mailer.localized("rx_ready", "te") == "rx_ready"  # only the recovery emails are switched here
    assert mailer.localized("reset_code", "fr") == "reset_code"
    assert T["platform"]


# ---------------------------------------------------------------- the admin-sent reset link in the person's language
def test_admin_sent_staff_reset_link_comes_in_telugu_or_hindi(m10, owner):  # noqa: F811
    c = m10()
    Session(c, "farah").mfa()
    give_password(owner, "farah")
    assert forgot(c, EMAIL["farah"], "te").status_code == 202  # the doctor asked for help in Telugu
    assert captured(c, EMAIL["farah"])["template"] == "reset_staff_te"
    owner.execute("UPDATE mb.users SET language = 'te' WHERE id = %s", (U["farah"],))  # her account language
    admin = Session(c, "clinicadmin", tenant=T["clinic"]).mfa()
    body = {"reason": "lost phone, checked by video call", "identity_checked": True}
    assert admin.post(f"/api/v2/admin/staff/{U['farah']}/reset-sign-in", body).status_code == 200
    m = captured(c, EMAIL["farah"])
    assert m["template"] == "staff_reset_te" and "/doctor.html#/staff/reset?t=" in m["params"]["link"]
    assert "MedBridge" in m["text"] and "గంటల" in m["text"] and not HEALTH_WORDS.search(m["text"].replace(m["params"]["link"], ""))
    # the admin may name the language; Hindi here, and the subject and footer follow it (account language: English)
    staff_with_totp(c, owner, "frontdesk")
    assert admin.post(f"/api/v2/admin/staff/{U['frontdesk']}/reset-sign-in", {**body, "lang": "hi"}).status_code == 200
    m = captured(c, EMAIL["frontdesk"])
    assert m["template"] == "staff_reset_hi" and "पासवर्ड" in m["subject"] and "स्वचालित" in m["text"]
    # every language says the link works once and names its hours; English stays the default
    for lang in ("", "te", "hi"):
        subject, text = mailer.render(mailer.localized("staff_reset", lang), {"link": "https://x.example.test/a", "hours": 24})
        assert "24" in text and "https://x.example.test/a" in text and "MedBridge" in subject + text
