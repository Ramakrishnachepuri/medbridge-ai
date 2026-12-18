"""M6 contract tests for every provider adapter (medbridge.saas.integrations). Each kind's contract
runs against EVERY implementation of that kind, mock and functional alike. No network, no database,
no API key: the SMTP adapter talks to a fake SMTP server on 127.0.0.1, the MedlinePlus web service
adapter to an httpx.MockTransport. Database-backed adapters (outbox) are in test_integrations_api.py.
"""

from __future__ import annotations

import base64
import hashlib
import re
import socketserver
import threading
from datetime import UTC, datetime, timedelta

import httpx
import pytest

from medbridge.saas import adapters, clinical_ai
from medbridge.saas import integrations as ig
from medbridge.saas.integrations import ai as ai_cfg
from medbridge.saas.integrations import calendar, email, esign, fhir, health_info, maps, messaging, notify, pdf, video

ENVS = ("dev", "test", "demo", "review", "prod")


# ---------------- registry: fail closed (L5) for every kind ----------------
@pytest.mark.parametrize("kind", sorted(ig.KINDS))
def test_every_kind_fails_closed_on_unknown_empty_and_mock_in_prod(kind, monkeypatch):
    k = ig.KINDS[kind]
    for name, env in (("nope", "test"), ("", "test"), ("", "prod"), ("razorpay_live", "dev"), ("gemini", "demo")):
        with pytest.raises(adapters.AdapterConfigError):
            ig.make(kind, env, name)
    assert "mock" in k.impls and k.impls["mock"] == "mock"
    with pytest.raises(adapters.AdapterConfigError):
        ig.make(kind, "prod", "mock")
    for env in ("dev", "test", "demo", "review"):
        assert ig.make(kind, env, "mock").name == "mock"
    monkeypatch.delenv(k.env, raising=False)
    assert ig.selected(kind, "prod") == k.default_prod and ig.selected(kind, "test") == k.default
    assert k.default_prod != "mock"  # prod never defaults to a mock


def test_payments_stay_mock_only_and_prod_has_none_by_default(monkeypatch):
    assert ig.KINDS["payments"].impls == {"mock": "mock"}
    monkeypatch.delenv("SAAS_PAYMENT_ADAPTER", raising=False)
    st = {s["kind"]: s for s in ig.status("prod")}
    assert st["payments"]["adapter"] == "none" and st["payments"]["available"] is False
    assert st["messaging"]["available"] is False and st["video"]["available"] is False and st["email"]["available"] is False
    for kind in ("notify", "calendar", "pdf", "health_info", "fhir", "maps"):  # free functional defaults also run in prod
        assert st[kind]["available"] and st[kind]["mode"] == "functional", kind


def test_status_never_shows_a_secret_or_url(monkeypatch):
    monkeypatch.setenv("SAAS_ESIGN_ADAPTER", "hmac_seal")
    monkeypatch.setenv("SAAS_ESIGN_KEY", base64.b64encode(b"k" * 32).decode())
    monkeypatch.setenv("SAAS_VIDEO_ADAPTER", "jitsi_self_hosted")
    monkeypatch.setenv("SAAS_VIDEO_BASE_URL", "https://video.clinic.example.test")
    text = repr(ig.status("dev"))
    assert "a2tr" not in text and "video.clinic" not in text and "SAAS_ESIGN_KEY" not in text
    assert {s["kind"] for s in ig.status("dev")} == set(ig.KINDS)


# ---------------- email: one contract for mock, smtp (fake server) ----------------
class _FakeSmtp(socketserver.StreamRequestHandler):
    def handle(self):
        self.wfile.write(b"220 fake.example.test ESMTP\r\n")
        while True:
            line = self.rfile.readline()
            if not line:
                return
            cmd = line.decode().strip().upper()
            if cmd.startswith(("EHLO", "HELO")):
                self.wfile.write(b"250-fake.example.test\r\n250 8BITMIME\r\n")
            elif cmd.startswith("MAIL"):
                self.wfile.write(b"250 OK\r\n")
            elif cmd.startswith("RCPT"):
                self.wfile.write(b"550 no such user\r\n" if "REFUSED@" in cmd else b"250 OK\r\n")
            elif cmd == "DATA":
                self.wfile.write(b"354 go\r\n")
                data = b""
                while not data.endswith(b"\r\n.\r\n"):
                    chunk = self.rfile.readline()
                    if not chunk:
                        return
                    data += chunk
                self.server.messages.append(data.decode())
                self.wfile.write(b"250 queued\r\n")
            elif cmd == "QUIT":
                self.wfile.write(b"221 bye\r\n")
                return
            else:
                self.wfile.write(b"250 OK\r\n")


