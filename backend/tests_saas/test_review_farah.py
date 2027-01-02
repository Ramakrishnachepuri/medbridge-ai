"""Review environment: the single-use, doctor-only enrolment for Dr Farah (review_farah.py), and strict
role separation between a regular clinic doctor (Dr Farah: doctor only) and the solo practice owner
(Dr Kiran: doctor + tenant_admin in Synthetic Solo Practice, seeded on purpose)."""

from __future__ import annotations

import base64
import hashlib
import importlib.util
import re
import time
from pathlib import Path

import pytest

from medbridge.saas import review, review_farah, totp

from .conftest import EMAIL, P, T, U, refresh_call, refresh_cookie_of

BOOT = "r" * 48  # the original bootstrap token, local tests only (seeds the five accounts for comparison)
CODE = "farah-enrol-code-local-tests-only-0123456789"  # throwaway enrolment code, local tests only
PW = "farah-chosen-password-local-0001"
PAGE, POST = review_farah.PAGE_PATH, review_farah.POST_PATH
ADMIN_BODY_KEYS = ("appointments", "member_count", "items")


def value_for(code: str = CODE, minutes: int = 30, now: float | None = None) -> str:
    exp = int((time.time() if now is None else now) + minutes * 60)
    return f"mbfe1.{exp}.{hashlib.sha256(code.encode()).hexdigest()}"


@pytest.fixture
def rclient(db_url, monkeypatch):
    from fastapi.testclient import TestClient

    from medbridge.saas import settings
    from medbridge.saas.app import create_app

    monkeypatch.setenv("SAAS_ENV", "review")
    monkeypatch.setenv("SAAS_JWT_SECRET", "review-test-secret-" + "q" * 40)
    monkeypatch.setenv("SAAS_TOTP_KEY", base64.b64encode(b"T" * 32).decode())
    monkeypatch.setenv("SAAS_FIELD_KEY", base64.b64encode(b"F" * 32).decode())
    monkeypatch.setenv("SAAS_COOKIE_SAMESITE", "none")
    monkeypatch.delenv("REVIEW_BOOTSTRAP_TOKEN", raising=False)
    monkeypatch.delenv(review_farah.ENV_VAR, raising=False)
    settings.get_saas_settings.cache_clear()
    assert review.bootstrap(settings.get_saas_settings()) == {"invited": 5, "newly_added": 5, "enrolled": 0}
    with TestClient(create_app()) as c:
        yield c
    settings.get_saas_settings.cache_clear()


@pytest.fixture
def open_value(monkeypatch):
    v = value_for()
    monkeypatch.setenv(review_farah.ENV_VAR, v)
    return v


def _enrol(c, code: str = CODE, pw: str = PW, pw2: str | None = None, **extra):
    return c.post(POST, data={"code": code, "password": pw, "password2": pw if pw2 is None else pw2, **extra})


def _secret_of(r) -> str:
    assert r.status_code == 200, r.text
    keys = re.findall(r"<code>([A-Z2-7]{32})</code>", r.text)
    assert len(keys) == 1
    return keys[0]


def _login(c, email: str, password: str, secret: str, offset: int = 0):
    return c.post("/api/v2/auth/review/login", json={"email": email, "password": password, "code": totp.code_at(secret, totp.current_step() + offset)})


def _farah_state(owner) -> dict:
    ra = owner.execute("SELECT issued_at, issued_count, password_hash FROM mb_auth.review_accounts WHERE user_id = %s", (U["farah"],)).fetchone()
    f = owner.execute("SELECT secret_enc FROM mb_auth.totp_factors WHERE user_id = %s", (U["farah"],)).fetchone()
    return {"review_account": ra and (ra[0] is not None, ra[1], bytes(ra[2] or b"")), "totp": f and bytes(f[0] or b"")}


def _memberships(owner) -> list[tuple]:
    return owner.execute("SELECT tenant_id::text, user_id::text, role_code, scope, status FROM mb.memberships ORDER BY 1, 2, 3").fetchall()


def _audit(owner, action: str) -> list[tuple]:
    return owner.execute("SELECT outcome, actor_user_id::text, details FROM mb.audit_log WHERE action = %s ORDER BY id", (action,)).fetchall()


