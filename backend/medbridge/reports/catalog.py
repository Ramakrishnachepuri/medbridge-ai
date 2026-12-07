"""Lab test catalog: names, aliases, expected units and plain-language descriptions."""

from __future__ import annotations

import difflib
import json
import re
from dataclasses import dataclass
from functools import lru_cache

from ..config import DATA_DIR


@dataclass(frozen=True)
class LabTest:
    id: str
    name: str
    aliases: tuple[str, ...]
    units: tuple[str, ...]
    plausible: tuple[float, float]
    source: str
    about: dict[str, str]


def norm_name(s: str) -> str:
    s = s.lower().replace("haem", "hem").replace("µ", "u")
    s = re.sub(r"[^a-z0-9()+\- ]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def norm_unit(u: str) -> str:
    u = u.strip().replace("µ", "u").replace("μ", "u").replace("³", "^3").replace("⁶", "^6")
    u = u.replace("×", "x").replace(" ", "")
    return u.lower()


@lru_cache
def catalog() -> dict[str, LabTest]:
    raw = json.loads((DATA_DIR / "lab_catalog.json").read_text(encoding="utf-8"))
    out: dict[str, LabTest] = {}
    for t in raw["tests"]:
        out[t["id"]] = LabTest(
            id=t["id"],
            name=t["name"],
            aliases=tuple(norm_name(a) for a in t["aliases"]),
            units=tuple(t["units"]),
            plausible=(float(t["plausible"][0]), float(t["plausible"][1])),
            source=t["source"],
            about=t["about"],
        )
    return out


@lru_cache
def _alias_index() -> dict[str, str]:
    idx: dict[str, str] = {}
    for t in catalog().values():
        for a in t.aliases:
            idx.setdefault(a, t.id)
    return idx


def match_test(raw_name: str) -> LabTest | None:
    """Map a test name as printed on a report to a catalog entry (exact alias, then close match)."""
    idx = _alias_index()
    n = norm_name(raw_name)
    candidates = [n, re.sub(r"\s*\(.*?\)\s*", " ", n).strip(), n.replace("serum ", "").strip()]
    # "LDL Cholesterol (Direct)" -> also try the text inside brackets, e.g. "ALT (SGPT)"
    candidates += [m.strip() for m in re.findall(r"\(([^)]*)\)", n)]
    for c in candidates:
        if c in idx:
            return catalog()[idx[c]]
    close = difflib.get_close_matches(candidates[1] or n, list(idx), n=1, cutoff=0.88)
    return catalog()[idx[close[0]]] if close else None


def unit_known(test: LabTest, unit: str) -> bool:
    nu = norm_unit(unit)
    return any(nu == norm_unit(u) or nu.replace("x", "") == norm_unit(u).replace("x", "") for u in test.units)


def unit_known_primary(test: LabTest, unit: str) -> bool:
    """True when the unit is the catalog's first unit, the one the plausible bounds are written in."""
    return bool(test.units) and norm_unit(unit).replace("x", "") == norm_unit(test.units[0]).replace("x", "")
