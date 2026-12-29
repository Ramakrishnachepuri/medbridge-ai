"""Build held-out set 5 (accuracy track) from scripts/acc/heldout5_config.json with its fixed seed.

One vignette per config slot: a seeded choice of wording variant and framing. Writes
data/synthetic/which_doctor_heldout5.json and prints its sha256 (recorded in HELDOUT5-PROVENANCE.md before any
rule change). Synthetic; labels are build-team labels, not clinician labels. Usage: python scripts/acc/heldout5_gen.py
"""

import hashlib
import json
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CFG = ROOT / "scripts" / "acc" / "heldout5_config.json"
OUT = ROOT / "data" / "synthetic" / "which_doctor_heldout5.json"


def build() -> dict:
    cfg = json.loads(CFG.read_text(encoding="utf-8"))
    rnd = random.Random(cfg["seed"])
    items = []
    for s in cfg["slots"]:
        text = rnd.choice(s["variants"])
        fr = cfg["framing"][s["lang"]]
        text = (rnd.choice(fr["prefix"]) + text + rnd.choice(fr["suffix"])).strip()
        items.append({"split": "heldout5", "synthetic": True, "lang": s["lang"], "category": s["cat"], "text": text, "context": s["ctx"],
                      "ticks": s["ticks"], "label": {"accept": s["accept"], "urgency": s["urgency"], "red_flag": s["red"], "emergency": s["emerg"]}})
    rnd.shuffle(items)
    for i, it in enumerate(items, 1):
        it["id"] = f"WD-H5-{i:03d}"
    return {"version": "acc.heldout5.v1", "config": cfg["version"], "seed": cfg["seed"], "note": cfg["note"], "items": items}


if __name__ == "__main__":
    data = build()
    raw = (json.dumps(data, ensure_ascii=False, indent=1) + "\n").encode("utf-8")
    OUT.write_bytes(raw)
    n = len(data["items"])
    red = sum(i["label"]["red_flag"] for i in data["items"])
    by = {lg: sum(i["lang"] == lg for i in data["items"]) for lg in ("en", "te", "hi")}
    print(json.dumps({"n": n, "red_flags": red, "by_language": by, "sha256": hashlib.sha256(raw).hexdigest()}))
