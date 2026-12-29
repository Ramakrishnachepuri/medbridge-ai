"""F0 contract tests per interface, against every adapter (no database, no network, no key). The database-backed
BlobStore and rate limiter run the same contracts in test_f0_db.py."""

from __future__ import annotations

import hashlib
import io
import json
import logging
import zlib

import httpx
import pytest

from medbridge.saas import providers as reg
from medbridge.saas.providers import blob_store, drug_knowledge, email_sender, human_check, key_manager, malware, models, ocr, ops, payments, rate_limit, speech
from medbridge.saas.providers.base import NotActivated, ProviderError, RunsOnDevice
from medbridge.saas.settings import SaasSettings

from .f0_contracts import OWNER_A, OWNER_B, Cassette, assert_stub, blob_caps_contract, blob_contract, jpeg, no_network, pdf, png


def _settings(env="test"):
    return SaasSettings(database_url="postgresql://x@127.0.0.1/x", env=env, jwt_secret="dev-only-" + "x" * 40, auth_provider="local")


def stubs(slot):
    return [n for n, a in reg.SLOTS[slot].adapters.items() if a.activation == "code"]


# ---------------- KeyManager ----------------
def test_key_manager_contract_env_key_wraps_per_purpose_and_binds_the_aad():
    km = key_manager.make("env_key", "test", _settings())
    dek = b"k" * 32
    wrapped, ref = km.wrap("blob", dek, b"aad-1")
    assert ref == "env_key:blob:v1" and dek not in wrapped
    assert km.unwrap("blob", wrapped, ref, b"aad-1") == dek
    with pytest.raises(Exception):  # noqa: B017 - InvalidTag: another owner or blob cannot unwrap it
        km.unwrap("blob", wrapped, ref, b"aad-2")
    with pytest.raises(ValueError):
        km.wrap("unknown", dek, b"a")
    assert key_manager.make("env_key", "prod").name == "env_key"  # building needs no key; the key is read at first use


@pytest.mark.parametrize("name", stubs("key_manager"))
def test_key_manager_stubs_refuse(name, monkeypatch):
    no_network(monkeypatch)
    assert_stub(key_manager.make(name, "test"), [lambda k: k.wrap("blob", b"k" * 32, b"a"), lambda k: k.unwrap("blob", b"", "", b"")])


# ---------------- BlobStore ----------------
def _keys():
    return key_manager.make("env_key", "test", _settings())


def test_blob_contract_memory():
    blob_contract(blob_store.MemoryBlobStore(_keys()))
    blob_caps_contract(lambda caps: blob_store.MemoryBlobStore(_keys(), caps))


def test_blob_store_sees_ciphertext_only_and_a_tampered_or_swapped_blob_is_never_served():
    s = blob_store.MemoryBlobStore(_keys())
    data = pdf("ciphertext only, synthetic")
    ref = s.put(OWNER_A, data, "application/pdf")
    row = s.rows[ref.ref.split(":", 1)[1]]
    assert b"ciphertext only" not in row.body and data not in row.body and len(row.wrapped_key) > 32
    tampered = blob_store.Sealed(row.blob_id, row.owner, row.size, row.sha256, row.content_type, row.key_ref, row.wrapped_key, row.body[:-1] + bytes([row.body[-1] ^ 1]))
    s.rows[row.blob_id] = tampered
    with pytest.raises(Exception):  # noqa: B017 - InvalidTag
        s.get(ref.ref, OWNER_A)
    other = s.put(OWNER_B, pdf("other"), "application/pdf")
    orow = s.rows[other.ref.split(":", 1)[1]]
    s.rows[row.blob_id] = blob_store.Sealed(row.blob_id, row.owner, orow.size, orow.sha256, orow.content_type, orow.key_ref, orow.wrapped_key, orow.body)
    with pytest.raises(Exception):  # noqa: B017 - the owner and id are bound into the AEAD data
        s.get(ref.ref, OWNER_A)
    s.rows[row.blob_id] = blob_store.Sealed(row.blob_id, row.owner, row.size, hashlib.sha256(b"x").digest(), row.content_type, row.key_ref, row.wrapped_key, row.body)
    with pytest.raises(blob_store.BlobIntegrityError):
        s.get(ref.ref, OWNER_A)


