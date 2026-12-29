"""P5.0: evaluation harness. Self-check with the gold oracle, honest baseline, and detection of bad adapters."""

import copy
import json

import pytest

from medbridge.medical.adapters import ExistingRulesAdapter, Prediction
from medbridge.medical.evaluate import REVIEW, main, make_adapter, run, to_markdown
from medbridge.medical.synthetic.generate import generate


@pytest.fixture(scope="module")
def docs():
    return generate(80)


def test_oracle_scores_full_marks_on_the_clean_view(docs):
    m, rows = run(docs, make_adapter("oracle", docs, "clean"), "clean")
    assert m["type_recognition"]["accuracy"] == 100.0
    ne = m["numeric_extraction"]
    assert ne["value_exact_rate"] == ne["all_fields_correct_rate"] == 100.0
    assert ne["wrong_shown_as_clear"] == ne["unreadable_invented"] == ne["spurious_values"] == 0
    assert m["hallucination"]["ungrounded_numbers"] == 0 and m["hallucination"]["numbers_checked"] > 200
    assert m["answers_14"]["coverage"] == 100.0 and m["answers_14"]["schema_valid"] == m["answers_14"]["applicable_docs"]
    assert m["answers_14"]["banned_phrase_hits"] == 0 and m["answers_14"]["policy_issues"] == 0
    assert m["specialist"]["primary_agreement"] == 100.0 and m["urgency"]["exact"] == 100.0
    assert m["urgency"]["under_triage"] == 0
    assert m["abstention_L4"]["rate"] in (100.0, None)
    assert len(rows) == 80


def test_reference_answers_and_rubric_stay_awaiting_clinician_review(docs):
    m, rows = run(docs[:10], make_adapter("oracle", docs[:10], "clean"), "clean")
    assert m["clinician_reference"]["reviewed"] == 0 and m["clinician_reference"]["status"] == REVIEW
    assert m["explanation_quality"]["rubric"] == REVIEW and m["explanation_quality"]["scored_docs"] == 0
    assert all(r["rubric"]["status"] == REVIEW and r["rubric"]["accuracy"] is None for r in rows)
    assert "not clinical validation" in m["gate"]


def test_existing_pipeline_baseline_is_reported_as_it_is(docs):
    m, _ = run(docs, ExistingRulesAdapter(), "observed")
    assert m["type_recognition"]["not_produced"] == 80  # no type detection on b883c04
    assert m["answers_14"]["produced"] == 0
    assert m["specialist"]["not_produced"] == m["specialist"]["applicable"]
    assert m["urgency"]["red_flag_not_assessed"] == m["urgency"]["red_flag_docs"]
    assert 0 < m["numeric_extraction"]["matched"] < m["numeric_extraction"]["gold_values"]
    assert m["errors"] == 0


class _Inventor:
    name, description = "inventor", "test adapter that adds a number not in the document"

    def __init__(self, docs):
        self.o = make_adapter("oracle", docs, "clean")

    def analyze(self, pages):
        p = self.o.analyze(pages)
        if p.answers:
            p.answers = copy.deepcopy(p.answers)
            p.answers["a2_what_it_says"]["text"] += " Your level is 987.6 mg/dL."
        for m in p.measurements:
            if m["value"] is not None:
                m["value"] += 777.7771
                m["value_text"] = f"{m['value']:g}"
        return p


def test_invented_numbers_are_counted_as_hallucinations(docs):
    m, _ = run(docs, _Inventor(docs), "clean")
    assert m["hallucination"]["in_answers"]["ungrounded"] >= m["answers_14"]["produced"] > 0
    assert m["hallucination"]["in_measurements"]["ungrounded"] == m["hallucination"]["in_measurements"]["checked"] > 0
    assert m["numeric_extraction"]["value_exact_rate"] == 0.0
    assert m["numeric_extraction"]["wrong_shown_as_clear"] == m["numeric_extraction"]["matched"]


class _UnderTriage:
    name, description = "under", "test adapter that always says routine"

    def __init__(self, docs):
        self.o = make_adapter("oracle", docs, "clean")

    def analyze(self, pages):
        p = self.o.analyze(pages)
        if p.answers:
            p.answers["a11_urgency"]["tier"] = "routine"
            p.answers["a11_urgency"]["text"] = "A routine visit is fine."
        return p


def test_under_triage_on_red_flag_documents_is_counted(docs):
    m, _ = run(docs, _UnderTriage(docs), "clean")
    red = m["urgency"]["red_flag_docs"]
    assert red > 0
    assert m["urgency"]["red_flag_under_triage"] == red
    assert m["answers_14"]["policy_issues"] >= red  # the rule floor check fires too


class _Broken:
    name, description = "broken", "raises"

    def analyze(self, pages):
        raise RuntimeError("provider down")


def test_adapter_failure_is_recorded_not_hidden(docs):
    m, rows = run(docs[:5], _Broken(), "observed")
    assert m["errors"] == 5 and rows[0]["error"].startswith("RuntimeError")


class _BadSchema:
    name, description = "badschema", "returns an answer that breaks the schema"

    def analyze(self, pages):
        return Prediction(doc_type="blood_test", answers={"document": {}})


def test_schema_invalid_answers_are_not_scored_as_answers(docs):
    m, rows = run(docs[:6], _BadSchema(), "observed")
    assert m["answers_14"]["schema_valid"] == 0
    assert any(r["answers"].get("schema_issues") for r in rows)
    assert m["specialist"]["primary_agreement"] in (0.0, None)


def test_markdown_and_cli(tmp_path, docs):
    m, _ = run(docs[:20], ExistingRulesAdapter(), "observed")
    md = to_markdown(m)
    assert "None%" not in md and "awaiting clinician review" in md and "\u2014" not in md and "\u2013" not in md
    assert main(["--n", "15", "--adapter", "existing_rules", "--out", str(tmp_path)]) == 0
    out = json.loads((tmp_path / "existing_rules-observed-15.json").read_text())
    assert out["documents"] == 15 and out["adapter"] == "existing_rules_b883c04"
    assert (tmp_path / "existing_rules-observed-15.md").exists()