# ---------------------------------------------------------------- activation (404 unless open)
def test_both_paths_are_404_when_unset_malformed_expired_or_too_long_lived(rclient, monkeypatch):
    def closed():
        g, p = rclient.get(PAGE), _enrol(rclient)
        return g.status_code == 404 and p.status_code == 404 and g.text == "Not found" == p.text

    assert closed()  # unset
    now = time.time()
    for bad in [
        "",
        CODE,  # the code itself is not a value
        "mbfe1.notanumber." + "0" * 64,
        f"mbfe1.{int(now + 600)}." + "A" * 64,  # upper-case hex is not the format
        f"mbfe2.{int(now + 600)}.{hashlib.sha256(CODE.encode()).hexdigest()}",
        value_for(minutes=-1),  # expired
        value_for(minutes=36),  # longer than 30 minutes + 5 minutes of clock skew
        value_for(minutes=24 * 60),
    ]:
        monkeypatch.setenv(review_farah.ENV_VAR, bad)
        assert closed(), bad
    monkeypatch.setenv(review_farah.ENV_VAR, value_for(minutes=34))  # within the skew allowance
    assert rclient.get(PAGE).status_code == 200
    monkeypatch.setenv(review_farah.ENV_VAR, value_for())
    g = rclient.get(PAGE)
    assert g.status_code == 200 and EMAIL["farah"] in g.text and "doctor only" in g.text
    assert g.headers["cache-control"] == "no-store" and "noindex" in g.headers["x-robots-tag"] and "script-src" not in g.headers["content-security-policy"]
    assert g.headers["content-security-policy"].startswith("default-src 'none'") and g.headers["referrer-policy"] == "no-referrer"
    assert "name='code'" in g.text and "name='email'" not in g.text and "name='role'" not in g.text


def test_the_value_expires_while_open(rclient, monkeypatch, owner):
    monkeypatch.setenv(review_farah.ENV_VAR, value_for(minutes=1))
    assert rclient.get(PAGE).status_code == 200
    real = time.time
    monkeypatch.setattr(review_farah.time, "time", lambda: real() + 61)
    assert rclient.get(PAGE).status_code == 404 and _enrol(rclient).status_code == 404
    assert _farah_state(owner) == {"review_account": None, "totp": None}


def test_not_mounted_outside_review(client, monkeypatch):
    monkeypatch.setenv(review_farah.ENV_VAR, value_for())
    assert client.get(PAGE).status_code == 404
    assert client.post(POST, data={"code": CODE, "password": PW, "password2": PW}).status_code == 404


def test_bootstrap_never_invites_farah():
    assert review_farah.PINNED.email not in [e for e, _ in review.REVIEW_ACCOUNTS]


# ---------------------------------------------------------------- single use, audit, sign-in
def test_enrols_farah_once_as_doctor_only_then_closes_for_good(rclient, open_value, owner):
    before = _memberships(owner)
    r = _enrol(rclient)
    secret = _secret_of(r)
    assert r.headers["cache-control"] == "no-store" and "noindex" in r.headers["x-robots-tag"]
    assert PW not in r.text and CODE not in r.text and open_value not in r.text  # the password is never shown back
    assert _memberships(owner) == before  # no membership written or changed
    # stored: scrypt hash of the chosen password, sealed authenticator secret, issued once
    st = _farah_state(owner)
    issued, count, pw_hash = st["review_account"]
    assert issued and count == 1 and len(pw_hash) == 50 and PW.encode() not in pw_hash
    assert secret.encode() not in st["totp"]
    # audit: one success row, actor Dr Farah, the value id only (never code, hash, password or secret)
    rows = _audit(owner, "review.enrol_farah.issued")
    assert len(rows) == 1 and rows[0][0] == "success" and rows[0][1] == U["farah"]
    det = rows[0][2]
    assert det == {"value_id": review_farah.value_id(open_value.split(".")[2]), "role": "doctor", "factors": ["password", "totp"]}
    blob = str(owner.execute("SELECT array_agg(details::text) FROM mb.audit_log").fetchone()[0])
    for s in (CODE, PW, secret, open_value.split(".")[2]):
        assert s not in blob
    # closed for good: same value, still set, now 404 on both paths (single use)
    assert rclient.get(PAGE).status_code == 404 and _enrol(rclient).status_code == 404
    # the immutable audit row alone keeps it closed (fail-closed even without the attempts marker)
    owner.execute("DELETE FROM mb_auth.attempts WHERE bucket LIKE 'review_farah_used:%%'")
    assert rclient.get(PAGE).status_code == 404 and _enrol(rclient).status_code == 404
    assert _farah_state(owner)["review_account"][1] == 1  # not issued a second time
    # Dr Farah signs in with email + chosen password + authenticator code (aal2), doctor only
    lr = _login(rclient, EMAIL["farah"], PW, secret)
    assert lr.status_code == 200, lr.text
    tok = lr.json()
    assert tok["aal"] == "aal2"
    me = rclient.get("/api/v2/me", headers={"Authorization": f"Bearer {tok['access_token']}"}).json()
    assert me["workspaces"] == ["doctor"] and me["mfa_satisfied"]
    assert {m["role"] for m in me["memberships"]} == {"doctor"}
    assert {m["tenant_id"] for m in me["memberships"]} == {T["clinic"], T["orgclinic"]}
    # a wrong password with the right code is refused like any other failure
    assert _login(rclient, EMAIL["farah"], PW + "x", secret, 1).json()["error"] == "login_invalid"


