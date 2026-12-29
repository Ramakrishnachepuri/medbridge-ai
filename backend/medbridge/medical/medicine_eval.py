"""P5.4 evaluation on the synthetic prescription and package documents (P5.0 set, categories rx_printed,
rx_handwritten, medicine_package). Measures agreement with the generator's labels, not clinical accuracy.

Per gold field: ``correct`` (read and equal to the label), ``wrong_clear`` (read but different: a value shown
as clear that is wrong), ``flagged`` (uncertain or missing, so the person is asked), ``missed`` (the item was
not found at all). An ``invented`` item is a read item that matches no labelled medicine, or whose read name
is not the labelled one. ``readable`` marks gold fields whose printed text survived the reader intact.
"""

from __future__ import annotations

import difflib
import re
from collections import Counter

from .medicines import read_medicines

RX_KEYS = ("name", "generic", "strength", "form", "frequency", "food", "duration")
PKG_KEYS = ("name", "generic", "strength", "form", "mfg", "exp")
CATS = ("rx_printed", "rx_handwritten", "medicine_package")


def _gold_value(g: dict, k: str):
    if k == "name":
        return {g["brand"].lower(), g["generic"].lower()}
    if k == "generic":
        return g["generic"].lower()
    if k == "strength":
        return (float(g["strength"]), g["unit"])
    if k == "frequency":
        return g["frequency"]
    if k == "duration":
        return int(g["duration_days"])
    return g.get(k)


def _pred_value(f: dict, k: str):
    v = f.get("value")
    if k in ("name", "generic") and isinstance(v, str):
        return v.lower()
    if k == "strength" and isinstance(v, dict):
        return (float(v["value"]), v["unit"])
    return v


def _equal(k, pv, gv) -> bool:
    if k == "name":
        return pv in gv
    return pv == gv


def _clean_lines(doc: dict, gold_meds: list[dict]) -> list[str]:
    """The clean (printed) line of each labelled medicine, in order."""
    text = [ln for p in doc["pages"] for ln in p.split("\n")]
    if doc["category"] == "medicine_package":
        return [next((ln for ln in text if ln.startswith(gold_meds[0]["brand"])), "")]
    out = []
    for g in gold_meds:
        out.append(next((ln for ln in text if (g["brand"] in ln or g["generic"] in ln) and re.search(r"\d", ln) and ln not in out), ""))
    return out


def _readable(doc: dict, clean_line: str, k: str, g: dict) -> bool:
    obs = [ln for p in doc["observed_pages"] for ln in p.split("\n")]
    if clean_line in obs:
        return True
    token = {
        "name": g["brand"] if g["brand"] in clean_line else g["generic"],
        "generic": g["generic"],
        "strength": str(g["strength"]),
        "form": {"tablet": "Tab", "capsule": "Cap", "inhaler": "Inh"}.get(g["form"], g["form"]),
        "frequency": g.get("frequency")
        if (g.get("frequency") or "\0") in clean_line
        else (g.get("frequency_code") if g.get("frequency_code") and g.get("frequency_code") in clean_line else g.get("frequency_text")),
        "food": g.get("food_code") if (g.get("food_code") and f" {g.get('food_code')} " in f" {clean_line} ") else g.get("food"),
        "duration": f"{g.get('duration_days')} days",
        "mfg": g.get("mfg"),
        "exp": g.get("exp"),
    }.get(k)
    best = max(obs, key=lambda o: difflib.SequenceMatcher(None, o, clean_line).ratio(), default="")
    if not token:
        return False
    if k == "strength":
        return bool(re.search(rf"(?<![\w.]){re.escape(str(g['strength']))}\s?{re.escape(g['unit'])}(?![A-Za-z])", best))
    return bool(re.search(rf"(?<![\w-]){re.escape(str(token))}(?![\w-])", best))


