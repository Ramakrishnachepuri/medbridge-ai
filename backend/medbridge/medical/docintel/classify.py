"""WS6 document type classifier (server port of classify.ts); rules in data/medical/docintel/classifier.json."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from .common import data, flat, norm_lines, rnd


def _compiled() -> dict[str, tuple[list[re.Pattern], list[re.Pattern]]]:
    c = data("classifier")
    return {k: ([re.compile(p, re.I | re.M) for p in v["strong"]], [re.compile(p, re.I | re.M) for p in v["weak"]]) for k, v in c["types"].items()}


@dataclass
class TypeGuess:
    type: str
    confidence: float
    scores: dict[str, float] = field(default_factory=dict)
    alternatives: list[dict] = field(default_factory=list)


def _layout(lines: list[str]) -> dict[str, float]:
    add: dict[str, float] = {}
    rows = [flat(x) for x in lines]
    spiro = sum(1 for x in rows if re.search(r"^(fvc|fev\s?[1i]|fev1\s?[/%]\s?fvc|pefr?|fef\s?25)\b", x, re.I) and re.search(r"\d", x))
    if spiro >= 2:
        add["spirometry"] = 3 + min(3, spiro - 2)
    ecg = sum(1 for x in rows if re.search(r"\b(pr|qrsd?|qt|qtc[bfh]?|vent\.? rate|rate)\b[^0-9]{0,20}\d{2,3}\s*(ms|bpm)?", x, re.I))
    if ecg >= 3:
        add["ecg"] = add.get("ecg", 0) + 4
    sec = sum(1 for x in rows if re.search(r"^(findings|impression|conclusion|technique|clinical (history|details|indication))\b\s*[:\-]?", x, re.I))
    if sec >= 2:
        add["radiology"] = add.get("radiology", 0) + 2
    lab = sum(1 for x in rows if re.search(r"\d+(\.\d+)?\s*(g/dl|mg/dl|mmol/l|iu/l|u/l|%|cells|/cumm|x10)", x, re.I) and re.search(r"\d+(\.\d+)?\s*-\s*\d+(\.\d+)?", x))
    if lab >= 3:
        add["lab"] = add.get("lab", 0) + 4 + min(4, lab - 3)
    rx = sum(1 for x in rows if re.search(r"^(\d+[.)]\s*)?(tab|tablet|cap|capsule|syp|syrup|inj|injection)\.?\s+\S", x, re.I))
    if rx >= 2:
        add["prescription"] = add.get("prescription", 0) + 3
    return add


def classify(text: str) -> TypeGuess:
    cfg = data("classifier")
    lines = [x for x in norm_lines(text) if x]
    head = "\n".join(lines[:8])
    body = "\n".join(lines)
    scores: dict[str, float] = {}
    for k, (strong, weak) in _compiled().items():
        s = 0.0
        for p in strong:
            if p.search(body):
                s += 4.5 if p.search(head) else 3
        for p in weak:
            if p.search(body):
                s += 1
        scores[k] = s
    for k, n in _layout(lines).items():
        scores[k] = scores.get(k, 0) + n
    if re.search(r"discharge summary", head, re.I):
        scores["discharge_summary"] += 6
    if re.search(r"histopatholog|cytology|biopsy report", head, re.I):
        scores["pathology"] += 4
    ranked = sorted(scores.items(), key=lambda kv: -kv[1])  # stable: ties keep the order of classifier.json
    top, s1 = ranked[0]
    s2 = ranked[1][1] if len(ranked) > 1 else 0
    alts = [{"type": t, "score": s} for t, s in ranked[1:4] if s > 0]
    if s1 < cfg["min_score"]:
        return TypeGuess("other_medical", rnd(min(0.5, s1 / (cfg["min_score"] * 2))), scores, [{"type": t, "score": s} for t, s in ranked[:3] if s > 0])
    lead = (s1 - s2) / (s1 + 1)
    amount = min(1.0, s1 / 12)
    return TypeGuess(top, rnd(max(0.35, min(0.99, 0.45 * lead + 0.55 * amount))), scores, alts)
