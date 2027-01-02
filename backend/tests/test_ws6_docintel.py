"""WS6 medical document intelligence, server port: same readings as the device engine on the synthetic corpus
(data/samples/docintel/parity.json, written by scripts/docintel/golden.ts), ground-truth accuracy, the never-gated
red-flag lines and the CA-1 gating of the interpretive layer."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from medbridge.medical.docintel import explain, read_medical_document

ROOT = Path(__file__).resolve().parents[2]
DIR = ROOT / "data" / "samples" / "docintel"
GT = json.loads((DIR / "ground_truth.json").read_text(encoding="utf-8"))["docs"]
PARITY = json.loads((DIR / "parity.json").read_text(encoding="utf-8"))["docs"]
ALL = {"SPIROMETRY": True, "ECG": True, "RADIOLOGY": True, "NARRATIVE": True}


def view(d: dict) -> dict:
    return {
        "type": d["type"],
        "fields": [[f["key"], f["value"], f["status"]] for f in d["fields"]],
        "spirometry": [
            [
                r["param"],
                r["status"],
                r.get("note"),
                dict(sorted({k: (int(v) if float(v).is_integer() else v) for k, v in r["values"].items()}.items())),
                dict(sorted((r.get("printed") or {}).items())),
            ]
            for r in d["spirometry"]
        ],
        "sections": [[s["key"], s["text"]] for s in d["sections"]],
        "items": [[i["name"], i["strength"], i["frequency"], i["duration"], i["status"]] for i in d["items"]],
        "redFlags": d["redFlags"]["matched"],
        "handwritten": d["handwritten"],
        "modality": d["modality"],
    }


def _read(name: str) -> dict:
    ocr = name.startswith("ocr/")
    doc_id = name.split("/")[-1][:-4]
    for suffix in ("-angled", "-lowq"):
        doc_id = doc_id.removesuffix(suffix)
    hand = GT.get(doc_id, {}).get("handwritten")
    return read_medical_document((DIR / name).read_text(encoding="utf-8"), source="ocr" if ocr else "pdf-text", ocr_confidence=80 if ocr else None, handwritten=hand)


@pytest.mark.parametrize("name", sorted(PARITY))
def test_server_port_matches_device_engine(name):
    assert view(_read(name)) == PARITY[name]


@pytest.mark.parametrize("doc_id", sorted(GT))
def test_ground_truth_type_and_red_flags(doc_id):
    t = GT[doc_id]
    d = _read(f"{doc_id}.txt")
    assert d["type"] == t["type"]
    assert bool(d["redFlags"]["matched"]) == t["red_flag"]


def test_interpretive_layer_gated_and_emergency_never_gated():
    d = _read("ecg-ge-03.txt")  # printed ACUTE MI / STEMI
    for lang in ("en", "te", "hi"):
        closed = explain(d, lang, {})
        assert closed["interpretive"] is None and closed["awaitingReview"] is True
        assert closed["emergency"] and "acute mi" in closed["emergency"]["matched"]
        assert closed["facts"] and all(len(f["text"]) > 10 for f in closed["facts"])
        open_ = explain(d, lang, ALL)
        assert open_["interpretive"]["outcome"]["flags"] == ["qtc_long"]
    # approval of one area does not open another
    pft = _read("pft-us-01.txt")
    assert explain(pft, "en", {"ECG": True})["interpretive"] is None
    assert explain(pft, "en", {"SPIROMETRY": True})["interpretive"]["outcome"] | {} == {
        "pattern": "obstruction",
        "severity": "moderate",
        "bdr": "positive",
        "qualityLimited": False,
        "printedDiffers": False,
        "keys": ["obstruction", "severity_moderate", "bdr_positive"],
        "urgency": "soon",
    }


def test_negated_red_flags_do_not_fire_but_pseudo_negations_do():
    neg = read_medical_document("X-RAY CHEST PA VIEW\nFINDINGS:\nNo consolidation, effusion or pneumothorax.\nIMPRESSION:\nNormal study.\n")
    assert neg["redFlags"]["matched"] == []
    pseudo = read_medical_document("X-RAY CHEST PA VIEW\nFINDINGS:\nNo change in the small left pneumothorax.\nIMPRESSION:\nStable left pneumothorax.\n")
    assert "pneumothorax" in pseudo["redFlags"]["matched"]


def test_misread_numbers_are_withheld_not_guessed():
    # a split number and a %Pred that does not agree with the printed values: both rows wait for checking
    text = "SPIROMETRY REPORT\nParameter Pred LLN M.Pre %Pred\nFVC (L) 03 .80 03.05 02.24 059 extra\nFEV1 (L) 03.10 02.45 01.38 090\nFEV1/FVC (%) 082 070 062 076\n"
    d = read_medical_document(text)
    rows = {r["param"]: r for r in d["spirometry"]}
    assert rows["fvc"]["status"] == "uncertain" and rows["fvc"]["values"] == {}
    assert rows["fev1"]["status"] == "uncertain" and rows["fev1"]["note"] == "inconsistent"
    assert rows["fev1_fvc"]["status"] == "read"
    hand = read_medical_document("Rx\nTab Amlodipine 5 mg 1-0-9\nTab Telmisartan 40 mg 0-0-1\n")
    assert [i["status"] for i in hand["items"]] == ["uncertain", "read"]


def test_unknown_document_keeps_its_text():
    d = read_medical_document("Dear colleague,\nThank you for seeing this person for physiotherapy.\nRegards\n")
    assert d["type"] == "other_medical"
    assert d["textLines"] and d["sections"]
