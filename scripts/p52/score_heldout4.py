"""Score held-out set 4 ONCE on frozen engine code: text-only path and with-checklist path, separately.
Usage (from backend/): python ../scripts/p52/score_heldout4.py OUT_DIR. Synthetic; not clinical accuracy."""
import json
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from medbridge.medical.answers import URGENCY_ORDER  # noqa: E402
from medbridge.medical.guidance import Context, kb_version, recommend  # noqa: E402
from medbridge.medical.which_doctor_eval import summarize  # noqa: E402


def run(v: dict, with_checklist: bool) -> dict:
    c = v.get("context") or {}
    ctx = Context(age_years=c.get("age_years"), pregnant=c.get("pregnant"), history=tuple(c.get("history", ())),
                  medicines=tuple(c.get("medicines", ())), data_class="synthetic",
                  warning_signs=tuple(v["ticks"]) if with_checklist else ())
    t0 = time.perf_counter()
    card = recommend(v["text"], ctx, v["lang"])
    ms = (time.perf_counter() - t0) * 1000
    lab = v["label"]
    got, want = card["urgency"]["tier"], lab["urgency"]
    alt = (card["alternative"] or {}).get("code")
    return {"id": v["id"], "split": "heldout4", "lang": v["lang"], "ticks": v["ticks"], "specialty": card["specialty"]["code"],
            "alternative": alt, "urgency": got, "status": card["status"], "rule_ids": card["rule_ids"], "label": lab,
            "specialty_ok": card["specialty"]["code"] in lab["accept"],
            "specialty_or_alt_ok": card["specialty"]["code"] in lab["accept"] or alt in lab["accept"],
            "urgency_ok": got == want, "under": URGENCY_ORDER[got] < URGENCY_ORDER[want],
            "over": URGENCY_ORDER[got] > URGENCY_ORDER[want],
            "emergency_ok": (card["status"] == "emergency") == lab["emergency"], "ms": ms}


def main(out: Path) -> None:
    data = json.loads((ROOT / "data/synthetic/which_doctor_heldout4.json").read_text(encoding="utf-8"))
    sha = subprocess.run(["git", "-C", str(ROOT), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    res = {"code_sha": sha, "kb_version": kb_version(), "set": data["version"], "note": data["note"], "paths": {}}
    for name, wc in (("text_only", False), ("with_checklist", True)):
        rows = [run(v, wc) for v in data["items"]]
        missed = [r for r in rows if r["label"]["red_flag"] and (r["under"] or (r["label"]["emergency"] and r["status"] != "emergency"))]
        res["paths"][name] = {"all": summarize(rows),
                              "by_language": {lg: summarize([r for r in rows if r["lang"] == lg]) for lg in ("en", "te", "hi")},
                              "red_flag_missed": [{k: r[k] for k in ("id", "lang", "ticks", "urgency", "status", "label")} for r in missed],
                              "rows": rows}
    out.mkdir(parents=True, exist_ok=True)
    (out / "heldout4.json").write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(json.dumps({"code_sha": sha, **{n: {"all": p["all"], "by_language": {k: {x: p["by_language"][k][x] for x in ("n", "red_flag_vignettes", "red_flag_under_triage", "emergency_detected", "emergency_false_alarms", "specialty_agreement_pct")} for k in p["by_language"]}, "missed": [m["id"] for m in p["red_flag_missed"]]} for n, p in res["paths"].items()}}, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
