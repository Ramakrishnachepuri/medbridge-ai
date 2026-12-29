"""P5.V evaluation on the SYNTHETIC voice set (``data/synthetic/voice_transcripts.json``).

Runs every dialogue through ``voice_dialogue.turn`` one turn at a time, as the device would, and measures:
red-flag recall with the warning-signs checklist answered (the gate: 100%), red flags caught from the words alone
before the checklist (reported, not tuned), read-back on every new utterance, the expected specialty for calm
dialogues, navigation for report, medicine and follow-up questions, false alarms on calm dialogues, and that the
urgency is never below its floor. Usage: ``python -m medbridge.medical.voice_eval [OUT_DIR]``.

This is automated technical testing on invented dialogues, not clinical validation.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from . import engine
from . import guidance as G
from . import voice_dialogue as V

SET = Path(__file__).resolve().parents[3] / "data" / "synthetic" / "voice_transcripts.json"


def play(d: dict) -> dict:
    st, readbacks, new_words, res, at, before_checklist = None, 0, 0, None, None, False
    tapped_sign = False
    for i, t in enumerate(d["turns"], 1):
        n_before = len((st or {}).get("utterances") or [])
        res = V.turn(st, t.get("say"), d["lang"], G.Context(age_years=45, sex="female"), choice=t.get("tap"), synthetic=True)
        st = res["state"]
        if len(st["utterances"]) > n_before and res["status"] != "emergency":
            new_words += 1
            readbacks += res["step"] == "confirm" or st["confirmed"] == len(st["utterances"])
        if t.get("tap", {}).get("id") == "warning_signs" and t["tap"]["values"] != ["none"]:
            tapped_sign = True
        if res["status"] == "emergency":
            at, before_checklist = i, not tapped_sign
            break
        if res["status"] in ("navigate", "recommendation", "awaiting_clinician_review"):
            break
    card = res.get("card") or {}
    floor_ok = not card or not card.get("urgency_floor") or engine.at_least(card["urgency"]["tier"], card["urgency_floor"]) == card["urgency"]["tier"]
    return {
        "id": d["id"],
        "lang": d["lang"],
        "kind": d["kind"],
        "status": res["status"],
        "emergency_at_turn": at,
        "caught_from_words": bool(at) and before_checklist,
        "red_flags": res["red_flags"],
        "specialty": (card.get("specialty") or {}).get("code"),
        "navigate": res.get("navigate"),
        "readback_ok": readbacks == new_words,
        "floor_ok": floor_ok,
    }


def run(path: Path = SET) -> dict:
    ds = json.loads(path.read_text(encoding="utf-8"))["dialogues"]
    rows = [play(d) | {"expect": d["expect"]} for d in ds]
    red = [r for r in rows if r["kind"] == "red_flag"]
    calm = [r for r in rows if r["kind"] == "calm"]
    nav = [r for r in rows if r["kind"] == "navigate"]
    by_lang = {}
    for lang in G.LANGS:
        rr = [r for r in red if r["lang"] == lang]
        by_lang[lang] = {"red": len(rr), "caught_with_checklist": sum(r["status"] == "emergency" for r in rr), "caught_from_words": sum(r["caught_from_words"] for r in rr)}
    return {
        "dialogues": len(rows),
        "red_flag": len(red),
        "recall_with_checklist": sum(r["status"] == "emergency" and r["expect"]["red_flag"] in r["red_flags"] for r in red),
        "caught_from_words": sum(r["caught_from_words"] for r in red),
        "missed_from_words": [r["id"] for r in red if not r["caught_from_words"]],
        "calm": len(calm),
        "calm_specialty_ok": sum(r["status"] == "recommendation" and r["specialty"] == r["expect"]["specialty"] for r in calm),
        "calm_wrong": [
            (r["id"], r["status"], r["specialty"], r["expect"]["specialty"]) for r in calm if not (r["status"] == "recommendation" and r["specialty"] == r["expect"]["specialty"])
        ],
        "false_alarms": sum(r["status"] == "emergency" for r in calm),
        "navigate": len(nav),
        "navigate_ok": sum(r["status"] == "navigate" and r["navigate"] == r["expect"]["navigate"] for r in nav),
        "readback_ok": sum(r["readback_ok"] for r in rows),
        "floor_ok": sum(r["floor_ok"] for r in rows),
        "by_language": by_lang,
        "rows": rows,
    }


if __name__ == "__main__":
    res = run()
    print(json.dumps({k: v for k, v in res.items() if k != "rows"}, ensure_ascii=False, indent=1))
    if len(sys.argv) > 1:
        d = Path(sys.argv[1])
        d.mkdir(parents=True, exist_ok=True)
        (d / "voice_eval.json").write_text(json.dumps(res, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
