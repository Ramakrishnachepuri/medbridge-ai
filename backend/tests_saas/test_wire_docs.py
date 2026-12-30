"""wire-docs: the document intelligence modules on live routes (synthetic data only, real PostgreSQL 16, real migrations).

Proves, per requirement: 1.20 the type comes from the document's own words (no category is sent); 1.13 an unusual
type gets a free label and the model path stays off; 1.14 a picture without written text is stored as not
interpreted (also when the server reads the file through the OCR slot); 4.3 every value carries the page and line it
was read from, and that line is in the text that was read; 3.3 a line the reader was unsure of keeps its value empty
and is listed as unclear; 1.19 abbreviations are explained and charts are never interpreted; 4.6 the comparison uses
only earlier stored results and invents no change; 1.11 a printed prescription is routed to the medicine read; 3.4 an
unclear name is never filled and an unchecked unclear field refuses the confirmation; 3.8 a read links to its
original document; 3.9 confirmed items reach My medicines with their reminder and the document link; 11.2 a
handwritten prescription is stored, retrievable, and refused kindly without a handwriting reader; 7.3 credits are
charged once per key, refunded when nothing could be read, never charged for an emergency, and the advanced voice
finish is charged while turns stay free; 10.8 the per-feature limits refuse past the hourly number, and an emergency
voice turn is still answered. Routes answer 404 while their flags are off. The sealed result holds no clear text.
"""

from __future__ import annotations

import json
import uuid

import pytest
from fastapi.testclient import TestClient

from medbridge.saas import analysis_history
from medbridge.saas.app import create_app
from medbridge.saas.db import DbContext

from .conftest import P, Session, T, U
from .p5c_helpers import balance, drain, ledger_sums
from .p5l_helpers import content, pdf, up

PREFIX = "Synthetic Diagnostics Centre\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\n"
REPORT = (
    PREFIX + "COMPLETE BLOOD COUNT (CBC)\nPatient Name: Test Person TP-0101    Age: 45 years    Sex: Female\nReport Date: 10/12/2026\n"
    "Haemoglobin 11.2 g/dL 12.0 - 15.5\nPlatelet Count 2.5 lakh/cumm 1.5 - 4.5\nESR 30 mm/hr 0 - 20\n"
    "[Figure: haemoglobin trend chart]\nEnd of report. SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT"
)
UNSURE = "Platelet Count 2.5 lakh/cumm 1.5 - 4.5"
EMERGENCY = (
    PREFIX + "BIOCHEMISTRY REPORT\nPatient Name: Test Person TP-0102    Age: 50 years    Sex: Male\nReport Date: 11/12/2026\nSerum Potassium 7.2 mmol/L 3.5 - 5.1\nEnd of report"
)
AUDIOGRAM = (
    "Synthetic ENT Clinic\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nPURE TONE AUDIOMETRY\nRight ear hearing threshold 25 dB at 1000 Hz. "
    "Left ear hearing threshold 30 dB at 1000 Hz. Mild loss noted on the left side by the audiologist on duty today."
)
RX = (
    "Medisetu Family Clinic\nSYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\nPrescription\n"
    "Patient Name: Test Person TP-0004    Age: 49 years    Sex: Male\nDiagnosis: Hypertension (HTN)\n"
    "1) Tab. Atorva-SYN 10mg HS AC for 3 days\n2) Tab. ~~~ 5mg OD AC for 14 days\nReview after 7 days.\n"
    "End of prescription. SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT"
)
CALM = ["I have an itchy red rash on my arm", "yes", "none of these", "for about five days", "mild", "no"]


def _env(monkeypatch, **extra):
    base = {
        "SAAS_FLAG_RECORDS_LIBRARY": "on",
        "SAAS_BLOB_ADAPTER": "postgres_sealed",
        "SAAS_SCAN_ADAPTER": "static",
        "SAAS_FLAG_DOCUMENT_ANALYSIS": "on",
        "SAAS_FLAG_MEDICINE_READS": "on",
    }
    for k, v in (base | extra).items():
        monkeypatch.setenv(k, v)


