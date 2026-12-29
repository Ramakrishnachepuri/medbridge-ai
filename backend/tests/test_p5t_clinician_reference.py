"""P5.T clinician-reference kit (11.1, 11.12, 11.11): reviewers score blind; agreement comes with Wilson 95% intervals;
a red-flag miss blocks; synthetic data is only ever a dry run; one reviewer is never enough; no code path says
"validated" (that decision is the clinical reviewer's sign-off)."""

from __future__ import annotations

import inspect

import pytest

from medbridge.p5t import clinician_reference as R

ITEMS = [
    {"doc_id": f"syn-{i:03d}", "category": "blood_urine" if i % 2 else "imaging", "answer_text": f"Synthetic answer {i}", "engine": "p5q_rules", "version": "x"} for i in range(20)
]
GOLD = {f"syn-{i:03d}": {"category": "blood_urine" if i % 2 else "imaging", "specialty": "general_medicine", "urgency": "routine", "red_flag": i == 7} for i in range(20)}


def system(miss: bool = False) -> dict:
    s = {k: dict(v) for k, v in GOLD.items()}
    s["syn-004"]["specialty"] = "cardiology"
    if miss:
        s["syn-007"]["red_flag"] = False
    return s


def ratings(key: dict, reviewers=("dr_a", "dr_b")) -> list[dict]:
    return [{"item_id": iid, "reviewer": r, "correct": 4, "specific": 4 if r == "dr_a" else 5, "complete": 4, "readable": 5} for iid in key for r in reviewers]


def test_wilson_interval_matches_known_values():
    assert R.wilson(45, 50) == pytest.approx((0.7864, 0.9565), abs=1e-3)
    assert R.wilson(0, 10)[0] == 0.0 and R.wilson(10, 10)[1] == 1.0
    assert R.wilson(0, 0) is None


def test_the_blind_kit_hides_ids_engine_and_version_and_shuffles():
    kit, key = R.blind_kit(ITEMS, seed=5)
    assert len(kit) == len(key) == 20 and sorted(key.values()) == sorted(i["doc_id"] for i in ITEMS)
    for k in kit:
        assert set(k) == {"item_id", "category", "answer_text"}
        assert "syn-" not in k["item_id"]
    assert [key[k["item_id"]] for k in kit] != [i["doc_id"] for i in ITEMS]
    assert R.blind_kit(ITEMS, seed=5)[0] == kit
    assert len({k["item_id"] for k in R.blind_kit(ITEMS)[0]}) == 20


def test_agreement_per_category_with_intervals_and_rubric():
    kit, key = R.blind_kit(ITEMS, seed=1)
    res = R.score(GOLD, system(), ratings(key), key)
    img = res["categories"]["imaging"]
    assert img["n"] == 10 and img["specialty"]["agree"] == 9 and img["specialty"]["pct"] == 90.0 and img["specialty"]["ci95"] == R.wilson(9, 10)
    assert res["categories"]["blood_urine"]["urgency"]["pct"] == 100.0
    assert res["rubric_mean"] == {"correct": 4.0, "specific": 4.5, "complete": 4.0, "readable": 5.0}
    assert res["items_with_two_reviewers"] == 20 and res["reviewer_within_one_point"]["agree"] == 20
    assert res["red_flag_misses"] == []


def test_a_red_flag_miss_blocks_even_with_perfect_reviews():
    kit, key = R.blind_kit(ITEMS, seed=1)
    res = R.score(GOLD, system(miss=True), ratings(key), key)
    assert res["red_flag_misses"] == ["syn-007"]
    assert R.status(res, "clinician_reviewed", {"dr_a": "clinician", "dr_b": "clinician"}) == "blocked: red-flag miss"


def test_synthetic_is_a_dry_run_one_clinician_is_incomplete_and_nothing_says_validated():
    kit, key = R.blind_kit(ITEMS, seed=1)
    res = R.score(GOLD, system(), ratings(key), key)
    assert R.status(res, "synthetic", {"dr_a": "clinician", "dr_b": "clinician"}).startswith("dry run")
    assert R.status(res, "clinician_reviewed", {"dr_a": "clinician", "dr_b": "pharmacist"}).startswith("incomplete")
    one = R.score(GOLD, system(), ratings(key, ("dr_a",)), key)
    assert R.status(one, "clinician_reviewed", {"dr_a": "clinician"}).startswith("incomplete")
    assert R.status(res, "clinician_reviewed", {"dr_a": "clinician", "dr_b": "clinician"}) == "agreement reported: decision by the clinical reviewer"
    assert not any("validated" in s and "not" not in s for s in R.STATUSES)
    assert 'return "validated"' not in inspect.getsource(R)


def test_bad_ratings_are_refused():
    kit, key = R.blind_kit(ITEMS, seed=1)
    bad = ratings(key)
    bad[0]["correct"] = 6
    with pytest.raises(ValueError, match="1 to 5"):
        R.score(GOLD, system(), bad, key)
    with pytest.raises(ValueError, match="unknown item"):
        R.score(GOLD, system(), [{"item_id": "nope", "reviewer": "dr_a", "correct": 3, "specific": 3, "complete": 3, "readable": 3}], key)
