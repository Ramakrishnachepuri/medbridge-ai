"""Clinician-reference comparison kit (owner approval section 15: "compare against clinician-reviewed reference answers";
assessment 23.8; requirement 11.1 and 11.12). Built now so the clinical reviewers can start the day they are named;
it does not replace them and it never decides a release.

* ``blind_kit``: the reviewers see each MedBridge answer under a random item id, shuffled, with no document id,
  engine, adapter, version or system name, so they score blind; the key that maps items back stays with the build.
* ``score``: agreement of MedBridge with the gold answers (specialty, urgency, red flag) per category, each with a
  Wilson 95% interval; red-flag misses (gold says red flag, MedBridge did not); the four-part rubric (correct,
  specific, complete, readable; 1 to 5) per reviewer and the share of items both reviewers rated within one point.
* ``status``: a red-flag miss blocks; synthetic or unreviewed data is only a dry run; fewer than two distinct
  clinicians per item is incomplete; otherwise the agreement is reported for the clinical reviewer's decision.
  There is no "validated" status: that decision is the reviewer's sign-off, outside this code (D10 B).
"""

from __future__ import annotations

import math
import random
import secrets
from collections import defaultdict

RUBRIC = ("correct", "specific", "complete", "readable")
HIDDEN = ("doc_id", "document_id", "engine", "adapter", "version", "model", "system", "kb_version", "harness")
STATUSES = (
    "blocked: red-flag miss",
    "dry run: synthetic or unreviewed data, not clinical validation",
    "incomplete: two clinician ratings needed per item",
    "agreement reported: decision by the clinical reviewer",
)


def wilson(k: int, n: int, z: float = 1.959964) -> tuple[float, float] | None:
    """Wilson score interval for k successes in n trials (95% by default); None when n is 0."""
    if n == 0:
        return None
    p = k / n
    d = 1 + z * z / n
    c = (p + z * z / (2 * n)) / d
    h = z * math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d
    return (round(max(0.0, c - h), 4), round(min(1.0, c + h), 4))


def blind_kit(items: list[dict], seed: int | None = None) -> tuple[list[dict], dict[str, str]]:
    """``items``: {doc_id, category, answer_text}. Returns (kit for the reviewers, key item_id -> doc_id)."""
    rng = random.Random(seed) if seed is not None else random.SystemRandom()
    order = list(items)
    rng.shuffle(order)
    kit, key = [], {}
    for it in order:
        iid = f"{rng.getrandbits(64):016x}" if seed is not None else secrets.token_hex(8)
        key[iid] = it["doc_id"]
        kit.append({"item_id": iid, "category": it["category"], "answer_text": it["answer_text"]})
    for k in kit:
        assert not any(h in k for h in HIDDEN)
    return kit, key


def _agree(gold: dict, mine: dict, field: str) -> bool:
    return str(gold.get(field) or "").strip().lower() == str(mine.get(field) or "").strip().lower()


def score(gold: dict[str, dict], system: dict[str, dict], ratings: list[dict], key: dict[str, str]) -> dict:
    """``gold`` and ``system``: doc_id -> {category, specialty, urgency, red_flag}. ``ratings``: {item_id, reviewer,
    correct, specific, complete, readable} with scores 1 to 5. ``key``: from ``blind_kit``."""
    for r in ratings:
        for f in RUBRIC:
            if not isinstance(r.get(f), int) or not 1 <= r[f] <= 5:
                raise ValueError(f"rating {r.get('item_id')}: {f} must be an integer 1 to 5")
        if r["item_id"] not in key:
            raise ValueError(f"rating for an unknown item {r['item_id']}")
    by_cat: dict[str, dict] = defaultdict(lambda: {"n": 0, "specialty": 0, "urgency": 0, "red_flag": 0})
    misses = []
    for doc, g in gold.items():
        s = system.get(doc, {})
        c = by_cat[g["category"]]
        c["n"] += 1
        c["specialty"] += _agree(g, s, "specialty")
        c["urgency"] += _agree(g, s, "urgency")
        c["red_flag"] += bool(g.get("red_flag")) == bool(s.get("red_flag"))
        if g.get("red_flag") and not s.get("red_flag"):
            misses.append(doc)
    cats = {}
    for cat, c in sorted(by_cat.items()):
        cats[cat] = {"n": c["n"]} | {f: {"agree": c[f], "pct": round(100 * c[f] / c["n"], 2), "ci95": wilson(c[f], c["n"])} for f in ("specialty", "urgency", "red_flag")}
    per_item: dict[str, list[dict]] = defaultdict(list)
    for r in ratings:
        per_item[r["item_id"]].append(r)
    rubric = {f: round(sum(r[f] for r in ratings) / len(ratings), 2) if ratings else None for f in RUBRIC}
    pairs = [(rs[0], rs[1]) for rs in per_item.values() if len({x["reviewer"] for x in rs}) >= 2]
    within_one = sum(all(abs(a[f] - b[f]) <= 1 for f in RUBRIC) for a, b in pairs)
    return {
        "categories": cats,
        "red_flag_misses": sorted(misses),
        "rubric_mean": rubric,
        "items": len(key),
        "items_with_two_reviewers": len(pairs),
        "reviewer_within_one_point": {"agree": within_one, "of": len(pairs), "ci95": wilson(within_one, len(pairs))},
        "reviewers": sorted({r["reviewer"] for r in ratings}),
    }


def status(result: dict, data_class: str, reviewers: dict[str, str]) -> str:
    """``reviewers``: reviewer id -> role (clinician, pharmacist, ...). Never returns a validation."""
    if result["red_flag_misses"]:
        return STATUSES[0]
    if data_class != "clinician_reviewed":
        return STATUSES[1]
    clinicians = {r for r in result["reviewers"] if reviewers.get(r) == "clinician"}
    if len(clinicians) < 2 or result["items_with_two_reviewers"] < result["items"]:
        return STATUSES[2]
    return STATUSES[3]