@pytest.fixture
def wd(db_url, monkeypatch):
    _env(monkeypatch)
    with TestClient(create_app()) as tc:
        yield tc


def key() -> dict:
    return {"Idempotency-Key": "wd-" + uuid.uuid4().hex[:20]}


def add(s: Session, folder: str = "medical_reports", **meta) -> str:
    r = up(s, pdf(f"Synthetic upload {uuid.uuid4().hex[:8]}"), folder=folder, **meta)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def analyse(s: Session, did: str, pages: list[str], uncertain: list[str] | None = None, headers: dict | None = None, lang: str = "en"):
    return s.post(f"/api/v2/documents/{did}/analyses", {"pages": pages, "uncertain": uncertain or [], "engine": "tesseract_device", "language": lang}, headers=headers or key())


def test_routes_answer_404_while_their_flags_are_off(db_url, monkeypatch):
    _env(monkeypatch, SAAS_FLAG_DOCUMENT_ANALYSIS="off", SAAS_FLAG_MEDICINE_READS="off")
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        did = add(s)
        assert analyse(s, did, [REPORT]).status_code == 404
        assert s.post(f"/api/v2/documents/{did}/medicine-reads", {"pages": [RX]}, headers=key()).status_code == 404
        assert s.get(f"/api/v2/documents/{did}/reads").status_code == 404
        assert s.get(f"/api/v2/analyses/{uuid.uuid4()}").status_code == 404
        assert tc.get("/api/v2/auth/options").json()["document_analysis"] is False
    _env(monkeypatch, SAAS_FLAG_RECORDS_LIBRARY="off")  # analysis on, but the library (where files are kept) off
    with TestClient(create_app()) as tc:
        assert tc.get("/api/v2/auth/options").json()["document_analysis"] is False
        assert Session(tc, "asha").post(f"/api/v2/documents/{uuid.uuid4()}/analyses", {"pages": [REPORT]}, headers=key()).status_code == 404


def test_report_values_trace_to_their_line_unclear_kept_empty_charts_abbreviations_and_comparison(wd, owner):
    s = Session(wd, "asha")
    assert wd.get("/api/v2/auth/options").json()["document_analysis"] is True
    did = add(s, doc_date="2026-12-10")
    r = analyse(s, did, [REPORT], [UNSURE])
    assert r.status_code == 201, r.text
    a = r.json()
    # 1.20: found from the words, no category was sent
    assert a["type"]["type"] == "blood_test" and a["type"]["confidence"] > 0.5 and a["type"]["written_report"] is True
    assert a["status"] == "incomplete" and a["document_id"] == did
    # 4.3: every value names its page and line, and the line is in what was read
    assert a["measurements"]
    for m in a["measurements"]:
        assert m["source_page"] == 1 and m["source_line"] and m["source_line"] in REPORT, m
    # 3.3: the unsure line keeps no value and is listed as unclear
    plt = next(m for m in a["measurements"] if m["name"] == "Platelet Count")
    assert plt["value"] is None and plt["value_text"] is None and plt["status"] == "cannot_determine"
    assert any("Platelet Count" in u for u in a["unclear"]) and UNSURE in a["uncertain_lines"]
    # 1.19: the chart is never interpreted; abbreviations explained
    assert a["figures"] == ["haemoglobin trend chart"] and "never interpreted" in a["chart_note"]
    assert any("graph is not interpreted" in u for u in a["unclear"])
    assert any(x["surface"] == "ESR" and x["meaning"]["en"] for x in a["abbreviations"])
    # 4.6: the comparison uses only the earlier stored results; no change is invented
    prev = analysis_history.previous_results(DbContext(user_id=U["asha"], tenant_id=T["platform"], roles=("patient",)), P["asha"], before="2026-12-10")
    assert a["compared_with"] == len(prev)
    for ch in a["comparison"]:
        match = [p for p in prev if p["value_text"] == ch["before"] and p["date"] == ch["before_date"]]
        assert match, ch
        assert ch["source_line"] in REPORT and ch["change"] in ("higher", "lower", "same")
    assert not any(ch["name"] == "Platelet Count" for ch in a["comparison"])
    # synthetic account: the 14 answers (drafts) are shown; the sealed row holds no clear text
    assert a["answers"]["a1_what_report"]["text"] and a["review_status"] == "draft_awaiting_clinician_review"
    owner.execute("RESET ROLE")
    blob = bytes(owner.execute("SELECT result_enc FROM mb.document_analyses WHERE id = %s", (a["id"],)).fetchone()[0])
    assert b"Haemoglobin" not in blob and b"11.2" not in blob
    # stored and read back, in Telugu too; the person confirms they checked the values
    g = s.get(f"/api/v2/analyses/{a['id']}", params={"lang": "te"})
    assert g.status_code == 200 and g.json()["measurements"] == a["measurements"] and g.json()["answers"] != a["answers"]
    assert s.post(f"/api/v2/analyses/{a['id']}/confirm").json()["confirmed_at"]
    assert [x["id"] for x in s.get(f"/api/v2/documents/{did}/reads").json()["items"]] == [a["id"]]


