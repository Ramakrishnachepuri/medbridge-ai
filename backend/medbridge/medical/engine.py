"""The shared Which Doctor engine core (P5.2): how evidence becomes one urgency, one rule floor and one
specialist, for report findings (P5.1 triage, answers 9 to 11) and for symptoms (``guidance``) alike.

Kept separate so the report path and the symptom path cannot drift apart:

- ``combine``: urgency and seriousness are the highest of every piece of evidence; the floor is the highest
  urgency of the red-flag evidence; an emergency is always at least "high" seriousness.
- ``top``: the evidence that decides the specialist (highest urgency, then seriousness, then how direct the
  evidence is, then a specialist over a general physician).
- ``at_least``: raises a tier to the floor, never lowers it (the rule floor).

Rules await clinician review. No model and no personal data are used here.
"""

from __future__ import annotations

from collections.abc import Iterable
from typing import Protocol

from .answers import SERIOUSNESS_ORDER, URGENCY_ORDER

# how direct a piece of evidence is (higher wins a tie at the same urgency and seriousness)
SOURCE_RANK: dict[str, int] = {
    "critical": 5,
    "symptom_red_flag": 5,
    "measure": 4,
    "finding": 3,
    "referral": 3,
    "report": 3,
    "lab": 2,
    "symptom": 2,
    "qualitative": 1,
    "context": 1,
    "possible_critical": 0,
}


class Evidence(Protocol):
    source: str
    specialty: str
    urgency: str
    seriousness: str
    red_flag: str | None


def tier_max(order: dict[str, int], a: str | None, b: str | None) -> str | None:
    if a is None:
        return b
    if b is None:
        return a
    return a if order[a] >= order[b] else b


def at_least(tier: str | None, floor: str | None) -> str | None:
    """The rule floor: a tier is raised to the floor and never lowered."""
    return tier_max(URGENCY_ORDER, tier, floor)


def combine(evidence: Iterable[Evidence]) -> tuple[str, str, str | None, str | None, list[str]]:
    """(urgency, seriousness, urgency_floor, seriousness_floor, red_flags) over all evidence."""
    ev = list(evidence)
    u_floor = s_floor = None
    red: list[str] = []
    for t in ev:
        if t.red_flag:
            red.append(t.red_flag)
            u_floor = tier_max(URGENCY_ORDER, u_floor, t.urgency)
            s_floor = tier_max(SERIOUSNESS_ORDER, s_floor, t.seriousness)
    urgency, seriousness = "routine", "low"
    for t in ev:
        urgency = tier_max(URGENCY_ORDER, urgency, t.urgency)
        seriousness = tier_max(SERIOUSNESS_ORDER, seriousness, t.seriousness)
    if urgency == "emergency":
        seriousness = tier_max(SERIOUSNESS_ORDER, seriousness, "high")
    return urgency, seriousness, u_floor, s_floor, sorted(set(red))


def top(evidence: Iterable[Evidence]):
    """The evidence that decides the specialist, or None when there is none."""
    ev = list(evidence)
    if not ev:
        return None
    return max(ev, key=lambda t: (URGENCY_ORDER[t.urgency], SERIOUSNESS_ORDER[t.seriousness], SOURCE_RANK.get(t.source, 0), t.specialty != "general_physician"))