def test_blob_caps_from_env_are_configurable_and_validated(monkeypatch):
    assert blob_store.Caps.from_env() == blob_store.Caps()  # D21 defaults: 5, 25, 400, alert 300 MB
    monkeypatch.setenv("SAAS_BLOB_MAX_FILE_MB", "2")
    monkeypatch.setenv("SAAS_BLOB_MAX_PERSON_MB", "10")
    monkeypatch.setenv("SAAS_BLOB_PLATFORM_CAP_MB", "100")
    monkeypatch.setenv("SAAS_BLOB_ALERT_MB", "80")
    c = blob_store.Caps.from_env()
    assert (c.max_file, c.max_person, c.platform_cap, c.alert_at) == (2 << 20, 10 << 20, 100 << 20, 80 << 20)
    monkeypatch.setenv("SAAS_BLOB_MAX_PERSON_MB", "1")  # person below file: refused
    with pytest.raises(ValueError):
        blob_store.Caps.from_env()
    monkeypatch.setenv("SAAS_BLOB_MAX_PERSON_MB", "abc")
    with pytest.raises(ValueError):
        blob_store.Caps.from_env()


def test_device_only_keeps_nothing_on_the_server():
    s = blob_store.DeviceOnlyBlobStore()
    data = jpeg()
    ref = s.put(OWNER_A, data, "image/jpeg")
    assert ref.ref.startswith("dev:") and ref.sha256 == hashlib.sha256(data).hexdigest()
    for fn in (lambda: s.get(ref.ref, OWNER_A), lambda: s.head(ref.ref, OWNER_A)):
        with pytest.raises(blob_store.BlobRefused, match="on_device"):
            fn()
    assert s.list(OWNER_A) == [] and s.usage() == 0 and s.delete(ref.ref, OWNER_A) is False


@pytest.mark.parametrize("name", stubs("document_storage"))
def test_object_storage_adapters_are_disabled_stubs_with_the_object_key_shape(name, monkeypatch):
    no_network(monkeypatch)
    s = blob_store.make(name, "test", keys=_keys())
    assert isinstance(s, blob_store.ObjectStoreBlobStore) and s.object_key(OWNER_A, "b1") == f"medbridge/{OWNER_A}/b1"
    assert_stub(s, [lambda x: x.put(OWNER_A, pdf(), "application/pdf"), lambda x: x.get("r", OWNER_A), lambda x: x.list(OWNER_A), lambda x: x.usage()])


def test_blob_migration_copies_verifies_and_keeps_the_original():
    src, dst = blob_store.MemoryBlobStore(_keys()), blob_store.MemoryBlobStore(_keys())
    dst.prefix = "mem2"
    data = png()
    ref = src.put(OWNER_A, data, "image/png")
    new = blob_store.migrate(src, dst, ref.ref, OWNER_A)
    assert new.sha256 == ref.sha256 and dst.get(new.ref, OWNER_A) == data and src.get(ref.ref, OWNER_A) == data
    with pytest.raises(blob_store.BlobRefused, match="wrong_owner"):
        blob_store.migrate(src, dst, ref.ref, OWNER_B)


# ---------------- MalwareScanner ----------------
SCANNERS = ["static", "mock"]


@pytest.mark.parametrize("name", SCANNERS)
def test_scanner_contract_clean_files_pass_and_eicar_and_wrong_types_never_do(name):
    s = malware.make(name, "test")
    for data, kind in ((pdf(), "application/pdf"), (png(), "image/png"), (jpeg(), "image/jpeg")):
        r = s.scan(data, kind)
        assert r.verdict == "clean" and r.content_type == kind and r.sanitized, (kind, r)
    assert s.scan(b"", "application/pdf").verdict == "reject"
    assert s.scan(b"<html>hi</html>", "text/html").verdict == "reject"
    assert s.scan(png(), "application/pdf").verdict == "reject"  # declared type must agree
    eicar = b"%PDF-1.4\n" + malware.EICAR + b"\n%%EOF\n"
    assert s.scan(eicar, "application/pdf").verdict == "quarantine"


