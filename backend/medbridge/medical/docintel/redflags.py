"""WS6 red-flag safety lines (server port of redflags.ts): never gated, shown for every account."""

from __future__ import annotations

import re

from .common import data, flat


def red_flags_for(doc_type: str, lines: list[str]) -> dict:
    c = data("redflags")
    lst = list(c["phrases"].get(doc_type, [])) + ([] if doc_type == "other_medical" else list(c["phrases"].get("other_medical", [])))
    matched: list[str] = []
    hit_lines: list[str] = []
    if not lst:
        return {"matched": matched, "lines": hit_lines}
    neg = re.compile(r"\b(" + "|".join(c["negations"]) + r")\b", re.I)
    pseudo = re.compile("(" + "|".join(c["pseudo_negations"]) + ")", re.I)
    res = [re.compile(p, re.I) for p in lst]
    win = int(c["negation_window_words"])
    for raw in lines:
        ln = flat(raw)
        if not ln:
            continue
        for sentence in re.split(r"(?<=[.;])\s+|\s+\|\s+", ln):
            for rx in res:
                for m in rx.finditer(sentence):
                    before = " ".join(sentence[: m.start()].split()[-win:])
                    negated = bool(neg.search(before)) and not pseudo.search(sentence[max(0, m.start() - 60) : m.end() + 40])
                    if not negated:
                        word = re.sub(r"^\*+\s*", "", re.sub(r"\s+", " ", m.group(0).lower()))
                        if word not in matched:
                            matched.append(word)
                        if ln not in hit_lines:
                            hit_lines.append(ln)
    return {"matched": matched, "lines": hit_lines}


def emergency_message(lang: str) -> str:
    m = data("redflags")["message"]
    return m.get(lang) or m["en"]