def test_a_real_account_sees_facts_not_the_draft_explanations_and_urgency_is_kept(wd, owner):
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb.users SET is_synthetic = false WHERE id = %s", (U["asha"],))
    s = Session(wd, "asha")
    a = analyse(s, add(s), [EMERGENCY]).json()
    assert a["answers"] is None and a["answers_note"] == "awaiting_clinician_review"
    assert a["urgency"] == "emergency" and a["measurements"][0]["value"] == 7.2


def test_pictures_are_not_interpreted_and_unusual_types_get_a_free_label(wd, owner, monkeypatch):
    s = Session(wd, "asha")
    pic = analyse(s, add(s, source_kind="raw_image"), ["IMG 0042"])
    assert pic.status_code == 201 and pic.json()["status"] == "failed" and pic.json()["failure_code"] == "not_a_written_report"
    assert pic.json()["type"]["written_report"] is False
    odd = analyse(s, add(s), [AUDIOGRAM]).json()
    assert odd["type"]["type"] == "other" and odd["type"]["label"] == "pure tone audiometry" and odd["type"]["model_for_unusual_types"] == "needs_paid_activation"
    # no device text: the OCR slot's default adapter runs on the phone
    did = add(s)
    r = s.post(f"/api/v2/documents/{did}/analyses", {"pages": []}, headers=key())
    assert r.status_code == 409 and r.json()["error"] == "read_on_device"
    # the server-side adapter (pdf_text) reads the file itself; a page with almost no words is not interpreted
    _env(monkeypatch, SAAS_OCR_ADAPTER="pdf_text")
    with TestClient(create_app()) as tc:
        s2 = Session(tc, "asha")
        r2 = s2.post(f"/api/v2/documents/{did}/analyses", {"pages": []}, headers=key())
        assert r2.status_code == 201 and r2.json()["failure_code"] == "not_a_written_report"


def test_family_and_strangers_cannot_analyse_and_retries_return_the_same_row(wd, owner):
    asha = Session(wd, "asha")
    did = add(asha)
    h = key()
    first = analyse(asha, did, [REPORT], headers=h).json()
    assert analyse(asha, did, [REPORT], headers=h).json()["id"] == first["id"]
    for who in ("meena", "stranger"):
        r = Session(wd, who).post(f"/api/v2/documents/{did}/analyses", {"pages": [REPORT]}, headers=key())
        assert r.status_code in (403, 404), (who, r.text)
    assert Session(wd, "stranger").get(f"/api/v2/analyses/{first['id']}").status_code in (403, 404)
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.document_analyses WHERE document_id = %s", (did,)).fetchone()[0] == 1


