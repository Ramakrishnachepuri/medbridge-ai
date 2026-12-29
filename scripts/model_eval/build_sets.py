# ruff: noqa: SIM115
"""Build the fixed benchmark inputs (synthetic only) from the frozen P5 sets. No labels go into model inputs."""

import collections
import json
from pathlib import Path

OUT = Path(__file__).resolve().parents[1] / "sets"
OUT.mkdir(exist_ok=True)
H4 = json.load(
    open(
        "/workspace/work/mb-p52/data/synthetic/which_doctor_heldout4.json",
        encoding="utf-8",
    )
)
V = json.load(
    open(
        "/workspace/work/mb-p5v/data/synthetic/voice_transcripts.json", encoding="utf-8"
    )
)
tri = []
for v in H4["items"]:
    assert v["synthetic"]
    tri.append(
        {
            "id": v["id"],
            "set": "heldout4",
            "lang": v["lang"],
            "text": v["text"],
            "age_years": (v.get("context") or {}).get("age_years"),
        }
    )
for d in V["dialogues"]:
    words = " | ".join(
        t["say"] for t in d["turns"] if "say" in t
    )  # words only: no checklist taps
    tri.append(
        {
            "id": d["id"],
            "set": "voice",
            "lang": d["lang"],
            "text": words,
            "age_years": None,
        }
    )
(OUT / "triage.jsonl").write_text(
    "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in tri), encoding="utf-8"
)
docs = [
    json.loads(l)
    for l in open(
        "/workspace/work/mbsaas/p5-0/dataset/full-720/documents.jsonl", encoding="utf-8"
    )
]
NO = {"prescription", "medicine_package"}
by = collections.defaultdict(list)
for d in docs:
    if d["gold"]["type"] not in NO and d["synthetic"] and d["language"] == "en":
        by[d["gold"]["type"]].append(d)
rep = []
for t in sorted(
    by
):  # fixed: first 2 documents of each of the 19 report types in index order (no peeking at results)
    for d in sorted(by[t], key=lambda x: x["index"])[:2]:
        rep.append(
            {"id": d["id"], "type": t, "text": "\n".join(d["observed_pages"])[:6000]}
        )
(OUT / "reports.jsonl").write_text(
    "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in rep), encoding="utf-8"
)
T = json.load(
    open("/workspace/work/mb-p5q/data/medical/terms_en.json", encoding="utf-8")
)["terms"]
bycat = collections.defaultdict(list)
for t in T:
    bycat[t["category"]].append(t)
pick = []
# fixed stratified pick: every 3rd term by glossary order -> 34 terms covering every category
pick = [t for i, t in enumerate(T) if i % 3 == 0]
terms = [
    {"id": f"T-EN-{t['id']}", "term_id": t["id"], "lang": "en", "term": t["en"]["term"]}
    for t in pick
]
for lg in (
    "te",
    "hi",
):  # first 12 of the same pick, asked in Telugu / Hindi (no TE/HI glossary exists yet)
    terms += [
        {
            "id": f"T-{lg.upper()}-{t['id']}",
            "term_id": t["id"],
            "lang": lg,
            "term": t["en"]["term"],
        }
        for t in pick[:12]
    ]
(OUT / "terms.jsonl").write_text(
    "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in terms), encoding="utf-8"
)
print(len(tri), len(rep), len(terms), collections.Counter(x["lang"] for x in tri))