@pytest.fixture
def smtp_server():
    srv = socketserver.ThreadingTCPServer(("127.0.0.1", 0), _FakeSmtp)
    srv.daemon_threads = True
    srv.messages = []
    t = threading.Thread(target=srv.serve_forever, daemon=True)
    t.start()
    yield srv
    srv.shutdown()
    srv.server_close()


def _smtp_adapter(srv, synthetic_only=True) -> email.SmtpEmail:
    cfg = email.SmtpConfig(host="127.0.0.1", port=srv.server_address[1], sender="noreply@medbridge.example.test", starttls=False, timeout_s=5)
    return email.SmtpEmail(cfg, synthetic_only=synthetic_only)


@pytest.mark.parametrize("which", ["mock", "smtp"])
def test_email_contract_every_implementation(which, smtp_server):
    ad = adapters.MockEmail(synthetic_only=True) if which == "mock" else _smtp_adapter(smtp_server)
    assert ad.accepts("Someone@Example.test") and not ad.accepts("someone@gmail.com") and not ad.accepts("not-an-address")
    mid = ad.send("someone@example.test", "Invitation", "Hello")
    assert isinstance(mid, str) and mid and mid != ad.send("someone@example.test", "Invitation", "Hello")
    for to, subject, text in (
        ("someone@gmail.com", "x", "y"),
        ("bad", "x", "y"),
        ("a@example.test", "", "y"),
        ("a@example.test", "x" * 201, "y"),
        ("a@example.test", "x", "y" * 5001),
    ):
        with pytest.raises(adapters.AdapterRefused):
            ad.send(to, subject, text)


def test_smtp_delivers_a_plain_text_message_and_refuses_header_injection(smtp_server):
    ad = _smtp_adapter(smtp_server)
    mid = ad.send("asha.patient@example.test", "Invitation to join", "Open MedBridge to accept.")
    assert len(smtp_server.messages) == 1
    m = smtp_server.messages[0]
    assert "Subject: Invitation to join" in m and "To: asha.patient@example.test" in m and f"Message-ID: <{mid}>" in m and "Open MedBridge to accept." in m
    with pytest.raises(adapters.AdapterRefused):
        ad.send("a@example.test", "Hi\r\nBcc: victim@example.test", "x")
    with pytest.raises(adapters.AdapterRefused, match="smtp"):
        ad.send("refused@example.test", "x", "y")  # the server refused the recipient: never reported as sent
    assert len(smtp_server.messages) == 1


def test_smtp_unreachable_server_is_a_refusal_not_a_silent_success():
    port = socketserver.TCPServer(("127.0.0.1", 0), socketserver.BaseRequestHandler)
    p = port.server_address[1]
    port.server_close()  # nothing listens here now
    ad = email.SmtpEmail(email.SmtpConfig(host="127.0.0.1", port=p, sender="n@example.test", starttls=False, timeout_s=2))
    with pytest.raises(adapters.AdapterRefused, match="smtp_failed"):
        ad.send("a@example.test", "x", "y")


def test_smtp_config_comes_from_env_and_refuses_plain_text_to_a_remote_server(monkeypatch):
    for k in ("SAAS_SMTP_HOST", "SAAS_SMTP_FROM", "SAAS_SMTP_STARTTLS", "SAAS_SMTP_PORT"):
        monkeypatch.delenv(k, raising=False)
    with pytest.raises(adapters.AdapterConfigError):
        adapters.make_email("smtp", "test")
    monkeypatch.setenv("SAAS_SMTP_HOST", "mail.clinic.example.test")
    monkeypatch.setenv("SAAS_SMTP_FROM", "noreply@clinic.example.test")
    ad = adapters.make_email("smtp", "test")
    assert ad.name == "smtp" and ad.config.starttls and ad.config.port == 587 and ad.synthetic_only
    assert adapters.make_email("smtp", "prod").synthetic_only is False
    monkeypatch.setenv("SAAS_SMTP_STARTTLS", "false")
    with pytest.raises(adapters.AdapterConfigError, match="localhost"):
        adapters.make_email("smtp", "test")
    monkeypatch.setenv("SAAS_SMTP_HOST", "127.0.0.1")
    assert adapters.make_email("smtp", "test").config.starttls is False
    monkeypatch.setenv("SAAS_SMTP_PORT", "x")
    with pytest.raises(adapters.AdapterConfigError):
        adapters.make_email("smtp", "test")
    assert "s3cret" not in repr(email.SmtpConfig(host="h", password="s3cret"))


def test_outbox_and_smtp_email_are_registered_and_mock_still_refused_in_prod():
    assert adapters.make_email("outbox", "test").name == "outbox" and adapters.make_email("outbox", "test").synthetic_only
    assert adapters.make_email("outbox", "prod").synthetic_only is False
    with pytest.raises(adapters.AdapterConfigError):
        adapters.make_email("mock", "prod")


