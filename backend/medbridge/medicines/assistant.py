"""Medicine Assistant: ingredients, uses, side effects, warnings and label-stated interactions.

Every item carries the exact source URL it came from. Sentences that mention doses, amounts or
schedules are removed on purpose: MedBridge AI never gives dosing advice.
"""

from __future__ import annotations

import itertools
import json
import re
from functools import lru_cache

from ..agent.writer import split_sentences
from ..config import DATA_DIR
from .sources import get_medicine

DOSE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:mg|mcg|µg|μg|g|gram|grams|ml|mL|units?|iu|IU|tablets?|capsules?|puffs?|drops?)\b"
    r"|\b(?:once|twice|three times|four times) (?:a |per )?(?:day|daily|week)\b|\bevery \d+ (?:to \d+ )?hours\b|\bdos(?:e|es|age|ing)\b(?![- ](?:related|dependent))",
    re.I,
)
SECTION_NUM = re.compile(r"^\s*(?:\d+(?:\.\d+)*\s+)?[A-Z][A-Z &/,-]{3,}\s+")  # "6 ADVERSE REACTIONS " prefixes
SKIP = re.compile(r"to report suspected|clinical trials are conducted|described below and elsewhere|elsewhere in the labeling|^see full prescribing", re.I)
HEADING_NUM = re.compile(r"(?:^|(?<=\s))\d+(?:\.\d+)+\s+")
XREF = re.compile(r"\[\s*see [^\]]*\]|\(\s*\d+(?:\.\d+)*\s*(?:,\s*\d+(?:\.\d+)*\s*)*\)")


@lru_cache
def terms() -> dict[str, list[str]]:
    return json.loads((DATA_DIR / "medicine_terms.json").read_text(encoding="utf-8"))["terms"]


def clean_label_text(text: str) -> str:
    text = SECTION_NUM.sub("", text.strip())
    text = XREF.sub("", text)
    text = HEADING_NUM.sub("", text)
    text = re.sub(r"\s+", " ", text).replace(" .", ".").replace(" ,", ",")
    return text.strip()


def safe_sentences(text: str, limit: int = 3, prefer: str | None = None) -> tuple[list[str], int]:
    """Up to `limit` sentences without dose information. Returns (sentences, number hidden)."""
    sents = []
    for s in split_sentences(clean_label_text(text)):
        m = re.search(r"\b(?:the )?(?:most )?common adverse reactions\b", s, re.I)
        if prefer and m and m.start() > 0:
            s = s[m.start() :]
            s = s[0].upper() + s[1:]
        if 25 <= len(s) <= 420 and not SKIP.search(s):
            sents.append(s)
    hidden = sum(1 for s in sents if DOSE.search(s))
    ok = [s for s in sents if not DOSE.search(s)]
    if prefer:
        preferred = [s for s in ok if re.search(prefer, s, re.I)]
        if preferred:
            ok = preferred[:2]
    return ok[:limit], hidden


def _item(text: str, url: str, source: str) -> dict:
    return {"text": text, "source": source, "url": url}


def medicine_view(name: str, live: bool | None = None) -> dict:
    data, origin = get_medicine(name, live=live)
    if data is None:
        return {
            "name": name,
            "found": False,
            "origin": origin,
            "message": "This medicine is not in the offline cache. Turn on live lookups or add it with scripts/fetch_medicines.py.",
        }
    rx, fda, mp = data["rxnav"], data["openfda"], data["medlineplus"]
    out: dict = {
        "name": name,
        "found": rx.get("found") or fda.get("found"),
        "origin": origin,
        "fetched_at": data["fetched_at"],
        "sections": {},
        "sources": [],
        "hidden_dose_sentences": 0,
    }
    if rx.get("found"):
        out["rxcui"] = rx["rxcui"]
        out["ingredients"] = [_item(i, rx["related_url"], "RxNorm (RxNav)") for i in rx["ingredients"]]
        out["brands"] = rx["brands"]
        out["sources"].append({"name": "RxNorm via RxNav", "url": rx["related_url"]})
    if fda.get("found"):
        url = fda["label_url"]
        sec = fda["sections"]
        hidden = 0

        def take(keys: list[str], limit: int, prefer: str | None = None) -> list[dict]:
            nonlocal hidden
            for k in keys:
                if k in sec:
                    sents, h = safe_sentences(sec[k], limit, prefer)
                    hidden += h
                    if sents:
                        return [_item(s, url, f"FDA label: {k.replace('_', ' ')}") for s in sents]
            return []

        out["sections"]["uses"] = take(["indications_and_usage", "purpose"], 3)
        out["sections"]["side_effects"] = take(["adverse_reactions", "stop_use"], 3, prefer=r"most common|commonly")
        out["sections"]["warnings"] = take(["boxed_warning", "warnings_and_cautions", "warnings"], 3)
        out["hidden_dose_sentences"] = hidden
        out["label"] = {k: fda.get(k) for k in ("generic_name", "brand_name", "manufacturer", "product_type", "effective_time", "set_id")}
        out["sources"].append({"name": "openFDA drug label", "url": url})
        if fda.get("dailymed_url"):
            out["sources"].append({"name": "DailyMed (same label)", "url": fda["dailymed_url"]})
    else:
        out["label_missing"] = "No single-ingredient FDA drug label was found for this name. Dietary supplements such as vitamins usually do not have FDA drug labels."
    for ln in mp.get("links") or []:
        out["sources"].append({"name": f"MedlinePlus: {ln['title']}", "url": ln["url"]})
    return out


def label_mentions(a: dict, b_name: str) -> list[dict]:
    """Sentences in medicine A's label interaction text that mention medicine B (or its class)."""
    fda = a["openfda"]
    if not fda.get("found"):
        return []
    sec = fda["sections"]
    keys = [k for k in ("drug_interactions", "ask_doctor_or_pharmacist", "do_not_use", "warnings", "warnings_and_cautions") if k in sec]
    needles = terms().get(b_name, [b_name])
    found: list[dict] = []
    seen: set[str] = set()
    for k in keys:
        for s in split_sentences(clean_label_text(sec[k])):
            low = s.lower()
            hit = next((n for n in needles if re.search(rf"\b{re.escape(n)}\b", low)), None)
            if not hit or s in seen:
                continue
            seen.add(s)
            found.append(
                {
                    "text": s if not DOSE.search(s) else None,
                    "dose_hidden": bool(DOSE.search(s)),
                    "matched": hit,
                    "section": k.replace("_", " "),
                    "url": fda["label_url"],
                }
            )
    return found[:4]


def interactions(names: list[str], live: bool | None = None) -> list[dict]:
    loaded = {}
    for n in names:
        d, _ = get_medicine(n, live=live)
        if d:
            loaded[n] = d
    pairs = []
    for a, b in itertools.combinations(sorted(loaded), 2):
        ab = label_mentions(loaded[a], b)
        ba = label_mentions(loaded[b], a)
        pairs.append({"a": a, "b": b, "a_label_mentions_b": ab, "b_label_mentions_a": ba, "mentioned": bool(ab or ba)})
    return pairs