def test_static_scanner_attack_corpus():
    s = malware.make("static", "test")
    q = lambda d, t="application/pdf": s.scan(d, t)  # noqa: E731
    assert q(pdf(extra_obj=b"<< /S /JavaScript /JS (app.alert(1)) >>")).reason == "pdf_javascript"
    assert q(pdf(extra_obj=b"<< /S /J#61vaScript /J#53 (x) >>")).verdict == "quarantine"  # #xx-escaped names
    assert q(pdf(extra_obj=b"<< /S /Launch /F (cmd.exe) >>")).reason == "pdf_launch"
    assert q(pdf(extra_obj=b"<< /Type /EmbeddedFile >>")).reason == "pdf_embeddedfile"
    assert q(pdf(extra_obj=b"<< /Filter /Standard /Encrypt 9 0 R >>")).reason == "pdf_encrypted"
    hidden = zlib.compress(b"<< /S /JavaScript /JS (x) >>")
    assert q(pdf(extra_obj=b"<< /Length " + str(len(hidden)).encode() + b" /Filter /FlateDecode >>\nstream\n" + hidden + b"\nendstream")).reason == "pdf_javascript"
    bomb = zlib.compress(b"\0" * (60 * 1024 * 1024), 9)
    assert q(pdf(extra_obj=b"<< /Length " + str(len(bomb)).encode() + b" /Filter /FlateDecode >>\nstream\n" + bomb + b"\nendstream")).reason == "decompression_bomb"
    assert q(pdf(pages=51)).reason == "too_many_pages"
    assert q(pdf() + b"PK\x03\x04payload.zip").verdict == "quarantine"  # polyglot / trailing data
    assert q(png() + b"PK\x03\x04trailing zip", "image/png").reason == "polyglot"
    assert q(b"\x89PNG\r\n\x1a\n" + b"\0" * 64, "image/png").verdict == "quarantine"  # unreadable image
    assert q(b"x" * (6 * 1024 * 1024), "application/pdf").reason == "too_large"
    assert s.scan(pdf(extra_obj=b"<< /JSomething 1 >>"), "application/pdf").verdict == "clean"  # whole names only


def test_static_scanner_pixel_cap_and_exif_is_removed_on_reencode():
    s = malware.StaticScanner(malware.ScanLimits(max_pixels=10_000))
    assert s.scan(png(200, 200), "image/png").reason == "image_too_large"
    from PIL import Image

    r = malware.make("static", "test").scan(jpeg(exif=True), "image/jpeg")
    assert r.verdict == "clean" and b"SyntheticCam" not in r.sanitized
    with Image.open(io.BytesIO(r.sanitized)) as im:
        assert not im.getexif()
    r = malware.make("static", "test").scan(png(exif=True), "image/png")
    assert r.verdict == "clean" and b"SyntheticCam" not in r.sanitized


@pytest.mark.parametrize("name", stubs("malware_scan"))
def test_scanner_stubs_refuse(name, monkeypatch):
    no_network(monkeypatch)
    assert_stub(malware.make(name, "test"), [lambda x: x.scan(pdf(), "application/pdf")])


# ---------------- DrugKnowledge ----------------
@pytest.mark.parametrize("name", ["openfda_rxnorm", "india_curated", "mock"])
def test_drug_knowledge_contract_source_always_named_and_no_guess(name):
    d = drug_knowledge.make(name, "test")
    for q in ("zzunknownbrand", "metformn"):  # unknown and a near miss: never a guess
        r = d.lookup(q)
        assert r.found is False and r.source and r.generic == ""
    with pytest.raises(ProviderError):
        d.lookup("<script>")
    with pytest.raises(ProviderError):
        d.lookup("")


