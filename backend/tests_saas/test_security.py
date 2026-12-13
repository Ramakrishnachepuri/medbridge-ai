"""Security checks: log redaction (N2), headers, authz fuzzing, no dev mailbox outside dev/test."""

from __future__ import annotations

import logging
import random
import uuid

import pytest

from .conftest import EMAIL, P, T, refresh_cookie_of

ENDPOINTS = [
    ("GET", "/api/v2/patients/{id}"),
    ("GET", "/api/v2/patients/{id}/reports"),
    ("GET", "/api/v2/patients/{id}/medicines"),
    ("GET", "/api/v2/patients/{id}/appointments"),
    ("GET", "/api/v2/patients/{id}/access-history"),
    ("POST", "/api/v2/consents/{id}/withdraw"),
    ("POST", "/api/v2/family-links/{id}/accept"),
    ("POST", "/api/v2/family-links/{id}/revoke"),
    ("POST", "/api/v2/grants/{id}/revoke"),
    ("POST", "/api/v2/break-glass/{id}/approve"),
    ("POST", "/api/v2/devices/{id}/revoke"),
]
IDS = list(P.values()) + [
    "30000000-0000-0000-0000-000000000002",
    "31000000-0000-0000-0000-000000000001",
    "32000000-0000-0000-0000-000000000001",
    "not-a-uuid",
    "' OR 1=1 --",
    "../../etc",
]


def test_logs_never_contain_codes_emails_or_tokens(client, caplog):
    caplog.set_level(logging.DEBUG)
    r = client.post("/api/v2/auth/otp/start", json={"email": EMAIL["asha"]})
    code = client.get("/api/v2/dev/mailbox", params={"email": EMAIL["asha"]}).json()["code"]
    vr = client.post("/api/v2/auth/otp/verify", json={"challenge_id": r.json()["challenge_id"], "code": code})
    v = {**vr.json(), "refresh_token": refresh_cookie_of(vr)}
    logging.getLogger("medbridge.saas.test").info("user %s code %s token %s", EMAIL["asha"], code, v["access_token"])
    text = "\n".join(rec.getMessage() for rec in caplog.records)
    assert EMAIL["asha"] not in text and code not in text and v["access_token"] not in text and v["refresh_token"] not in text


def test_security_headers(client):
    r = client.get("/api/v2/consent-notices")
    assert r.headers["cache-control"] == "no-store" and r.headers["x-frame-options"] == "DENY" and r.headers["x-content-type-options"] == "nosniff"


def test_unauthenticated_calls_are_401(client):
    for method, path in ENDPOINTS + [("GET", "/api/v2/me"), ("GET", "/api/v2/workspaces/patient"), ("GET", "/api/v2/devices")]:
        r = client.request(method, path.replace("{id}", P["asha"]), headers={"Authorization": "Bearer junk"})
        assert r.status_code == 401, path


@pytest.mark.parametrize("who,tenant,mfa", [("stranger", None, False), ("ravi", None, False), ("kiran", T["solo"], True), ("clinicadmin", T["clinic"], True)])
def test_authz_fuzz_no_leaks_no_500s(login, who, tenant, mfa):
    """Random id / tenant / header combinations against every id-taking endpoint: never a 5xx,
    and a 2xx only where the matrix allows it (own data or an active grant)."""
    s = login(who, tenant, mfa=mfa)
    rng = random.Random(1234)
    allowed_200 = {("ravi", P["ravi"]), ("kiran", P["ravi"])}
    for _ in range(60):
        method, path = rng.choice(ENDPOINTS)
        ident = rng.choice(IDS + [str(uuid.uuid4())])
        t = rng.choice([tenant, T["clinic"], T["platform"], str(uuid.uuid4()), "zzz"])
        r = s.c.request(method, path.replace("{id}", ident), headers=s.h(t))
        assert r.status_code < 500, (path, ident, t, r.text)
        if r.status_code == 200 and method == "GET":
            assert (who, ident) in allowed_200, (path, ident, t, r.text)


