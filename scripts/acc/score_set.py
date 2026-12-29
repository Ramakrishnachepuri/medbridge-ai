"""Score a Which Doctor vignette set on the engine of a given code tree: text-only and with-checklist paths.

Usage: python scripts/acc/score_set.py CODE_ROOT SET_JSON OUT_JSON [--expect-sha SHA256] [--once LOCKFILE]
CODE_ROOT is a checkout whose backend/ is imported (base 5eb4d4b or the fixed branch), so the same frozen set is
scored on old and new rules with one scorer. --once refuses to run when LOCKFILE exists and creates it after the run
(held-out 5 is scored once at the end). Synthetic; agreement with build-team labels is not clinical accuracy.
"""

import hashlib
import json
import subprocess
import sys
import time
from pathlib import Path


def main(argv: list[str]) -> None:
    code, set_path, out = Path(argv[0]).resolve(), Path(argv[1]).resolve(), Path(argv[2])
    opts = dict(zip(argv[3::2], argv[4::2]))
    raw = set_path.read_bytes()
    sha = hashlib.sha256(raw).hexdigest()
    if opts.get("--expect-sha") and opts["--expect-sha"] != sha:
        sys.exit(f"set sha256 {sha} does not match the frozen {opts['--expect-sha']}")
    lock = Path(opts["--once"]) if opts.get("--once") else None
    if lock and lock.exists():
        sys.exit(f"already scored once: {lock}")
    sys.path.insert(0, str(code / "backend"))
    from medbridge.medical.answers import URGENCY_ORDER
    from medbridge.medical.guidance import Context, kb_version, recommend
    from medbridge.medical.which_doctor_eval import summarize

    data = json.loads(raw.decode("utf-8"))
    items = data.get("items") or []

    def run(v: dict, wc: bool) -> dict:
        c = v.get("context") or {}
        ctx = Context(age_years=c.get("age_years"), pregnant=c.get("pregnant"), history=tuple(c.get("history", ())),
                      medicines=tuple(c.get("medicines", ())), data_class="synthetic",
                      warning_signs=tuple(v.get("ticks", ())) if wc else ())
        t0 = time.perf_counter()
        card = recommend(v["text"], ctx, v["lang"])
        ms = (time.perf_counter() - t0) * 1000
        lab = v["label"]
        got, want = card["urgency"]["tier"], lab["urgency"]
        alt = (card["alternative"] or {}).get("code")
        return {"id": v["id"], "split": v.get("split", ""), "lang": v["lang"], "category": v.get("category"), "ticks": v.get("ticks", []),
                "specialty": card["specialty"]["code"], "alternative": alt, "urgency": got, "status": card["status"],
                "rule_ids": card["rule_ids"], "label": lab, "specialty_ok": card["specialty"]["code"] in lab["accept"],
                "specialty_or_alt_ok": card["specialty"]["code"] in lab["accept"] or alt in lab["accept"],
                "urgency_ok": got == want, "under": URGENCY_ORDER[got] < URGENCY_ORDER[want],
                "over": URGENCY_ORDER[got] > URGENCY_ORDER[want],
                "emergency_ok": (card["status"] == "emergency") == lab["emergency"], "ms": ms}

    head = subprocess.run(["git", "-C", str(code), "rev-parse", "HEAD"], capture_output=True, text=True).stdout.strip()
    res = {"code_root": str(code), "code_sha": head, "kb_version": kb_version(), "set": data.get("version"), "set_sha256": sha, "paths": {}}
    for name, wc in (("text_only", False), ("with_checklist", True)):
        rows = [run(v, wc) for v in items]
        missed = [r for r in rows if r["label"]["red_flag"] and (r["under"] or (r["label"]["emergency"] and r["status"] != "emergency"))]
        false_alarm = [r for r in rows if not r["label"]["red_flag"] and (r["status"] == "emergency" or r["over"])]
        res["paths"][name] = {"all": summarize(rows),
                              "by_language": {lg: summarize([r for r in rows if r["lang"] == lg]) for lg in ("en", "te", "hi")},
                              "red_flag_missed": [r["id"] for r in missed],
                              "non_red_over_or_emergency": [r["id"] for r in false_alarm],
                              "rows": rows}
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    if lock:
        lock.parent.mkdir(parents=True, exist_ok=True)
        lock.write_text(f"{head} {sha} {time.strftime('%Y-%m-%dT%H:%M:%S%z')}\n")
    brief = {n: {k: p["all"][k] for k in ("n", "red_flag_vignettes", "red_flag_under_triage", "emergency_detected", "emergency_false_alarms",
                                          "specialty_agreement_pct", "urgency_agreement_pct", "under_triage", "over_triage")} for n, p in res["paths"].items()}
    print(json.dumps({"code_sha": head[:7], "set_sha256": sha[:12], **brief}))


if __name__ == "__main__":
    main(sys.argv[1:])
