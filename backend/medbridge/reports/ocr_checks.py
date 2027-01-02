"""WS6 part 2 (2027-01-01): Python mirror of frontend/src/app/lib/ocrChecks.ts.

Consistency checks for lab rows read from a photo or scan, tolerant matching of test names the OCR misread, and the
critical-value check. Both sides run the shared cases in data/samples/docintel/ocr_checks_cases.json
(backend/tests/test_ws6_ocr_checks.py and frontend/src/app/lib/ocrChecks.test.ts). Calibrated on development photo
sets only. DRAFT FOR CLINICIAN REVIEW: thresholds are reading heuristics; critical levels come from
data/medical/report_rules.json (awaiting clinician review). Every check only asks ("Check on paper"); nothing is
corrected, removed or hidden.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache
from pathlib import Path

from .catalog import match_test, norm_unit, strip_lab_codes

_DATE = re.compile(r"\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})\b")


def _decimals(s: str) -> int:
    m = re.search(r"\.(\d+)", s)
    return len(m.group(1)) if m else 0


def _insertions(num: str) -> list[float]:
    out: list[float] = []
    for i in range(len(num) + 1):
        for d in range(10):
            s = num[:i] + str(d) + num[i:]
            if re.match(r"^0\d", s) or s.startswith(".") or s.endswith("."):
                continue
            out.append(float(s))
    return out


def _num(value_text: str) -> str:
    m = re.search(r"\d[\d.]*", value_text)
    return (m.group(0) if m else "").rstrip(".")


@lru_cache(maxsize=1)
def _by_unit() -> dict[str, dict]:
    root = Path(__file__).resolve().parents[3]
    tests = json.loads((root / "data/lab_catalog.json").read_text(encoding="utf-8"))["tests"]
    return {t["id"]: t["by_unit"] for t in tests if t.get("by_unit")}


def unit_scale(test_id: str | None, unit: str) -> dict | None:
    """WS6 fix 5 (see unitScale): {"ref": [lo, hi], "plausible": [lo, hi]} for the test in the printed unit, or None
    when the unit is missing or not listed for the test (a missing unit is never guessed)."""
    if not test_id or not (unit or "").strip():
        return None
    by = _by_unit().get(test_id)
    if not by:
        return None
    u = norm_unit(unit)
    return next((v for k, v in by.items() if norm_unit(k) == u), None)


def range_scale_off(lo: float | None, hi: float | None, ref: list[float]) -> float | None:
    """The factor (10, 100, 0.1, 0.01) a printed range is off the catalogue interval for its unit (see rangeScaleOff)."""
    if hi is None or hi <= 0:
        return None
    ratios = [hi / ref[1]] + ([lo / ref[0]] if lo is not None and lo > 0 else [])

    def within(f: float) -> bool:
        return all(f / 2.2 <= x <= f * 2.2 for x in ratios)

    if within(1):
        return None
    return next((f for f in (10, 100, 0.1, 0.01) if within(f)), None)


def consistency_check(row: dict, report_date: str | None = None) -> str | None:
    """The first check a row read by OCR fails, or None (same order and thresholds as consistencyCheck)."""
    num = _num(row["valueText"])
    if not num:
        return None
    value = float(num)
    has_cmp = bool(re.match(r"^\s*(?:[<>]|less|more|greater)", row["valueText"], re.I))
    lo, hi = row.get("refLow"), row.get("refHigh")
    bounds = re.findall(r"\d+(?:\.\d+)?", row.get("refText") or "")
    line = row.get("line") or ""
    if "." not in num:
        for m in _DATE.finditer(line):
            if any(float(p) == value for p in m.groups()):
                return "check_date"
    if report_date and not row.get("unit") and "." not in num and re.match(r"^\d{4}-\d{2}-\d{2}$", report_date) and float(report_date[8:]) == value and not bounds:
        return "check_date"
    if not has_cmp and not row.get("printedFlag") and re.match(r"^[27]\d", num) and len(num.replace(".", "", 1)) >= 3:
        rest = float(num[1:])
        if hi is not None and value > hi * 2 and (lo or 0) / 1.5 <= rest <= hi * 1.5:
            return "check_comparator"
        if hi is None and lo is not None and lo > 0 and value > lo * 3 and lo / 1.5 <= rest <= lo * 3:
            return "check_comparator"
    if lo is not None and hi is not None and len(bounds) >= 2 and all("." not in b for b in bounds) and "." in num and value < lo and lo <= value * 10 <= hi:
        return "check_range_scale"
    # WS6 fix 5: the whole line lost its decimal points (value, range and printed H agree): the printed range is ten or a
    # hundred times off the lab catalogue's usual interval for the printed unit; or the value cannot exist in that unit
    cref = row.get("catalogRef")
    if cref and range_scale_off(lo, hi, cref) is not None:
        return "check_range_scale"
    plaus = row.get("unitPlausible")
    if plaus and not (plaus[0] <= value <= plaus[1]):
        return "check_unit_scale"
    if lo is not None and lo > 0 and value >= 1 and value < lo / 3:
        top = (hi if hi is not None else lo * 3) * 1.5
        if any(lo / 1.5 <= x <= top for x in _insertions(num)):
            return "check_lost_digit"
    if bounds and all("." in b for b in bounds) and _decimals(num) > max(_decimals(b) for b in bounds):
        return "check_decimals"
    last = bounds[-1] if bounds else None
    start = line.rfind(last) + len(last) if last else line.find(num) + len(num)
    tail = _DATE.sub(" ", line[max(start, 0) :])
    em = re.search(r"(?:^|\s)([1-9]\d*(?:\.\d+)?)\s*(?:[HL]\b)?\s*$", tail)
    if em:
        earlier = float(em.group(1))
        if value < earlier / 4 and any(earlier / 2 <= x <= earlier * 2 for x in _insertions(num)):
            return "check_earlier"
        return None
    # an upper-bound-only range ("< 150") and no earlier result: a value under the adult population's typical low end
    # (lab catalogue typical_low) that one more digit brings to it or into the range reads as a lost digit
    typ = row.get("typicalLow")
    if lo is None and hi is not None and typ and value < typ and any(typ <= x <= hi * 1.5 for x in _insertions(num)):
        return "check_lost_digit"
    return None


_DIGIT_LETTER = {"0": "o", "1": "l", "5": "s", "8": "b", "|": "l"}


def _split_name(line: str) -> tuple[str, str] | None:
    m = re.match(r"^(.*?[A-Za-z)+])\s*:?\s+((?:<=|>=|<|>)?\s?\d.*)$", line)
    return (m.group(1), m.group(2)) if m else None


def _alpha(ch: str) -> bool:
    return bool(re.match(r"[A-Za-z]", ch))


def _name_variants(name: str) -> list[str]:
    out: list[str] = []
    words = name.split()
    fixed = []
    for w in words:
        if _alpha_in(w) and re.search(r"[015|8]", w) and not re.match(r"^[A-Za-z]*\d+$", re.sub(r"[()+]", "", w)):
            chars = []
            for i, ch in enumerate(w):
                prev = w[i - 1] if i > 0 else ""
                nxt = w[i + 1] if i + 1 < len(w) else ""
                chars.append(_DIGIT_LETTER[ch] if ch in _DIGIT_LETTER and (_alpha(prev) or _alpha(nxt)) else ch)
            fixed.append("".join(chars))
        else:
            fixed.append(w)
    if " ".join(fixed) != name:
        out.append(" ".join(fixed))
    for i, w in enumerate(fixed):
        if len(w) < 5:
            continue
        for k, c in enumerate(w):
            ch = c.lower()
            if ch not in ("c", "e"):
                continue
            sw = w[:k] + ("e" if ch == "c" else "c") + w[k + 1 :]
            out.append(" ".join(fixed[:i] + [sw] + fixed[i + 1 :]))
    return out


def _alpha_in(w: str) -> bool:
    return bool(re.search(r"[A-Za-z]", w))


def _fix_range(rest: str) -> str:
    rest = re.sub(r"(?:(?<=[\d.])|(?<=\s)|(?<=-)|^)[lI|](?=\d)|(?<=\d)[lI|](?=[\d.])", "1", rest)
    return re.sub(r"(?<=\d)[oO](?=[\d.])|(?<=\d\.)[oO]", "0", rest)


def tolerant_line(line: str) -> dict | None:
    """A line whose test name or range the OCR misread, put back for reading (see tolerantLine)."""
    clean = re.sub(r"\s+", " ", line).strip()
    sp = _split_name(clean)
    if not sp:
        return None
    name, rest = sp
    code = False
    # rc2: the same lab-code rule as match_test (strip_lab_codes), at the start and the end of the name
    uncoded = strip_lab_codes(name)
    if uncoded != name:
        name = uncoded
        code = True
    fixed = _fix_range(rest)
    look_range = fixed != rest
    rest = fixed
    bare = re.sub(r"\s*\([^)]*$", "", name)
    names = [name, bare] if bare != name and bare else [name]
    for n in names:
        if match_test(n):
            return {"line": f"{n} {rest}", "lookalike": look_range} if code or look_range or n != name else None
    for n in names:
        for v in _name_variants(n):
            if match_test(v):
                return {"line": f"{v} {rest}", "lookalike": True}
    return None


@lru_cache(maxsize=1)
def _critical() -> list[dict]:
    root = Path(__file__).resolve().parents[3]
    return json.loads((root / "data/medical/report_rules.json").read_text(encoding="utf-8"))["critical"]


_GLUCOSE_WORD = re.compile(r"\b(?:glucose|sugar)\b")
_GLUCOSE_TIMING = re.compile(r"\brandom\b|\(\s*r\s*\)|\bfasting\b|\(\s*f\s*\)|\bpp\b|\bpost\s*-?\s*prandial\b|\bpostprandial\b|\bpost\s+meal\b|\bafter\s+(?:food|meal)\b")
_NOT_BLOOD = re.compile(r"\b(?:urine|urinary|csf|fluid|stool|dipstick)\b")


def unspecified_glucose(name: str) -> bool:
    """A glucose result printed with no timing (see unspecifiedGlucose); not a urine, CSF or other fluid glucose."""
    n = re.sub(r"\s+", " ", (name or "").lower()).strip()
    return bool(_GLUCOSE_WORD.search(n)) and not _GLUCOSE_TIMING.search(n) and not _NOT_BLOOD.search(n)


def critical_of(row: dict, drafts: bool = False) -> dict | None:
    """The critical rule a row's number meets (see criticalOf). drafts: also apply rules marked draft (awaiting clinician
    review), only for an account that may see area REPORTS (CA-1)."""
    test_id = row.get("testId") or ("glucose_unspecified" if unspecified_glucose(row.get("name") or "") else None)
    if not test_id:
        return None
    num = _num(row["valueText"])
    if not num:
        return None
    cm = re.match(r"^\s*(<=|>=|<|>)", row["valueText"])
    cmp = cm.group(1) if cm else None
    unit = row.get("unit") or ""
    u = norm_unit(unit)
    for rule in _critical():
        if rule["test"] != test_id or (rule.get("draft") and not drafts):
            continue
        known = next((k for k in rule["units"] if norm_unit(k) == u), None)
        factors = list(rule["units"].values())
        factor = rule["units"][known] if known else (factors[0] if factors else 1.0)
        x = float(num) * factor
        below = rule["op"].startswith("<")
        if cmp and cmp.startswith("<") != below:
            continue
        op, lim = rule["op"], rule["value"]
        meets = x < lim if op == "<" else x <= lim if op == "<=" else x > lim if op == ">" else x >= lim
        if not meets:
            continue
        unit_unsure = known is None and (bool(unit.strip()) or len(set(factors)) > 1)
        range_unsure = bool(rule.get("needs_range")) and row.get("refLow") is None and row.get("refHigh") is None
        unsure = bool(row.get("needsCheck")) or bool(row.get("unreadable")) or row.get("value") is None or unit_unsure or range_unsure
        return {"redFlag": rule["red_flag"], "urgency": rule["urgency"], "unsure": unsure}
    return None


def critical_level(rows: list[dict], drafts: bool = False) -> str | None:
    cs = [c for c in (critical_of(r, drafts) for r in rows) if c]
    if any(not c["unsure"] and c["urgency"] == "emergency" for c in cs):
        return "emergency"
    if any(not c["unsure"] for c in cs):
        return "doctor_today"
    return "check_today" if cs else None
