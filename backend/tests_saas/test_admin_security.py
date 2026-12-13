"""M4 authorisation fuzzing over every admin endpoint (also runs in the non-superuser owner CI job):
random personas, ids, tenants and bodies never give a 5xx; a 2xx only for a role the matrix allows in
a tenant where the caller holds that role; no admin response ever carries a patient's name."""

from __future__ import annotations

import random
import uuid

import pytest

from .conftest import P, T

ADMIN_ROLES = {"tenant_admin", "platform_admin", "front_desk", "doctor_assistant", "billing_admin", "platform_support", "auditor"}
MEMBER = {  # persona -> tenant -> roles (db/seed/0001_synthetic.sql, 0003_admin.sql)
    "stranger": {T["platform"]: {"patient"}},
    "ravi": {T["platform"]: {"patient"}},
    "farah": {T["clinic"]: {"doctor"}, T["orgclinic"]: {"doctor"}},
    "frontdesk": {T["clinic"]: {"front_desk"}},
    "clinicadmin": {T["clinic"]: {"tenant_admin"}},
    "billing.admin@example.test": {T["clinic"]: {"billing_admin"}},
    "orgadmin": {T["org"]: {"tenant_admin"}, T["orgclinic"]: {"tenant_admin"}},
    "kiran": {T["solo"]: {"doctor", "tenant_admin"}},
    "padmin1": {T["platform"]: {"platform_admin"}},
    "auditor": {T["platform"]: {"auditor"}},
}
ANY = ADMIN_ROLES
IDS = [
    "40000000-0000-0000-0000-0000000000e3",
    "40000000-0000-0000-0000-0000000000c1",
    "13000000-0000-0000-0000-000000000001",
    "13000000-0000-0000-0000-000000000002",
    "15000000-0000-0000-0000-000000000001",
    "16000000-0000-0000-0000-000000000001",
    "11000000-0000-0000-0000-0000000000c1",
    "14000000-0000-0000-0000-000000000001",
    "12000000-0000-0000-0000-000000000003",
    "not-a-uuid",
    "' OR 1=1 --",
    "%00",
]
# (method, path, body, roles that may get a 2xx)
ENDPOINTS = [
    ("GET", "/api/v2/admin/overview", None, ANY),
    ("GET", "/api/v2/admin/members", None, {"tenant_admin", "platform_admin"}),
    ("POST", "/api/v2/admin/members/invite", {"email": "{rnd}@example.test", "role": "front_desk"}, {"tenant_admin"}),
    ("POST", "/api/v2/admin/invitations/{id}/revoke", None, {"tenant_admin"}),
    ("POST", "/api/v2/admin/members/{id}/status", {"status": "suspended"}, {"tenant_admin", "platform_admin"}),
    ("GET", "/api/v2/admin/clinics", None, ANY),
    ("PUT", "/api/v2/admin/clinics/{id}", {"name": "Fuzz", "city": "Fuzz", "state_code": "TG"}, {"tenant_admin"}),
    ("GET", "/api/v2/admin/doctors", None, ANY),
    ("GET", "/api/v2/admin/doctors/{id}/checks", None, {"tenant_admin", "platform_admin"}),
    ("PUT", "/api/v2/admin/doctors/{id}/profile", {"specialties": ["Fuzz"]}, {"tenant_admin"}),
    ("POST", "/api/v2/admin/doctors/{id}/verification-checks", {"check_kind": "telemedicine_course", "result": "pass"}, {"platform_admin"}),
    ("POST", "/api/v2/admin/doctors/{id}/verify", None, {"platform_admin"}),
    ("POST", "/api/v2/admin/doctors/{id}/status", {"status": "suspended", "reason": "Fuzz reason long enough"}, {"platform_admin"}),
    ("GET", "/api/v2/admin/schedules", None, ANY),
    ("POST", "/api/v2/admin/schedules/generate", {"weeks": 1}, {"tenant_admin", "front_desk", "doctor_assistant"}),
    ("POST", "/api/v2/admin/slots/{id}/block", {"blocked": True}, {"tenant_admin", "front_desk", "doctor_assistant"}),
    ("GET", "/api/v2/admin/queue", None, {"tenant_admin", "front_desk", "doctor_assistant"}),
    ("POST", "/api/v2/admin/appointments/{id}/check-in", None, {"tenant_admin", "front_desk", "doctor_assistant"}),
    ("POST", "/api/v2/admin/appointments/{id}/status", {"status": "cancelled_by_clinic"}, {"tenant_admin", "front_desk", "doctor_assistant"}),
    ("GET", "/api/v2/admin/subscription", None, {"tenant_admin", "billing_admin", "platform_admin"}),
    ("GET", "/api/v2/admin/billing/payments", None, {"tenant_admin", "billing_admin"}),
    ("POST", "/api/v2/admin/payments/{id}/refund", {"amount_paise": 100, "reason": "Fuzz refund"}, {"billing_admin", "platform_admin"}),
    ("GET", "/api/v2/admin/analytics", None, {"tenant_admin", "billing_admin", "platform_admin"}),
    ("GET", "/api/v2/admin/audit", None, {"tenant_admin", "platform_admin", "auditor", "doctor"}),
    ("GET", "/api/v2/admin/audit/export", None, {"tenant_admin", "platform_admin", "auditor", "doctor"}),
    ("GET", "/api/v2/admin/audit/verify", None, {"platform_admin", "auditor"}),
    ("GET", "/api/v2/admin/break-glass", None, {"platform_admin"}),
    ("POST", "/api/v2/admin/break-glass/{id}/review", None, {"platform_admin"}),
    ("GET", "/api/v2/admin/flags", None, {"tenant_admin", "platform_admin"}),
    ("PUT", "/api/v2/admin/flags/scribe.enabled", {"value": False, "tenant_id": "{id}"}, {"platform_admin"}),
    ("GET", "/api/v2/admin/tenants", None, {"platform_admin"}),
    ("POST", "/api/v2/admin/tenants", {"kind": "clinic", "name": "Fuzz clinic", "slug": "fuzz-{rnd}"}, {"platform_admin"}),
    ("POST", "/api/v2/admin/tenants/{id}/status", {"status": "suspended"}, {"platform_admin"}),
    ("POST", "/api/v2/me/invitations/{id}/accept", None, set()),
]
NAMES = ("Asha (synthetic)", "Ravi (synthetic)", "Meena (synthetic)")