def test_wrong_codes_are_refused_audited_and_close_the_value_after_five(rclient, open_value, owner):
    for bad in ["x" * 40, CODE + "x", CODE[:-1], "short", BOOT]:
        r = _enrol(rclient, code=bad)
        assert r.status_code == 403 and "not right" in r.text
    assert _farah_state(owner) == {"review_account": None, "totp": None}
    # five wrong codes: the value is closed, even for the right code
    assert rclient.get(PAGE).status_code == 404 and _enrol(rclient).status_code == 404
    rows = _audit(owner, "review.enrol_farah")
    assert [(o, d["reason"]) for o, _, d in rows] == [("denied", "wrong_code")] * 5
    assert all(d["value_id"] == review_farah.value_id(open_value.split(".")[2]) for _, _, d in rows)
    assert not _audit(owner, "review.enrol_farah.issued")


def test_rate_limited_per_ip(rclient, open_value, owner):
    for _ in range(10):  # right code, mismatched passwords: refused without using the value
        assert _enrol(rclient, pw2=PW + "-other").status_code == 400
    r = _enrol(rclient)
    assert r.status_code == 429 and r.json()["error"] == "rate_limited"
    assert _farah_state(owner) == {"review_account": None, "totp": None}


@pytest.mark.parametrize("pw,pw2", [("too-short-pw-15", "too-short-pw-15"), (PW, PW + "y"), ("p" * 129, "p" * 129)])
def test_password_rules(rclient, open_value, owner, pw, pw2):
    r = _enrol(rclient, pw=pw, pw2=pw2)
    assert r.status_code == 400 and "Nothing was changed" in r.text
    assert _farah_state(owner) == {"review_account": None, "totp": None}
    assert rclient.get(PAGE).status_code == 200  # still open: a typo does not use up the value


@pytest.mark.parametrize(
    "extra",
    [
        {"email": EMAIL["asha"]},
        {"email": EMAIL["farah"]},
        {"role": "tenant_admin"},
        {"role": "platform_admin"},
        {"tenant": T["platform"]},
        {"reissue": EMAIL["kiran"]},
        {"user_id": U["clinicadmin"]},
    ],
)
def test_cannot_enrol_another_account_or_ask_for_a_role(rclient, open_value, owner, extra):
    before = (_memberships(owner), owner.execute("SELECT user_id::text, issued_count FROM mb_auth.review_accounts ORDER BY 1").fetchall())
    r = _enrol(rclient, **extra)
    assert r.status_code == 400 and "Nothing was changed" in r.text and "<code>" not in r.text
    after = (_memberships(owner), owner.execute("SELECT user_id::text, issued_count FROM mb_auth.review_accounts ORDER BY 1").fetchall())
    assert before == after
    assert [d["reason"] for _, _, d in _audit(owner, "review.enrol_farah")] == ["unexpected_field"]
    assert rclient.get(PAGE).status_code == 200  # not used up


def test_a_repeated_field_is_refused(rclient, open_value, owner):
    r = rclient.post(POST, content=f"code={CODE}&code={CODE}&password={PW}&password2={PW}", headers={"Content-Type": "application/x-www-form-urlencoded"})
    assert r.status_code == 400 and _farah_state(owner) == {"review_account": None, "totp": None}