# ---------------- notify / messaging templates ----------------
@pytest.mark.parametrize("ad", [notify.MockNotify()], ids=lambda a: a.name)
def test_notify_contract_mock(ad):
    nid = ad.notify_patient(None, "20000000-0000-0000-0000-000000000001", "rx_issued")
    assert nid and ad.sent[-1]["subject"] == "A new prescription is ready"
    with pytest.raises(adapters.AdapterRefused):
        ad.notify_patient(None, "p", "unknown_template")
    with pytest.raises(adapters.AdapterRefused):
        ad.notify_patient(None, "p", "rx_issued", {"medicine": "metformin"})  # no extra variables
    with pytest.raises(adapters.AdapterRefused):
        ad.notify_patient(None, "p", "appointment_reminder", {"when": "x" * 41})
    assert ad.notify_patient(None, "p", "appointment_reminder", {"when": "14 Dec 2026 10:00 IST"})


def test_templates_carry_no_clinical_detail():
    words = ("mg", "tablet", "diagnos", "result", "glucose", "hba1c", "fever", "{medicine", "{reason")
    for name, (subject, body, allowed) in notify.TEMPLATES.items():
        text = (subject + " " + body).lower()
        assert not any(w in text for w in words), name
        assert set(allowed) <= {"when", "label"}


def test_messaging_is_mock_only_and_synthetic_numbers_only():
    m = messaging.MockMessaging()
    assert m.accepts("+919999900001") and not m.accepts("+919876543210") and not m.accepts("12345")
    assert m.send("+919999900001", "rx_issued").startswith("sms_mock_") and "Open MedBridge" in m.sent[-1]["text"]
    for phone in ("+919876543210", "0999"):
        with pytest.raises(adapters.AdapterRefused):
            m.send(phone, "rx_issued")
    assert ig.KINDS["messaging"].impls == {"mock": "mock"}


# ---------------- calendar ----------------
START = datetime(2026, 12, 14, 4, 30, tzinfo=UTC)


@pytest.mark.parametrize("ad", [calendar.make("ics", "test"), calendar.make("mock", "test")], ids=lambda a: a.name)
def test_calendar_contract(ad):
    ev = calendar.CalendarEvent(
        "13000000-0000-0000-0000-000000000001@medbridge.rsprsai.com", START, START + timedelta(minutes=15), "MedBridge appointment", "Video, in the app; ok", "Line one\nline two"
    )
    raw = ad.event_ics(ev, stamp=START)
    text = raw.decode("utf-8")
    assert text.startswith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n") and text.endswith("END:VCALENDAR\r\n")
    assert "\r\n" in text and "\n" not in text.replace("\r\n", "")
    assert "DTSTART:20261214T043000Z" in text and "DTEND:20261214T044500Z" in text and "DTSTAMP:20261214T043000Z" in text
    assert "LOCATION:Video\\, in the app\\; ok" in text and "DESCRIPTION:Line one\\nline two" in text
    assert all(len(line.encode()) <= 75 for line in text.split("\r\n"))
    assert ad.event_ics(ev, stamp=START) == raw  # deterministic for a fixed stamp
    for bad in (
        calendar.CalendarEvent("u", START.replace(tzinfo=None), START.replace(tzinfo=None) + timedelta(minutes=5), "x"),
        calendar.CalendarEvent("u", START, START, "x"),
        calendar.CalendarEvent("u", START, START + timedelta(hours=13), "x"),
        calendar.CalendarEvent("u;x", START, START + timedelta(minutes=5), "x"),
        calendar.CalendarEvent("u", START, START + timedelta(minutes=5), ""),
    ):
        with pytest.raises(adapters.AdapterRefused):
            ad.event_ics(bad)


def test_ics_folds_long_utf8_lines_without_splitting_a_character():
    ad = calendar.IcsCalendar()
    ev = calendar.CalendarEvent("u@x", START, START + timedelta(minutes=5), "MedBridge appointment", "", "నమస్కారం " * 20)
    text = ad.event_ics(ev, stamp=START).decode("utf-8")
    assert all(len(line.encode()) <= 75 for line in text.split("\r\n"))
    assert "DESCRIPTION:" + "నమస్కారం " * 20 + "\r\n" in text.replace("\r\n ", "")  # unfolding gives the text back


# ---------------- pdf ----------------
def _pdf_text(raw: bytes) -> tuple[int, str]:
    import pypdfium2 as pdfium

    doc = pdfium.PdfDocument(raw)
    try:
        text = "\n".join(doc[i].get_textpage().get_text_range() for i in range(len(doc)))
        return len(doc), text
    finally:
        doc.close()


