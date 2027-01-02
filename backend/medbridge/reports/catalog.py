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


# rc2 lab-code fix (2027-01-02, same rule as frontend/src/demo/parse.ts stripLabCodes): Indian and reference labs print
# their own test code beside the name ("HB001 Haemoglobin", "Haemoglobin [HB001]", "BC045 Vitamin D"). Left in the
# name the row matched no catalogue test, so a critical rule could not apply (held-out fj: Hb 4.2 g/dL silent on the
# clean PDF text route). A code token is capital letters then two or more digits ("HB001", "BC-045"), or a bare number
# of two to six digits (not after a short capital abbreviation, "CA 125"), optionally in brackets; up to two are
# dropped at the start and two at the end. A token that is a word of any catalogue name or a known marker name (B12,
# CA125, CD4, CO2, ...) is never a code, and the code is dropped only when what is left names a catalogue test, so no
# real name is eaten.
_CODE_TOKEN = re.compile(r"^[\[(]?(?=[A-Z0-9-]*\d)(?:[A-Z]{1,5}-?[0-9O]{2,6}[A-Z]?|\d{2,6})[\])]?[:.]?$")
MARKER_TOKENS = frozenset(
    {
        "b12",
        "b6",
        "d2",
        "d3",
        "k2",
        "t3",
        "t4",
        "ft3",
        "ft4",
        "cd3",
        "cd4",
        "cd8",
        "co2",
        "po2",
        "pco2",
        "hco3",
        "ca125",
        "ca153",
        "ca199",
        "ca724",
        "ca27",
        "ca29",
        "hba1c",
        "a1c",
        "apob100",
        "il6",
        "nt-probnp",
    }
)


@lru_cache(maxsize=1)
def _alias_words() -> frozenset[str]:
    out: set[str] = set(MARKER_TOKENS)
    for a in _alias_index():
        for w in a.split(" "):
            out.add(w)
            out.add(w.replace("(", "").replace(")", ""))
    return frozenset(out)


def _is_code(tok: str) -> bool:
    return bool(_CODE_TOKEN.match(tok)) and norm_name(tok).replace("(", "").replace(")", "") not in _alias_words()


def strip_lab_codes(raw_name: str) -> str:
    """The name without the lab's own code tokens at its start or end (see _CODE_TOKEN); the name as given when no
    code is found or nothing with letters would be left."""
    w = raw_name.split()
    i, j = 0, len(w)
    while i < 2 and i < j - 1 and _is_code(w[i]):
        i += 1
    # a bare number after a short capital abbreviation is part of the name ("CA 125"), not a code
    while len(w) - j < 2 and j - 1 > i and _is_code(w[j - 1]) and not (re.fullmatch(r"\d+", w[j - 1]) and re.fullmatch(r"[A-Z]{1,4}", w[j - 2])):
        j -= 1
    rest = w[i:j]
    if (i == 0 and j == len(w)) or not any(re.search(r"[A-Za-z]", t) and not _is_code(t) for t in rest):
        return " ".join(w)
    return " ".join(rest)


def strip_line_codes(line: str) -> str:
    """A report line without up to two lab code tokens at its start when a word with letters follows them
    ("[PT1187] Platelet Count 14 ...", "LB22 0193 Glucose Random 512 ..."): there the code, not the name, would be
    read first, or read as the result. The line as given (spaces tidied) otherwise."""
    w = line.split()
    i = 0
    while i < 2 and i < len(w) - 1 and _is_code(w[i]):
        i += 1
    if i == 0 or not re.match(r"[A-Za-z]", w[i]):
        return " ".join(w)
    return " ".join(w[i:])


def match_test(raw_name: str) -> LabTest | None:
    """Map a test name as printed on a report to a catalog entry (exact alias, then close match). A lab code printed
    beside the name is dropped first when the rest names a test (strip_lab_codes)."""
    bare = strip_lab_codes(raw_name)
    if bare != " ".join(raw_name.split()):
        hit = _match_name(bare)
        if hit is not None:
            return hit
    return _match_name(raw_name)


def _match_name(raw_name: str) -> LabTest | None:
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
