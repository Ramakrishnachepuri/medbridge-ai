# score_preds.py PREDDIR OUTDIR LABELS (--dataset JSONL | --seed SEED): score dumped predictions with the evaluate
# module of the current PYTHONPATH tree (final saas-acc) under label view LABELS (v1 or acc1); documents from the
# final generator, whose page text must be identical to what the predictions were made on (checked per document).
import json
import sys
from pathlib import Path

from medbridge.medical import evaluate as E
from medbridge.medical.adapters import Prediction
from medbridge.medical.pipeline import P5QRulesAdapter
from medbridge.medical.synthetic.generate import generate, load

pd, out, labels = Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3]
src = sys.argv[4:]
docs = load(Path(src[1])) if src[0] == "--dataset" else generate(720, int(src[1]))
byid = {d["id"]: d for d in docs}
preds = []
for p in sorted(pd.glob("pred-*.jsonl"), key=lambda p: int(p.stem.split("-")[1])):
    preds += [json.loads(l) for l in p.read_text().splitlines()]
assert len(preds) == len(docs), (len(preds), len(docs))
rows = []
for r in preds:
    d = byid[r["id"]]
    rows.append(
        E.score_document(d, Prediction(**r["pred"]), r["ms"], "observed", labels)
    )
m = E.aggregate(rows, P5QRulesAdapter(), "observed", len(rows))
m["labels"] = labels
out.mkdir(parents=True, exist_ok=True)
(out / "metrics.json").write_text(json.dumps(m, indent=1, default=dict) + "\n")
with open(out / "rows.jsonl", "w") as f:
    for r in rows:
        f.write(json.dumps(r, default=dict) + "\n")
print(len(rows), labels, json.dumps(m["numeric_extraction"]))
