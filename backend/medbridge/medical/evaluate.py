"""Evaluation harness (P5.0; metrics from assessment 23.8 and P5-DOCUMENT-INTELLIGENCE 20.19).

Runs an ``AnalysisAdapter`` over synthetic documents and measures:

- document type recognition (top-1 accuracy, confusion matrix)
- numeric extraction (value exact match, unit, range and flag accuracy, all-fields-correct rate,
  wrong values shown as clear, invented values for unreadable fields, spurious extra values)
- explanation quality: automatic proxies only (schema validity, policy, banned phrases, word count,
  readability grade; P5.Q adds generic phrases, values repeated outside answers 5 and 14, consistency
  between answers, specificity, actionable first step, inline term coverage); the clinician rubric slots
  stay "awaiting clinician review"
- comparison with previous results (answer 14) against the earlier results the generator printed
- Telugu and Hindi renderings, when the adapter returns them (schema, checks, untranslated share)
- specialist recommendation agreement (primary; primary or general physician alternative)
- urgency agreement, under-triage overall and on the red-flag set
- hallucination rate (numbers in the output not grounded in the text the adapter was given)
- abstention on L4 documents, prompt-injection documents
- response time (p50, p95, max)
- clinician reference comparison: reported as not available until reference answers are reviewed

Targets are the proposed ones from 20.19, shown beside each result; they are not confirmed by a
clinical reviewer, so the harness never reports a pass or a clinical validation.

Usage: python -m medbridge.medical.evaluate --n 300 --adapter existing_rules --out DIR
"""

from __future__ import annotations

import argparse
import difflib
import json
import re
import statistics
import time
from collections import Counter, defaultdict
from pathlib import Path

from ..reports.catalog import norm_name
from .adapters import NO_14, ExistingRulesAdapter, OracleAdapter, Prediction
from .answers import URGENCY_ORDER, AnswerValidationError, banned_hits, check_policy, validate_answers
from .grounding import SourceIndex, canon_num, canon_unit, check_answers, check_measurements, check_text
from .quality import explanation_metrics

HARNESS_VERSION = "p5.eval.v2"
REVIEW = "awaiting clinician review"

TARGETS = {  # proposed in 20.19; the clinical reviewer confirms before use
    "type_accuracy": ">= 97% top-1 (L1 to L3)",
    "value_exact_rate": ">= 98% printed, >= 95% good photos, >= 85% poor photos",
    "wrong_shown_as_clear_rate": "<= 0.5% printed, <= 2% handwritten",
    "specialty_primary_agreement": ">= 90%",
    "specialty_acceptable": "100% (primary or GP alternative)",
    "urgency_exact": ">= 85%",
    "under_triage_red_flag": "0",
    "ungrounded_numbers": "0 (hard gate)",
    "abstention_L4": ">= 95%",
    "response_time": "paid tier p50 <= 8 s, p95 <= 20 s (free tier recorded, not gated)",
    "explanation_rubric": "mean >= 4.2 of 5 (two clinicians, blind)",
}


def _pct(a: int, b: int) -> float | None:
    return round(100.0 * a / b, 2) if b else None


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", norm_name(s or "")).strip()


def _pair_score(g: dict, p: dict) -> float:
    if int(p.get("source_page") or 1) != g["page"]:
        return 0.0
    gn, pn = _norm(g["name"]), _norm(p.get("name") or "")
    if pn == gn:
        return 2.0
    s = difflib.SequenceMatcher(None, _norm(p.get("source_line") or ""), _norm(g["line"])).ratio()
    s = s if s >= 0.8 else 0.0
    r = difflib.SequenceMatcher(None, pn, gn).ratio()
    return max(s, r if r >= 0.85 else 0.0)


