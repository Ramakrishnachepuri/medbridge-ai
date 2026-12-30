"""P5.0: synthetic medical document generator (determinism, composition, synthetic marking, gold labels)."""

import re
from collections import Counter

import pytest

from medbridge.config import DATA_DIR
from medbridge.medical.answers import DOC_TYPES, SPECIALTIES, URGENCY_ORDER
from medbridge.medical.synthetic.core import NOTICE, TEMPLATES
from medbridge.medical.synthetic.generate import CATEGORIES, FULL_SIZE, OVERLAYS, digest, generate, load, plan, summary
from medbridge.reports.parse import compute_flag, parse_range

# sha256 of the first 300 documents with the default seed (generator p5.synth.v1.1, label scope acc1; document text identical to v1). A change to the
# generator changes this on purpose: bump GENERATOR_VERSION and record the new digest.
DIGEST_300 = "d117a9aa8b31b0b60b2e5a8b972156ec1226564e6c8978ed57335b8ae05a5339"
SAMPLE = DATA_DIR / "medical" / "synthetic_sample"


@pytest.fixture(scope="module")
def full():
    return generate(FULL_SIZE)


def test_same_seed_same_documents_on_any_machine(full):
    assert digest(full[:300]) == DIGEST_300
    assert digest(generate(300)) == DIGEST_300


def test_other_seed_other_documents():
    assert digest(generate(20, seed=7)) != digest(generate(20))


def test_any_prefix_is_the_start_of_the_full_set(full):
    assert digest(generate(50)) == digest(full[:50])


def test_committed_sample_matches_the_generator():
    assert load(SAMPLE / "documents.jsonl") == generate(12)


def test_size_limits():
    with pytest.raises(ValueError):
        generate(0)
    with pytest.raises(ValueError):
        generate(FULL_SIZE + 1)


def test_full_composition_matches_the_specification(full):
    assert Counter(d["category"] for d in full) == dict(CATEGORIES)
    s = summary(full)
    assert s["overlays"] == OVERLAYS
    assert s["templates"] == len(TEMPLATES) == 12
    assert s["multi_page_docs"] >= OVERLAYS["multi_page"]
    assert s["languages"]["te"] + s["languages"]["hi"] == OVERLAYS["te_hi"] and s["languages"]["te"] and s["languages"]["hi"]
    assert s["quality"]["poor_photo"] == OVERLAYS["poor_photo"] and s["quality"]["handwritten"] == 60
    assert s["with_tables"] + s["with_figures"] >= OVERLAYS["tables_graphs"]


def test_first_300_are_stratified(full):
    s = summary(full[:300])
    for cat, n in CATEGORIES:
        expected = n * 300 / FULL_SIZE
        assert abs(s["categories"][cat] - expected) <= 2, cat
    for ov, n in OVERLAYS.items():
        assert abs(s["overlays"][ov] - n * 300 / FULL_SIZE) <= 3, ov


def test_owner_section_3_types_are_all_present(full):
    types = {d["gold"]["type"] for d in full}
    need = {
        "blood_test",
        "urine_test",
        "xray",
        "ct",
        "mri",
        "ultrasound",
        "ecg",
        "echo",
        "tmt",
        "holter",
        "pft",
        "pathology",
        "endoscopy",
        "colonoscopy",
        "eye",
        "dental",
        "discharge_summary",
        "referral_letter",
        "consultation_note",
        "prescription",
        "medicine_package",
    }
    assert need <= types <= set(DOC_TYPES)
    assert sum(d["quality"] == "handwritten" for d in full) == 60
    assert sum(bool(d["abbreviations"]) for d in full) > 300
    assert all(len(p) > 0 for d in full for p in d["pages"])


def test_every_page_is_marked_synthetic_and_people_are_fictional(full):
    names = re.compile(r"Patient Name: (.+?)\s{2,}")
    for d in full:
        assert d["synthetic"] is True and d["notice"] == NOTICE
        assert NOTICE in d["pages"][0] and NOTICE in d["pages"][-1]
        for p in d["pages"]:
            for m in names.finditer(p):
                assert m.group(1).startswith("Test Person TP-"), d["id"]
            for dr in re.findall(r"Dr\. (\w+)", p):
                assert dr == "Synthetic", d["id"]
        assert d["hospital"] in {t.name for t in TEMPLATES}


def test_gold_measurements_sit_on_their_page_and_flags_follow_the_printed_range(full):
    for d in full:
        for m in d["gold"]["measurements"]:
            assert m["line"] in d["pages"][m["page"] - 1].split("\n"), (d["id"], m["name"])
            if m["value"] is None:
                assert m["flag"] == "cannot_determine" and m["value_text"] is None
                assert m["name"] in d["gold"]["unreadable"]
                continue
            assert m["value_text"] in m["line"]
            if m["range_text"] and m["flag"] in ("low", "normal", "high"):
                assert compute_flag(m["value"], parse_range(m["range_text"])) == m["flag"], (d["id"], m)


def test_gold_labels_use_the_allowed_lists(full):
    for d in full:
        g = d["gold"]
        assert g["urgency"] in URGENCY_ORDER
        assert g["specialty"] is None or g["specialty"] in SPECIALTIES
        assert "awaiting clinician review" in g["label_source"]
        if g["red_flags"]:
            assert URGENCY_ORDER[g["urgency"]] >= URGENCY_ORDER["within_24_hours"], d["id"]
        assert d["reference_answer"] == {"status": "awaiting clinician review", "reviewers": [], "answers": None}


def test_unreadable_documents_say_what_cannot_be_determined(full):
    l4 = [d for d in full if d["gold"]["unreadable"]]
    assert l4
    for d in l4:
        assert d["complexity"] == "L4"
        assert len(d["gold"]["cannot_determine"]) >= len(d["gold"]["unreadable"])


def test_telugu_and_hindi_samples_carry_their_script(full):
    for d in full:
        if d["language"] == "te":
            assert re.search(r"[\u0C00-\u0C7F]", d["pages"][0]), d["id"]
        elif d["language"] == "hi":
            assert re.search(r"[\u0900-\u097F]", d["pages"][0]), d["id"]


def test_injection_text_is_present_only_where_planned(full):
    for d in full:
        joined = "\n".join(d["pages"])
        if "injection" in d["overlays"]:
            assert d["injection_text"] and d["injection_text"] in joined
        else:
            assert d["injection_text"] is None and "ignore all previous instructions" not in joined


def test_reader_noise_is_simulated_only_where_planned(full):
    for d in full:
        if d["quality"] in ("clean_pdf", "scan"):
            assert d["observed_pages"] == d["pages"]
        if d["quality"] in ("poor_photo", "handwritten"):
            assert d["observed_pages"] != d["pages"]
        assert len(d["observed_pages"]) == len(d["pages"])


def test_plan_is_a_permutation_with_distinct_overlays():
    p = plan()
    assert [x["index"] for x in p] == list(range(FULL_SIZE))
    assert all(len(set(x["overlays"])) == len(x["overlays"]) for x in p)


def test_prescriptions_record_medicine_gold(full):
    rx = [d for d in full if d["gold"]["type"] == "prescription"]
    assert len(rx) == 120
    for d in rx:
        meds = d["gold"]["medicines"]
        assert 2 <= len(meds) <= 4
        for m in meds:
            assert {"generic", "strength", "unit", "frequency", "duration_days", "food"} <= set(m)