def test_prescription_routed_to_medicine_read_never_guessed_confirmed_into_medicines_with_its_document(wd, owner):
    s = Session(wd, "asha")
    did = add(s, folder="printed_prescriptions", source_kind="prescription_printed")
    line1 = "1) Tab. Atorva-SYN 10mg HS AC for 3 days"
    r = analyse(s, did, [RX], [line1])
    assert r.status_code == 201, r.text
    m = r.json()
    assert m["routed"] == "medicine_read" and m["kind"] == "prescription"  # 1.11, 1.20
    assert m["original"]["document_id"] == did and m["original"]["content"].endswith(f"/documents/{did}/content")  # 3.8
    items = m["read"]["items"]
    unclear = items[1]["fields"]["name"]
    assert unclear["status"] != "read" and unclear["value"] in (None, "")  # 3.4: never guessed
    assert all(f["status"] != "read" for f in items[0]["fields"].values())  # the device was unsure of line 1
    # an unclear field not checked: refused, nothing written
    refused = s.post(f"/api/v2/medicine-reads/{m['id']}/confirm", {"answers": [{"index": 0, "ticked": True, "name": "Atorva-SYN", "confirmed_fields": []}]})
    assert refused.status_code == 422 and refused.json()["error"] == "check_first"
    owner.execute("RESET ROLE")
    assert owner.execute("SELECT count(*) FROM mb.patient_medications WHERE document_id = %s", (did,)).fetchone()[0] == 0
    ok = s.post(
        f"/api/v2/medicine-reads/{m['id']}/confirm",
        {
            "answers": [
                {
                    "index": 0,
                    "ticked": True,
                    "name": "Atorva-SYN",
                    "strength": "10mg",
                    "times": ["21:00"],
                    "confirmed_fields": ["name", "strength", "frequency", "duration", "food"],
                }
            ]
        },
    )
    assert ok.status_code == 200 and ok.json()["count"] == 1, ok.text
    row = owner.execute("SELECT source, document_id FROM mb.patient_medications WHERE document_id = %s", (did,)).fetchone()
    assert row[0] == "photo" and str(row[1]) == did  # 3.9 with the link to its document
    # 11.2 retrieval: the read is listed with its record and opens again
    assert [x["id"] for x in s.get(f"/api/v2/documents/{did}/reads").json()["items"]] == [m["id"]]
    assert s.get(f"/api/v2/medicine-reads/{m['id']}").json()["read"]["items"][0]["source_line"] == line1


def test_handwritten_prescription_is_kept_and_refused_kindly_without_a_reader(wd, owner):
    s = Session(wd, "asha")
    did = add(s, folder="handwritten_prescriptions", source_kind="prescription_handwritten")
    r = s.post(f"/api/v2/documents/{did}/medicine-reads", {"pages": []}, headers=key())
    assert r.status_code == 409 and r.json()["error"] == "handwriting_off"
    assert content(s, did).status_code == 200  # the original stays in its folder
    # text the person's device read from a handwritten page: every line must be checked
    h = s.post(f"/api/v2/documents/{did}/medicine-reads", {"pages": [RX]}, headers=key()).json()
    assert h["read"]["handwritten"] is True and "handwriting_check_every_line" in h["read"]["warnings"]


def test_credits_charged_once_per_key_and_refunded_when_nothing_could_be_read(db_url, monkeypatch, owner):
    _env(monkeypatch, SAAS_FLAG_CREDITS="on")
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        start = balance(s)["balance"]
        did, h = add(s), key()
        a = analyse(s, did, [REPORT], headers=h)
        assert a.status_code == 201 and a.json()["credits"] == {"charged": 2, "refunded": False}, a.text
        assert analyse(s, did, [REPORT], headers=h).json()["id"] == a.json()["id"]  # retried with the same key
        assert balance(s)["balance"] == start - 2
        pic = analyse(s, add(s), ["IMG 0042"]).json()
        assert pic["credits"] == {"charged": 0, "refunded": True} and balance(s)["balance"] == start - 2  # nothing read
        rx = s.post(f"/api/v2/documents/{add(s, folder='printed_prescriptions')}/medicine-reads", {"pages": [RX]}, headers=key()).json()
        assert rx["credits"] == {"charged": 1, "refunded": False} and balance(s)["balance"] == start - 3  # prescription read
        assert ledger_sums(owner) == (0, 0)