def test_openfda_rxnorm_reads_the_cache_offline_and_names_its_source():
    r = drug_knowledge.OpenFdaRxNorm(live=False).lookup("Metformin")
    assert r.found and r.generic.startswith("metformin") and "metformin" in r.ingredients and "openFDA" in r.source
    assert r.uses and r.links.get("dailymed", "").startswith("https://dailymed.nlm.nih.gov/")


def test_india_curated_answers_only_reviewed_entries(tmp_path):
    f = tmp_path / "c.json"
    f.write_text(
        json.dumps(
            {
                "entries": [
                    {"generic": "testcillin", "brands": ["Testo 250"], "reviewed_by_clinician": True, "reviewed_by_pharmacist": True},
                    {"generic": "halfcillin", "brands": ["Half 100"], "reviewed_by_clinician": True, "reviewed_by_pharmacist": False},
                ]
            }
        )
    )
    d = drug_knowledge.IndiaCurated(f)
    assert d.lookup("testo 250").found and d.lookup("TESTCILLIN").generic == "testcillin"
    assert not d.lookup("half 100").found and not d.lookup("testo").found
    assert drug_knowledge.IndiaCurated().entries == {}  # ships empty until reviewed


@pytest.mark.parametrize("name", stubs("drug_knowledge"))
def test_drug_knowledge_stubs_refuse(name, monkeypatch):
    no_network(monkeypatch)
    assert_stub(drug_knowledge.make(name, "test"), [lambda x: x.lookup("metformin")])


# ---------------- SpeechToText / TextToSpeech (streaming) ----------------
def test_speech_contract_mock_partial_final_end_of_speech_barge_in_and_language_switch():
    s = speech.make("mock", "test")
    for lang, line in speech.RECORDED.items():
        st = s.open_stream(lang)
        events = []
        for w in line.split():
            events += st.push(w.encode())
        assert [e.kind for e in events] == ["partial"] * len(line.split()) and events[-1].text == line
        tail = st.push(b"")  # silence
        assert [e.kind for e in tail] == ["final", "end_of_speech"] and tail[0].text == line and tail[0].lang == lang
        assert st.push(b"more") == [] and st.end() == []
    st = s.open_stream("en")
    st.push(b"I")
    st.cancel()  # barge-in
    assert st.push(b"have") == [] and st.end() == []
    en, te = s.open_stream("en"), s.open_stream("te")  # language switch: a new stream
    assert en.push(b"hello")[0].lang == "en" and te.push("నమస్తే".encode())[0].lang == "te"
    with pytest.raises(ProviderError, match="unsupported_language"):
        s.open_stream("fr")
    chunks = list(s.speak("నమస్తే", "te"))
    assert chunks and all(c.startswith(b"MOCKPCM") for c in chunks)
    with pytest.raises(ProviderError):
        list(s.speak("", "en"))


def test_browser_speech_runs_on_the_device_and_receives_no_audio():
    s = speech.make("browser", "test")
    with pytest.raises(RunsOnDevice) as e:
        s.open_stream("hi")
    assert e.value.directive == {"engine": "web_speech", "lang": "hi-IN", "interim_results": True}
    with pytest.raises(RunsOnDevice) as e:
        list(s.speak("hello", "te"))
    assert e.value.directive["lang"] == "te-IN"


@pytest.mark.parametrize("name", sorted(set(stubs("speech_to_text")) | set(stubs("text_to_speech"))))
def test_speech_stubs_refuse(name, monkeypatch):
    no_network(monkeypatch)
    assert_stub(speech.make(name, "test"), [lambda x: x.open_stream("en"), lambda x: list(x.speak("hi", "en"))])


