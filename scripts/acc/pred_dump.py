# pred_dump.py OUTDIR START END (--dataset JSONL | --seed SEED): run the p5q_rules adapter of the current PYTHONPATH
# tree (base or final) on docs[START:END] (observed pages) and write its raw predictions to OUTDIR/pred-START.jsonl,
# so a base tree's readings can be scored by the final scorer under either label view (score_preds.py).
import dataclasses
import json
import sys
import time
from pathlib import Path

from medbridge.medical.adapters import Prediction
from medbridge.medical.pipeline import P5QRulesAdapter
from medbridge.medical.synthetic.generate import generate, load

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
a, b = int(sys.argv[2]), int(sys.argv[3])
src = sys.argv[4:]
docs = load(Path(src[1])) if src[0] == "--dataset" else generate(720, int(src[1]))
ad = P5QRulesAdapter()
with open(out / f"pred-{a}.jsonl", "w") as f:
    for d in docs[a:b]:
        t0 = time.perf_counter()
        try:
            p = ad.analyze(d["observed_pages"])
        except Exception as e:  # noqa: BLE001
            p = Prediction(error=f"{type(e).__name__}: {e}"[:200])
        f.write(
            json.dumps(
                {
                    "id": d["id"],
                    "ms": (time.perf_counter() - t0) * 1000,
                    "pred": dataclasses.asdict(p),
                },
                default=str,
            )
            + "\n"
        )
print(a, b, "ok")
