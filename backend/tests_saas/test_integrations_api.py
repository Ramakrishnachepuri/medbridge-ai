"""M6 integration routes and the database-backed adapters (outbox), against PostgreSQL 16 with the
synthetic seed. Every read goes through the caller's RLS context; every adapter refusal fails closed."""

from __future__ import annotations

import json

import psycopg
import pytest

from medbridge.saas import adapters
from medbridge.saas.integrations import email as ig_email
from medbridge.saas.integrations import notify

from .conftest import EMAIL, P, T, U, as_user
from .test_clinical import APPT_ASHA, _add, _draft, encounter, med


@pytest.fixture
def farah(login):
    return login("farah", T["clinic"], mfa=True)


def _issued_rx(farah) -> str:
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid, "Fever")
    assert _add(farah, rid, med(farah, "paracetamol")).status_code == 201
    assert farah.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True}).status_code == 200
    r = farah.post(f"/api/v2/prescriptions/{rid}/issue", json={"pdf_sha256": "ab" * 32, "pdf_bytes": 2048})
    assert r.status_code == 200, r.text
    return rid


# ---------------- outbox table: RLS, grants, functions ----------------
def test_outbox_table_is_forced_rls_and_read_only_for_the_api_role(owner):
    r = owner.execute("SELECT relrowsecurity, relforcerowsecurity FROM pg_class WHERE oid = 'mb.notification_outbox'::regclass").fetchone()
    assert r == (True, True)
    as_user(owner, U["asha"], T["platform"])
    try:
        for q in (
            "INSERT INTO mb.notification_outbox (tenant_id, channel, recipient_user_id, template, subject, body, provider) VALUES (mb.platform_tenant(), 'in_app', mb.ctx_user(), 'x_y', 's', 'b', 'outbox')",
            "UPDATE mb.notification_outbox SET status = 'read'",
            "DELETE FROM mb.notification_outbox",
        ):
            with pytest.raises(psycopg.errors.InsufficientPrivilege):
                with owner.transaction():
                    owner.execute(q)
    finally:
        owner.execute("RESET ROLE")


def test_notify_patient_needs_a_relation_and_a_known_template(owner):
    as_user(owner, U["stranger"], T["platform"])
    try:
        with pytest.raises(psycopg.errors.RaiseException, match="not_found"):
            with owner.transaction():
                owner.execute("SELECT mb.ntf_notify_patient(%s, 'test_notice', 's', 'b', 'outbox')", (P["asha"],))
        as_user(owner, U["asha"], T["platform"])
        with pytest.raises(psycopg.errors.RaiseException, match="unknown notification template"):
            with owner.transaction():
                owner.execute("SELECT mb.ntf_notify_patient(%s, 'free_text', 's', 'b', 'outbox')", (P["asha"],))
        nid = owner.execute("SELECT mb.ntf_notify_patient(%s, 'test_notice', 's', 'b', 'outbox')", (P["asha"],)).fetchone()[0]
        assert owner.execute("SELECT count(*) FROM mb.notification_outbox WHERE id = %s", (nid,)).fetchone()[0] == 1
        as_user(owner, U["ravi"], T["platform"])
        assert owner.execute("SELECT count(*) FROM mb.notification_outbox").fetchone()[0] == 0  # Ravi sees nothing of Asha's
        assert owner.execute("SELECT mb.ntf_mark_read(%s)", (nid,)).fetchone()[0] is False
    finally:
        owner.execute("RESET ROLE")


def test_enqueue_email_outside_prod_takes_synthetic_addresses_only(owner):
    as_user(owner, U["clinicadmin"], T["clinic"])
    try:
        with pytest.raises(psycopg.errors.RaiseException, match="synthetic"):
            with owner.transaction():
                owner.execute("SELECT mb.ntf_enqueue_email('someone@gmail.com', 'email', 's', 'b', 'outbox', true)")
    finally:
        owner.execute("RESET ROLE")


# ---------------- email outbox adapter (contract, DB-backed) ----------------
def test_outbox_email_contract_and_the_person_reads_it_in_the_app(db_url, login):
    ad = ig_email.OutboxEmail(synthetic_only=True)
    assert ad.accepts("Someone@Example.test") and not ad.accepts("someone@gmail.com") and not ad.accepts("not-an-address")
    mid = ad.send(EMAIL["asha"], "Invitation", "Hello from the outbox")
    assert mid.startswith("ntf_") and mid != ad.send(EMAIL["asha"], "Invitation", "Hello again")
    for to, subject, text in (
        ("someone@gmail.com", "x", "y"),
        ("bad", "x", "y"),
        ("a@example.test", "", "y"),
        ("a@example.test", "x" * 201, "y"),
        ("a@example.test", "x", "y" * 5001),
    ):
        with pytest.raises(adapters.AdapterRefused):
            ad.send(to, subject, text)
    asha = login("asha")
    items = asha.get("/api/v2/me/notifications").json()
    assert [i["channel"] for i in items["items"]] == ["email", "email"] and items["unread"] == 2
    assert {i["body"] for i in items["items"]} == {"Hello from the outbox", "Hello again"}
    assert login("ravi").get("/api/v2/me/notifications").json()["items"] == []
    nid = items["items"][0]["id"]
    assert login("ravi").post(f"/api/v2/me/notifications/{nid}/read").status_code == 404
    assert asha.post(f"/api/v2/me/notifications/{nid}/read").json() == {"ok": True}
    assert asha.get("/api/v2/me/notifications").json()["unread"] == 1
    assert asha.post("/api/v2/me/notifications/not-a-uuid/read").status_code == 404


