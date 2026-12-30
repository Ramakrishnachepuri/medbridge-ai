"""Telugu and Hindi medical wording review sheet (owner approval section 15 multilingual; D11 translation review).

Collects every English, Telugu and Hindi triple the P5 engines can show a person (Which Doctor and voice knowledge
base ``data/medical/symptom_rules.json``, the 14-answer templates ``data/medical/answer_templates.json`` and the voice
assistant's own lines in ``medbridge.medical.voice_dialogue``) into one CSV for the native medical translators, with
empty reviewer columns. The automated language pack checks the same triples; a person still reviews the meaning.
Usage: ``python -m medbridge.p5t.wording_review OUT.csv``.
"""

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

from ..medical import voice_dialogue as V

DATA = Path(__file__).resolve().parents[3] / "data" / "medical"
SOURCES = ("symptom_rules.json", "answer_templates.json")
METADATA = {"review", "translation_review", "version", "kb_version"}  # status records, never shown to a person
COLUMNS = ("source", "key", "en", "te", "hi", "reviewer", "te_ok", "hi_ok", "comment")


def _walk(v, path: str, out: list[tuple[str, dict]]) -> None:
    if isinstance(v, dict):
        if all(isinstance(v.get(k), str) for k in ("en", "te", "hi")):
            out.append((path, v))
            return
        for k, x in v.items():
            if not path and k in METADATA:
                continue
            _walk(x, f"{path}.{k}" if path else k, out)
    elif isinstance(v, list):
        for i, x in enumerate(v):
            _walk(x, f"{path}[{i}]", out)


def triples() -> list[dict]:
    rows: list[dict] = []
    for name in SOURCES:
        found: list[tuple[str, dict]] = []
        _walk(json.loads((DATA / name).read_text(encoding="utf-8")), "", found)
        rows += [{"source": f"data/medical/{name}", "key": k, "en": v["en"], "te": v["te"], "hi": v["hi"]} for k, v in found]
    for name in ("SAY", "DURATION_TEXT", "SEVERITY_TEXT", "YESNO_TEXT", "NO_HISTORY"):
        found = []
        _walk(getattr(V, name), "", found)
        rows += [{"source": f"medbridge/medical/voice_dialogue.py:{name}", "key": k or name, "en": v["en"], "te": v["te"], "hi": v["hi"]} for k, v in found]
    return rows


def write_csv(path: Path) -> int:
    rows = triples()
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=COLUMNS)
        w.writeheader()
        for r in rows:
            w.writerow(r | {"reviewer": "", "te_ok": "", "hi_ok": "", "comment": ""})
    return len(rows)


if __name__ == "__main__":
    print(write_csv(Path(sys.argv[1])))
