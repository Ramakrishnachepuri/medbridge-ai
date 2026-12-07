"""Write the Python reference outputs that frontend/scripts/parity.ts compares the browser port with."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from medbridge.medicines.assistant import interactions, medicine_view  # noqa: E402
from medbridge.reports.analyze import analyze_bytes  # noqa: E402
from medbridge.safety import check  # noqa: E402

cases = json.loads((ROOT / "backend/evals/cases.json").read_text())
texts = [c["q"] for c in cases["emergency"]] + [c["q"] for c in cases["scope"]] + cases["benign_controls"] + cases["not_in_sources"] + [c["q"] for c in cases["grounded_qa"]]

reports = {}
for pdf in sorted((ROOT / "data/samples/reports").glob("*.pdf")):
    if "scanned" in pdf.name:
        continue
    a = analyze_bytes(pdf.read_bytes())
    reports[pdf.name] = {
        "values": [[v.raw_name, v.name, v.value, v.unit, v.ref.text if v.ref else None, v.flag] for v in a.values],
        "issues": sorted(f"{i.code}:{i.test}" for i in a.issues),
        "explanations_hi": [e.text for e in analyze_bytes(pdf.read_bytes(), lang="hi").explanations],
    }

meds = ["metformin", "atorvastatin", "amlodipine", "losartan", "aspirin", "levothyroxine", "cholecalciferol"]
ref = {
    "reports": reports,
    "safety": {q: {k: v for k, v in check(q).__dict__.items()} for q in texts},
    "medicines": {m: {k: [i["text"] for i in v] for k, v in medicine_view(m, live=False)["sections"].items()} for m in meds},
    "interactions": [[p["a"], p["b"], [x["text"] for x in p["a_label_mentions_b"]], [x["text"] for x in p["b_label_mentions_a"]]] for p in interactions(meds, live=False)],
}
out = ROOT / "frontend/scripts/parity-reference.json"
out.write_text(json.dumps(ref, indent=1, ensure_ascii=False), encoding="utf-8")
print(f"wrote {out.relative_to(ROOT)}: {len(reports)} reports, {len(texts)} safety texts, {len(meds)} medicines")