def test_admin_invite_through_the_outbox_email_adapter(db_url, monkeypatch, login, owner):
    monkeypatch.setenv("SAAS_EMAIL_ADAPTER", "outbox")
    from medbridge.saas import settings

    settings.get_saas_settings.cache_clear()
    from fastapi.testclient import TestClient

    from medbridge.saas.app import create_app

    with TestClient(create_app()) as tc:
        from .conftest import Session

        adm = Session(tc, "clinicadmin", T["clinic"]).mfa()
        r = adm.post("/api/v2/admin/members/invite", json={"email": "new.desk@example.test", "role": "front_desk"})
        assert r.status_code == 201, r.text
        row = owner.execute("SELECT channel, recipient_email, provider, recipient_user_id FROM mb.notification_outbox WHERE recipient_email = 'new.desk@example.test'").fetchone()
        assert row == ("email", "new.desk@example.test", "outbox", None)
        assert adm.post("/api/v2/admin/members/invite", json={"email": "real.person@gmail.com", "role": "front_desk"}).status_code == 422
        assert tc.get("/api/v2/dev/outbox", params={"email": "new.desk@example.test"}).status_code == 404  # no in-memory copy with the outbox adapter


# ---------------- rx issue -> in-app notice (transactional outbox) ----------------
def test_issuing_a_prescription_notifies_the_patient_without_medicine_names(farah, login, owner):
    rid = _issued_rx(farah)
    items = login("asha").get("/api/v2/me/notifications").json()["items"]
    assert len(items) == 1 and items[0]["template"] == "rx_issued" and items[0]["channel"] == "in_app"
    assert "paracetamol" not in json.dumps(items).lower() and "fever" not in json.dumps(items).lower()
    d = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'rx.issue_demo' AND entity_id = %s", (rid,)).fetchone()[0]
    assert d["notify"]["sent"] is True and d["notify"]["adapter"] == "outbox"
    assert login("ravi").get("/api/v2/me/notifications").json()["items"] == []


def test_a_notice_that_cannot_be_sent_never_undoes_the_issue(farah, monkeypatch, owner):
    monkeypatch.setenv("SAAS_NOTIFY_ADAPTER", "nope")
    rid = _issued_rx(farah)
    assert owner.execute("SELECT status::text FROM mb.prescriptions WHERE id = %s", (rid,)).fetchone()[0] == "issued"
    d = owner.execute("SELECT details FROM mb.audit_log WHERE action = 'rx.issue_demo' AND entity_id = %s", (rid,)).fetchone()[0]
    assert d["notify"] == {"adapter": "none", "sent": False, "reason": "adapter_unavailable"}
    assert owner.execute("SELECT count(*) FROM mb.notification_outbox").fetchone()[0] == 0


def test_mock_notify_keeps_the_notice_in_memory(owner):
    m = notify.MockNotify()
    m.notify_patient(None, P["asha"], "record_shared")
    assert m.sent[-1]["template"] == "record_shared" and owner.execute("SELECT count(*) FROM mb.notification_outbox").fetchone()[0] == 0


# ---------------- calendar ----------------
def test_appointment_calendar_file_for_patient_and_doctor_only(farah, login, owner):
    asha = login("asha")
    r = asha.get(f"/api/v2/appointments/{APPT_ASHA}/calendar.ics")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/calendar") and r.headers["cache-control"] == "no-store"
    text = r.text
    assert "SUMMARY:MedBridge appointment" in text and f"UID:{APPT_ASHA}@medbridge.rsprsai.com" in text and "Video consultation in the MedBridge app" in text
    assert "sugar" not in text.lower() and "Farah" not in text and "reason" not in text.lower()
    assert farah.get(f"/api/v2/appointments/{APPT_ASHA}/calendar.ics").status_code == 200
    for who in ("ravi", "stranger"):
        assert login(who).get(f"/api/v2/appointments/{APPT_ASHA}/calendar.ics").status_code == 404
    meena = login("meena")  # family member with view_appointments on Asha (seed family link)
    assert meena.get(f"/api/v2/appointments/{APPT_ASHA}/calendar.ics").status_code == 200
    owner.execute("UPDATE mb.family_links SET scopes = '{view_summary}' WHERE member_user_id = %s", (U["meena"],))
    assert meena.get(f"/api/v2/appointments/{APPT_ASHA}/calendar.ics").status_code == 404  # scope removed: no calendar file
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'appointment.calendar' AND outcome = 'denied'").fetchone()[0] >= 2
    owner.execute("UPDATE mb.appointments SET status = 'cancelled_by_patient' WHERE id = %s", (APPT_ASHA,))
    assert asha.get(f"/api/v2/appointments/{APPT_ASHA}/calendar.ics").status_code == 409