@pytest.mark.parametrize("ad", [pdf.make("builtin", "test"), pdf.make("mock", "test")], ids=lambda a: a.name)
def test_pdf_contract(ad):
    doc = pdf.PdfDoc(title="Prescription", lines=[("body", "Doctor: Dr Farah (SYN-C1 123)"), ("h2", "Medicines"), ("body", "1. paracetamol 500 mg")], watermark="DEMO - NOT VALID")
    raw = ad.render(doc)
    assert raw.startswith(b"%PDF-1.4") and raw.rstrip().endswith(b"%%EOF")
    pages, text = _pdf_text(raw)
    assert pages >= 1 and text.strip()
    assert ad.render(doc) == raw  # deterministic: the same input gives the same bytes (and hash)
    for bad in (pdf.PdfDoc(title=""), pdf.PdfDoc(title="x" * 201), pdf.PdfDoc(title="x", lines=[("body", "y")] * (pdf.MAX_LINES + 1))):
        with pytest.raises(adapters.AdapterRefused):
            ad.render(bad)


def test_builtin_pdf_renders_the_text_watermark_and_pages():
    ad = pdf.BuiltinPdf()
    lines = [("body", f"Line {i} with (brackets) and a back\\slash") for i in range(120)]
    raw = ad.render(pdf.PdfDoc(title="Long document", lines=lines, watermark="DEMO ONLY - SIMULATED", footer="MedBridge test"))
    pages, text = _pdf_text(raw)
    assert pages >= 3 and "Line 0 with (brackets) and a back\\slash" in text and "Line 119" in text
    assert "DEMO ONLY - SIMULATED" in text and f"Page {pages} of {pages}" in text and "MedBridge test" in text
    raw2 = ad.render(pdf.PdfDoc(title="Telugu", lines=[("body", "Patient: అశ")]))
    _, t2 = _pdf_text(raw2)
    assert "Patient: ??" in t2 and "cannot be shown in this PDF" in t2
    with pytest.raises(adapters.AdapterRefused):
        ad.render(pdf.PdfDoc(title="x", lines=[("huge", "y")]))


def test_mock_pdf_says_it_is_a_mock():
    _, text = _pdf_text(pdf.MockPdf().render(pdf.PdfDoc(title="Prescription", lines=[("body", "secret detail")])))
    assert "MOCK PDF" in text and "secret detail" not in text


# ---------------- health information ----------------
WS_XML = b"""<?xml version="1.0" encoding="UTF-8"?>
<nlmSearchResult><term>diabetes</term><count>2</count><list>
<document rank="0" url="https://medlineplus.gov/diabetes.html">
<content name="title"><span class="qt0">Diabetes</span></content>
<content name="FullSummary">&lt;p&gt;Diabetes is a disease in which your blood glucose is too high.&lt;/p&gt;</content>
<content name="snippet">... diabetes ...</content></document>
<document rank="1" url="https://evil.example.test/x"><content name="title">Not MedlinePlus</content></document>
<document rank="2" url="https://medlineplus.gov/diabetesmedicines.html"><content name="title">Diabetes Medicines</content><content name="snippet">pills and insulin</content></document>
</list></nlmSearchResult>"""


def _ws(calls, status=200, body=WS_XML):
    def handler(req: httpx.Request):
        calls.append(req)
        return httpx.Response(status, content=body)

    return health_info.MedlinePlusWebService(transport=httpx.MockTransport(handler))


@pytest.mark.parametrize("which", ["medlineplus_local", "medlineplus_ws", "mock"])
def test_health_info_contract(which):
    calls: list = []
    ad = _ws(calls) if which == "medlineplus_ws" else health_info.make(which, "test")
    r = ad.search("diabetes", lang="en", limit=3)
    assert r["provider"] == ad.name and r["topics"] and len(r["topics"]) <= 3
    assert all(t["url"].startswith("https://medlineplus.gov/") and t["title"] for t in r["topics"])
    assert "MedlinePlus.gov" in r["attribution"] and "Not medical advice" in r["attribution"]
    te = ad.search("diabetes", lang="te")
    assert te["language"] == "en" and "English" in te["note"]
    es = ad.search("diabetes", lang="es")
    assert (es["language"], es["note"] == "") == (("en", False) if which == "medlineplus_local" else ("es", True))
    for q in ("my hba1c is 9.2", "asha.patient@example.test", "+919999900001", "x", "a" * 81, "diabetes; DROP TABLE"):
        with pytest.raises(adapters.AdapterRefused, match="query_not_allowed"):
            ad.search(q)


