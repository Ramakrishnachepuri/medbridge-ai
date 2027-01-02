"""WS6 document intelligence on the records-library route and the CA-1 gate (real PostgreSQL 16, real migrations,
synthetic documents only).

Proves: a spirometry, ECG or radiology text stored in the library gets its structured reading (docintel) with the
factual layer for every account; a real account gets no interpretive layer until its area is approved, and then only
that area; a printed STEMI always shows the urgent-care message, approved or not; the approvals route says per account
what may be shown; a value that does not match the reviewed files refuses start-up; medicine information on a medicine
read is withheld from a real account until MEDICINES is approved (the missing real-account check)."""

from __future__ import annotations

import uuid
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from medbridge.saas import clinical_gate
from medbridge.saas.app import create_app

from .conftest import Session, U
from .p5l_helpers import pdf, up

CORPUS = Path(__file__).resolve().parents[2] / "data" / "samples" / "docintel"
PFT = (CORPUS / "pft-us-01.txt").read_text(encoding="utf-8")
STEMI = (CORPUS / "ecg-ge-03.txt").read_text(encoding="utf-8")
CXR = (CORPUS / "rad-xr-01.txt").read_text(encoding="utf-8")
RX = (CORPUS / "rx-in-01.txt").read_text(encoding="utf-8")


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


def key() -> dict:
    return {"Idempotency-Key": "ws6-" + uuid.uuid4().hex[:20]}


def add(s: Session, folder: str = "medical_reports", **meta) -> str:
    r = up(s, pdf(f"Synthetic upload {uuid.uuid4().hex[:8]}"), folder=folder, **meta)
    assert r.status_code == 201, r.text
    return r.json()["id"]


def analyse(s: Session, pages: list[str], lang: str = "en") -> dict:
    r = s.post(f"/api/v2/documents/{add(s)}/analyses", {"pages": pages, "uncertain": [], "engine": "tesseract_device", "language": lang}, headers=key())
    assert r.status_code == 201, r.text
    return r.json()


def real(owner) -> None:
    owner.execute("RESET ROLE")
    owner.execute("UPDATE mb.users SET is_synthetic = false WHERE id = %s", (U["asha"],))


def test_synthetic_account_gets_the_structured_reading_and_the_interpretive_layer(db_url, monkeypatch):
    _env(monkeypatch)
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        a = analyse(s, [PFT])
        assert a["docintel"]["type"] == "spirometry"
        rows = {r["param"]: r for r in a["docintel"]["spirometry"]}
        assert rows["fev1"]["values"]["z"] == -2.9 and rows["fev1_fvc"]["values"]["lln"] == 70
        e = a["docintel_explain"]
        assert e["interpretive"]["outcome"]["pattern"] == "obstruction" and e["facts"]
        te = s.get(f"/api/v2/analyses/{a['id']}", params={"lang": "te"}).json()["docintel_explain"]
        assert te["interpretive"]["lines"] and te["interpretive"]["lines"] != e["interpretive"]["lines"]
        assert s.get("/api/v2/clinical/approvals").json()["areas"]["spirometry"] is True


def test_real_account_facts_and_emergency_only_until_approved(db_url, monkeypatch, owner):
    _env(monkeypatch)
    real(owner)
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        a = analyse(s, [PFT])
        e = a["docintel_explain"]
        assert a["docintel"]["type"] == "spirometry" and e["facts"]
        assert e["interpretive"] is None and e["awaitingReview"] is True
        st = analyse(s, [STEMI])["docintel_explain"]
        assert st["interpretive"] is None and st["emergency"] and "stemi" in st["emergency"]["matched"]  # never gated
        assert s.get("/api/v2/clinical/approvals").json() == {
            "areas": {k.lower(): False for k in clinical_gate.AREAS},
            "synthetic": False,
            "review_status": "draft_awaiting_clinician_review",
        }
        assert tc.get("/api/v2/auth/options").json()["clinical_approval"]["spirometry"] is False


def test_real_account_gets_only_the_approved_area(db_url, monkeypatch, owner):
    _env(monkeypatch, SAAS_CLINICAL_APPROVAL_SPIROMETRY=clinical_gate.expected_value("SPIROMETRY", "TEST-SIGNOFF-C1-PFT"))
    real(owner)
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        assert analyse(s, [PFT])["docintel_explain"]["interpretive"]["outcome"]["severity"] == "moderate"
        assert analyse(s, [CXR])["docintel_explain"]["interpretive"] is None  # RADIOLOGY not approved
        areas = s.get("/api/v2/clinical/approvals").json()["areas"]
        assert areas["spirometry"] is True and areas["radiology"] is False and areas["medicines"] is False
        assert tc.get("/api/v2/auth/options").json()["clinical_approval"]["spirometry"] is True
        owner.execute("RESET ROLE")
        n = owner.execute("SELECT count(*) FROM audit_log WHERE action = 'clinical_gate.served'").fetchone()[0]
        assert n >= 1


def test_a_stale_approval_refuses_start(db_url, monkeypatch):
    _env(monkeypatch, SAAS_CLINICAL_APPROVAL_ECG="ws6.interp.ecg.v1-draft:" + "f" * 64 + ":OLD-SIGNOFF")
    with pytest.raises(clinical_gate.ClinicalApprovalError):
        create_app()


def test_medicine_information_is_withheld_from_a_real_account_until_medicines_is_approved(db_url, monkeypatch, owner):
    _env(monkeypatch)
    real(owner)
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        did = add(s, folder="printed_prescriptions", source_kind="prescription_printed")
        m = s.post(f"/api/v2/documents/{did}/medicine-reads", {"pages": [RX]}, headers=key())
        assert m.status_code == 201, m.text
        body = m.json()
        assert body["info_note"] == "awaiting_pharmacist_review"
        assert body["read"]["items"] and all("info" not in it for it in body["read"]["items"])
        assert "interactions" not in body["read"]
    _env(monkeypatch, SAAS_CLINICAL_APPROVAL_MEDICINES=clinical_gate.expected_value("MEDICINES", "TEST-SIGNOFF-P1"))
    with TestClient(create_app()) as tc:
        s = Session(tc, "asha")
        got = s.get(f"/api/v2/medicine-reads/{body['id']}").json()
        assert "info_note" not in got