def test_no_credits_refuses_before_reading_but_an_emergency_reading_is_free(db_url, monkeypatch, owner):
    drain(owner, "asha")
    _env(monkeypatch, SAAS_FLAG_CREDITS="on")
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        assert balance(s)["balance"] == 0
        did = add(s)
        no = analyse(s, did, [REPORT])
        assert no.status_code == 402 and no.json()["error"] == "credits_needed" and "never_blocked" in no.json()
        owner.execute("RESET ROLE")
        assert owner.execute("SELECT count(*) FROM mb.document_analyses WHERE document_id = %s", (did,)).fetchone()[0] == 0
        em = analyse(s, did, [EMERGENCY])
        assert em.status_code == 201 and em.json()["urgency"] == "emergency" and "credits" not in em.json(), em.text
        assert balance(s)["balance"] == 0 and ledger_sums(owner) == (0, 0)


def test_advanced_voice_finish_is_charged_turns_free_and_limits_hold_with_emergency_answered(db_url, monkeypatch, owner):
    _env(monkeypatch, SAAS_FLAG_CREDITS="on", SAAS_FLAG_VOICE_ASSISTANT="on", SAAS_VOICE_TURNS_PER_HOUR="10")
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        start = balance(s)["balance"]
        st, out = {}, []
        for w in CALM:
            r = s.post(f"/api/v2/patient/{P['asha']}/voice/turn", {"state": st, "language": "en", "utterance": w})
            assert r.status_code == 200, r.text
            out.append(r.json())
            st = out[-1]["state"]
        assert balance(s)["balance"] == start  # turns are free
        f = s.post(f"/api/v2/patient/{P['asha']}/voice/finish", {"state": st, "language": "en"}, headers={"Idempotency-Key": "voice-wd-0001"})
        assert f.status_code == 200 and f.json()["credits"] == {"charged": 1, "refunded": False}, f.text
        again = s.post(f"/api/v2/patient/{P['asha']}/voice/finish", {"state": st, "language": "en"}, headers={"Idempotency-Key": "voice-wd-0001"})
        assert again.json()["session_id"] == f.json()["session_id"] and balance(s)["balance"] == start - 1
        # 10.8: 6 turns + 1 finish used 7 of 10; three more, then refused, but an emergency is still answered
        for _ in range(3):
            assert s.post(f"/api/v2/patient/{P['asha']}/voice/turn", {"state": {}, "utterance": "I have a mild cough"}).status_code == 200
        over = s.post(f"/api/v2/patient/{P['asha']}/voice/turn", {"state": {}, "utterance": "I have a mild cough"})
        assert over.status_code == 429 and over.json()["error"] == "rate_limited"
        em = s.post(f"/api/v2/patient/{P['asha']}/voice/turn", {"state": {}, "utterance": "I can't breathe"})
        assert em.status_code == 200 and em.json()["status"] == "emergency"


def test_per_feature_hourly_limits_for_analysis_and_medicine_reads(db_url, monkeypatch, owner):
    _env(monkeypatch, SAAS_ANALYSIS_PER_HOUR="1", SAAS_MEDICINE_READS_PER_HOUR="1")
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        assert analyse(s, add(s), [REPORT]).status_code == 201
        r = analyse(s, add(s), [REPORT])
        assert r.status_code == 429 and r.json()["error"] == "rate_limited"
        rx = add(s, folder="printed_prescriptions")
        assert s.post(f"/api/v2/documents/{rx}/medicine-reads", {"pages": [RX]}, headers=key()).status_code == 201
        assert s.post(f"/api/v2/documents/{rx}/medicine-reads", {"pages": [RX]}, headers=key()).status_code == 429
        assert Session(tc, "ravi").get("/api/v2/patient/profiles").status_code == 200  # another person is not limited
        owner.execute("RESET ROLE")
        rows = owner.execute("SELECT action, details::text FROM mb.audit_log WHERE action IN ('analysis.limit', 'medicine_read.limit')").fetchall()
        assert {x[0] for x in rows} == {"analysis.limit", "medicine_read.limit"} and all("Haemoglobin" not in x[1] for x in rows)
        assert json.loads(rows[0][1])["reason"] == "rate_limited"
