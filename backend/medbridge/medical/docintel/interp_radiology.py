"""WS6 interpretive layer, radiology written reports (area RADIOLOGY; CA-1 gated). Port of interpRadiology.ts.

The impression summarised by quoting its own sentences; specialist from the body part in the title; urgency never
lower than the printed words. Rules and wording: data/medical/docintel/interp_radiology.json (DRAFT FOR CLINICIAN REVIEW)."""

from __future__ import annotations

import re

from .common import data


def interpret_radiology(secs: list, title: str | None, red_flag: bool) -> dict:
    R = data("interp_radiology")["rules"]
    normal_rx = re.compile("(" + "|".join(R["normal_words"]) + ")", re.I)
    imp = next((s for s in secs if s.key == "impression"), None)
    sentences: list[str] = []
    if imp:
        for s in re.split(r"(?<=[.])\s+|\n", imp.text):
            s = re.sub(r"^\s*(?:[-*•]|\d+[.)])\s+", "", s).strip()
            if len(s) > 2:
                sentences.append(s)
        sentences = sentences[:5]
    normal = (len(sentences) > 0 and all(normal_rx.search(s) for s in sentences)) if imp else None
    where = (title or "").lower()
    sp = next((x["specialist"] for x in R["specialist_by_body_part"] if any(w in where for w in x["words"])), "general")
    keys = ["impression_intro", "normal" if normal else "abnormal"] if imp else ["no_impression"]
    urgency = "emergency" if red_flag else "routine" if normal else "soon"
    return {"impression": sentences, "normal": normal, "specialist": sp, "keys": keys, "urgency": urgency}
