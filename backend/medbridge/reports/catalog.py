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


# Telugu and Devanagari letters are part of a test name (round 5: regional-language reports). Joiners are dropped
# and chandrabindu is read as anusvara, so the common spelling variants of one name compare equal.
NATIVE_LETTERS = "\u0900-\u0963\u0970-\u097f\u0c00-\u0c65\u0c70-\u0c7f"  # letters and signs, not digits or danda
_NATIVE_RUN = re.compile(f"[{NATIVE_LETTERS}]")


def norm_name(s: str) -> str:
    s = s.lower().replace("haem", "hem").replace("µ", "u").replace("\u200c", "").replace("\u200d", "").replace("\u0901", "\u0902")
    s = re.sub(f"[^a-z0-9()+\\- {NATIVE_LETTERS}]+", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _script_parts(n: str) -> list[str]:
    """A bilingual name ("హిమోగ్లోబిన్ (Hemoglobin)", "Total Bilirubin बिलीरुबिन", "ఎస్‌జీపీటీ / एसजीपीटी"): its Latin
    part, its Telugu part and its Devanagari part, each tried on its own."""
    if not _NATIVE_RUN.search(n):
        return []
    out = []
    for keep in (r"[a-z0-9()+\- ]", r"[\u0c00-\u0c7f\- ]", r"[\u0900-\u097f\- ]"):
        part = "".join(ch if re.match(keep, ch) else " " for ch in n)
        part = re.sub(r"\(\s*\)", " ", part)
        part = re.sub(r"\s+", " ", part).strip(" ()-")
        if part:
            out += [part, re.sub(r"^(?:serum|సీరం|सीरम) ", "", part)]
    return out


# Round 6: legacy Indian report spellings of the same unit (gm/dl and gm% are g/dL, i.e. g per 100 mL; lakhs/cumm;
# ESR "mm/1st hr" is mm/hr). Compared equal, so a value in these units is read and the printed spelling is kept.
# Round 7: mg% (mg per 100 mL) is mg/dL (Indian reports print glucose, creatinine, urea, uric acid this way); before,
# such a value was asked about, so a critical glucose or creatinine raised no urgency (found at held-out 9; fixed on dev10).
_UNIT_SAME = {"gm/dl": "g/dl", "gms/dl": "g/dl", "gm%": "g/dl", "gms%": "g/dl", "lakhs/cumm": "lakh/cumm", "mm/1st": "mm/hr", "mm/1sthr": "mm/hr", "mg%": "mg/dl", "mgs%": "mg/dl"}


def norm_unit(u: str) -> str:
    u = u.strip().replace("µ", "u").replace("μ", "u").replace("³", "^3").replace("⁶", "^6")
    u = u.replace("×", "x").replace(" ", "").lower()
    return _UNIT_SAME.get(u, u)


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
            if a:
                idx.setdefault(a, t.id)
    return idx


_GLUCOSE = re.compile(r"\b(?:glucose|sugar)\b")
_TIMING = (
    ("glucose_random", re.compile(r"\brandom\b|\(\s*r\s*\)")),
    ("glucose_fasting", re.compile(r"\bfasting\b|\(\s*f\s*\)")),
    ("glucose_pp", re.compile(r"\bpp\b|\bpost\s*-?\s*prandial\b|\bpostprandial\b|\bpost\s+meal\b|\bafter\s+(?:food|meal)\b")),
)


def _glucose_timing(n: str) -> str | None:
    """Round 7. A glucose name with its timing anywhere ("Blood Glucose (Random)", "Blood Sugar - Fasting", "Glucose,
    Post Prandial") is the test of that timing. Before, the bracket was dropped and the rest ("blood glucose") was
    matched by spelling to the post-meal test, so a random glucose of 512 got no emergency rule (held-out 9 mechanism;
    fixed on dev10). Returns the test id, "" for a glucose name with no timing or more than one (never guessed by
    spelling), or None when the name is not a glucose name."""
    if not _GLUCOSE.search(n):
        return None
    hits = {tid for tid, rx in _TIMING if rx.search(n)}
    return hits.pop() if len(hits) == 1 else ""


def match_test(raw_name: str) -> LabTest | None:
    """Map a test name as printed on a report to a catalog entry (exact alias, then close match)."""
    idx = _alias_index()
    n = norm_name(raw_name)
    candidates = [n, re.sub(r"\s*\(.*?\)\s*", " ", n).strip(), n.replace("serum ", "").strip()]
    # "LDL Cholesterol (Direct)" -> also try the text inside brackets, e.g. "ALT (SGPT)"
    candidates += [m.strip() for m in re.findall(r"\(([^)]*)\)", n)]
    candidates += _script_parts(n)
    for c in candidates:
        if c and c in idx:
            return catalog()[idx[c]]
    timed = _glucose_timing(n)
    if timed is not None:
        return catalog().get(timed) if timed else None
    probe = candidates[1] or n
    close = difflib.get_close_matches(probe, list(idx), n=1, cutoff=0.88)
    if close and _short_token_changed(probe, close[0]):
        return None
    return catalog()[idx[close[0]]] if close else None


def _short_token_changed(name: str, alias: str) -> bool:
    """A close spelling match is refused when it swaps a letter in a short word (4 characters or fewer, same length),
    because short words on a report are abbreviations where one letter is a different test: "Total WBC Count" was
    matched to "total rbc count" and a white cell count was read as red cells (wire-docs synthetic dev finding); the
    same holds for HDL/LDL, ALT/AST, T3/T4. A dropped or added letter ("Platelet Cont") and long words ("hemoglobn")
    keep their spelling tolerance. An unmatched name is asked about, never guessed."""
    a, b = name.split(), alias.split()
    return len(a) == len(b) and any(x != y and len(x) == len(y) <= 4 for x, y in zip(a, b))


def unit_known(test: LabTest, unit: str) -> bool:
    nu = norm_unit(unit)
    return any(nu == norm_unit(u) or nu.replace("x", "") == norm_unit(u).replace("x", "") for u in test.units)


def unit_known_primary(test: LabTest, unit: str) -> bool:
    """True when the unit is the catalog's first unit, the one the plausible bounds are written in."""
    return bool(test.units) and norm_unit(unit).replace("x", "") == norm_unit(test.units[0]).replace("x", "")