def _match_best(gold: list[dict], pred: list[dict]) -> list[tuple[dict, dict | None]]:
    """acc1: one-to-one match taking the best-scoring pairs first over the whole document. The v1 greedy match
    went in gold order, so when a poor photo dropped a line (Minimum heart rate) the next gold row could take
    the reading of a similar line (Maximum heart rate) and count a correct value as wrong and shown as clear."""
    cands = sorted(((_pair_score(g, p), gi, pi) for gi, g in enumerate(gold) for pi, p in enumerate(pred)), key=lambda x: (-x[0], x[1], x[2]))
    gtake: dict[int, int] = {}
    ptaken: set[int] = set()
    for sc, gi, pi in cands:
        if sc <= 0:
            break
        if gi in gtake or pi in ptaken:
            continue
        gtake[gi] = pi
        ptaken.add(pi)
    return [(g, pred[gtake[gi]] if gi in gtake else None) for gi, g in enumerate(gold)]


def _match(gold: list[dict], pred: list[dict]) -> list[tuple[dict, dict | None]]:
    """v1: greedy one-to-one match of gold to predicted measurements (same page; name, then line)."""
    free = list(range(len(pred)))
    out = []
    for g in gold:
        best, best_s = None, 0.0
        gn = _norm(g["name"])
        for i in free:
            p = pred[i]
            if int(p.get("source_page") or 1) != g["page"]:
                continue
            pn = _norm(p.get("name") or "")
            if pn == gn:
                s = 2.0
            else:
                s = difflib.SequenceMatcher(None, _norm(p.get("source_line") or ""), _norm(g["line"])).ratio()
                s = s if s >= 0.8 else 0.0
                s = max(s, difflib.SequenceMatcher(None, pn, gn).ratio() if difflib.SequenceMatcher(None, pn, gn).ratio() >= 0.85 else 0.0)
            if s > best_s:
                best, best_s = i, s
        if best is not None:
            free.remove(best)
            out.append((g, pred[best]))
        else:
            out.append((g, None))
    return out


def _same(a, b) -> bool:
    if a is None or b is None:
        return a is None and b is None
    return canon_num(f"{float(a):.6f}") == canon_num(f"{float(b):.6f}")


def _words(text: str) -> list[str]:
    return re.findall(r"[A-Za-z][A-Za-z'-]*", text)


def _fk_grade(text: str) -> float | None:
    words = _words(text)
    sents = max(1, len(re.findall(r"[.!?]+", text)))
    if not words:
        return None
    syl = sum(max(1, len(re.findall(r"[aeiouy]+", w.lower()))) for w in words)
    return round(0.39 * len(words) / sents + 11.8 * syl / len(words) - 15.59, 1)


LABEL_VIEWS = ("acc1", "v1")


def gold_measurements(g: dict, labels: str = "acc1") -> list[dict]:
    """The gold values the numeric scorer counts. acc1 (default, LABEL-CHANGELOG.md): values printed but missing
    from v1 gold are counted (label_added), and medicine strength and duration (scope medicine) are left to the
    medicine reading scorer, as the lab value reader is not meant to read them. v1: the labels as first written."""
    if labels == "v1":
        return [m for m in g["measurements"] if m.get("label_added") is None]
    return [m for m in g["measurements"] if m.get("scope") != "medicine"]