# ---------------- prescription PDF ----------------
def _pdf_text(raw: bytes) -> str:
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(raw)
    try:
        return "\n".join(doc[i].get_textpage().get_text_range() for i in range(len(doc)))
    finally:
        doc.close()


def test_prescription_pdf_for_doctor_and_patient_with_demo_watermark(farah, login, owner):
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    rid = _draft(farah, eid, "Fever")
    _add(farah, rid, med(farah, "paracetamol"))
    assert farah.get(f"/api/v2/prescriptions/{rid}/pdf").status_code == 409  # drafts have no PDF
    farah.post(f"/api/v2/prescriptions/{rid}/approve", json={"acknowledge_checks": True})
    r = farah.get(f"/api/v2/prescriptions/{rid}/pdf")
    assert r.status_code == 200 and r.headers["content-type"] == "application/pdf" and r.content.startswith(b"%PDF-1.4")
    text = _pdf_text(r.content)
    assert "Prescription" in text and "paracetamol" in text and "DEMO - NOT VALID" in text and "Demo signature, not a valid prescription" in text
    import hashlib

    assert r.headers["x-mb-sha256"] == hashlib.sha256(r.content).hexdigest()
    p = login("asha").get(f"/api/v2/prescriptions/{rid}/pdf")
    assert p.status_code == 200 and "paracetamol" in _pdf_text(p.content)  # the patient's own signed prescription
    assert login("ravi").get(f"/api/v2/prescriptions/{rid}/pdf").status_code == 404
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'rx.pdf' AND outcome = 'success'").fetchone()[0] == 2


def test_simulated_prescription_pdf_is_marked_demo_only(farah):
    from .test_clinical import scribe

    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    scribe(farah, eid)
    rx = farah.post(f"/api/v2/encounters/{eid}/rx-draft").json()
    farah.post(f"/api/v2/prescriptions/{rx['id']}/review")
    farah.c.put(f"/api/v2/prescriptions/{rx['id']}", json={"diagnosis": "Viral sore throat"}, headers=farah.h())
    farah.post(f"/api/v2/prescriptions/{rx['id']}/items/{rx['items'][0]['id']}/review", json={"dose": "1 tablet (500 mg) after food"})
    assert farah.post(f"/api/v2/prescriptions/{rx['id']}/approve", json={"acknowledge_checks": True}).json()["is_simulated"]
    text = _pdf_text(farah.get(f"/api/v2/prescriptions/{rx['id']}/pdf").content)
    assert "DEMO ONLY - SIMULATED" in text and "Simulated, demo only" in text


# ---------------- FHIR ----------------
def test_fhir_export_is_the_patients_own_and_round_trips_through_import_check(farah, login, owner):
    _issued_rx(farah)
    asha = login("asha")
    r = asha.get(f"/api/v2/patients/{P['asha']}/fhir")
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/fhir+json")
    b = r.json()
    types = [e["resource"]["resourceType"] for e in b["entry"]]
    assert types.count("Patient") == 1 and "MedicationRequest" in types and "DiagnosticReport" in types and "Observation" in types and "Consent" in types
    pat = next(e["resource"] for e in b["entry"] if e["resource"]["resourceType"] == "Patient")
    assert pat["id"] == P["asha"] and pat["meta"]["tag"][0]["code"] == "HTEST" and pat["name"][0]["text"]
    chk = asha.post("/api/v2/fhir/import-check", json=b)
    assert chk.status_code == 200 and chk.json()["ok"] and chk.json()["writes"] == 0 and chk.json()["synthetic"] is True
    assert chk.json()["counts"]["Patient"] == 1
    # nobody else exports Asha's record: not Ravi (no relation), not her doctor, not her family member
    assert login("ravi").get(f"/api/v2/patients/{P['asha']}/fhir").status_code == 404
    assert farah.get(f"/api/v2/patients/{P['asha']}/fhir").status_code == 403
    assert login("meena").get(f"/api/v2/patients/{P['asha']}/fhir").status_code == 403
    audit = owner.execute("SELECT outcome, details FROM mb.audit_log WHERE action = 'fhir.export' ORDER BY id").fetchall()
    assert audit[0][0] == "success" and audit[0][1]["counts"]["Patient"] == 1 and [a[0] for a in audit[1:]] == ["denied", "denied"]
    assert owner.execute("SELECT count(*) FROM mb.audit_log WHERE action = 'patient.read' AND outcome = 'denied' AND actor_user_id = %s", (U["ravi"],)).fetchone()[0] == 1