def test_dev_mailbox_absent_in_demo(db_url, monkeypatch):
    from fastapi.testclient import TestClient

    from medbridge.saas import settings
    from medbridge.saas.app import create_app

    monkeypatch.setenv("SAAS_ENV", "demo")
    monkeypatch.setenv("SAAS_TOTP_KEY", "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=")  # M2: required outside dev/test
    monkeypatch.setenv("SAAS_FIELD_KEY", "ZmllbGQta2V5LWZvci10ZXN0cy0zMi1ieXRlcy0hISE=")  # hardening S6: required outside dev/test
    settings.get_saas_settings.cache_clear()
    with TestClient(create_app()) as c:
        assert c.get("/api/v2/dev/mailbox", params={"email": EMAIL["asha"]}).status_code == 404


CLINICAL = [
    ("GET", "/api/v2/doctor/patients/{id}/record", None),
    ("GET", "/api/v2/patients/{id}/clinical", None),
    ("GET", "/api/v2/prescriptions/{id}/checks", None),
    ("POST", "/api/v2/encounters/{id}/close", None),
    ("POST", "/api/v2/encounters/{id}/recording-consent", {"language": "en", "patient_said_yes": True}),
    ("POST", "/api/v2/encounters/{id}/recording-consent/withdraw", None),
    ("POST", "/api/v2/encounters/{id}/transcript", {"script_id": "fever-en"}),
    ("POST", "/api/v2/encounters/{id}/note-draft", None),
    ("POST", "/api/v2/encounters/{id}/rx-draft", None),
    ("POST", "/api/v2/encounters/{id}/notes", {"subjective": "x"}),
    ("PUT", "/api/v2/notes/{id}", {"subjective": "x"}),
    ("POST", "/api/v2/notes/{id}/approve", None),
    ("POST", "/api/v2/notes/{id}/amend", {"subjective": "x"}),
    ("POST", "/api/v2/prescriptions/{id}/review", None),
    ("POST", "/api/v2/prescriptions/{id}/approve", {"acknowledge_checks": True}),
    ("POST", "/api/v2/care-plan/{id}/status", {"status": "done"}),
    ("POST", "/api/v2/encounters", {"patient_id": "{id}", "mode": "video"}),
]
CLINICAL_IDS = IDS + ["6e000000-0000-0000-0000-000000000001", "6f000000-0000-0000-0000-000000000001"]


@pytest.mark.parametrize(
    "who,tenant", [("stranger", None), ("ravi", None), ("meena", None), ("clinicadmin", T["clinic"]), ("padmin1", T["platform"]), ("farah", T["clinic"]), ("kiran", T["solo"])]
)
def test_authz_fuzz_clinical_endpoints(login, owner, who, tenant):
    """M2 endpoints: random ids, tenants and bodies never give a 5xx; writes succeed only for the
    treating doctor inside their grant; reads only for the patient or a doctor with a grant."""
    s = login(who, tenant, mfa=who not in ("stranger", "ravi", "meena"))
    rng = random.Random(4321)
    reads_ok = {("ravi", P["ravi"]), ("kiran", P["ravi"]), ("farah", P["asha"])}
    for _ in range(70):
        method, path, body = rng.choice(CLINICAL)
        ident = rng.choice(CLINICAL_IDS + [str(uuid.uuid4())])
        t = rng.choice([tenant, T["clinic"], T["solo"], str(uuid.uuid4()), "zzz"])
        js = None if body is None else {k: (ident if v == "{id}" else v) for k, v in body.items()}
        r = s.c.request(method, path.replace("{id}", ident), headers=s.h(t), json=js)
        assert r.status_code < 500, (method, path, ident, t, r.text)
        if r.status_code < 300 and method == "GET":
            assert (who, ident) in reads_ok, (path, ident, t, r.text)
        if r.status_code < 300 and method != "GET":
            assert who in ("farah", "kiran") or (who == "ravi" and "care-plan" in path), (method, path, ident, t, r.text)
    assert owner.execute("SELECT count(*) FROM mb.clinical_notes WHERE status = 'signed'").fetchone()[0] >= 1