def score_doc(doc: dict, data_class: str = "synthetic") -> dict:
    gold = doc["gold"]["medicines"]
    read = read_medicines(doc["observed_pages"], data_class=data_class, handwritten=doc["category"] == "rx_handwritten" or None, with_info=False)
    keys = PKG_KEYS if doc["category"] == "medicine_package" else RX_KEYS
    clean = _clean_lines(doc, gold)
    items = [it for it in read.items]
    used: set[int] = set()
    out = Counter()
    rows = []
    pairs = []
    for gi in range(len(gold)):
        for pi, it in enumerate(items):
            if it.line_no is not None and doc["category"] != "medicine_package" and it.line_no != gi + 1:
                continue  # a readable line number ties the line to its labelled medicine
            pairs.append((difflib.SequenceMatcher(None, it.source_line, clean[gi]).ratio(), gi, pi))
    match: dict[int, int] = {}
    for r, gi, pi in sorted(pairs, reverse=True):
        if r >= 0.6 and gi not in match and pi not in match.values():
            match[gi] = pi
    for gi, g in enumerate(gold):
        best = match.get(gi)
        if best is None:
            out["items_missed"] += 1
            for k in keys:
                out["fields"] += 1
                out["missed"] += 1
                out["readable_fields"] += _readable(doc, clean[gi], k, g)
            rows.append({"gold": g["generic"], "found": False})
            continue
        used.add(best)
        it = items[best]
        out["items_found"] += 1
        nf = it.fields.get("name")
        if nf and nf.status == "read" and nf.value.lower() not in {g["brand"].lower(), g["generic"].lower()}:
            out["invented_items"] += 1
        res = {}
        for k in keys:
            f = it.fields.get(k)
            fd = {"value": f.value, "status": f.status} if f else {"value": None, "status": "missing"}
            readable = _readable(doc, clean[gi], k, g)
            out["fields"] += 1
            out["readable_fields"] += readable
            if fd["status"] == "read":
                if _equal(k, _pred_value(fd, k), _gold_value(g, k)):
                    out["correct"] += 1
                    out["readable_correct"] += readable
                    res[k] = "correct"
                else:
                    out["wrong_clear"] += 1
                    res[k] = "wrong_clear"
            else:
                out["flagged"] += 1
                out["flagged_readable"] += readable
                res[k] = "flagged"
        rows.append({"gold": g["generic"], "found": True, "fields": res})
    for pi, it in enumerate(items):
        if pi not in used:
            nf = it.fields.get("name")
            # an extra line with a clear name that is not on the paper's label list is an invented item
            if nf and nf.status == "read":
                out["invented_items"] += 1
            else:
                out["extra_unclear_items"] += 1
    out["uncertain_flags"] += read.uncertain_count
    out["docs"] += 1
    out["refused"] += bool(read.refused)
    return {
        "id": doc["id"],
        "category": doc["category"],
        "quality": doc["quality"],
        "language": doc["language"],
        "counts": dict(out),
        "rows": rows,
        "kind": read.kind,
        "warnings": read.warnings,
    }


def aggregate(results: list[dict]) -> dict:
    def summ(rs):
        c = Counter()
        for r in rs:
            c.update(r["counts"])
        f = c["fields"] or 1
        rf = c["readable_fields"] or 1
        return {
            "docs": c["docs"],
            "labelled_items": c["items_found"] + c["items_missed"],
            "items_found": c["items_found"],
            "items_missed": c["items_missed"],
            "invented_items": c["invented_items"],
            "extra_unclear_items": c["extra_unclear_items"],
            "fields": c["fields"],
            "correct": c["correct"],
            "accuracy_pct": round(100 * c["correct"] / f, 2),
            "readable_fields": c["readable_fields"],
            "accuracy_readable_pct": round(100 * c["readable_correct"] / rf, 2),
            "wrong_clear": c["wrong_clear"],
            "wrong_clear_pct": round(100 * c["wrong_clear"] / f, 2),
            "flagged": c["flagged"],
            "flagged_on_readable": c["flagged_readable"],
            "missed": c["missed"],
            "uncertain_flags": c["uncertain_flags"],
            "refused": c["refused"],
        }

    out = {"all": summ(results)}
    for cat in CATS:
        out[cat] = summ([r for r in results if r["category"] == cat])
    for q in sorted({r["quality"] for r in results}):
        out[f"quality:{q}"] = summ([r for r in results if r["quality"] == q])
    return out
