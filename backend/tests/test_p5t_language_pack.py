"""P5.T multilingual pack (11.14, owner section 15): every English, Telugu and Hindi triple the P5 engines can show a
person is filled in all three languages, in the right script (Telugu letters in Telugu, Devanagari in Hindi), not a
copy of the English, with the same {placeholders} and no em or en dash; the Telugu and Hindi drafts stay marked as
awaiting native medical review; the review sheet for the translators lists every triple with empty reviewer columns.
This checks form, not meaning: a native medical translator still reviews the wording (D11)."""

from __future__ import annotations

import csv
import json
import re
from pathlib import Path

from medbridge.p5t import wording_review as W

ROOT = Path(__file__).resolve().parents[2]
ROWS = W.triples()
TELUGU = re.compile(r"[\u0C00-\u0C7F]")
DEVANAGARI = re.compile(r"[\u0900-\u097F]")
HOLES = re.compile(r"\{(\w+)\}")


def _letters(s: str) -> bool:
    return bool(re.search(r"[A-Za-z]", HOLES.sub("", s)))


def test_the_pack_finds_the_knowledge_base_the_templates_and_the_voice_lines():
    sources = {r["source"].split(":")[0] for r in ROWS}
    assert {"data/medical/symptom_rules.json", "data/medical/answer_templates.json", "medbridge/medical/voice_dialogue.py"} <= sources
    assert len(ROWS) > 400


def test_every_triple_is_filled_in_the_right_script_and_not_a_copy_of_english():
    bad = []
    for r in ROWS:
        en, te, hi = r["en"].strip(), r["te"].strip(), r["hi"].strip()
        if not en:
            continue
        if not te or not hi:
            bad.append(f"empty {r['source']} {r['key']}")
        elif _letters(en) and (not TELUGU.search(te) or not DEVANAGARI.search(hi)):
            bad.append(f"script {r['source']} {r['key']}")
        elif _letters(en) and (te == en or hi == en):
            bad.append(f"copy {r['source']} {r['key']}")
    assert bad == []


def test_placeholders_match_and_no_em_or_en_dash():
    bad = [
        f"{r['source']} {r['key']}"
        for r in ROWS
        if sorted(HOLES.findall(r["te"])) != sorted(HOLES.findall(r["en"])) or sorted(HOLES.findall(r["hi"])) != sorted(HOLES.findall(r["en"]))
    ]
    assert bad == []
    assert [r["key"] for r in ROWS if re.search("[\u2013\u2014]", r["en"] + r["te"] + r["hi"])] == []


def test_telugu_and_hindi_stay_marked_awaiting_native_review():
    tpl = json.loads((ROOT / "data" / "medical" / "answer_templates.json").read_text(encoding="utf-8"))
    assert tpl["review"]["te"] == tpl["review"]["hi"] == "ai_drafted_awaiting_native_review"
    kb = json.loads((ROOT / "data" / "medical" / "symptom_rules.json").read_text(encoding="utf-8"))
    assert "review" in json.dumps(kb["translation_review"]).lower()


def test_the_review_sheet_lists_every_triple_with_empty_reviewer_columns(tmp_path):
    out = tmp_path / "wording.csv"
    assert W.write_csv(out) == len(ROWS)
    with out.open(encoding="utf-8") as f:
        got = list(csv.DictReader(f))
    assert len(got) == len(ROWS) and tuple(got[0]) == W.COLUMNS
    assert all(g["reviewer"] == g["te_ok"] == g["hi_ok"] == "" for g in got)
