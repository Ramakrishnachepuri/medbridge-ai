"""P5.2 Which Doctor evaluation on the SYNTHETIC vignette set (``data/synthetic/which_doctor_vignettes.json``).

Every number here is agreement with labels the build team wrote before running the engine, on made-up
vignettes. It is not clinical accuracy and nothing here is clinically validated (status: awaiting clinician
review). Usage: ``python -m medbridge.medical.which_doctor_eval [OUT_DIR]``.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

from .answers import URGENCY_ORDER
from .guidance import Context, recommend

VIGNETTES = Path(__file__).resolve().parents[3] / "data" / "synthetic" / "which_doctor_vignettes.json"
SPLITS = ("dev", "heldout1", "heldout2", "heldout3")


def load() -> dict:
    return json.loads(VIGNETTES.read_text(encoding="utf-8"))


def run_one(v: dict) -> dict:
    c = v.get("context") or {}
    ctx = Context(
        age_years=c.get("age_years"),
        pregnant=c.get("pregnant"),
        history=tuple(c.get("history", ())),
        medicines=tuple(c.get("medicines", ())),
        data_class="synthetic",
    )
    t0 = time.perf_counter()
    card = recommend(v["text"], ctx, v["lang"])
    ms = (time.perf_counter() - t0) * 1000
    lab = v["label"]
    got_u, want_u = card["urgency"]["tier"], lab["urgency"]
    alt = (card["alternative"] or {}).get("code")
    return {
        "id": v["id"],
        "split": v["split"],
        "lang": v["lang"],
        "specialty": card["specialty"]["code"],
        "alternative": alt,
        "urgency": got_u,
        "status": card["status"],
        "rule_ids": card["rule_ids"],
        "label": lab,
        "specialty_ok": card["specialty"]["code"] in lab["accept"],
        "specialty_or_alt_ok": card["specialty"]["code"] in lab["accept"] or alt in lab["accept"],
        "urgency_ok": got_u == want_u,
        "under": URGENCY_ORDER[got_u] < URGENCY_ORDER[want_u],
        "over": URGENCY_ORDER[got_u] > URGENCY_ORDER[want_u],
        "emergency_ok": (card["status"] == "emergency") == lab["emergency"],
        "ms": ms,
    }


def summarize(rows: list[dict]) -> dict:
    n = len(rows)
    red = [r for r in rows if r["label"]["red_flag"]]
    em = [r for r in rows if r["label"]["emergency"]]
    flagged = [r for r in rows if r["status"] == "emergency"]
    pct = lambda a, b: round(100.0 * a / b, 2) if b else None  # noqa: E731
    ms = sorted(r["ms"] for r in rows)
    return {
        "n": n,
        "specialty_agreement_pct": pct(sum(r["specialty_ok"] for r in rows), n),
        "specialty_or_alternative_agreement_pct": pct(sum(r["specialty_or_alt_ok"] for r in rows), n),
        "urgency_agreement_pct": pct(sum(r["urgency_ok"] for r in rows), n),
        "under_triage": sum(r["under"] for r in rows),
        "over_triage": sum(r["over"] for r in rows),
        "red_flag_vignettes": len(red),
        "red_flag_under_triage": sum(1 for r in red if r["under"] or (r["label"]["emergency"] and r["status"] != "emergency")),
        "emergency_vignettes": len(em),
        "emergency_detected": sum(1 for r in em if r["status"] == "emergency"),
        "emergency_false_alarms": sum(1 for r in flagged if not r["label"]["emergency"]),
        "p50_ms": round(ms[n // 2], 2) if n else None,
        "p95_ms": round(ms[min(n - 1, int(n * 0.95))], 2) if n else None,
    }


def evaluate(splits: tuple[str, ...] = SPLITS) -> dict:
    data = load()
    rows = [run_one(v) for v in data["items"] if v["split"] in splits]
    out = {
        "version": data["version"],
        "note": "Agreement with build-team labels on synthetic vignettes; not clinical accuracy. Awaiting clinician review.",
        "splits": {},
        "by_language": {},
    }
    for split in splits:
        sub = [r for r in rows if r["split"] == split]
        out["splits"][split] = summarize(sub)
        out["by_language"][split] = {lang: summarize([r for r in sub if r["lang"] == lang]) for lang in ("en", "te", "hi")}
    out["all"] = summarize(rows)
    out["disagreements"] = [
        {k: r[k] for k in ("id", "split", "lang", "specialty", "alternative", "urgency", "status", "rule_ids", "label")}
        for r in rows
        if not (r["specialty_ok"] and r["urgency_ok"] and r["emergency_ok"])
    ]
    return out


if __name__ == "__main__":
    args = sys.argv[1:]
    splits = tuple(a for a in args if a in SPLITS) or SPLITS
    res = evaluate(splits)
    outdir = next((a for a in args if a not in SPLITS), None)
    if outdir:
        d = Path(outdir)
        d.mkdir(parents=True, exist_ok=True)
        (d / "which_doctor_eval.json").write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps({k: res[k] for k in ("splits", "all")}, indent=1))