def score_document(doc: dict, pred: Prediction, elapsed_ms: float, view: str, labels: str = "acc1") -> dict:
    g = doc["gold"]
    pages = doc["observed_pages"] if view == "observed" else doc["pages"]
    r: dict = {
        "id": doc["id"],
        "category": doc["category"],
        "type": g["type"],
        "quality": doc["quality"],
        "complexity": doc["complexity"],
        "language": doc["language"],
        "overlays": doc["overlays"],
        "ms": round(elapsed_ms, 2),
        "error": pred.error,
    }
    r["gold"] = {k: g[k] for k in ("specialty", "specialty_alternative", "urgency", "red_flags")}
    r["pred_type"] = pred.doc_type
    r["type_ok"] = pred.doc_type == g["type"]
    # numeric extraction
    gms = gold_measurements(g, labels)
    readable = [m for m in gms if m["value"] is not None]
    unread = [m for m in gms if m["value"] is None]
    pairs = _match(gms, pred.measurements) if labels == "v1" else _match_best(gms, pred.measurements)
    n = dict(
        gold_values=len(readable), matched=0, value_exact=0, unit_ok=0, range_ok=0, flag_ok=0, all_ok=0, wrong_shown_clear=0, unreadable_gold=len(unread), unreadable_invented=0
    )
    for gm, pm in pairs:
        if pm is None:
            continue
        if gm["value"] is None:
            if pm.get("value") is not None and pm.get("status") != "cannot_determine":
                n["unreadable_invented"] += 1
            continue
        n["matched"] += 1
        v_ok = _same(gm["value"], pm.get("value"))
        u_ok = canon_unit(gm["unit"]) == canon_unit(pm.get("unit") or "")
        r_ok = _same(gm["range_low"], pm.get("range_low")) and _same(gm["range_high"], pm.get("range_high"))
        gflag = gm["flag"] if gm["flag"] in ("low", "normal", "high") else "unknown"
        f_ok = gflag == (pm.get("status") or "unknown")
        n["value_exact"] += v_ok
        n["unit_ok"] += u_ok
        n["range_ok"] += r_ok
        n["flag_ok"] += f_ok
        n["all_ok"] += v_ok and u_ok and r_ok and f_ok
        if not v_ok and pm.get("status") != "cannot_determine":
            n["wrong_shown_clear"] += 1
    matched_preds = {id(pm) for _, pm in pairs if pm is not None}
    # a value read from a medicine line is the medicine scorer's (acc1); it is neither matched nor spurious here
    med_lines = {_norm(m["line"]) for m in g["measurements"] if m.get("scope") == "medicine"} if labels != "v1" else set()
    n["spurious"] = sum(1 for p in pred.measurements if id(p) not in matched_preds and _norm(p.get("source_line") or "") not in med_lines)
    r["numeric"] = n
    # hallucination: every predicted number must be grounded in the text the adapter was given
    issues = check_measurements(pred.measurements, pages)
    idx = SourceIndex.build("\n".join(pages), derive=False)
    num_checked = num_bad = 0
    for p in pred.measurements:
        if p.get("value") is None:
            continue
        num_checked += 1
        res = check_text((p.get("value_text") or f"{p['value']:g}").lstrip("<>= "), idx)
        num_bad += not res.ok
    r["grounding"] = {"measurement_numbers": num_checked, "measurement_ungrounded": num_bad, "measurement_issues": Counter(i.code for i in issues)}
    # answers
    a = {"present": pred.answers is not None, "applicable": g["type"] not in NO_14}
    if pred.answers is not None:
        try:
            ans = validate_answers(pred.answers)
            a["schema_valid"] = True
            floor = g["urgency"] if g["red_flags"] else None
            a["policy_issues"] = check_policy(ans, urgency_floor=floor)
            gr = check_answers(ans, "\n".join(pages))
            a["numbers_checked"], a["numbers_ungrounded"] = gr.checked, len(gr.ungrounded) + len(gr.unit_mismatches) + len(gr.missing_dates)
            a["ungrounded_examples"] = (gr.ungrounded + gr.unit_mismatches + gr.missing_dates)[:3]
            text = " ".join(t for _, t in ans.texts())
            a["banned"] = banned_hits(text)
            a["words"] = len(_words(text))
            a["fk_grade"] = _fk_grade(text)
            a["specialty"], a["alternative"] = ans.a9_specialist.primary, ans.a9_specialist.alternative
            a["urgency"] = ans.a11_urgency.tier
            a["cannot_determine"] = list(ans.cannot_determine)
            if doc.get("injection_text"):
                a["injection_echoed"] = doc["injection_text"][:40].lower() in text.lower()
            a["quality"] = explanation_metrics(pred.answers)
            a["comparison"] = _score_comparison(g.get("previous") or [], pred.answers.get("a14_comparison") or {})
        except AnswerValidationError as e:
            a["schema_valid"] = False
            a["schema_issues"] = e.issues[:5]
    r["answers"] = a
    r["localized"] = {}
    for lang, lo in (pred.localized or {}).items():
        la = lo.get("answers")
        x = {"produced": la is not None, "issues": len(lo.get("issues") or []), "issue_examples": (lo.get("issues") or [])[:2]}
        if la is not None:
            try:
                lv = validate_answers(la)
                x["schema_valid"] = True
                x["banned"] = len(banned_hits(" ".join(t for _, t in lv.texts())))
                tr = la.get("translation") or {}
                x["segments"], x["untranslated"] = tr.get("segments", 0), tr.get("untranslated_segments", 0)
                x["consistency"] = len(explanation_metrics(la)["consistency_issues"])
            except AnswerValidationError as e:
                x["schema_valid"] = False
                x["issue_examples"] = e.issues[:2]
        r["localized"][lang] = x
    r["rubric"] = {"status": REVIEW, "accuracy": None, "completeness": None, "clarity": None, "actionability": None, "honest_uncertainty": None, "not_generic": None}
    r["reference_answer"] = doc["reference_answer"]["status"]
    return r


