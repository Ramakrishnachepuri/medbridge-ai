"""P5.T evaluation scorecard (11.12, 11.11): one table across the document harness, the Which Doctor vignettes and the
voice dialogues on synthetic data; every technical gate holds (no ungrounded number, no invented unreadable value, no
red-flag under-triage, every emergency detected and no false alarm, voice red-flag recall 100% with read-back and the
urgency floor on every dialogue, no echoed injection); every clinical metric says "awaiting clinician review"; nothing
claims clinical validation; a broken engine shows up as a failed gate (negative control)."""

from __future__ import annotations

import json

import pytest

from medbridge.p5t import scorecard as S

N = 120


@pytest.fixture(scope="module")
def card():
    return S.build(N)


def test_every_technical_gate_holds(card):
    assert card["gates_failed"] == []
    assert len(card["technical_gates"]) == 12 and all(card["technical_gates"].values())


def test_the_owner_metrics_are_all_present(card):
    groups = {r["group"] for r in card["rows"]}
    # recognition, numeric extraction, explanation quality, specialist, urgency, hallucination, response time (owner section 15)
    assert {"recognition", "numeric", "explanation", "specialist", "urgency", "hallucination", "response_time", "multilingual", "abstention", "clinician_reference"} <= groups
    assert card["data"] == {
        "documents": N,
        "seed": card["data"]["seed"],
        "vignettes": card["data"]["vignettes"],
        "voice_dialogues": card["data"]["voice_dialogues"],
        "data_class": "synthetic",
    }
    assert card["data"]["vignettes"] > 500 and card["data"]["voice_dialogues"] >= 50


def test_clinical_rows_await_review_and_nothing_claims_validation(card):
    assert card["clinical_validation"] == "not performed" and "separate" in card["separation"]
    clinical = [r for r in card["rows"] if r["clinical_status"] != "technical"]
    assert clinical and all(r["clinical_status"] == "awaiting clinician review" for r in clinical)
    rubric = next(r for r in card["rows"] if r["metric"].startswith("clinician rubric"))
    assert rubric["value"] == "awaiting clinician review"
    ref = next(r for r in card["rows"] if r["group"] == "clinician_reference")
    assert ref["value"] == f"0 of {N}"
    text = json.dumps(card).lower() + S.to_markdown(card).lower()
    for claim in ("clinically validated", "validation passed", '"pass"', "approved for patients"):
        assert claim not in text


def test_a_voice_miss_or_an_ungrounded_number_fails_a_gate(monkeypatch):
    real_voice, real_run = S.voice_eval.run, S.E.run

    def voice_miss():
        v = real_voice()
        return v | {"recall_with_checklist": v["red_flag"] - 1}

    def ungrounded(docs, adapter, view="observed"):
        m, rows = real_run(docs, adapter, view)
        m["hallucination"] = m["hallucination"] | {"ungrounded_numbers": 1}
        return m, rows

    monkeypatch.setattr(S.voice_eval, "run", voice_miss)
    monkeypatch.setattr(S.E, "run", ungrounded)
    card = S.build(20)
    assert set(card["gates_failed"]) == {"voice_red_flag_recall_100", "no_ungrounded_numbers"}


def test_the_cli_writes_json_and_markdown_and_exits_0_when_gates_hold(tmp_path):
    assert S.main(["--n", "30", str(tmp_path)]) == 0
    got = json.loads((tmp_path / "scorecard.json").read_text(encoding="utf-8"))
    assert got["version"] == S.VERSION and (tmp_path / "scorecard.md").read_text(encoding="utf-8").startswith("# P5 evaluation scorecard")