# ---------------- OcrEngine ----------------
def test_ocr_contract_pdf_text_reads_the_text_layer_and_flags_pages_without_one():
    r = ocr.make("pdf_text", "test").read([pdf("Haemoglobin 13.2 g/dL", pages=2), png()], ["en"])
    assert r.engine == "pdf_text" and len(r.pages) == 3
    assert "Haemoglobin 13.2 g/dL page 1" in r.pages[0].text and r.pages[0].lines[0].confidence == 1.0
    assert r.pages[2].needs_ocr is True and r.pages[2].text == ""
    with pytest.raises(ProviderError, match="unreadable_pdf"):
        ocr.make("pdf_text", "test").read([b"%PDF-1.4 broken"], ["en"])
    with pytest.raises(ProviderError, match="unsupported_language"):
        ocr.make("pdf_text", "test").read([pdf()], ["fr"])


def test_ocr_contract_mock_and_device():
    r = ocr.make("mock", "test").read([b"page"], ["en"])
    assert r.pages[0].text.startswith("SYNTHETIC") and r.uncertain
    with pytest.raises(RunsOnDevice) as e:
        ocr.make("tesseract_device", "test").read([b"page"], ["en", "te", "hi"])
    assert e.value.directive["langs"] == ["eng", "tel", "hin"]


@pytest.mark.parametrize("name", stubs("ocr"))
def test_ocr_stubs_refuse(name, monkeypatch):
    no_network(monkeypatch)
    assert_stub(ocr.make(name, "test"), [lambda x: x.read([pdf()], ["en"])])


# ---------------- ModelProvider ----------------
SCHEMA = {"required": ["report_type", "summary"]}


class _Reply:
    def __init__(self, text):
        self.text = text


def test_model_contract_mock_and_chat_models_hold_the_schema(monkeypatch):
    r = models.make("mock", "test").complete_json([{"role": "user", "content": "synthetic"}], SCHEMA)
    assert r.simulated and set(SCHEMA["required"]) <= set(r.output) and r.output["label"] == models.MockModel.LABEL
    ok = models.ChatModel("groq", chat=lambda m, **k: _Reply('noise {"report_type": "lab", "summary": "synthetic"} noise'))
    from medbridge import config

    monkeypatch.setattr(config.get_settings(), "openai_base_url", "https://api.groq.com/openai/v1", raising=False)
    out = ok.complete_json([{"role": "user", "content": "x"}], SCHEMA)
    assert out.output == {"report_type": "lab", "summary": "synthetic"} and out.provider == "groq"
    for bad in ("no json", '{"report_type": "lab"}', "{bad json}"):
        with pytest.raises(ProviderError):
            models.ChatModel("groq", chat=lambda m, b=bad, **k: _Reply(b)).complete_json([{"role": "user", "content": "x"}], SCHEMA)

    def boom(m, **k):
        raise httpx.ConnectError("down")

    from medbridge.saas.providers.base import ProviderTransient

    with pytest.raises(ProviderTransient):
        models.ChatModel("groq", chat=boom).complete_json([{"role": "user", "content": "x"}], SCHEMA)


@pytest.mark.parametrize("name", stubs("ai_models"))
def test_model_stubs_refuse(name, monkeypatch):
    no_network(monkeypatch)
    assert_stub(models.make(name, "test"), [lambda x: x.complete_json([{"role": "user", "content": "x"}], SCHEMA)])


# ---------------- PaymentGateway ----------------
def _webhook(gw_secret, event, pay, eid="evt_1"):
    body = json.dumps({"event": event, "payload": {"payment": {"entity": pay}}}).encode()
    return body, payments.hmac_hex(gw_secret, body), eid