def _fill(v, ident: str, rnd: str):
    if isinstance(v, str):
        return v.replace("{id}", ident).replace("{rnd}", rnd)
    if isinstance(v, list):
        return [_fill(x, ident, rnd) for x in v]
    if isinstance(v, dict):
        return {k: _fill(x, ident, rnd) for k, x in v.items()}
    return v


@pytest.mark.parametrize("who", list(MEMBER))
def test_admin_authz_fuzz(login, who):
    s = login(who, None, mfa=who not in ("stranger", "ravi"))
    rng = random.Random(f"m4-{who}")
    own = MEMBER[who]
    for i in range(80):
        method, path, body, allowed = rng.choice(ENDPOINTS)
        ident = rng.choice(IDS + [str(uuid.uuid4())])
        tenant = rng.choice(list(own) + [T["clinic"], T["solo"], T["orgclinic"], T["platform"], str(uuid.uuid4()), "zzz"])
        rnd = f"{who.split('@')[0].replace('.', '')}{i}{rng.randrange(10**6)}"
        url = _fill(path, ident, rnd)
        headers = s.h(tenant)
        if "refund" in path:
            headers["Idempotency-Key"] = f"fuzz-key-{rnd}"
        r = s.c.request(method, url, headers=headers, json=_fill(body, ident, rnd))
        assert r.status_code < 500, (who, method, url, tenant, r.text)
        if r.status_code < 300:
            held = own.get(tenant, set())
            assert held & allowed, (who, method, url, tenant, r.status_code, r.text[:300])
            assert not any(n in r.text for n in NAMES), (who, url, r.text[:300])
            assert not any(pid in r.text for pid in P.values()) or "audit" in path, (who, url, r.text[:300])


def test_admin_endpoints_need_a_session_and_two_step_sign_in(client, login):
    for method, path, body, _ in ENDPOINTS:
        url = _fill(path, str(uuid.uuid4()), "x1")
        assert client.request(method, url, headers={"Authorization": "Bearer junk"}, json=_fill(body, "x", "x1")).status_code == 401, url
    s = login("clinicadmin", T["clinic"], mfa=False)  # signed in, authenticator not done yet
    for method, path, body, _ in ENDPOINTS:
        if path.startswith("/api/v2/me/"):
            continue
        r = s.c.request(method, _fill(path, str(uuid.uuid4()), "x2"), headers=s.h(), json=_fill(body, str(uuid.uuid4()), "x2"))
        assert r.status_code in (403, 404, 422), (path, r.status_code, r.text)
        if r.status_code == 403:
            assert r.json()["error"] in ("mfa_required", "forbidden"), (path, r.text)