@pytest.mark.parametrize(
    "tenant,role,reason",
    [
        ("clinic", "tenant_admin", "extra_role"),  # Clinic Admin in her own clinic
        ("platform", "platform_admin", "extra_role"),  # Platform Admin
        ("orgclinic", "front_desk", "extra_role"),
        ("solo", "doctor", "other_tenant"),  # doctor, but in another organisation
    ],
)
def test_role_pin_refuses_if_farah_holds_anything_but_doctor_in_her_clinics(rclient, open_value, owner, tenant, role, reason):
    owner.execute("INSERT INTO mb.memberships (tenant_id, user_id, role_code, scope) VALUES (%s, %s, %s, 'tenant')", (T[tenant], U["farah"], role))
    before = _memberships(owner)
    r = _enrol(rclient)
    assert r.status_code == 409 and "<code>" not in r.text
    assert _memberships(owner) == before and _farah_state(owner) == {"review_account": None, "totp": None}
    rows = _audit(owner, "review.enrol_farah")
    assert [(o, a, d["reason"]) for o, a, d in rows] == [("denied", U["farah"], reason)]


def test_role_pin_refuses_without_her_city_clinic_membership(rclient, open_value, owner):
    owner.execute("UPDATE mb.memberships SET status = 'suspended' WHERE user_id = %s AND tenant_id = %s", (U["farah"], T["clinic"]))
    assert _enrol(rclient).status_code == 409
    assert [d["reason"] for _, _, d in _audit(owner, "review.enrol_farah")] == ["no_clinic_membership"]


def test_a_fresh_value_redoes_it_rotating_both_factors_and_signing_her_out(rclient, monkeypatch, owner):
    monkeypatch.setenv(review_farah.ENV_VAR, value_for())
    s1 = _secret_of(_enrol(rclient))
    lr = _login(rclient, EMAIL["farah"], PW, s1)
    assert lr.status_code == 200
    old_access, old_cookie, old_csrf = lr.json()["access_token"], refresh_cookie_of(lr), lr.json()["csrf_token"]
    code2, pw2 = "a-second-enrol-code-local-tests-0987654321", "farah-second-password-local-02"
    monkeypatch.setenv(review_farah.ENV_VAR, value_for(code2))
    assert _enrol(rclient).status_code == 403  # the first code does not open the second value
    s2 = _secret_of(_enrol(rclient, code=code2, pw=pw2))
    assert s2 != s1
    assert rclient.get("/api/v2/me", headers={"Authorization": f"Bearer {old_access}"}).status_code == 401  # signed out
    assert refresh_call(rclient, old_cookie, old_csrf).status_code != 200
    assert _login(rclient, EMAIL["farah"], PW, s2, 1).status_code == 400  # old password
    assert _login(rclient, EMAIL["farah"], pw2, s2, 1).status_code == 200
    assert _farah_state(owner)["review_account"][1] == 2 and len(_audit(owner, "review.enrol_farah.issued")) == 2


def test_the_original_enrolment_page_never_touches_farah(rclient, monkeypatch, open_value):
    secret = _secret_of(_enrol(rclient))
    monkeypatch.setenv("REVIEW_BOOTSTRAP_TOKEN", BOOT)  # local test only: the owner keeps it deleted
    page = rclient.post("/api/v2/review/enrol", data={"token": BOOT, "reissue": EMAIL["farah"]}).text
    assert EMAIL["farah"] not in page and page.count("<div class='card'>") == 5
    assert _login(rclient, EMAIL["farah"], PW, secret).status_code == 200  # not rotated


def test_value_generator_script_matches_the_server():
    spec = importlib.util.spec_from_file_location("gen", Path(__file__).resolve().parents[2] / "scripts" / "review-enrol-farah-value.py")
    gen = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(gen)
    v = gen.make_value(CODE, 30)
    a = review_farah.parse_value(v)
    assert a is not None and review_farah.code_matches(CODE, a) and not review_farah.code_matches(CODE + "x", a)
    assert CODE not in v and 1700 < a.expires_at - time.time() <= 1800
    for bad in [dict(code="x" * 31, minutes=30), dict(code=CODE, minutes=31), dict(code=CODE, minutes=0)]:
        with pytest.raises(ValueError):
            gen.make_value(**bad)