def test_medlineplus_ws_request_cache_rate_limit_and_parsing():
    calls: list = []
    ad = _ws(calls)
    r = ad.search("diabetes", limit=5)
    assert [t["url"] for t in r["topics"]] == ["https://medlineplus.gov/diabetes.html", "https://medlineplus.gov/diabetesmedicines.html"]
    assert r["topics"][0]["summary"] == "Diabetes is a disease in which your blood glucose is too high." and not r["cached"]
    q = calls[0].url
    assert q.host == "wsearch.nlm.nih.gov" and q.scheme == "https" and q.params["db"] == "healthTopics" and q.params["term"] == "diabetes"
    assert q.params["tool"] == "medbridge_saas" and "email" not in q.params and "cookie" not in {k.lower() for k in calls[0].headers}
    assert ad.search("Diabetes", limit=5)["cached"] is True and len(calls) == 1  # 12 h cache
    assert ad.search("asma", lang="es")["topics"] and calls[-1].url.params["db"] == "healthTopicsSpanish"
    ad2 = _ws([])
    ad2.per_minute = 2
    ad2.search("asthma")
    ad2.search("anemia")
    with pytest.raises(adapters.AdapterRefused, match="rate_limited"):
        ad2.search("gout")
    for status, body in ((500, b"oops"), (200, b"<not xml"), (200, b'<!DOCTYPE x [<!ENTITY a "b">]><nlmSearchResult/>')):
        with pytest.raises(adapters.AdapterRefused):
            _ws([], status, body).search("asthma")

    def boom(req):
        raise httpx.ConnectError("down")

    with pytest.raises(adapters.AdapterRefused, match="upstream_unavailable"):
        health_info.MedlinePlusWebService(transport=httpx.MockTransport(boom)).search("asthma")


def test_local_medlineplus_needs_no_network(monkeypatch):
    def no_network(*a, **k):
        raise AssertionError("network used")

    monkeypatch.setattr(httpx.Client, "send", no_network)
    r = health_info.LocalMedlinePlus().search("high blood pressure")
    assert r["topics"] and r["provider"] == "medlineplus_local"
    assert health_info.LocalMedlinePlus().search("snake bite treatment")["topics"] == []


# ---------------- FHIR ----------------
def _records(simulated_rx=False):
    pid = "20000000-0000-0000-0000-000000000001"
    return fhir.ExportRecords(
        patient={"id": pid, "name": "Asha (synthetic)", "dob": datetime(1958, 3, 1).date(), "sex": "female", "language": "te", "is_synthetic": True},
        consents=[{"id": "c1", "purpose": "telemedicine_consult", "given_at": START, "expires_at": None, "withdrawn_at": None}],
        reports=[
            {
                "id": "r1",
                "report_date": START.date(),
                "lab_name": "Synthetic Lab",
                "values": [
                    {"id": "v1", "name": "HbA1c", "value": 7.9, "value_text": "7.9", "unit": "%", "ref_low": 4.0, "ref_high": 5.6, "flag": "high", "provenance": "device_ocr"},
                    {"id": "v2", "name": "Comment", "value": None, "value_text": "see doctor", "unit": "", "flag": "unknown"},
                    {"id": "v3", "name": "Smudged", "value": None, "value_text": "", "unreadable": True, "unit": "", "flag": "unknown"},
                ],
            }
        ],
        prescriptions=[
            {
                "id": "rx1",
                "status": "signed",
                "is_simulated": simulated_rx,
                "signed_at": START,
                "doctor_name": "Dr Farah",
                "items": [
                    {
                        "id": "i1",
                        "name_as_written": "paracetamol",
                        "strength": "500 mg",
                        "dose_text": "1 tablet",
                        "frequency_text": "Twice a day",
                        "duration_days": 3,
                        "instructions": None,
                    }
                ],
            },
            {"id": "rx2", "status": "draft", "is_simulated": False, "items": [{"id": "i2", "name_as_written": "x"}]},
        ],
        problems=[{"id": "pr1", "description": "Type 2 diabetes", "code": "E11", "status": "active", "onset_on": None, "resolved_on": None}],
        vitals=[{"id": "vt1", "kind": "bp_systolic", "value": 138, "measured_at": START}],
    )


@pytest.mark.parametrize("ad", [fhir.R4Json(), fhir.MockFhir()], ids=lambda a: a.name)
def test_fhir_contract(ad):
    b = ad.export(_records(), generated_at="2026-12-13T00:00:00+00:00")
    assert b["resourceType"] == "Bundle" and b["type"] == "collection" and b["entry"]
    assert sum(1 for e in b["entry"] if e["resource"]["resourceType"] == "Patient") == 1
    assert all(e["fullUrl"].startswith("urn:uuid:") for e in b["entry"])
    assert set(b["total_excluded"]) == {"draft_prescriptions", "simulated"}
    chk = ad.import_check({k: v for k, v in b.items() if k != "total_excluded"})
    assert chk["ok"] and chk["writes"] == 0 and chk["counts"]["Patient"] == 1 and chk["synthetic"] is True


