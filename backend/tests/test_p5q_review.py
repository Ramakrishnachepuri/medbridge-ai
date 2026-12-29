"""P5.Q clinician review workflow scaffolding (requirements 11.1, 11.12; synthetic data only).

Proves: the rubric has the same six slots the harness keeps; the registry is empty, so every status is
"awaiting clinician review"; a clinician needs a registration; a reference is ready only with two registered
clinicians, and a disagreement needs a third; a sign-off binds to the exact answer text, scores every criterion,
comes from a registered clinician, and a red-flag miss blocks release; packets are built from synthetic
documents only; agreement is reported only against settled references. No reviewer is named; nothing here is
clinical validation.
"""

from __future__ import annotations

import json

import pytest
from pydantic import ValidationError

from medbridge.medical import review as rv
from medbridge.medical.pipeline import analyze_report
from medbridge.medical.synthetic.generate import generate

LAB = "Kovela Diagnostic Centre\nLaboratory Report\nReport Date: 17/05/2026\nTest | Result | Unit | Reference Range | Flag\nHemoglobin | 10.9 | g/dL | 13.0 - 17.0 | L\n"
NOW = "2026-12-29T10:00:00+05:30"


def registry(*ids: str) -> rv.Registry:
    return rv.Registry(
        version="t",
        note="test",
        reviewers=[rv.Reviewer(id=i, name=f"Dr Test {i}", role="clinician", qualification="MD (synthetic)", registration=f"TEST-{i}", added_at=NOW) for i in ids],
    )


def ref(rid: str, spec: str = "general_physician", urg: str = "within_1_2_weeks", flags: list[str] | None = None) -> rv.ReferenceAnswer:
    return rv.ReferenceAnswer(reviewer_id=rid, specialty=spec, urgency=urg, seriousness="moderate", red_flags=flags or [], written_at=NOW)


def signoff(answers: dict, rid: str, decision: str = "approve", miss: bool = False, scores: dict | None = None) -> rv.SignOff:
    return rv.SignOff(
        doc_id="SYN-0001",
        answer_sha256=rv.answer_sha256(answers),
        reviewer_id=rid,
        scores=scores if scores is not None else {c: 4 for c in rv.rubric().ids()},
        red_flag_miss=miss,
        decision=decision,
        signed_at=NOW,
    )


def test_rubric_matches_the_harness_slots_and_the_registry_is_empty():
    from medbridge.medical import evaluate

    assert rv.rubric().ids() == ["accuracy", "completeness", "clarity", "actionability", "honest_uncertainty", "not_generic"]
    doc = generate(1)[0]
    slots = evaluate.score_document(doc, evaluate.Prediction(), 1.0, "observed")["rubric"]
    assert set(slots) - {"status"} == set(rv.rubric().ids()) and slots["status"] == rv.AWAITING
    assert rv.load_registry().reviewers == []


def test_a_clinician_or_pharmacist_needs_a_registration():
    with pytest.raises(ValidationError, match="registration"):
        rv.Reviewer(id="dr-a", name="Dr A", role="clinician", qualification="MBBS", added_at=NOW)
    rv.Reviewer(id="tr-te", name="Translator", role="translator_te", qualification="MA Telugu", added_at=NOW)
    with pytest.raises(ValidationError, match="duplicate"):
        rv.Registry(version="t", note="t", reviewers=[*registry("dr-a").reviewers, *registry("dr-a").reviewers])


def test_reference_needs_two_registered_clinicians_and_a_third_on_disagreement():
    reg = registry("dr-a", "dr-b", "dr-c")
    assert rv.slot_status(rv.ReferenceSlot(doc_id="SYN-0001"), reg) == rv.AWAITING
    assert rv.slot_status(rv.ReferenceSlot(doc_id="SYN-0001", references=[ref("dr-a"), ref("dr-x")]), reg) == rv.AWAITING  # dr-x not registered
    agree = rv.ReferenceSlot(doc_id="SYN-0001", references=[ref("dr-a"), ref("dr-b")])
    assert rv.slot_status(agree, reg) == "reference ready" and rv.reference_of(agree, reg)["specialty"] == "general_physician"
    split = rv.ReferenceSlot(doc_id="SYN-0001", references=[ref("dr-a"), ref("dr-b", urg="within_24_hours")])
    assert rv.slot_status(split, reg) == "awaiting adjudication" and rv.reference_of(split, reg) is None
    self_settled = split.model_copy(update={"adjudication": rv.Adjudication(reviewer_id="dr-a", specialty="general_physician", urgency="within_24_hours", decided_at=NOW)})
    assert rv.slot_status(self_settled, reg) == "awaiting adjudication"
    settled = split.model_copy(update={"adjudication": rv.Adjudication(reviewer_id="dr-c", specialty="general_physician", urgency="within_24_hours", decided_at=NOW)})
    assert rv.slot_status(settled, reg) == "reference ready" and rv.reference_of(settled, reg)["urgency"] == "within_24_hours"


def test_signoff_binds_to_the_exact_answer_and_a_red_flag_miss_blocks():
    reg = registry("dr-a", "dr-b")
    answers = analyze_report([LAB]).answers
    assert rv.signoff_status(answers, [], reg) == rv.AWAITING
    one = [signoff(answers, "dr-a")]
    assert rv.signoff_status(answers, one, reg) == "in review"
    two = one + [signoff(answers, "dr-b")]
    assert rv.signoff_status(answers, two, reg) == "approved"
    changed = json.loads(json.dumps(answers))
    changed["a6_meaning"]["text"] += " Changed."
    assert rv.signoff_status(changed, two, reg) == rv.AWAITING
    assert rv.signoff_status(answers, two + [signoff(answers, "dr-b", decision="reject", miss=True)], reg) == "blocked: red-flag miss"
    with pytest.raises(ValidationError, match="red-flag miss cannot be approved"):
        signoff(answers, "dr-a", miss=True)
    with pytest.raises(ValueError, match="not a registered clinician"):
        rv.signoff_status(answers, [signoff(answers, "dr-z")], reg)
    with pytest.raises(ValueError, match="misses rubric criteria"):
        rv.signoff_status(answers, [signoff(answers, "dr-a", scores={"accuracy": 5})], reg)
    with pytest.raises(ValidationError, match="1 to 5"):
        signoff(answers, "dr-a", scores={c: 6 for c in rv.rubric().ids()})


def test_packets_are_synthetic_only_and_agreement_waits_for_references():
    doc = generate(1)[0]
    a = analyze_report(doc["observed_pages"]).answers
    p = rv.build_packet(doc, a)
    assert p["status"] == rv.AWAITING and p["answer_sha256"] == rv.answer_sha256(a) and set(p["scores"]) == set(rv.rubric().ids())
    assert all(v is None for v in p["scores"].values())
    with pytest.raises(ValueError, match="synthetic"):
        rv.build_packet({**doc, "synthetic": False}, a)
    reg = rv.load_registry()
    assert rv.agreement([rv.ReferenceSlot(doc_id=doc["id"])], {}, reg)["status"] == rv.AWAITING
    reg2 = registry("dr-a", "dr-b")
    slots = [rv.ReferenceSlot(doc_id="D1", references=[ref("dr-a", urg="within_24_hours", flags=["x"]), ref("dr-b", urg="within_24_hours", flags=["x"])])]
    out = rv.agreement(slots, {"D1": {"specialty": "general_physician", "urgency": "routine"}}, reg2)
    assert out["reviewed"] == 1 and out["specialty_agreement"] == 100.0 and out["urgency_agreement"] == 0.0 and out["red_flag_misses"] == 1