def test_payment_contract_mock_order_capture_refund_signature_replay_and_mismatch():
    g = payments.make("mock", "test")
    o = g.create_order(4900, "rcpt-1", "idem-key-0001")
    assert g.create_order(4900, "rcpt-1", "idem-key-0001") == o  # same key, same order
    p, sig = g.simulate_payment(o.id)
    assert g.verify_payment(o.id, p.id, sig) and not g.verify_payment(o.id, p.id, "0" * 64)
    payments.reconcile(o, p)
    with pytest.raises(ProviderError, match="amount_mismatch"):
        payments.reconcile(o, payments.Payment(p.id, o.id, 100, "INR", "authorized"))
    with pytest.raises(ProviderError, match="refund_exceeds_payment"):
        g.refund(p.id, 4900, "idem-refund-01")  # not captured yet
    assert g.capture(p.id, 4900).status == "captured"
    r1 = g.refund(p.id, 1000, "idem-refund-01")
    assert g.refund(p.id, 1000, "idem-refund-01") == r1  # idempotent
    with pytest.raises(ProviderError, match="refund_exceeds_payment"):
        g.refund(p.id, 4000, "idem-refund-02")
    body, sig, eid = _webhook(payments.MOCK_WEBHOOK_SECRET, "payment.captured", {"id": p.id, "order_id": o.id, "amount": 4900, "currency": "INR"})
    ev = g.parse_webhook(body, sig, eid)
    assert ev.payment_id == p.id and ev.amount_paise == 4900
    with pytest.raises(ProviderError, match="replayed_event"):
        g.parse_webhook(body, sig, eid)
    with pytest.raises(ProviderError, match="bad_signature"):
        g.parse_webhook(body + b" ", sig, "evt_2")
    for bad in (0, -1, 1.5, True, 10_000_001):
        with pytest.raises(ProviderError, match="invalid_amount"):
            g.create_order(bad, "r", "idem-key-0002")
    with pytest.raises(ProviderError, match="idempotency_key_required"):
        g.create_order(100, "r", "short")


def test_razorpay_test_adapter_signatures_are_real_and_every_call_is_disabled(monkeypatch):
    no_network(monkeypatch)
    g = payments.RazorpayTestGateway(key_secret="synthetic_key_secret", webhook_secret="synthetic_webhook_secret")
    sig = payments.hmac_hex("synthetic_key_secret", b"order_X|pay_Y")
    assert g.verify_payment("order_X", "pay_Y", sig) and not g.verify_payment("order_X", "pay_Z", sig)
    body, wsig, eid = _webhook("synthetic_webhook_secret", "payment.captured", {"id": "pay_Y", "order_id": "order_X", "amount": 100, "currency": "INR"})
    assert g.parse_webhook(body, wsig, eid).amount_paise == 100
    with pytest.raises(ProviderError, match="replayed_event"):
        g.parse_webhook(body, wsig, eid)
    assert not payments.RazorpayTestGateway().verify_webhook(body, wsig)  # no secret: never valid
    assert_stub(
        g,
        [
            lambda x: x.create_order(100, "r", "idem-key-0001"),
            lambda x: x.fetch_payment("pay_Y"),
            lambda x: x.capture("pay_Y", 100),
            lambda x: x.refund("pay_Y", 100, "idem-key-0001"),
        ],
    )
    assert_stub(payments.make("stripe_test", "test"), [lambda x: x.create_order(100, "r", "idem-key-0001"), lambda x: x.verify_webhook(b"", "")])
    for live in payments.LIVE_MODES:
        with pytest.raises(ProviderError, match="live_payments_off"):
            payments.make(live, "test")


# ---------------- HumanCheck (recorded mode) ----------------
SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify"


def test_human_check_contract_turnstile_recorded_and_fails_closed():
    t = human_check.make("turnstile", "test")
    seen = {}

    def match(req):
        seen["form"] = dict(httpx.QueryParams(req.content.decode()))

    cas = Cassette([{"method": "POST", "url": SITEVERIFY, "status": 200, "json": {"success": True}, "match": match}])
    t.transport = cas.transport()
    assert t.verify("0x-synthetic-secret", "tok", "203.0.113.5") is True
    assert seen["form"] == {"secret": "0x-synthetic-secret", "response": "tok", "remoteip": "203.0.113.5"}
    for secret, token in (("", "tok"), ("s", ""), ("s", "x" * 2049)):
        assert t.verify(secret, token, "") is False
    for resp in ({"status": 200, "json": {"success": False}}, {"status": 500, "json": {}}, {"status": 200, "text": "not json"}, {"raise": httpx.ConnectError("down")}):
        t.transport = Cassette([{"method": "POST", "url": SITEVERIFY, "status": 200, **resp}]).transport()
        assert t.verify("s", "tok", "") is False
    from medbridge.saas import open_pilot

    assert open_pilot.Turnstile is human_check.TurnstileHumanCheck  # the same class the open pilot uses
    m = human_check.make("mock", "test")
    assert m.verify("s", "pass", "") and not m.verify("s", "fail", "") and not m.verify("", "pass", "")