def test_fhir_r4_mapping_and_round_trip():
    b = fhir.R4Json().export(_records())
    res = {(e["resource"]["resourceType"], e["resource"]["id"]): e["resource"] for e in b["entry"]}
    p = res[("Patient", "20000000-0000-0000-0000-000000000001")]
    assert p["birthDate"] == "1958-03-01" and p["gender"] == "female" and p["communication"][0]["language"]["coding"][0]["code"] == "te"
    assert p["meta"]["tag"][0]["code"] == "HTEST"
    hb = res[("Observation", "v1")]
    assert hb["valueQuantity"] == {"value": 7.9, "unit": "%"} and hb["referenceRange"][0]["high"]["value"] == 5.6 and hb["interpretation"][0]["coding"][0]["code"] == "H"
    assert res[("Observation", "v2")]["valueString"] == "see doctor" and "dataAbsentReason" in res[("Observation", "v3")]
    assert [r["reference"] for r in res[("DiagnosticReport", "r1")]["result"]] == ["Observation/v1", "Observation/v2", "Observation/v3"]
    bp = res[("Observation", "vt1")]
    assert bp["code"]["coding"][0] == {"system": "http://loinc.org", "code": "8480-6", "display": "Systolic blood pressure"} and bp["valueQuantity"]["code"] == "mm[Hg]"
    assert res[("Condition", "pr1")]["code"]["coding"][0]["code"] == "E11"
    mr = res[("MedicationRequest", "i1")]
    assert mr["status"] == "active" and mr["intent"] == "order" and mr["medicationCodeableConcept"]["text"] == "paracetamol 500 mg"
    assert mr["dosageInstruction"][0]["text"] == "1 tablet, Twice a day, for 3 days"
    assert ("MedicationRequest", "i2") not in res and b["total_excluded"] == {"draft_prescriptions": 1, "simulated": 0}
    sim = fhir.R4Json().export(_records(simulated_rx=True))
    assert not any(e["resource"]["resourceType"] == "MedicationRequest" for e in sim["entry"]) and sim["total_excluded"]["simulated"] == 1
    chk = fhir.check_bundle(b)
    assert chk["counts"] == {"Condition": 1, "Consent": 1, "DiagnosticReport": 1, "MedicationRequest": 1, "Observation": 4, "Patient": 1}


@pytest.mark.parametrize(
    "mutate,reason",
    [
        (lambda b: "not a bundle", "not_a_bundle"),
        (lambda b: {**b, "type": "history"}, "bundle_type"),
        (lambda b: {**b, "entry": b["entry"] + [{"resource": {"resourceType": "Practitioner", "id": "x"}}]}, "unsupported_resource"),
        (lambda b: {**b, "entry": b["entry"] + [b["entry"][0]]}, "duplicate_resource"),
        (lambda b: {**b, "entry": [e for e in b["entry"] if e["resource"]["resourceType"] != "Patient"]}, "exactly_one_patient"),
        (lambda b: {**b, "entry": [e for e in b["entry"] if e["resource"].get("id") != "v1"]}, "unresolved_reference"),
        (lambda b: {**b, "entry": [{"resource": {"resourceType": "Observation", "id": "o"}}] + b["entry"]}, "observation_without_value"),
        (
            lambda b: {**b, "entry": b["entry"] * 1 + [{"resource": {"resourceType": "Observation", "id": str(i), "valueString": "x"}} for i in range(fhir.MAX_ENTRIES)]},
            "too_many_entries",
        ),
    ],
)
def test_fhir_import_check_refusals(mutate, reason):
    b = fhir.R4Json().export(_records())
    with pytest.raises(adapters.AdapterRefused, match=reason):
        fhir.check_bundle(mutate(b))


# ---------------- video, maps, esign ----------------
def test_video_contract_and_self_hosted_only(monkeypatch):
    monkeypatch.setenv("SAAS_VIDEO_BASE_URL", "https://video.clinic.example.test")
    for ad in (video.make("jitsi_self_hosted", "test"), video.make("mock", "test")):
        a, b = ad.create_room("13000000-0000-0000-0000-000000000001"), ad.create_room("13000000-0000-0000-0000-000000000001")
        assert a.url.startswith("https://") and a.room != b.room and len(a.room) >= 16
        # CI #203 pattern: the room is random, so a substring check could match by chance. Instead the link is
        # exactly <base>/<room>, and the room is the fixed prefix plus a random token (no appointment id in it).
        for x in (a, b):
            assert x.url.rsplit("/", 1)[1] == x.room and "13000000-0000-0000-0000-000000000001" not in x.url
            assert re.fullmatch(r"mb-[A-Za-z0-9]{22}|mock-[0-9a-f]{16}", x.room), x.room
        with pytest.raises(adapters.AdapterRefused):
            ad.create_room("")
    assert video.make("mock", "test").create_room("x").simulated and not video.make("jitsi_self_hosted", "test").create_room("x").simulated
    for base in ("", "http://video.clinic.example.test", "https://meet.jit.si", "https://8x8.vc/x", "javascript:alert(1)"):
        monkeypatch.setenv("SAAS_VIDEO_BASE_URL", base)
        with pytest.raises(adapters.AdapterConfigError):
            video.make("jitsi_self_hosted", "test")


