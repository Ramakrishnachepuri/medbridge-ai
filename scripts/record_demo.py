"""Record real backend outputs for the static browser demo.

* Assistant answers for the suggested questions in English, Telugu and Hindi, produced by the
  real agent (LLM_PROVIDER decides the model; the browser labels each answer with it).
* OCR results for the sample PNG reports (the browser demo does not run OCR itself).

Usage:  LLM_PROVIDER=ollama python scripts/record_demo.py [--only-ocr]
Output: data/recorded/assistant-recorded.json, data/recorded/ocr/*.json
"""

from __future__ import annotations

import json
import re
import sys
import time
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))

from medbridge.agent.graph import MedBridgeAgent  # noqa: E402
from medbridge.reports.analyze import analyze_bytes  # noqa: E402

QUESTIONS = [
    "What does HbA1c measure?",
    "What is LDL cholesterol and why is it called bad?",
    "What does a TSH test check?",
    "What does eGFR tell me about my kidneys?",
    "How should I prepare for a cholesterol test?",
    "What is ferritin?",
]
OUT = ROOT / "data" / "recorded"


def norm(q: str) -> str:
    return re.sub(r"[^\w]+", " ", q.lower(), flags=re.UNICODE).strip()


def record_ocr() -> None:
    (OUT / "ocr").mkdir(parents=True, exist_ok=True)
    for png in sorted((ROOT / "data/samples/reports").glob("*.png")):
        a = analyze_bytes(png.read_bytes())
        (OUT / "ocr" / f"{png.name}.json").write_text(a.model_dump_json(indent=1), encoding="utf-8")
        print(f"ocr {png.name}: {len(a.values)} values, confidence {a.ocr_confidence}")


def record_answers() -> None:
    agent = MedBridgeAgent()
    path = OUT / "assistant-recorded.json"
    data = json.loads(path.read_text()) if path.exists() else {"answers": {}}
    for lang in ("en", "te", "hi"):
        for q in QUESTIONS:
            key = f"{lang}|{norm(q)}"
            if key in data["answers"] and data["answers"][key]["provider"] == agent.provider_name:
                continue
            t0 = time.perf_counter()
            ans = agent.ask(q, lang)
            data["answers"][key] = ans.model_dump()
            data.update(recorded_at=datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), provider=agent.provider_name, model=ans.model)
            path.write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding="utf-8")
            print(f"{lang} {ans.kind:9s} {time.perf_counter() - t0:6.1f}s {ans.steps[-1].detail[:80]}  {q}", flush=True)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    record_ocr()
    if "--only-ocr" not in sys.argv:
        record_answers()