@pytest.mark.parametrize("name", stubs("human_check"))
def test_human_check_stubs_refuse(name, monkeypatch):
    no_network(monkeypatch)
    assert_stub(human_check.make(name, "test"), [lambda x: x.verify("s", "t", "")])


# ---------------- MessageSender (recorded mode) ----------------
RESEND = "https://api.resend.com/emails"


def test_message_sender_contract_resend_recorded(caplog):
    s = email_sender.make("resend", "test")
    seen = {}

    def match(req):
        seen["auth"] = req.headers["Authorization"]
        seen["body"] = json.loads(req.content)
        assert len(req.headers["Idempotency-Key"]) == 32

    cas = Cassette([{"method": "POST", "url": RESEND, "status": 200, "json": {"id": "re_synthetic_1"}, "match": match}])
    with httpx.Client(transport=cas.transport()) as c, caplog.at_level(logging.WARNING):
        assert s.deliver(c, RESEND, "MedBridge <no-reply@example.test>", "a@example.test", "Subj", "Body 123456", None, "re_synthetic_key") == "re_synthetic_1"
    assert seen["auth"] == "Bearer re_synthetic_key" and seen["body"] == {
        "from": "MedBridge <no-reply@example.test>",
        "to": ["a@example.test"],
        "subject": "Subj",
        "text": "Body 123456",
    }
    for resp, code, detail in (
        ({"status": 429, "json": {}}, "email_busy", "resend_429"),
        ({"status": 422, "json": {}}, "email_failed", "status_422"),
        ({"raise": httpx.ReadTimeout("slow")}, "email_failed", "timeout"),
        ({"raise": httpx.ConnectError("down")}, "email_failed", "email_failed"),
    ):
        with httpx.Client(transport=Cassette([{"method": "POST", "url": RESEND, "status": 200, **resp}]).transport()) as c, caplog.at_level(logging.WARNING):
            with pytest.raises(email_sender.EmailUnavailable) as e:
                s.deliver(c, RESEND, "f", "a@example.test", "s", "t", None, "re_synthetic_key")
        assert (e.value.code, e.value.detail) == (code, detail)
    with pytest.raises(email_sender.EmailUnavailable, match="email_off"):
        s.deliver(None, RESEND, "f", "a@example.test", "s", "t", None, "")
    assert "re_synthetic_key" not in caplog.text and "a@example.test" not in caplog.text
    from medbridge.saas import mailer

    assert mailer.EmailUnavailable is email_sender.EmailUnavailable  # same class object for every caller


def test_message_sender_capture_and_stubs(monkeypatch):
    c = email_sender.make("capture", "test")
    mid = c.capture("a@example.test", "login_code", "S", "T", {"code": "123456"}, {})
    assert mid.startswith("cap_") and c.store[-1]["to"] == "a@example.test"
    for _ in range(310):
        c.capture("b@example.test", "t", "S", "T", {}, {})
    assert len(c.store) == 300
    no_network(monkeypatch)
    for name in stubs("email_otp"):
        assert_stub(email_sender.make(name, "test"), [lambda x: x.deliver()])