@pytest.mark.parametrize("ad", [maps.make("osm_link", "test"), maps.make("mock", "test")], ids=lambda a: a.name)
def test_maps_contract(ad):
    r = ad.link(17.385044, 78.486671)
    assert r["url"].startswith("https://") and "17.38504" in r["url"] and r["attribution"]
    for bad in ((91, 0), (0, 181), ("x", 0), (None, 1)):
        with pytest.raises(adapters.AdapterRefused):
            ad.link(*bad)
    if ad.name == "osm_link":
        assert r["url"].startswith("https://www.openstreetmap.org/") and "OpenStreetMap" in r["attribution"]


def test_esign_contract(monkeypatch):
    monkeypatch.setenv("SAAS_ESIGN_KEY", base64.b64encode(b"s" * 32).decode())
    doc = hashlib.sha256(b"pdf bytes").hexdigest()
    for ad in (esign.make("hmac_seal", "test"), esign.make("mock", "test")):
        ref = ad.seal(doc)
        assert ad.verify(doc, ref) and not ad.verify(hashlib.sha256(b"other").hexdigest(), ref) and not ad.verify(doc, ref[:-1] + "0")
        assert ad.legal_signature is False
        with pytest.raises(adapters.AdapterRefused):
            ad.seal("not-a-hash")
    a = esign.make("hmac_seal", "test").seal(doc)
    monkeypatch.setenv("SAAS_ESIGN_KEY", base64.b64encode(b"t" * 32).decode())
    assert not esign.make("hmac_seal", "test").verify(doc, a)  # a different key cannot forge or confirm
    for key in ("", "@@@", base64.b64encode(b"short").decode()):
        monkeypatch.setenv("SAAS_ESIGN_KEY", key)
        with pytest.raises(adapters.AdapterConfigError):
            esign.make("hmac_seal", "test")
    k = base64.b64encode(b"f" * 32).decode()
    monkeypatch.setenv("SAAS_ESIGN_KEY", k)
    monkeypatch.setenv("SAAS_FIELD_KEY", k)
    with pytest.raises(adapters.AdapterConfigError, match="differ"):
        esign.make("hmac_seal", "test")


# ---------------- AI provider chain ----------------
AI_KEYS = ("SAAS_AI_PRIMARY", "SAAS_AI_FALLBACK", "SAAS_NOTE_PROVIDER", "SAAS_NOTE_FALLBACK", "SAAS_AI_SIMULATION_ENABLED", "SAAS_AI_PHI_ALLOWED_PROVIDERS", "GEMINI_API_KEY")


@pytest.fixture
def clean_ai(monkeypatch):
    for k in AI_KEYS:
        monkeypatch.delenv(k, raising=False)
    return monkeypatch


def test_ai_chain_primary_fallback_and_simulation_last(clean_ai):
    assert ai_cfg.ai_config("test").chain == ["mock"]
    clean_ai.setenv("SAAS_AI_PRIMARY", "local")
    clean_ai.setenv("SAAS_AI_FALLBACK", "groq, simulation")
    cfg = ai_cfg.ai_config("dev")
    assert cfg.chain == ["local", "groq", "mock"] and cfg.simulation_enabled is False
    clean_ai.delenv("SAAS_AI_PRIMARY")
    clean_ai.delenv("SAAS_AI_FALLBACK")
    clean_ai.setenv("SAAS_NOTE_PROVIDER", "local")  # the M2 names still work
    clean_ai.setenv("SAAS_NOTE_FALLBACK", "none")
    assert ai_cfg.ai_config("test").chain == ["local", "mock"]


@pytest.mark.parametrize("key", ["SAAS_AI_PRIMARY", "SAAS_AI_FALLBACK", "SAAS_NOTE_PROVIDER", "SAAS_AI_PHI_ALLOWED_PROVIDERS"])
@pytest.mark.parametrize("value", ["gemini", "google-gemini", "vertex-gemini", "local,gemini-2.5-flash", "Gemini"])
def test_gemini_is_refused_in_every_ai_key(clean_ai, key, value):
    clean_ai.setenv(key, value)
    with pytest.raises(adapters.AdapterConfigError, match="Gemini"):
        ai_cfg.ai_config("dev")