# ---------------------------------------------------------------- role separation (Farah vs Kiran)
@pytest.fixture
def two_doctors(rclient, monkeypatch, open_value):
    """Dr Farah through her own enrolment, Dr Kiran through the original one (local tests only)."""
    farah_secret = _secret_of(_enrol(rclient))
    monkeypatch.setenv("REVIEW_BOOTSTRAP_TOKEN", BOOT)
    page = rclient.post("/api/v2/review/enrol", data={"token": BOOT, "reissue": ""}).text
    monkeypatch.delenv("REVIEW_BOOTSTRAP_TOKEN")
    card = next(c for c in page.split("<div class='card'>") if EMAIL["kiran"] in c)
    kiran_pw, kiran_secret = re.findall(r"<code>([^<]+)</code>", card)[:2]
    f = _login(rclient, EMAIL["farah"], PW, farah_secret)
    k = _login(rclient, EMAIL["kiran"], kiran_pw, kiran_secret)
    assert f.status_code == k.status_code == 200
    return f.json()["access_token"], k.json()["access_token"]


def _get(c, tok: str, path: str, tenant: str | None = None):
    h = {"Authorization": f"Bearer {tok}"}
    if tenant:
        h["X-MB-Tenant"] = T[tenant]
    return c.get(path, headers=h)


def _no_admin_data(r) -> bool:
    body = r.json()
    return all(k not in body for k in ADMIN_BODY_KEYS) and "Synthetic reason" not in r.text


def test_farah_is_denied_clinic_admin_and_platform_admin_with_403_and_no_data(rclient, two_doctors, owner):
    farah, _ = two_doctors
    me = _get(rclient, farah, "/api/v2/me").json()
    assert me["workspaces"] == ["doctor"] and "admin" not in me["workspaces"]
    assert not {"tenant_admin", "platform_admin"} & {m["role"] for m in me["memberships"]}
    for tenant in ("clinic", "orgclinic", "platform", "solo", "org"):
        for path in ("/api/v2/workspaces/admin", "/api/v2/admin/appointments"):
            r = _get(rclient, farah, path, tenant)
            assert r.status_code == 403, (tenant, path, r.text)
            assert _no_admin_data(r), (tenant, path)
    # platform admin action (break-glass approval) and the platform tenant: 403, no data
    bg = rclient.post(f"/api/v2/break-glass/{'0' * 8}-0000-0000-0000-{'0' * 12}/approve", headers={"Authorization": f"Bearer {farah}", "X-MB-Tenant": T["platform"]})
    assert bg.status_code == 403 and _no_admin_data(bg)
    bg2 = rclient.post(
        "/api/v2/break-glass", json={"patient_id": P["asha"], "reason": "role separation test"}, headers={"Authorization": f"Bearer {farah}", "X-MB-Tenant": T["clinic"]}
    )
    assert bg2.status_code == 403 and "id" not in bg2.json()
    # her own doctor workspace still works in her clinic
    d = _get(rclient, farah, "/api/v2/workspaces/doctor", "clinic")
    assert d.status_code == 200 and d.json()["roles"] == ["doctor"]
    # every refusal is audited as denied, against her
    denied = owner.execute("SELECT count(*) FROM mb.audit_log WHERE actor_user_id = %s AND outcome = 'denied' AND action LIKE 'workspace.admin%%'", (U["farah"],)).fetchone()[0]
    assert denied >= 2


def test_kiran_solo_owner_still_has_doctor_and_clinic_admin(rclient, two_doctors):
    _, kiran = two_doctors
    me = _get(rclient, kiran, "/api/v2/me").json()
    assert {"admin", "doctor"} <= set(me["workspaces"])
    assert {(m["tenant_id"], m["role"]) for m in me["memberships"]} == {(T["solo"], "doctor"), (T["solo"], "tenant_admin")}
    adm = _get(rclient, kiran, "/api/v2/workspaces/admin", "solo")
    assert adm.status_code == 200 and "appointments" in adm.json() and "member_count" in adm.json()
    assert sorted(adm.json()["roles"]) == ["doctor", "tenant_admin"]
    assert _get(rclient, kiran, "/api/v2/admin/appointments", "solo").status_code == 200
    assert _get(rclient, kiran, "/api/v2/workspaces/doctor", "solo").status_code == 200
    # but only in his own practice: not Farah's clinic, not the platform
    for tenant in ("clinic", "platform"):
        assert _get(rclient, kiran, "/api/v2/workspaces/admin", tenant).status_code == 403


