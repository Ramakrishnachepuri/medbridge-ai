"""Standard clinical units, recognised by composition rather than by a closed list.

A unit is accepted when every part of it is a standard quantity: an SI prefix (k, d, c, m, u or mc, n, p, f) on a
base unit of mass, amount, equivalents, osmoles, enzyme or international units or volume (g, mol, eq, osm, U, IU,
kat, L), a counted thing (cells, copies, events, CFU, million, thousand, lakh), a power of ten (x10^3), a time
(s, min, h, hr, day) or a length, area or volume of space (m, cm, mm, m2, 1.73m2, mm3, cumm, hpf), joined by "/".
A small set of whole units that are not compositions (%, mmHg, dB, bpm, METs, ratio, index) is accepted as well.

The point is the reader's misread check: a unit with a letter that is not part of any standard unit (mg/dI,
rng/dL, 9/dL) is still refused, while correctly printed standard units outside the old fixed list (mg/L, ng/dL,
mOsm/kg, mg/g, kU/L, kUA/L, events/hr, million/mL, cells/uL) are read instead of being asked about.
"""

from __future__ import annotations

import re

from .catalog import norm_unit

_PREFIX = ("", "k", "d", "c", "m", "u", "mc", "n", "p", "f")
_BASE = ("g", "mol", "eq", "osm", "u", "iu", "ua", "au", "kat", "l")  # norm_unit lower-cases (mU, mIU, kUA, mEq)
_COUNT = (
    "cells", "cell", "copies", "events", "event", "episodes", "beats", "breaths", "colonies", "cfu", "particles",
    "million", "thousand", "lakh", "lakhs", "units", "unit", "drops", "spermatozoa", "sperm",
)  # fmt: skip
_TIME = ("s", "sec", "min", "h", "hr", "hrs", "hour", "d", "day", "24h", "24hr", "wk", "week")
_SPACE = ("m", "cm", "mm", "um", "m2", "cm2", "mm2", "1.73m2", "m3", "cm3", "mm3", "cumm", "hpf", "lpf", "field", "kg", "g", "mg")
_WHOLE = {
    "%", "mmhg", "cmh2o", "kpa", "db", "dbhl", "bpm", "beats/min", "breaths/min", "mets", "met", "ratio", "index",
    "grade", "score", "ms", "sec", "s", "fl", "pg", "mm", "cm", "kg/m2", "g/cm2", "m/s", "cm/s", "l/s", "l/min",
    "ml/min", "ml/min/1.73m2", "ph",
}  # fmt: skip
_POW10 = re.compile(r"^x?10\^(?:3|6|9|12)$")

# Quantities that can be negative (scores against a reference and differences). A concentration, count, size or
# medicine dose cannot, so only these names may carry a negative value or a negative range bound; a dash before a
# number anywhere else is a separator (a dosing pattern 1-0-1, a phone number, a date), never a sign.
SIGNED_NAMES = re.compile(
    r"\b(?:[tz][\s-]?scores?|base (?:excess|deficit)|sds|sd score|standard deviation score)\b"
    r"|^\s*(?:a|s|c)?be\s*(?:\(\s*(?:b|ecf|vt)\s*\)|ecf|b)?\s*$",  # blood gas base excess printed as BE, BE(B), BE(ecf), ABE, SBE
    re.I,
)


def signed_quantity(name: str | None) -> bool:
    """True when the test ``name`` is a quantity that can be negative (T-score, Z-score, base excess, SDS)."""
    return bool(name) and bool(SIGNED_NAMES.search(name))


def _atom_ok(a: str, denominator: bool) -> bool:
    if not a:
        return False
    if a in _COUNT or _POW10.match(a):
        return not denominator or a in ("cells", "cell")
    if denominator and (a in _TIME or a in _SPACE):
        return True
    for p in sorted(_PREFIX, key=len, reverse=True):
        if a.startswith(p) and a[len(p) :] in _BASE:
            return True
    return False


# A D-dimer unit names the reference material after the unit: FEU (fibrinogen equivalent units) or DDU (D-dimer
# units), printed as a second word ("ug/mL FEU", "ng/mL DDU"). The two are not interchangeable, so the word is kept.
_QUALIFIER = re.compile(r"^(?P<u>.+?)(?:feu|ddu)$")


def standard_unit(unit: str) -> bool:
    """True when ``unit`` is a standard clinical unit (see module doc). Spaces and case are ignored."""
    u = norm_unit(unit or "").replace("μ", "u")
    q = _QUALIFIER.match(u)
    if q and "/" in q.group("u"):
        u = q.group("u")
    if not u or len(u) > 24:
        return False
    if u in _WHOLE:
        return True
    parts = u.split("/")
    if len(parts) > 3:
        return False
    head, rest = parts[0], parts[1:]
    if head and not _atom_ok(head, False) and not (head in _SPACE and rest):  # "mm/hr", "m/s", "mg/g"
        return False
    if not head and not rest:
        return False
    return all(_atom_ok(r, True) for r in rest)