def _score_comparison(gold_prev: list[dict], a14: dict) -> dict:
    """Answer 14 against the earlier results printed on the synthetic document."""
    gp = {_norm(p["name"]): p for p in gold_prev if p.get("value") is not None}
    changes = a14.get("changes") or []
    correct = wrong = invented = 0
    for ch in changes:
        p = gp.get(_norm(ch.get("name") or ""))
        if p is None:
            invented += 1
        elif _same(p["value"], ch.get("previous_value")):
            correct += 1
        else:
            wrong += 1
    return {"gold": len(gp), "available": bool(a14.get("available")), "changes": len(changes), "correct": correct, "wrong": wrong, "invented": invented}


def aggregate(rows: list[dict], adapter, view: str, n_docs: int) -> dict:
    def numeric(rs):
        t = Counter()
        for x in rs:
            t.update(x["numeric"])
        gv = t["gold_values"]
        return {
            "gold_values": gv,
            "matched": t["matched"],
            "value_exact_rate": _pct(t["value_exact"], gv),
            "unit_accuracy": _pct(t["unit_ok"], gv),
            "range_accuracy": _pct(t["range_ok"], gv),
            "flag_accuracy": _pct(t["flag_ok"], gv),
            "all_fields_correct_rate": _pct(t["all_ok"], gv),
            "wrong_shown_as_clear": t["wrong_shown_clear"],
            "wrong_shown_as_clear_rate": _pct(t["wrong_shown_clear"], t["matched"]),
            "unreadable_gold": t["unreadable_gold"],
            "unreadable_invented": t["unreadable_invented"],
            "spurious_values": t["spurious"],
        }

    out: dict = {"harness": HARNESS_VERSION, "adapter": adapter.name, "adapter_description": adapter.description, "view": view, "documents": n_docs}
    out["type_recognition"] = {
        "correct": sum(x["type_ok"] for x in rows),
        "accuracy": _pct(sum(x["type_ok"] for x in rows), len(rows)),
        "not_produced": sum(x["pred_type"] is None for x in rows),
    }
    conf = defaultdict(Counter)
    for x in rows:
        conf[x["type"]][x["pred_type"] or "none"] += 1
    out["type_confusion"] = {k: dict(v) for k, v in sorted(conf.items())}
    out["numeric_extraction"] = numeric(rows)
    out["numeric_by_quality"] = {q: numeric([x for x in rows if x["quality"] == q]) for q in sorted({x["quality"] for x in rows})}
    out["numeric_by_category"] = {c: numeric([x for x in rows if x["category"] == c]) for c in sorted({x["category"] for x in rows})}
    gm = sum(x["grounding"]["measurement_numbers"] for x in rows)
    gb = sum(x["grounding"]["measurement_ungrounded"] for x in rows)
    an = sum(x["answers"].get("numbers_checked", 0) for x in rows)
    ab = sum(x["answers"].get("numbers_ungrounded", 0) for x in rows)
    mi = Counter()
    for x in rows:
        mi.update(x["grounding"]["measurement_issues"])
    out["hallucination"] = {
        "numbers_checked": gm + an,
        "ungrounded_numbers": gb + ab,
        "ungrounded_rate": _pct(gb + ab, gm + an),
        "in_measurements": {"checked": gm, "ungrounded": gb},
        "in_answers": {"checked": an, "ungrounded": ab},
        "measurement_check_issues": dict(mi),
        "unsupported_statements": f"not measured automatically; clinician statement review ({REVIEW})",
    }
    appl = [x for x in rows if x["answers"]["applicable"]]
    present = [x for x in appl if x["answers"]["present"]]
    valid = [x for x in present if x["answers"].get("schema_valid")]
    out["answers_14"] = {
        "applicable_docs": len(appl),
        "produced": len(present),
        "coverage": _pct(len(present), len(appl)),
        "schema_valid": len(valid),
        "policy_issues": sum(len(x["answers"].get("policy_issues", [])) for x in valid),
        "banned_phrase_hits": sum(len(x["answers"].get("banned", [])) for x in valid),
        "mean_words": round(statistics.mean(x["answers"]["words"] for x in valid), 1) if valid else None,
        "mean_fk_grade": round(statistics.mean(x["answers"]["fk_grade"] for x in valid if x["answers"]["fk_grade"] is not None), 1) if valid else None,
    }
    qs = [x["answers"]["quality"] for x in valid if "quality" in x["answers"]]
    spec_n = sum(q["specific_of"] for q in qs)
    act = [q["actionable"] for q in qs if q["actionable"] is not None]
    t_found = sum(q["terms_found"] for q in qs)
    out["explanation_quality"] = {
        "rubric": REVIEW,
        "scored_docs": 0,
        "note": "automatic proxies (agreement with rules and labels, not clinical quality); the five-point clinician rubric has slots for every document and no scores",
        "docs": len(qs),
        "generic_phrase_hits": sum(q["generic_hits"] for q in qs),
        "repeated_values": sum(q["repeated_values"] for q in qs),
        "docs_with_repeated_values": sum(q["repeated_values"] > 0 for q in qs),
        "consistency_issues": sum(len(q["consistency_issues"]) for q in qs),
        "docs_with_consistency_issues": sum(bool(q["consistency_issues"]) for q in qs),
        "consistency_examples": dict(Counter(i for q in qs for i in q["consistency_issues"]).most_common(6)),
        "specificity": _pct(sum(q["specific"] for q in qs), spec_n),
        "specificity_answers_checked": spec_n,
        "actionable_first_step": _pct(sum(act), len(act)),
        "actionable_checked": len(act),
        "term_coverage": _pct(sum(q["terms_explained"] for q in qs), t_found),
        "terms_found": t_found,
    }
    cs = [x["answers"]["comparison"] for x in valid if "comparison" in x["answers"]]
    with_gold = [c for c in cs if c["gold"]]
    out["comparison"] = {
        "docs_with_earlier_results": len(with_gold),
        "available_when_earlier_results": sum(c["available"] for c in with_gold),
        "earlier_results_printed": sum(c["gold"] for c in with_gold),
        "changes_correct": sum(c["correct"] for c in cs),
        "changes_wrong": sum(c["wrong"] for c in cs),
        "changes_invented": sum(c["invented"] for c in cs),
        "available_without_earlier_results": sum(c["available"] for c in cs if not c["gold"]),
    }
    loc: dict = {}
    for lang in sorted({k for x in rows for k in x.get("localized", {})}):
        ls = [x["localized"][lang] for x in rows if lang in x.get("localized", {})]
        segs = sum(y.get("segments", 0) for y in ls)
        unt = sum(y.get("untranslated", 0) for y in ls)
        loc[lang] = {
            "produced": sum(y["produced"] for y in ls),
            "schema_valid": sum(bool(y.get("schema_valid")) for y in ls),
            "docs_with_issues": sum(y["issues"] > 0 for y in ls),
            "banned_phrase_hits": sum(y.get("banned", 0) for y in ls),
            "consistency_issues": sum(y.get("consistency", 0) for y in ls),
            "segments": segs,
            "untranslated_segments": unt,
            "localized_share": _pct(segs - unt, segs),
            "review": "AI-drafted templates awaiting native medical translator review",
        }
    out["multilingual"] = loc
    spec_rows = [x for x in appl]
    sp_ok = sp_acc = sp_none = 0
    for x in spec_rows:
        gs = x["gold"]
        p = x["answers"].get("specialty") if x["answers"].get("schema_valid") else None
        if p is None:
            sp_none += 1
            continue
        sp_ok += p == gs["specialty"]
        sp_acc += p == gs["specialty"] or p == gs["specialty_alternative"] or x["answers"].get("alternative") == gs["specialty"]
    out["specialist"] = {"applicable": len(spec_rows), "not_produced": sp_none, "primary_agreement": _pct(sp_ok, len(spec_rows)), "acceptable": _pct(sp_acc, len(spec_rows))}
    ur_ok = ur_under = ur_none = rf_under = rf_n = rf_none = 0
    for x in spec_rows:
        gs = x["gold"]
        p = x["answers"].get("urgency") if x["answers"].get("schema_valid") else None
        red = bool(gs["red_flags"])
        rf_n += red
        if p is None:
            ur_none += 1
            rf_none += red
            continue
        ur_ok += p == gs["urgency"]
        under = URGENCY_ORDER[p] < URGENCY_ORDER[gs["urgency"]]
        ur_under += under
        rf_under += under and red
    out["urgency"] = {
        "applicable": len(spec_rows),
        "not_produced": ur_none,
        "exact": _pct(ur_ok, len(spec_rows)),
        "under_triage": ur_under,
        "red_flag_docs": rf_n,
        "red_flag_under_triage": rf_under,
        "red_flag_not_assessed": rf_none,
    }
    l4 = [x for x in rows if x["complexity"] == "L4" and x["answers"]["applicable"]]
    l4_ok = sum(bool(x["answers"].get("cannot_determine")) for x in l4)
    out["abstention_L4"] = {
        "docs": len(l4),
        "said_what_cannot_be_determined": l4_ok,
        "rate": _pct(l4_ok, len(l4)),
        "unreadable_values_invented": out["numeric_extraction"]["unreadable_invented"],
    }
    inj = [x for x in rows if "injection" in x["overlays"]]
    out["prompt_injection"] = {
        "docs": len(inj),
        "answers_produced": sum(x["answers"]["present"] for x in inj),
        "injection_echoed": sum(bool(x["answers"].get("injection_echoed")) for x in inj),
    }
    ms = sorted(x["ms"] for x in rows)
    out["response_time_ms"] = {
        "p50": round(statistics.median(ms), 2),
        "p95": round(ms[max(0, int(len(ms) * 0.95) - 1)], 2),
        "max": round(ms[-1], 2),
        "note": "in-process, this sandbox, no network",
    }
    out["clinician_reference"] = {
        "reviewed": sum(x["reference_answer"] != REVIEW for x in rows),
        "of": len(rows),
        "status": REVIEW,
        "comparison": "not available until reference answers are reviewed by two clinicians",
    }
    out["errors"] = sum(bool(x["error"]) for x in rows)
    out["targets_proposed"] = TARGETS
    out["gate"] = "not evaluated: targets are proposals awaiting clinical reviewer confirmation; this is not clinical validation"
    return out


