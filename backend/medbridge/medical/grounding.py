"""Number checker (P5.0): every number in an answer or an extraction must be grounded in the source.

Extends the idea of the doctor scribe's note check (``saas/clinical_ai.py`` ``check_note_numbers``) to
documents. Three checks:

1. ``check_text``: every number (with its unit, when one is written) in an answer text must appear in the
   source document, in the knowledge base or fixed template wording, or be a value the checker can
   recompute: the difference of two source numbers with the same unit (including L and mL), or the
   percent change between them. Dates must appear in the source. Anything else is ungrounded.
2. ``check_measurements``: every extracted measurement must point at a source line that exists, its
   value and unit must be on that line, its range must be the printed one, its status must agree with
   the printed range, and its value must be plausible for the test (catalogue bounds).
3. Unit checks: a number written with a unit that the source only has with a different, non-equivalent
   unit is a unit mismatch, not a match.

Pure functions, no network, no model. Synthetic data in tests.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from itertools import combinations

from ..reports.catalog import match_test, norm_unit, unit_known, unit_known_primary
from ..reports.parse import compute_flag, fold_text, normalise_text, parse_range

# Units the checker recognises after a number, longest first so "mL/min/1.73m2" wins over "mL".
_UNITS = [
    "mL/min/1.73 m2",
    "mL/min/1.73m2",
    "x10^3/uL",
    "x10^6/uL",
    "10^3/uL",
    "10^6/uL",
    "million/uL",
    "lakh/cumm",
    "cells/cumm",
    "cells/hpf",
    "/cumm",
    "/hpf",
    "mm/hr",
    "mg/dL",
    "g/dL",
    "ug/dL",
    "mcg/dL",
    "mmol/L",
    "umol/L",
    "mEq/L",
    "mIU/L",
    "uIU/mL",
    "ng/mL",
    "pg/mL",
    "pmol/L",
    "nmol/L",
    "ug/L",
    "g/L",
    "U/L",
    "IU/L",
    "IU",
    "L/s",
    "mmHg",
    "bpm",
    "beats/min",
    "METs",
    "mL",
    "ml",
    "mg",
    "mcg",
    "kg",
    "cm",
    "mm",
    "ms",
    "fL",
    "pg",
    "%",
    "L",
    "g",
    "min",
    "minutes",
    "hours",
    "hour",
    "h",
    "days",
    "day",
    "weeks",
    "week",
    "months",
    "month",
    "years",
    "year",
    "tablets",
    "tablet",
    "puffs",
    "degrees",
]
_UNIT_RX = "|".join(re.escape(u) for u in sorted(_UNITS, key=len, reverse=True))
_DATE_RX = re.compile(
    r"(?<!\d)(?<!\d\.)(\d{4}-\d{2}-\d{2}|\d{1,2}([/.-])\d{1,2}\2\d{4}|\d{1,2}/\d{1,2}/\d{2}|\d{1,2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{4})(?!\d|\.\d)"
)
# A number not glued to letters before it (FEV1, B12, T3 are names, not values) and not part of a word.
_NUM_RX = re.compile(rf"(?<![A-Za-z0-9.^])([<>]=?)?\s?(\d+(?:\.\d+)?)(?![\d])(?!-[A-Za-z])(?:\s{{0,6}}(?:\|\s{{0,4}})?(?:(?:H|L|\*|HIGH|LOW)\s{{1,4}})?({_UNIT_RX}))?(?![A-Za-z])")

_EQUIV = {
    "ml": "ml",
    "l": "l",
    "mcg/dl": "ug/dl",
    "ug/dl": "ug/dl",
    "meq/l": "mmol/l",
    "iu/l": "u/l",
    "beats/min": "bpm",
    "hour": "h",
    "hours": "h",
    "day": "days",
    "week": "weeks",
    "month": "months",
    "year": "years",
    "tablet": "tablets",
    "minutes": "min",
    "10^3/ul": "x10^3/ul",
    "10^6/ul": "x10^6/ul",
    "ml/min/1.73m2": "ml/min/1.73m2",
}
_TIME_UNITS = {"min", "h", "days", "weeks", "months", "years"}


def canon_unit(u: str | None) -> str:
    if not u:
        return ""
    n = norm_unit(u)
    return _EQUIV.get(n, n)


def canon_num(s: str) -> str:
    s = s.replace(",", "")
    if "." in s:
        s = s.rstrip("0").rstrip(".") or "0"
    return s


@dataclass(frozen=True)
class NumberToken:
    text: str
    value: str
    unit: str
    kind: str  # "number" | "date"
    start: int


def extract_numbers(text: str) -> list[NumberToken]:
    """Numbers and dates in a text, with the unit written right after a number (if any)."""
    text = fold_text(text.replace("\u00a0", " "))  # round 5: native digits, dot leaders
    text = re.sub(r"(?<=\d),(?=\d{3}\b)", "", text)
    out: list[NumberToken] = []
    taken: list[tuple[int, int]] = []
    for m in _DATE_RX.finditer(text):
        out.append(NumberToken(m.group(1), m.group(1), "", "date", m.start()))
        taken.append((m.start(), m.end()))
    for m in _NUM_RX.finditer(text):
        s = m.start(2)
        if any(a <= s < b for a, b in taken):
            continue
        out.append(NumberToken(m.group(0).strip(), canon_num(m.group(2)), canon_unit(m.group(3)), "number", s))
    out.sort(key=lambda t: t.start)
    return out


@dataclass
class SourceIndex:
    """Numbers, units and dates available in the source and the allowed extras."""

    pairs: set[tuple[str, str]] = field(default_factory=set)
    values: set[str] = field(default_factory=set)
    dates: set[str] = field(default_factory=set)
    derived: set[tuple[str, str]] = field(default_factory=set)
    # values printed with a bare "L" or "H" after them: a low/high flag or litres/hours, cannot tell which
    flag_or_unit: set[str] = field(default_factory=set)

    @classmethod
    def build(cls, source_text: str, extra_texts: list[str] | None = None, derive: bool = True) -> SourceIndex:
        idx = cls()
        toks = extract_numbers(source_text)
        for t in toks:
            if t.kind == "date":
                idx.dates.add(_canon_date(t.value))
            else:
                idx.pairs.add((t.value, t.unit))
                idx.values.add(t.value)
                if re.search(r"\s[LH]$", t.text):
                    idx.flag_or_unit.add(t.value)
        for extra in extra_texts or []:
            for t in extract_numbers(extra):
                if t.kind == "date":
                    idx.dates.add(_canon_date(t.value))
                else:
                    idx.pairs.add((t.value, t.unit))
                    idx.values.add(t.value)
        if derive:
            idx._derive([t for t in toks if t.kind == "number"])
        return idx

    def _derive(self, toks: list[NumberToken]) -> None:
        """Differences and percent changes between two printed values of the same measure.

        Pairs are values with the same unit, or a bare value (unit in a column header) with a value
        that carries a unit, and only when they are of similar size (a before and after comparison),
        so that small integers are not grounded by accident.
        """
        vals = [(float(t.value), t.unit) for t in toks if t.unit not in _TIME_UNITS][:400]
        seen = set()
        for (a, ua), (b, ub) in combinations(sorted(set(vals)), 2):
            if ua != ub and ua and ub:
                continue
            lo, hi = min(a, b), max(a, b)
            if lo <= 0 or hi / lo > 2.0:
                continue
            units = {ua or ub}
            if (lo, hi, frozenset(units)) in seen:
                continue
            seen.add((lo, hi, frozenset(units)))
            d = hi - lo
            for unit in units:
                for nd in (0, 1, 2, 3):
                    self.derived.add((canon_num(f"{d:.{nd}f}"), unit))
                if unit in ("l", ""):
                    self.derived.add((canon_num(f"{d * 1000:.0f}"), "ml"))
                for base in (lo, hi):
                    for nd in (0, 1):
                        self.derived.add((canon_num(f"{d / base * 100:.{nd}f}"), "%"))

    def grounded(self, tok: NumberToken) -> str:
        """'source' | 'derived' | 'unit_mismatch' | 'date_missing' | 'ungrounded'."""
        if tok.kind == "date":
            return "source" if _canon_date(tok.value) in self.dates else "date_missing"
        if tok.unit:
            if (tok.value, tok.unit) in self.pairs:
                return "source"
            if (tok.value, tok.unit) in self.derived:
                return "derived"
            if (tok.value, "") in self.pairs or (tok.value in self.flag_or_unit and tok.unit not in ("l", "ml", "h", "min")):
                return "source"  # printed bare in a table column whose header carries the unit
            if tok.value in self.values:
                return "unit_mismatch"
            return "ungrounded"
        if tok.value in self.values:
            return "source"
        if any(v == tok.value for v, _ in self.derived):
            return "derived"
        return "ungrounded"


_MONTHS = {m: i for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"], start=1)}


def _canon_date(s: str) -> str:
    m = re.match(r"(\d{4})-(\d{2})-(\d{2})$", s)
    if m:
        return f"{int(m.group(1)):04d}-{int(m.group(2)):02d}-{int(m.group(3)):02d}"
    m = re.match(r"(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$", s)
    if m:
        y = int(m.group(3))
        y = y + 2000 if y < 100 else y
        return f"{y:04d}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    m = re.match(r"(\d{1,2}) ([A-Za-z]{3})[a-z]* (\d{4})$", s)
    if m and m.group(2).lower() in _MONTHS:
        return f"{int(m.group(3)):04d}-{_MONTHS[m.group(2).lower()]:02d}-{int(m.group(1)):02d}"
    return s


@dataclass
class GroundingResult:
    checked: int = 0
    grounded: int = 0
    derived: int = 0
    ungrounded: list[str] = field(default_factory=list)
    unit_mismatches: list[str] = field(default_factory=list)
    missing_dates: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not (self.ungrounded or self.unit_mismatches or self.missing_dates)

    def merge(self, other: GroundingResult) -> GroundingResult:
        self.checked += other.checked
        self.grounded += other.grounded
        self.derived += other.derived
        self.ungrounded += other.ungrounded
        self.unit_mismatches += other.unit_mismatches
        self.missing_dates += other.missing_dates
        return self


# Fixed wording the schema itself uses (urgency tiers); numbers in it are allowed everywhere.
TEMPLATE_TEXTS = ["See a doctor within 24 hours.", "See a doctor within 1 to 2 weeks.", "3 to 5 next steps, 3 to 6 questions"]


def check_text(text: str, index: SourceIndex, where: str = "") -> GroundingResult:
    res = GroundingResult()
    for tok in extract_numbers(text):
        res.checked += 1
        g = index.grounded(tok)
        label = f"{where}:{tok.text}" if where else tok.text
        if g == "source":
            res.grounded += 1
        elif g == "derived":
            res.grounded += 1
            res.derived += 1
        elif g == "unit_mismatch":
            res.unit_mismatches.append(label)
        elif g == "date_missing":
            res.missing_dates.append(label)
        else:
            res.ungrounded.append(label)
    return res


def check_answers(answers, source_text: str, kb_texts: list[str] | None = None) -> GroundingResult:
    """Ground every visible text of a validated ``FourteenAnswers`` against the source document."""
    index = SourceIndex.build(source_text, (kb_texts or []) + TEMPLATE_TEXTS)
    res = GroundingResult()
    for f, text in answers.texts():
        res.merge(check_text(text, index, f))
    for i, m in enumerate(answers.a5_measurements.items):
        if m.value is not None:
            v = (m.value_text or f"{m.value:g}").lstrip("<>= ")
            res.merge(check_text(f"{v} {m.unit}".strip(), index, f"a5_measurements[{i}]"))
    return res


def _ws(s: str) -> str:
    return re.sub(r"\s+", " ", s.replace("|", " ")).strip().lower()


def _num_in(value_text: str, line: str) -> bool:
    v = canon_num(value_text.lstrip("<>= "))
    return any(t.value == v for t in extract_numbers(line) if t.kind == "number")


@dataclass
class MeasurementIssue:
    name: str
    code: str  # line_not_found | value_not_on_line | unit_not_on_line | range_not_printed | status_mismatch | implausible | unexpected_unit
    detail: str


def check_measurement(m: dict, pages: list[str]) -> list[MeasurementIssue]:
    """Check one extracted measurement (dict with the ``Measurement`` fields) against the source pages."""
    name = m.get("name", "?")
    issues: list[MeasurementIssue] = []
    value = m.get("value")
    if value is None:
        return issues  # unreadable stays empty: nothing to ground
    page_no = int(m.get("source_page") or 1)
    page = pages[page_no - 1] if 1 <= page_no <= len(pages) else ""
    line = m.get("source_line")
    value_text = m.get("value_text") or f"{value:g}"
    if line:
        if _ws(line) not in _ws(page) and _ws(line) not in _ws(normalise_text(page)):
            issues.append(MeasurementIssue(name, "line_not_found", f"source line not on page {page_no}"))
            line = None
    if line is None:
        hay = page
    else:
        hay = line
    if not _num_in(value_text, hay):
        issues.append(MeasurementIssue(name, "value_not_on_line", f"{value_text} not found in the source"))
    unit = m.get("unit") or ""
    if unit and norm_unit(unit) not in norm_unit(hay.replace(" ", "")):
        issues.append(MeasurementIssue(name, "unit_not_on_line", f"{unit} not printed with the value"))
    lo, hi = m.get("range_low"), m.get("range_high")
    for b in (lo, hi):
        if b is not None and not _num_in(f"{b:g}", hay):
            issues.append(MeasurementIssue(name, "range_not_printed", f"range bound {b:g} not printed"))
    status = m.get("status")
    if m.get("range_text") and status in ("low", "normal", "high"):
        ref = parse_range(m["range_text"])
        if ref is not None:
            cmp = value_text[0] if value_text[:1] in "<>" else None
            expected = compute_flag(float(value), ref, cmp)
            if expected != "unknown" and expected != status:
                issues.append(MeasurementIssue(name, "status_mismatch", f"status {status} but the printed range gives {expected}"))
    test = match_test(name)
    if test is not None:
        if unit and not unit_known(test, unit):
            issues.append(MeasurementIssue(name, "unexpected_unit", f"{unit} is not an expected unit for {test.name}"))
        lo_p, hi_p = test.plausible
        if (not unit or unit_known_primary(test, unit)) and not (lo_p <= float(value) <= hi_p):
            issues.append(MeasurementIssue(name, "implausible", f"{value:g} is outside plausible bounds {lo_p:g} to {hi_p:g}"))
    return issues


def check_measurements(items: list[dict], pages: list[str]) -> list[MeasurementIssue]:
    out: list[MeasurementIssue] = []
    for m in items:
        out.extend(check_measurement(m, pages))
    return out