# ---------------------------------------------------------------- M8: every admin route added since (M4-M7)
NIL = "00000000-0000-0000-0000-000000000000"
OWN_ROWS_ONLY = {("GET", "/api/v2/admin/audit"), ("GET", "/api/v2/admin/audit/export")}  # audit.read 'own' since 0003 (test_m7_roles)
# Valid bodies, so the role check (not body validation) is what refuses each write
DOC_C1 = "40000000-0000-0000-0000-0000000000c1"  # Dr Farah's own doctor row in the City Clinic (seed)
BODIES = {
    "/api/v2/admin/members/invite": {"email": "m8.probe@example.test", "role": "tenant_admin"},
    "/api/v2/admin/members/{mid}/status": {"status": "suspended", "reason": "m8 probe"},
    "/api/v2/admin/clinics": {"name": "M8 probe clinic", "city": "Pune", "state_code": "MH"},
    "/api/v2/admin/clinics/{cid}": {"name": "M8 probe clinic", "city": "Pune", "state_code": "MH"},
    "/api/v2/admin/doctors/{did}/profile": {"council": "SYNTH"},
    "/api/v2/admin/doctors/{did}/verification-checks": {"check_kind": "registry", "result": "pass"},
    "/api/v2/admin/doctors/{did}/status": {"status": "suspended", "reason": "m8 probe"},
    "/api/v2/admin/doctors/{did}/pause": {"paused": True},  # M10 final (gap 4): a valid body, so the role check answers
    "/api/v2/admin/schedules": {"doctor_id": DOC_C1, "weekday": 1, "start_local": "09:00", "end_local": "10:00", "slot_minutes": 30, "modes": ["video"]},
    "/api/v2/admin/schedules/{sid}": {"doctor_id": DOC_C1, "weekday": 1, "start_local": "09:00", "end_local": "10:00", "slot_minutes": 30, "modes": ["video"]},
    "/api/v2/admin/schedules/exceptions": {"on_date": "2027-01-04", "reason": "m8 probe"},
    "/api/v2/admin/schedules/{sid}/open-times": {"weeks": 4},  # UAT fix 2026-12-19 (0048): a valid body, so the role check answers
    "/api/v2/admin/schedules/generate": {"weeks": 1},
    "/api/v2/admin/slots/{sid}/block": {"blocked": True},
    "/api/v2/admin/appointments/{aid}/status": {"status": "cancelled", "reason": "m8 probe"},
    "/api/v2/admin/payments/{pid}/refund": {"amount_paise": 100, "reason": "m8 probe"},
    "/api/v2/admin/flags/{key}": {"value": False},
    "/api/v2/admin/feature-requests": {"key": "ai_scribe", "wanted": "off", "note": "m8 probe"},
    "/api/v2/admin/tenants": {"kind": "clinic", "name": "M8 probe org", "slug": "m8-probe"},
    "/api/v2/admin/tenants/{tid}/status": {"status": "suspended", "reason": "m8 probe"},
    "/api/v2/admin/platform/registration": {"on": False, "reason": "m8 probe"},  # P4.1: a valid body, so the role check answers
    # P4.2: valid bodies, so the role check (or 404 for a list name that is not hers to see) answers
    "/api/v2/admin/platform/lifecycle/{kind}/bulk-archive": {"ids": ["00000000-0000-0000-0000-000000000000"], "reason": "m8 probe"},
    "/api/v2/admin/platform/lifecycle/{kind}/{rid}": {"action": "suspend", "reason": "m8 probe"},
    # P4.3: valid bodies, so the role check answers before the body is read
    "/api/v2/admin/platform/test-data/preview": {"ids": ["00000000-0000-0000-0000-000000000000"]},
    "/api/v2/admin/platform/test-data/delete": {
        "ids": ["00000000-0000-0000-0000-000000000000"],
        "token": "m8-probe-token",
        "phrase": "DELETE 1 TEST ACCOUNTS",
        "reason": "m8 probe",
    },
    "/api/v2/admin/platform/retention/sweep": {"reason": "m8 probe"},
    # GAPS (d): valid bodies, so the role check answers before the body is read
    "/api/v2/admin/platform/accounts/{uid}/deletion": {"reason": "m8 probe"},
    "/api/v2/admin/platform/deletions/{did}/cancel": {"reason": "m8 probe"},
    # Named testers (0071): valid bodies, so the role check answers before the body is read
    "/api/v2/admin/platform/testers": {"email": "m8.probe@example.test", "reason": "m8 probe"},
    "/api/v2/admin/platform/testers/{tid}/revoke": {"reason": "m8 probe"},
}
STATE_SQL = (
    "SELECT tenant_id::text, user_id::text, role_code, scope, status FROM mb.memberships ORDER BY 1, 2, 3",
    "SELECT id::text, status FROM mb.tenants ORDER BY 1",
    "SELECT count(*) FROM mb.clinics",
    "SELECT count(*) FROM mb.member_invitations",
    "SELECT count(*), coalesce(sum(slot_minutes), 0) FROM mb.schedules",
    "SELECT count(*) FROM mb.schedule_exceptions",
    "SELECT count(*) FROM mb.slots",
    "SELECT count(*) FROM mb.payment_refunds",
    "SELECT count(*) FROM mb.flag_overrides",
    "SELECT count(*) FROM mb.doctor_verifications",
    "SELECT count(*), count(revoked_at) FROM mb.named_testers",
    "SELECT count(*) FROM mb.audit_log WHERE outcome = 'success' AND action IN ('feature.change_requested', 'member.invite', 'tenant.create', 'flag.set')",
)


