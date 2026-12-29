# Accuracy track helper (synthetic data only). # chunk_eval.py OUTDIR START END LABELS (--dataset JSONL | --seed SEED): p5q_rules observed harness on docs[START:END],
# rows to OUTDIR/rows-START.jsonl (so each shell call stays under 100 s). chunk_eval.py OUTDIR aggregate LABELS: metrics.
# Runs with the evaluate module of the current PYTHONPATH tree (base or fixed); LABELS is ignored by a base tree.
import inspect
import json
import sys
from pathlib import Path

from medbridge.medical import evaluate as E
from medbridge.medical.synthetic.generate import generate, load

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=True)
if sys.argv[2] == "aggregate":
    rows = []
    for p in sorted(out.glob("rows-*.jsonl"), key=lambda p: int(p.stem.split("-")[1])):
        rows += [json.loads(l) for l in p.read_text().splitlines()]
    from medbridge.medical.pipeline import P5QRulesAdapter

    m = E.aggregate(rows, P5QRulesAdapter(), "observed", len(rows))
    m["labels"] = sys.argv[3]
    (out / "metrics.json").write_text(json.dumps(m, indent=1, default=dict) + "\n")
    print(len(rows), json.dumps(m["numeric_extraction"]))
    sys.exit(0)
a, b, labels = int(sys.argv[2]), int(sys.argv[3]), sys.argv[4]
src = sys.argv[5:]
docs = load(Path(src[1])) if src[0] == "--dataset" else generate(720, int(src[1]))
from medbridge.medical.pipeline import P5QRulesAdapter

kw = {"labels": labels} if "labels" in inspect.signature(E.run).parameters else {}
_, rows = E.run(docs[a:b], P5QRulesAdapter(), "observed", **kw)
with open(out / f"rows-{a}.jsonl", "w") as f:
    f.writelines(json.dumps(r, default=dict) + "\n" for r in rows)
print(a, b, len(rows), kw)
