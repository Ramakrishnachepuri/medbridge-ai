"""P5.T test-pack catalogue (data/p5t/test_packs.json): every owner section 15 test category has a pack; every pack
that claims to run here names suites that exist and the CI jobs that run them; every pack left to the integration
phase on saas-int names the branch that holds its code and why; independent clinical work is a human gate, never a
suite. Every P5.T test file is listed in a pack, so nothing runs unaccounted for."""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CAT = json.loads((ROOT / "data" / "p5t" / "test_packs.json").read_text(encoding="utf-8"))
OWNER_S15 = {
    "functional",
    "integration",
    "regression",
    "security_privacy",
    "performance",
    "accessibility",
    "multilingual",
    "cross_browser_device",
    "provider_failure_fallback",
    "backup_restore",
    "credits_subscriptions_refunds",
    "messaging",
    "appointments",
    "synthetic_dataset_evaluation",
    "clinician_reference",
}


def test_every_owner_category_has_a_pack_and_ids_are_unique():
    ids = [p["id"] for p in CAT["packs"]]
    assert len(ids) == len(set(ids))
    assert OWNER_S15 <= set(CAT["categories"])
    assert {p["category"] for p in CAT["packs"]} == set(CAT["categories"])
    assert all(p["category"] in CAT["categories"] for p in CAT["packs"])


def test_packs_here_name_existing_suites_and_ci_jobs():
    for p in CAT["packs"]:
        assert p["where"] in ("this_branch", "saas_int", "human_gate"), p["id"]
        assert p["requirements"], p["id"]
        if p["where"] == "this_branch":
            assert p["suites"] and p["ci_jobs"], p["id"]
            for s in p["suites"]:
                assert (ROOT / s).exists(), f"{p['id']}: {s} does not exist"


def test_integration_phase_and_human_gate_packs_say_where_and_why_and_claim_no_suite():
    later = [p for p in CAT["packs"] if p["where"] != "this_branch"]
    assert {p["category"] for p in later} >= {"credits_subscriptions_refunds", "messaging"}
    for p in later:
        assert len(p["reason"]) > 40 and "suites" not in p, p["id"]
        if p["where"] == "saas_int":
            assert p["branch_with_code"], p["id"]
    gates = [p for p in CAT["packs"] if p["where"] == "human_gate"]
    assert gates and all("clinician" in p["reason"] for p in gates)


def test_every_p5t_test_file_is_in_a_pack():
    listed = {s for p in CAT["packs"] for s in p.get("suites", [])}
    files = [f"backend/tests/{f.name}" for f in (ROOT / "backend" / "tests").glob("test_p5t_*.py")]
    files += [f"backend/tests_saas/{f.name}" for f in (ROOT / "backend" / "tests_saas").glob("test_p5t_*.py")]
    files += [str(f.relative_to(ROOT)) for f in (ROOT / "frontend").glob("e2e-saas/saas-p5t-*.spec.ts")]
    files += [str(f.relative_to(ROOT)) for f in (ROOT / "frontend" / "src").rglob("p5t*.test.ts")]
    assert len(files) >= 9
    assert sorted(set(files) - listed) == []