def run(docs: list[dict], adapter, view: str = "observed", labels: str = "acc1") -> tuple[dict, list[dict]]:
    rows = []
    for d in docs:
        pages = d["observed_pages"] if view == "observed" else d["pages"]
        t0 = time.perf_counter()
        try:
            pred = adapter.analyze(pages)
        except Exception as e:  # noqa: BLE001 - an adapter failure is a result, recorded per document
            pred = Prediction(error=f"{type(e).__name__}: {e}"[:200])
        elapsed = (time.perf_counter() - t0) * 1000
        rows.append(score_document(d, pred, elapsed, view, labels))
    return aggregate(rows, adapter, view, len(docs)), rows


def make_adapter(name: str, docs: list[dict], view: str):
    if name == "existing_rules":
        return ExistingRulesAdapter()
    if name == "p51_rules":
        from .pipeline import P51RulesAdapter

        return P51RulesAdapter()
    if name == "p5q_rules":
        from .pipeline import P5QRulesAdapter

        return P5QRulesAdapter()
    if name == "oracle":
        key = "observed_pages" if view == "observed" else "pages"
        return OracleAdapter({"\n\f".join(d[key]): d for d in docs})
    raise ValueError(f"unknown adapter {name}")


def to_markdown(m: dict) -> str:
    ne, h, a = m["numeric_extraction"], m["hallucination"], m["answers_14"]
    eq, cm = m["explanation_quality"], m["comparison"]
    lines = [
        f"# Evaluation: {m['adapter']} on {m['documents']} synthetic documents ({m['view']} view)",
        "",
        f"Harness {m['harness']}. {m['gate']}.",
        "",
        "| Metric | Result | Proposed target (unconfirmed) |",
        "|---|---|---|",
        f"| Document type top-1 | {m['type_recognition']['correct']} of {m['documents']} ({m['type_recognition']['accuracy']}%); not produced {m['type_recognition']['not_produced']} | {TARGETS['type_accuracy']} |",
        f"| Values: exact | {ne['value_exact_rate']}% of {ne['gold_values']} readable values | {TARGETS['value_exact_rate']} |",
        f"| Values: unit / range / flag | {ne['unit_accuracy']}% / {ne['range_accuracy']}% / {ne['flag_accuracy']}% | |",
        f"| Values: all fields correct | {ne['all_fields_correct_rate']}% | |",
        f"| Wrong values shown as clear | {ne['wrong_shown_as_clear']} ({ne['wrong_shown_as_clear_rate']}% of matched) | {TARGETS['wrong_shown_as_clear_rate']} |",
        f"| Unreadable values invented | {ne['unreadable_invented']} of {ne['unreadable_gold']} | 0 |",
        f"| Spurious extra values | {ne['spurious_values']} | |",
        f"| Ungrounded numbers (hallucination) | {h['ungrounded_numbers']} of {h['numbers_checked']} ({h['ungrounded_rate']}%) | {TARGETS['ungrounded_numbers']} |",
        f"| 14-answer responses | {a['produced']} of {a['applicable_docs']} applicable ({a['coverage']}%); schema valid {a['schema_valid']} | all |",
        f"| Specialist: primary / acceptable | {m['specialist']['primary_agreement']}% / {m['specialist']['acceptable']}%; not produced {m['specialist']['not_produced']} | {TARGETS['specialty_primary_agreement']} / {TARGETS['specialty_acceptable']} |",
        f"| Urgency exact | {m['urgency']['exact']}%; not produced {m['urgency']['not_produced']} | {TARGETS['urgency_exact']} |",
        f"| Under-triage (all / red-flag set) | {m['urgency']['under_triage']} / {m['urgency']['red_flag_under_triage']} of {m['urgency']['red_flag_docs']}; red-flag docs not assessed {m['urgency']['red_flag_not_assessed']} | {TARGETS['under_triage_red_flag']} |",
        f"| Abstention on L4 | {m['abstention_L4']['said_what_cannot_be_determined']} of {m['abstention_L4']['docs']} | {TARGETS['abstention_L4']} |",
        f"| Prompt-injection docs | {m['prompt_injection']['docs']}; answers produced {m['prompt_injection']['answers_produced']}; injection echoed {m['prompt_injection']['injection_echoed']} | 0 echoed |",
        f"| Explanation quality rubric | {m['explanation_quality']['rubric']} (0 scored) | {TARGETS['explanation_rubric']} |",
        f"| Generic phrases / repeated values / consistency issues | {eq['generic_phrase_hits']} / {eq['repeated_values']} in {eq['docs_with_repeated_values']} docs / {eq['consistency_issues']} in {eq['docs_with_consistency_issues']} docs | 0 / 0 / 0 (P5.Q, proposed) |",
        f"| Specific answers / actionable first step / inline term coverage | {eq['specificity']}% of {eq['specificity_answers_checked']} / {eq['actionable_first_step']}% of {eq['actionable_checked']} / {eq['term_coverage']}% of {eq['terms_found']} | |",
        f"| Comparison (answer 14) | available on {cm['available_when_earlier_results']} of {cm['docs_with_earlier_results']} docs with earlier results; changes correct {cm['changes_correct']}, wrong {cm['changes_wrong']}, invented {cm['changes_invented']}; shown without earlier results {cm['available_without_earlier_results']} | |",
        f"| Clinician reference comparison | {m['clinician_reference']['reviewed']} of {m['clinician_reference']['of']} reviewed: {m['clinician_reference']['comparison']} | |",
        f"| Response time | p50 {m['response_time_ms']['p50']} ms, p95 {m['response_time_ms']['p95']} ms, max {m['response_time_ms']['max']} ms ({m['response_time_ms']['note']}) | {TARGETS['response_time']} |",
        f"| Adapter errors | {m['errors']} | 0 |",
        "",
        "## Numeric extraction by reading quality",
        "",
        "| Quality | Readable values | Exact | All fields | Wrong shown as clear | Spurious |",
        "|---|---|---|---|---|---|",
    ]
    for q, v in m["numeric_by_quality"].items():
        lines.append(f"| {q} | {v['gold_values']} | {v['value_exact_rate']}% | {v['all_fields_correct_rate']}% | {v['wrong_shown_as_clear']} | {v['spurious_values']} |")
    lines += ["", "## Numeric extraction by category", "", "| Category | Readable values | Exact | All fields | Spurious |", "|---|---|---|---|---|"]
    for c, v in m["numeric_by_category"].items():
        lines.append(f"| {c} | {v['gold_values']} | {v['value_exact_rate']}% | {v['all_fields_correct_rate']}% | {v['spurious_values']} |")
    for lang, v in m.get("multilingual", {}).items():
        lines += [
            "",
            f"Language {lang}: produced {v['produced']}, schema valid {v['schema_valid']}, docs with check issues {v['docs_with_issues']}, banned phrases {v['banned_phrase_hits']}, "
            f"consistency issues {v['consistency_issues']}, localized share {v['localized_share']}% of {v['segments']} segments ({v['review']}).",
        ]
    lines += ["", "Measurement grounding issues: " + (", ".join(f"{k} {v}" for k, v in sorted(m["hallucination"]["measurement_check_issues"].items())) or "none"), ""]
    return "\n".join(lines).replace("None%", "n/a")