def _state(owner) -> list:
    return [owner.execute(q).fetchall() for q in STATE_SQL]


def test_farah_is_refused_on_every_admin_route_in_every_organisation(rclient, two_doctors, owner):
    """Every /api/v2/admin route of M4-M7 (members, clinics, doctors, schedules, queue, billing, analytics,
    audit chain, break-glass oversight, flags, feature change requests, organisations), in her two clinics,
    the platform and the other organisations: no admin data, no change. Only her own activity rows (audit.read
    'own', a doctor permission since M1) are readable, and they are hers alone."""
    farah, _ = two_doctors
    before = _state(owner)
    seen = 0
    for route in rclient.app.routes:
        path = getattr(route, "path", "")
        if not path.startswith("/api/v2/admin"):
            continue
        url = re.sub(r"\{[a-z]+\}", NIL, path).replace(f"flags/{NIL}", "flags/ai_scribe").replace(f"doctors/{NIL}", f"doctors/{DOC_C1}")
        for method in sorted(route.methods):
            for tenant in ("clinic", "orgclinic", "platform", "solo", "org"):
                h = {"Authorization": f"Bearer {farah}", "X-MB-Tenant": T[tenant], "Idempotency-Key": f"m8-probe-{seen}"}
                r = rclient.request(method, url, headers=h, json=BODIES.get(path, {}))
                seen += 1
                if (method, path) in OWN_ROWS_ONLY:
                    assert r.status_code in (200, 403), (method, path, tenant, r.status_code)
                    if r.status_code == 200 and method == "GET" and path.endswith("/audit"):
                        assert {i["actor_user_id"] for i in r.json()["items"]} <= {U["farah"]}, (tenant, "audit rows of someone else")
                    if r.status_code == 200 and path.endswith("/export"):
                        rows = r.text.strip().splitlines()[1:]
                        assert all(row.split(",")[3] == U["farah"] for row in rows), (tenant, "audit export rows of someone else")
                    continue
                # refused by the role check itself (403); 404 only for an object id that is not hers to see;
                # 409 only for flag writes, which are read-only on the review site for everyone
                ok = (403, 409) if "/flags/" in path and method != "GET" else (403, 404) if "{" in path else (403,)
                assert r.status_code in ok, (method, path, tenant, r.status_code, r.text[:200])
                assert "Synthetic reason" not in r.text and "member_count" not in r.text
    assert seen >= 44 * 5  # 44 method+path pairs under /api/v2/admin at M8, five organisations each
    assert _state(owner) == before  # nothing written anywhere