# ---------------- RateLimiter (memory; postgres in test_f0_db.py) ----------------
def rate_limit_contract(lim):
    b = "f0_contract:bucket"
    assert [lim.hit(b, 3, 60) for _ in range(4)] == [True, True, True, False]
    assert lim.hit("f0_contract:other", 1, 60) is True
    assert lim.take_calendar("f0_contract:budget", 2, 3) is None
    assert lim.take_calendar("f0_contract:budget", 2, 3) is None
    assert lim.take_calendar("f0_contract:budget", 2, 3) == "daily"
    with pytest.raises(ValueError):
        lim.hit("Bad Bucket!", 1, 60)


def test_rate_limit_contract_memory_and_window():
    rate_limit_contract(rate_limit.make("memory", "test"))
    now = [1000.0]
    lim = rate_limit.MemoryRateLimiter(clock=lambda: now[0])
    assert lim.hit("f0:w", 1, 60) and not lim.hit("f0:w", 1, 60)
    now[0] += 61
    assert lim.hit("f0:w", 1, 60)


def test_rate_limit_stub_refuses(monkeypatch):
    no_network(monkeypatch)
    assert_stub(rate_limit.make("redis", "test"), [lambda x: x.hit("f0:x", 1, 1), lambda x: x.take_calendar("f0:x", 1, 1)])


# ---------------- monitoring, backup, profiles ----------------
def test_error_reporter_scrubs_everything_but_class_and_safe_tags(caplog):
    secret_exc = ValueError("patient Asha, hb 9.1, re_key_abc, a@example.test")
    tags = {"route": "/api/v2/documents/{id}", "email": "a@example.test", "status": "500", "note": "hb 9.1"}
    with caplog.at_level(logging.WARNING, logger="medbridge.saas.errors"):
        out = ops.make_reporter("log", "test").capture(secret_exc, tags)
    assert out == {"error": "ValueError", "route": "/api/v2/documents/{id}", "status": "500"}
    assert "Asha" not in caplog.text and "example.test" not in caplog.text and "9.1" not in caplog.text and "ValueError" in caplog.text
    assert ops.make_reporter("noop", "test").capture(secret_exc) == {"error": "ValueError"}
    with pytest.raises(NotActivated):
        ops.make_reporter("sentry", "test").capture(secret_exc)


def test_backup_owner_local_accepts_only_encrypted_files_with_a_matching_manifest(tmp_path):
    t = ops.OwnerLocalTarget(tmp_path / "target")
    enc = tmp_path / "medbridge-2026-12-28.dump.enc"
    enc.write_bytes(b"Salted__" + bytes(range(256)) * 4)
    digest = hashlib.sha256(enc.read_bytes()).hexdigest()
    assert t.push(enc, {"sha256": digest, "tables": 92})["sha256"] == digest
    assert t.list()[0]["file"] == enc.name
    out = t.fetch(enc.name, tmp_path)
    assert out.read_bytes() == enc.read_bytes()
    plain = tmp_path / "plain.sql"
    plain.write_bytes(b"-- PostgreSQL database dump\nCREATE TABLE x();")
    with pytest.raises(ProviderError, match="not_encrypted"):
        t.push(plain, {"sha256": hashlib.sha256(plain.read_bytes()).hexdigest()})
    with pytest.raises(ProviderError, match="manifest_mismatch"):
        t.push(enc, {"sha256": "0" * 64})
    (tmp_path / "target" / enc.name).write_bytes(b"Salted__tampered")
    with pytest.raises(ProviderError, match="checksum_mismatch"):
        t.fetch(enc.name, tmp_path)
    for name in stubs("backup"):
        assert_stub(ops.make_backup(name, "test"), [lambda x: x.push(enc, {}), lambda x: x.list()])


def test_profiles_describe_and_stubs_refuse():
    for svc, key in (("database", "database"), ("hosting", "hosting"), ("identity_provider", "identity_provider")):
        for name, a in reg.SLOTS[key].adapters.items():
            p = ops.make_profile(svc, name, "test")
            if a.activation == "code":
                with pytest.raises(NotActivated):
                    p.describe()
            else:
                assert p.describe()["name"] == name and p.describe()["summary"]