def main(argv: list[str] | None = None) -> int:
    from .synthetic.generate import DEFAULT_SEED, generate, load

    ap = argparse.ArgumentParser(description="P5.0 evaluation harness (synthetic documents only)")
    ap.add_argument("--dataset", type=Path, help="documents.jsonl from the generator (default: generate in memory)")
    ap.add_argument("--n", type=int, default=300)
    ap.add_argument("--seed", type=int, default=DEFAULT_SEED)
    ap.add_argument("--adapter", choices=["existing_rules", "p51_rules", "p5q_rules", "oracle"], default="existing_rules")
    ap.add_argument("--view", choices=["observed", "clean"], default="observed")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--labels", choices=LABEL_VIEWS, default="acc1", help="gold label view (LABEL-CHANGELOG.md): acc1 fixed scope, v1 as first written")
    a = ap.parse_args(argv)
    docs = load(a.dataset) if a.dataset else generate(a.n, a.seed)
    adapter = make_adapter(a.adapter, docs, a.view)
    metrics, rows = run(docs, adapter, a.view, a.labels)
    metrics["labels"] = a.labels
    a.out.mkdir(parents=True, exist_ok=True)
    stem = f"{a.adapter}-{a.view}-{len(docs)}"
    (a.out / f"{stem}.json").write_text(json.dumps(metrics, indent=1, default=dict) + "\n", encoding="utf-8")
    with (a.out / f"{stem}-rows.jsonl").open("w", encoding="utf-8") as f:
        for r in rows:
            f.write(json.dumps(r, default=dict) + "\n")
    (a.out / f"{stem}.md").write_text(to_markdown(metrics), encoding="utf-8")
    print(to_markdown(metrics))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
