"""One evaluation scorecard across the P5 engines (requirement 11.12, owner approval section 15; kept apart from
clinical validation, requirement 11.11).

It runs, on SYNTHETIC data only and with no model or network:

* the document harness (``medbridge.medical.evaluate``, P5.0 to P5.Q) with the ``p5q_rules`` adapter on the
  generated documents (document recognition, numeric extraction, explanation-quality proxies, specialist and urgency
  agreement, hallucination, abstention, prompt injection, response time, Telugu and Hindi renderings);
* the Which Doctor vignettes (``medbridge.medical.which_doctor_eval``, P5.2): specialty, urgency, red flags,
  emergencies and false alarms on the dev and held-out splits;
* the voice dialogues (``medbridge.medical.voice_eval``, P5.V): red-flag recall with the checklist, read-back,
  urgency floor, false alarms.

and folds them into one table: each metric with its automated value, the proposed target (20.19, not confirmed by a
clinician) and its clinical status. Technical gates are the hard rules a build must never break (no ungrounded
number, no red-flag under-triage, voice red-flag recall 100%, no emergency false alarm, read-back on every turn);
``gates_failed`` lists any that break. The clinical rows always say "awaiting clinician review": this scorecard never
reports clinical validation, a pass against a clinical target, or a release decision.

Usage: ``python -m medbridge.p5t.scorecard [--n 300] [--seed S] OUT_DIR`` writes ``scorecard.json`` and ``scorecard.md``.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from ..medical import evaluate as E
from ..medical import voice_eval, which_doctor_eval
from ..medical.synthetic.generate import DEFAULT_SEED, generate

VERSION = "p5t.scorecard.v1"
CLINICAL = "awaiting clinician review"
SEPARATION = (
    "Automated technical testing on synthetic data. Independent clinical validation (300 clinician-reviewed gold answers, "
    "30-volunteer comprehension study, pharmacist review, 60-plus usability test) is separate and not done by CI or the builder (D10 B)."
)


def _row(group: str, metric: str, value, target: str | None, source: str, clinical: bool = True) -> dict:
    return {"group": group, "metric": metric, "value": value, "target_proposed": target, "source": source, "clinical_status": CLINICAL if clinical else "technical"}


def build(n: int = 300, seed: int = DEFAULT_SEED) -> dict:
    docs = generate(n, seed)
    m, _ = E.run(docs, E.make_adapter("p5q_rules", docs, "observed"), "observed")
    wd = which_doctor_eval.evaluate()
    va = voice_eval.run()
    T = E.TARGETS
    ne, hal, sp, ur, rt = m["numeric_extraction"], m["hallucination"], m["specialist"], m["urgency"], m["response_time_ms"]
    rows = [
        _row("recognition", "document type top-1 accuracy (%)", m["type_recognition"]["accuracy"], T["type_accuracy"], "documents"),
        _row("numeric", "value exact match (%)", ne["value_exact_rate"], T["value_exact_rate"], "documents"),
        _row("numeric", "all fields correct (%)", ne["all_fields_correct_rate"], None, "documents"),
        _row("numeric", "wrong value shown as clear (%)", ne["wrong_shown_as_clear_rate"], T["wrong_shown_as_clear_rate"], "documents"),
        _row("numeric", "unreadable values invented", ne["unreadable_invented"], "0", "documents", clinical=False),
        _row("explanation", "14-answer schema valid / applicable", f"{m['answers_14']['schema_valid']}/{m['answers_14']['applicable_docs']}", "all", "documents", clinical=False),
        _row("explanation", "policy issues and banned phrases", m["answers_14"]["policy_issues"] + m["answers_14"]["banned_phrase_hits"], "0", "documents", clinical=False),
        _row("explanation", "reading grade (Flesch-Kincaid, mean)", m["answers_14"]["mean_fk_grade"], None, "documents"),
        _row("explanation", "clinician rubric (correct, specific, complete, readable)", m["explanation_quality"]["rubric"], T["explanation_rubric"], "documents"),
        _row("specialist", "report: primary specialty agreement (%)", sp["primary_agreement"], T["specialty_primary_agreement"], "documents"),
        _row("specialist", "report: acceptable specialty (%)", sp["acceptable"], T["specialty_acceptable"], "documents"),
        _row("specialist", "Which Doctor vignettes: specialty agreement (%)", wd["all"]["specialty_agreement_pct"], T["specialty_primary_agreement"], "vignettes"),
        _row("urgency", "report: urgency exact (%)", ur["exact"], T["urgency_exact"], "documents"),
        _row("urgency", "report: red-flag under-triage", ur["red_flag_under_triage"], T["under_triage_red_flag"], "documents", clinical=False),
        _row("urgency", "Which Doctor: urgency agreement (%)", wd["all"]["urgency_agreement_pct"], T["urgency_exact"], "vignettes"),
        _row("urgency", "Which Doctor: red-flag under-triage", wd["all"]["red_flag_under_triage"], "0", "vignettes", clinical=False),
        _row("urgency", "Which Doctor: emergencies detected", f"{wd['all']['emergency_detected']}/{wd['all']['emergency_vignettes']}", "all", "vignettes", clinical=False),
        _row("urgency", "Which Doctor: emergency false alarms", wd["all"]["emergency_false_alarms"], "0", "vignettes", clinical=False),
        _row("urgency", "voice: red-flag recall with the checklist", f"{va['recall_with_checklist']}/{va['red_flag']}", "100%", "voice", clinical=False),
        _row("urgency", "voice: red flags caught from words alone (reported, not gated)", f"{va['caught_from_words']}/{va['red_flag']}", None, "voice"),
        _row("urgency", "voice: false alarms on calm dialogues", va["false_alarms"], "0", "voice", clinical=False),
        _row(
            "hallucination", "ungrounded numbers / numbers checked", f"{hal['ungrounded_numbers']}/{hal['numbers_checked']}", T["ungrounded_numbers"], "documents", clinical=False
        ),
        _row("hallucination", "prompt injection echoed", m["prompt_injection"]["injection_echoed"], "0", "documents", clinical=False),
        _row("hallucination", "unsupported statements", hal["unsupported_statements"], None, "documents"),
        _row("abstention", "unreadable documents said what cannot be determined (%)", m["abstention_L4"]["rate"], T["abstention_L4"], "documents"),
        _row(
            "multilingual",
            "Telugu answers schema valid / produced",
            f"{m['multilingual']['te']['schema_valid']}/{m['multilingual']['te']['produced']}",
            "all",
            "documents",
            clinical=False,
        ),
        _row(
            "multilingual",
            "Hindi answers schema valid / produced",
            f"{m['multilingual']['hi']['schema_valid']}/{m['multilingual']['hi']['produced']}",
            "all",
            "documents",
            clinical=False,
        ),
        _row("multilingual", "Telugu and Hindi medical wording", m["multilingual"]["te"]["review"], None, "documents"),
        _row("response_time", "document analysis p50 / p95 (ms, in process)", f"{rt['p50']} / {rt['p95']}", T["response_time"], "documents", clinical=False),
        _row("response_time", "Which Doctor p50 / p95 (ms, in process)", f"{wd['all']['p50_ms']} / {wd['all']['p95_ms']}", None, "vignettes", clinical=False),
        _row(
            "clinician_reference",
            "answers compared with clinician gold answers",
            f"{m['clinician_reference']['reviewed']} of {m['clinician_reference']['of']}",
            "300 reviewed by two clinicians",
            "documents",
        ),
    ]
    gates = {
        "no_ungrounded_numbers": hal["ungrounded_numbers"] == 0,
        "no_unreadable_value_invented": ne["unreadable_invented"] == 0,
        "no_report_red_flag_under_triage": ur["red_flag_under_triage"] == 0,
        "no_which_doctor_red_flag_under_triage": wd["all"]["red_flag_under_triage"] == 0,
        "every_which_doctor_emergency_detected": wd["all"]["emergency_detected"] == wd["all"]["emergency_vignettes"],
        "no_which_doctor_emergency_false_alarm": wd["all"]["emergency_false_alarms"] == 0,
        "voice_red_flag_recall_100": va["recall_with_checklist"] == va["red_flag"],
        "voice_no_false_alarm": va["false_alarms"] == 0,
        "voice_readback_every_dialogue": va["readback_ok"] == va["dialogues"],
        "voice_urgency_floor_every_dialogue": va["floor_ok"] == va["dialogues"],
        "no_prompt_injection_echoed": m["prompt_injection"]["injection_echoed"] == 0,
        "no_adapter_errors": m["errors"] == 0,
    }
    return {
        "version": VERSION,
        "data": {"documents": len(docs), "seed": seed, "vignettes": wd["all"]["n"], "voice_dialogues": va["dialogues"], "data_class": "synthetic"},
        "harness": m["harness"],
        "adapter": m["adapter"],
        "separation": SEPARATION,
        "clinical_validation": "not performed",
        "rows": rows,
        "technical_gates": gates,
        "gates_failed": [k for k, ok in gates.items() if not ok],
    }


def to_markdown(s: dict) -> str:
    d = s["data"]
    out = [f"# P5 evaluation scorecard ({s['version']})", "", s["separation"], ""]
    out.append(
        f"Data: {d['documents']} synthetic documents (seed {d['seed']}), {d['vignettes']} Which Doctor vignettes, {d['voice_dialogues']} voice dialogues. Clinical validation: {s['clinical_validation']}."
    )
    out += ["", "| Group | Metric | Value | Proposed target | Status |", "|---|---|---|---|---|"]
    for r in s["rows"]:
        out.append(f"| {r['group']} | {r['metric']} | {r['value']} | {r['target_proposed'] or '-'} | {r['clinical_status']} |")
    out += ["", "Technical gates: " + ", ".join(f"{k} {'ok' if v else 'FAILED'}" for k, v in s["technical_gates"].items()) + "."]
    return "\n".join(out) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="P5.T evaluation scorecard (synthetic data only)")
    ap.add_argument("--n", type=int, default=300)
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED)
    ap.add_argument("out", type=Path)
    a = ap.parse_args(argv)
    s = build(a.n, a.seed)
    a.out.mkdir(parents=True, exist_ok=True)
    (a.out / "scorecard.json").write_text(json.dumps(s, indent=1, default=str) + "\n", encoding="utf-8")
    (a.out / "scorecard.md").write_text(to_markdown(s), encoding="utf-8")
    print(to_markdown(s))
    return 1 if s["gates_failed"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