def test_fhir_import_check_refuses_bad_input_and_writes_nothing(login, owner):
    asha = login("asha")
    before = owner.execute("SELECT count(*) FROM mb.patients").fetchone()[0]
    r = asha.post("/api/v2/fhir/import-check", json={"resourceType": "Bundle", "type": "collection", "entry": []})
    assert r.status_code == 422 and r.json() == {"ok": False, "reason": "exactly_one_patient", "writes": 0}
    r = asha.c.post("/api/v2/fhir/import-check", content=b"{not json", headers=asha.h())
    assert r.status_code == 422
    r = asha.c.post("/api/v2/fhir/import-check", content=b" " * 1_000_001, headers=asha.h())
    assert r.status_code == 413
    assert owner.execute("SELECT count(*) FROM mb.patients").fetchone()[0] == before


# ---------------- health information, status ----------------
def test_health_info_from_the_local_medlineplus_corpus(login):
    s = login("asha")
    r = s.get("/api/v2/health-info", params={"q": "high blood pressure"})
    assert r.status_code == 200 and r.json()["provider"] == "medlineplus_local" and r.json()["topics"]
    assert s.get("/api/v2/health-info", params={"q": "my sugar is 250"}).status_code == 422
    assert s.c.get("/api/v2/health-info", params={"q": "asthma"}).status_code == 401  # signed-in only


def test_integration_status_lists_every_kind_and_the_ai_chain(login):
    from medbridge.saas.integrations import KINDS

    r = login("asha").get("/api/v2/integrations").json()
    assert {i["kind"] for i in r["integrations"]} == set(KINDS) and r["env"] == "test"
    by = {i["kind"]: i for i in r["integrations"]}
    assert by["payments"]["mode"] == "mock" and by["pdf"]["mode"] == "functional" and by["notify"]["adapter"] == "outbox"
    assert r["ai"]["gemini"] == "removed" and r["ai"]["chain"] == ["mock"] and r["ai"]["phi_allowed"] == ["local"]


def test_prod_fails_closed_for_an_adapter_that_is_not_set_up():
    """L5 at the API for the M6 kinds: in prod with nothing configured, a call answers 503; mock is refused."""
    from fastapi import FastAPI

    from medbridge.saas import integrations_api
    from medbridge.saas.app import Problem
    from medbridge.saas.settings import SaasSettings

    s = SaasSettings(
        database_url="postgresql://unused/x",
        env="prod",
        jwt_secret="p" * 48,
        auth_provider="supabase",
        totp_key_b64="MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
        field_key_b64="ZmllbGQta2V5LWZvci10ZXN0cy0zMi1ieXRlcy0hISE=",
    )
    app = FastAPI()
    integrations_api.register(app, integrations_api.Helpers(s=s, context=lambda: None, require_mfa=lambda c: None, audit=lambda *a, **k: None, patient_or_404=lambda *a: None))
    for kind in ("video", "messaging", "esign", "payments", "email"):
        with pytest.raises(Problem) as ei:
            app.state.integration_adapter(kind)
        assert ei.value.status == 503 and ei.value.code == "adapter_unavailable", kind
    assert app.state.integration_adapter("pdf").name == "builtin" and app.state.integration_adapter("calendar").name == "ics"


def test_prod_refuses_a_mock_adapter(monkeypatch):
    from fastapi import FastAPI

    from medbridge.saas import integrations_api
    from medbridge.saas.app import Problem
    from medbridge.saas.settings import SaasSettings

    monkeypatch.setenv("SAAS_PDF_ADAPTER", "mock")
    s = SaasSettings(
        database_url="postgresql://unused/x",
        env="prod",
        jwt_secret="p" * 48,
        auth_provider="supabase",
        totp_key_b64="MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
        field_key_b64="ZmllbGQta2V5LWZvci10ZXN0cy0zMi1ieXRlcy0hISE=",
    )
    app = FastAPI()
    integrations_api.register(app, integrations_api.Helpers(s=s, context=lambda: None, require_mfa=lambda c: None, audit=lambda *a, **k: None, patient_or_404=lambda *a: None))
    with pytest.raises(Problem) as ei:
        app.state.integration_adapter("pdf")
    assert ei.value.code == "adapter_unavailable"