def test_startup_refusals(clean_ai):
    for env in ("test", "review", "prod"):
        clean_ai.setenv("SAAS_AI_PRIMARY", "groq")
        with pytest.raises(adapters.AdapterConfigError, match="synthetic data in dev and demo"):
            ai_cfg.validate_startup(env)
    for env in ("dev", "demo"):
        assert ai_cfg.validate_startup(env).primary == "groq"
    clean_ai.delenv("SAAS_AI_PRIMARY")
    for env in ("dev", "review", "prod"):
        clean_ai.setenv("SAAS_AI_SIMULATION_ENABLED", "true")
        with pytest.raises(adapters.AdapterConfigError, match="demo and test"):
            ai_cfg.validate_startup(env)
    clean_ai.setenv("SAAS_AI_SIMULATION_ENABLED", "maybe")
    with pytest.raises(adapters.AdapterConfigError):
        ai_cfg.validate_startup("test")
    clean_ai.delenv("SAAS_AI_SIMULATION_ENABLED")
    clean_ai.setenv("SAAS_AI_PHI_ALLOWED_PROVIDERS", "local,groq")
    with pytest.raises(adapters.AdapterConfigError, match="self-hosted"):
        ai_cfg.validate_startup("dev")
    clean_ai.delenv("SAAS_AI_PHI_ALLOWED_PROVIDERS")
    clean_ai.setenv("GEMINI_API_KEY", "x")
    with pytest.raises(adapters.AdapterConfigError, match="GEMINI_API_KEY"):
        ai_cfg.validate_startup("dev")
    clean_ai.delenv("GEMINI_API_KEY")
    clean_ai.setenv("SAAS_AI_PRIMARY", "openai")
    with pytest.raises(adapters.AdapterConfigError, match="unknown"):
        ai_cfg.validate_startup("dev")


def test_draft_note_follows_the_configured_chain_and_records_the_data_class(clean_ai):
    t = clinical_ai.transcribe_mock("fever-en")
    calls = []
    good = {k: "ok" for k in clinical_ai.SOAP_KEYS}
    clean_ai.setitem(clinical_ai.NOTE_ADAPTERS, "local", (lambda _t: calls.append("local") or (_ for _ in ()).throw(TimeoutError("slow")), "l", "1", False))
    clean_ai.setitem(clinical_ai.NOTE_ADAPTERS, "groq", (lambda _t: calls.append("groq") or dict(good), "g", "9", False))
    clean_ai.setenv("SAAS_AI_PRIMARY", "local")
    clean_ai.setenv("SAAS_AI_FALLBACK", "groq")
    res = clinical_ai.draft_note(t, "demo", synthetic=True)  # synthetic in demo: Groq may run
    assert res["provider"] == "groq" and res["version"] == "9" and res["tried"] == ["local:TimeoutError"] and res["data_class"] == "synthetic"
    calls.clear()
    with pytest.raises(clinical_ai.AIUnavailable):
        clinical_ai.draft_note(t, "prod", synthetic=False)  # real data: never Groq, and no simulation in prod
    assert calls == ["local"]
    res = clinical_ai.draft_note(t, "test", synthetic=False)  # test env: labelled simulation last
    assert res["provider"] == "mock" and res["is_simulated"] and res["tried"] == ["local:TimeoutError", "groq:PrivacyGuardError"] and res["data_class"] == "phi"
    clean_ai.setenv("SAAS_AI_SIMULATION_ENABLED", "false")
    with pytest.raises(clinical_ai.AIUnavailable):
        clinical_ai.draft_note(t, "test", synthetic=False)
    clean_ai.setenv("SAAS_AI_FALLBACK", "gemini")
    with pytest.raises(clinical_ai.AIUnavailable, match="Gemini"):
        clinical_ai.draft_note(t, "test", synthetic=True)


def test_groq_is_for_synthetic_data_only():
    for personal in (True, False):
        with pytest.raises(clinical_ai.PrivacyGuardError):
            clinical_ai.privacy_guard("groq", personal=personal, synthetic=False, env="dev")
    clinical_ai.privacy_guard("groq", personal=False, synthetic=True, env="dev")


def test_create_app_refuses_a_gemini_key(clean_ai, db_url):
    from medbridge.saas.app import create_app

    clean_ai.setenv("GEMINI_API_KEY", "set-by-mistake")
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY"):
        create_app()
    clean_ai.delenv("GEMINI_API_KEY")
    clean_ai.setenv("SAAS_AI_SIMULATION_ENABLED", "true")
    clean_ai.setenv("SAAS_ENV", "dev")
    from medbridge.saas import settings

    settings.get_saas_settings.cache_clear()
    with pytest.raises(RuntimeError, match="demo and test"):
        create_app()
