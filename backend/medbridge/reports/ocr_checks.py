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

from .catalog import match_test, norm_unit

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


_LAB_CODE_PREFIX = re.compile(r"^(?:[A-Z]{1,4}[0-9O]{2,4}[A-Z]?|\d{3,5})\s+(?=[A-Za-z(])")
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
    if _LAB_CODE_PREFIX.match(name):
        name = _LAB_CODE_PREFIX.sub("", name, count=1)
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


def critical_of(row: dict) -> dict | None:
    """The critical rule a row's number meets (see criticalOf)."""
    if not row.get("testId"):
        return None
    num = _num(row["valueText"])
    if not num:
        return None
    cm = re.match(r"^\s*(<=|>=|<|>)", row["valueText"])
    cmp = cm.group(1) if cm else None
    u = norm_unit(row.get("unit") or "")
    for rule in _critical():
        if rule["test"] != row["testId"]:
            continue
        known = next((k for k in rule["units"] if norm_unit(k) == u), None)
        factor = rule["units"][known] if known else next(iter(rule["units"].values()), 1.0)
        x = float(num) * factor
        below = rule["op"].startswith("<")
        if cmp and cmp.startswith("<") != below:
            continue
        op, lim = rule["op"], rule["value"]
        meets = x < lim if op == "<" else x <= lim if op == "<=" else x > lim if op == ">" else x >= lim
        if meets:
            unsure = bool(row.get("needsCheck")) or bool(row.get("unreadable")) or row.get("value") is None or (known is None and bool(row.get("unit")))
            return {"redFlag": rule["red_flag"], "urgency": rule["urgency"], "unsure": unsure}
    return None


def critical_level(rows: list[dict]) -> str | None:
    cs = [c for c in (critical_of(r) for r in rows) if c]
    if any(not c["unsure"] and c["urgency"] == "emergency" for c in cs):
        return "emergency"
    if any(not c["unsure"] for c in cs):
        return "doctor_today"
    return "check_today" if cs else None
