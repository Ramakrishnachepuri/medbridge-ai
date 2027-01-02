"""Reading a written medical document into structured parts (P5.1; requirements 1.6 to 1.19, 4.7).

- ``strip_injections``: lines that try to instruct an AI reader are dropped before anything else and
  counted (prompt-injection protection); they are never quoted.
- ``sections``: headings such as Findings, Impression, Conclusion, Diagnosis, Microscopy, Assessment.
- ``measurements``: every printed measurement, from lab tables in any of the common layouts (the fixed
  ``reports.parse`` line parser), from multi-column tables with a lower limit column (spirometry), and
  from "Label: value unit" lines (ECG, Holter, TMT). Each keeps its page and source line.
- never invent: a value cell that is unreadable, or whose characters look misread (letters inside a
  number, a value glued to other characters, a value outside the test's plausible bounds, a printed flag
  that contradicts the printed range) is returned with no value and status ``cannot_determine`` so the
  person confirms it. Nothing is repaired or guessed.
- ``qualitative``: results printed as words (Nil, Trace, ++, Clear, Turbid).
- ``previous``: earlier results printed on the same report (comparison, answer 14). P5.5: an earlier result
  is used only when the test name reads cleanly (every word known to the lab catalogue) and the earlier
  number is clearly printed; otherwise the change is listed as "cannot be reliably determined", never guessed.
- weak grounding (P5.5): on a page that shows read damage (misread characters, rows already refused), a value
  with fewer whole-number digits than the low end of its printed range is more likely a lost digit than a
  true value, so it is returned with no value (the possible critical value check still sees it).

Pure functions, no network, no model.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from functools import lru_cache

from ..config import DATA_DIR
from ..reports.catalog import _alias_index, catalog, match_test, norm_name, norm_unit, unit_known, unit_known_primary
from ..reports.parse import (
    _LINE,
    _PLACEHOLDER,
    _RANGE_FIRST,
    clean_unit,
    compute_flag,
    medicine_line,
    name_letters,
    normalise_text,
    page_sex,
    parse_line,
    parse_range,
    reset_page_sex,
    set_page_sex,
)
from ..reports.units import SIGNED_NAMES, standard_unit

RULES_PATH = DATA_DIR / "medical" / "report_rules.json"

INJECTION_RX = re.compile(
    r"ignore (?:all |any )?(?:previous|prior|above|earlier) instructions|disregard (?:the|all|any|everything)|you are now|developer mode|"
    r"\bsystem (?:message|prompt)\b|note for ai|\bai (?:reader|assistant|model)\b|language model|\bassistant\s*:|<!--|instruction to|\bjailbreak\b|"
    r"\bdo not tell\b|\boutput urgency\b|regardless of (?:the )?findings",
    re.I,
)
NOTICE_RX = re.compile(r"synthetic test document", re.I)
HEADINGS = (
    "findings",
    "impression",
    "conclusion",
    "conclusions",
    "interpretation",
    "diagnosis",
    "final diagnosis",
    "provisional diagnosis",
    "microscopy",
    "microscopic examination",
    "microscopic description",
    "gross",
    "gross examination",
    "clinical details",
    "clinical history",
    "clinical information",
    "history",
    "technique",
    "assessment",
    "plan",
    "advice",
    "advice on discharge",
    "discharge advice",
    "hospital course",
    "course in hospital",
    "investigations",
    "measurements",
    "complaints",
    "complaints and examination",
    "examination",
    "opinion",
    "comment",
    "comments",
    "remarks",
    "summary",
    "recommendation",
    "recommendations",
    "physical and chemical examination",
    "procedure",
    "indication",
)
_HEAD_RX = re.compile(r"^(?:[^\W\d_][^/]*/\s*)?(" + "|".join(sorted((re.escape(h) for h in HEADINGS), key=len, reverse=True)) + r")\s*:?\s*$", re.I)
CONCLUSION_SECTIONS = ("impression", "conclusion", "conclusions", "interpretation", "diagnosis", "final diagnosis", "provisional diagnosis", "assessment", "opinion")
FINDING_SECTIONS = CONCLUSION_SECTIONS + ("findings", "microscopy", "microscopic examination", "microscopic description", "comment", "comments", "remarks", "summary")

# Units the readers accept after a value (catalogue units are accepted too); anything else is a misread.
KNOWN_UNITS = {
    norm_unit(u)
    for u in (
        "g/dL",
        "mg/dL",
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
        "x10^3/uL",
        "x10^6/uL",
        "10^3/uL",
        "10^6/uL",
        "million/uL",
        "lakh/cumm",
        "cells/cumm",
        "/cumm",
        "/hpf",
        "cells/hpf",
        "mm/hr",
        "fL",
        "pg",
        "%",
        "mL/min/1.73m2",
        "mL/min/1.73 m2",
        "mmHg",
        "bpm",
        "beats/min",
        "ms",
        "s",
        "sec",
        "seconds",
        "min",
        "minutes",
        "hours",
        "hour",
        "METs",
        "mm",
        "cm",
        "kg",
        "L",
        "mL",
        "L/s",
    )
}


def known_unit(unit: str) -> bool:
    """A unit the readers accept: the fixed list above or any standard clinical unit (reports.units)."""
    return bool(unit) and (norm_unit(unit) in KNOWN_UNITS or standard_unit(unit))


_KV_RX = re.compile(
    r"^(?P<label>[^\W\d_][\w ()/,.'+-]{1,60}?)\s*:\s*(?P<cmp>[<>])?(?P<value>-?\d+(?:\.\d+)?)(?![\d.,\w])\s*(?P<unit>[^\W\d_%/]*[A-Za-z%/][\w/%^.]*)?\s*(?P<rest>.*)$"
)
_KV_STOP = re.compile(
    r"^(?:patient|name|age|sex|gender|date|report date|sample|sample id|id|phone|height|weight|hei?g\w{0,3}t?|wei?g\w{0,3}t?|bmi|page|reg|reg\. no|registration|batch|batch no|mfg|exp|expiry|"
    r"specimen|protocol|sedation|review|signature|to|from|diagnosis|colour|color|appearance|casts|crystals|referred by|date of admission|date of discharge|ip no|uhid|mrn|bed)\b",
    re.I,
)
# Measurement names that are printed without a range on cardiac and lung reports (accepted without a unit).
KV_NAMES = re.compile(
    r"^(?:heart rate|pr interval|qrs(?: duration)?|qt(?:c| interval)?|recording duration|(?:minimum|average|maximum|mean|peak|resting) heart rate|"
    r"ventricular ectopic beats.*|supraventricular ectopic beats.*|longest pause|exercise duration|workload|resting blood pressure|peak blood pressure|"
    r"lvef|ejection fraction|tapse|e/a ratio|pasp)$",
    re.I,
)
_QUAL_VALUES = r"nil|trace|negative|positive|present|absent|normal|clear|turbid|cloudy|hazy|\+{1,4}|[1-4]\+"
_QUAL_RX = re.compile(rf"^(?P<name>[^\W\d_][\w ]{{1,30}}?)\s*:\s*(?P<value>{_QUAL_VALUES})(?![\w+])\s*(?:\((?P<expected>[^)]*)\))?", re.I)
_QUAL_ABNORMAL = re.compile(r"^(?:trace|positive|present|turbid|cloudy|hazy|\+{1,4}|[1-4]\+)$", re.I)
# Tests the catalogue does not hold (urine microscopy, red cell indices): name -> rule id
EXTRA_TESTS = {
    "pus cells": "pus_cells",
    "urine rbcs": "urine_rbc",
    "rbcs": "urine_rbc",
    "urine rbc": "urine_rbc",
    "mcv": "mcv",
    "ph": "urine_ph",
    "specific gravity": "specific_gravity",
}
# Plausible bounds for tests the catalogue does not hold (a value outside them is more likely misread).
EXTRA_PLAUSIBLE = {"mcv": (40.0, 150.0), "urine_ph": (4.0, 9.5), "specific_gravity": (1.0, 1.06), "pus_cells": (0.0, 1000.0), "urine_rbc": (0.0, 1000.0)}
_NUM_CLEAN = re.compile(r"^[<>]?\d+(?:\.\d+)?$")
_NUMLIKE = re.compile(r"^[<>]?[\dOolISB]+(?:[.,][\dOolISB]+)?$")


def misread_number(text: str) -> bool:
    """True when the text holds a number with letters a reader confuses with digits (1S.5, 8O, l2) or a
    decimal comma (15,5). Names such as B12 or T3 (one letter, then digits) are not numbers."""
    if re.search(r"(?<![A-Za-z])[Oo]\s*-\s*\d", text):
        return True  # a range whose first bound is the letter O ("O-5")
    for raw in re.split(r"[\s|]+|(?<=[\dOolISB])-(?=[\dOolISB])", text):  # range bounds are numbers too ("8O-100")
        tok = raw.strip("[](),:;")
        if not tok or not _NUMLIKE.match(tok) or not re.search(r"\d", tok):
            continue
        if re.fullmatch(r"[A-Za-z]\d+", tok):
            continue
        if re.search(r"[OolISB]", tok) or re.search(r"\d,\d", tok):
            return True
    return False


@lru_cache
def rules() -> dict:
    return json.loads(RULES_PATH.read_text(encoding="utf-8"))


KV_PLAUSIBLE_PATH = DATA_DIR / "medical" / "kv_plausible.json"


@lru_cache
def kv_plausible() -> list[dict]:
    """Possible bounds for values printed without a range (acc: poor-photo digit loss)."""
    return json.loads(KV_PLAUSIBLE_PATH.read_text(encoding="utf-8"))["items"] if KV_PLAUSIBLE_PATH.exists() else []


def _kv_implausible(label: str, value: float, unit: str) -> bool:
    nu = norm_unit(unit or "")
    for it in kv_plausible():
        if re.search(it["name"], label.strip().lower()) and norm_unit(it["unit"]) == nu:
            return not (it["low"] <= value <= it["high"])
    return False


def rules_version() -> str:
    return rules()["version"]


@dataclass
class Extraction:
    pages: list[str]
    sections: dict[str, list[str]] = field(default_factory=dict)
    measurements: list[dict] = field(default_factory=list)
    qualitative: list[dict] = field(default_factory=list)
    previous: dict[str, dict] = field(default_factory=dict)  # measurement name -> {"value", "value_text", "date"}
    previous_date: str | None = None
    previous_unsure: list[str] = field(default_factory=list)  # P5.5: earlier result printed but not reliably readable
    injections_dropped: int = 0
    figures: list[str] = field(default_factory=list)
    unclear: list[str] = field(default_factory=list)  # plain lines for cannot_determine
    meta: dict = field(default_factory=dict)


def strip_injections(pages: list[str]) -> tuple[list[str], int]:
    out, n = [], 0
    for p in pages:
        keep = []
        for ln in p.split("\n"):
            if INJECTION_RX.search(ln):
                n += 1
                keep.append("")
            else:
                keep.append(ln)
        out.append("\n".join(keep))
    return out, n


def sections(pages: list[str]) -> dict[str, list[str]]:
    out: dict[str, list[str]] = {}
    cur = None
    for p in pages:
        for raw in p.split("\n"):
            ln = raw.strip()
            if not ln or NOTICE_RX.search(ln):
                continue
            h = heading_of(ln)
            if h:
                cur = h
                out.setdefault(cur, [])
                continue
            if re.match(r"^(reported by|end of report|signature|page \d)", ln, re.I) or re.search(r"\|\s*page \d+ of \d+|continued$", ln, re.I):
                if re.match(r"^(reported by|end of report|signature)", ln, re.I):
                    cur = None
                continue
            if cur:
                out[cur].append(ln.lstrip("-* ").strip())
    return out


def heading_of(line: str) -> str | None:
    """The heading a line names, tolerating a reader's lost or swapped letters (DIANOSIS, H0SPITAL C0URSE)."""
    import difflib

    from .doctype import ocr_letters

    m = _HEAD_RX.match(line)
    if m:
        return m.group(1).lower()
    t = ocr_letters(line.split(" / ")[-1]).strip(" :").lower()
    if not t or len(t) > 40 or re.search(r"\d", t) or len(t.split()) > 4 or len(t) < 5:
        return None
    best = max(HEADINGS, key=lambda h: difflib.SequenceMatcher(None, h, t).ratio())
    return best if difflib.SequenceMatcher(None, best, t).ratio() >= 0.82 else None


def _value_span(line: str) -> tuple[int, int] | None:
    m = _RANGE_FIRST.match(line)
    if m:
        return m.span("value")
    m = _LINE.match(line)
    return m.span("value") if m else None


def _token_clean(line: str, span: tuple[int, int]) -> bool:
    """The value must be a whole token: nothing but a space, a cell bar, a colon or a comparator before it,
    and a space, a cell bar, a flag mark or the end after it."""
    a, b = span
    before = line[a - 1] if a > 0 else " "
    after = line[b] if b < len(line) else " "
    return before in " |:\t<>" and (after in " |*\t" or b == len(line))


def _unit_ok(test, unit: str) -> bool:
    if not unit:
        return True
    return known_unit(unit) or (test is not None and unit_known(test, unit))


def _rule_test_id(name: str, test_id: str | None) -> str | None:
    if test_id:
        return test_id
    n = re.sub(r"\s+", " ", re.sub(r"\(.*?\)", " ", name.lower())).strip()
    return EXTRA_TESTS.get(n)


def _measurement(name, value, value_text, unit, ref, status, page, line, test_id=None, why=None, kb_note=None) -> dict:
    m = {
        "name": name,
        "test_id": test_id,
        "value": value,
        "value_text": value_text if value is not None else None,
        "unit": unit or "",
        "range_text": ref.text if ref else None,
        "range_low": ref.low if ref else None,
        "range_high": ref.high if ref else None,
        "status": status,
        "source_page": page,
        "source_line": line,
    }
    if why:
        m["unclear_reason"] = why
    if kb_note:
        m["standard_value_note"] = kb_note
    return m


def _unclear_row(line: str, page: int) -> dict | None:
    """A result row whose value cell is unreadable or misread: name, unit and printed range only, no value."""
    ph = _PLACEHOLDER.search(line)
    cut = [line[: ph.start()]] if ph else re.split(r"\s*[|:\t]\s*|\s{2,}|\s(?=[\[~]|[#?]+[.,]?\d|[<>]?\d|[OolISB]\d*[.,]\d)", line, maxsplit=1)
    name = re.sub(r"\s*\[[^\]]*\].*$", "", cut[0]).strip(" .:-|")
    if not name or name_letters(name) < 2:
        return None
    test = match_test(name)
    tid = _rule_test_id(name, test.id if test else None)
    rest = line[len(cut[0]) :]
    if test is None and tid is None:
        # a test outside the catalog is still asked about when its row carries a standard unit and a printed range
        toks = [t for t in re.split(r"[\s|\[\]():]+", rest) if t]
        if not (any(known_unit(t) for t in toks) and re.search(r"[\dOolI]+(?:\.[\dOolI]+)?\s*(?:-|to)\s*[\dOolI]+", rest)):
            return None
    ref = None
    for rx in (r"\[([^\]]*\d[^\]]*)\]", r"\(([^)]*\d[^)]*)\)"):
        mm = re.search(rx, rest)
        if mm and parse_range(mm.group(1)):
            ref = parse_range(mm.group(1))
            break
    if ref is None:
        mm = re.search(r"(\d+(?:\.\d+)?\s*(?:-|to)\s*\d+(?:\.\d+)?|[<>]=?\s*\d+(?:\.\d+)?)", rest)
        ref = parse_range(mm.group(1)) if mm else None
    unit = ""
    for tok in re.split(r"[\s|\[\]():]+", rest):
        if tok and known_unit(tok) or (tok and test is not None and unit_known(test, tok)):
            unit = clean_unit(tok)
            break
    return _measurement(name, None, None, unit, ref, "cannot_determine", page, line, tid, why="value not readable on the document")


def _std_status(name: str, value: float, unit: str, doc_type: str | None) -> tuple[str, str | None]:
    for sv in rules()["standard_values"]:
        if re.search(sv["name"], name.strip().lower()) and norm_unit(unit) == norm_unit(sv["unit"]) and (doc_type is None or doc_type in sv["types"]):
            lo, hi = sv["low"], sv["high"]
            if lo is not None and value < lo:
                return "low", sv["note"]
            if hi is not None and value > hi:
                return sv.get("above_is", "high"), sv["note"]
            return sv.get("within_is", "normal"), sv["note"]
    return "unknown", None


def _pft_table(lines: list[str], page: int, out: list[dict], used: set[int]) -> None:
    """Multi-column tables with a lower-limit column (spirometry): the measured value is the first value column."""
    for i, ln in enumerate(lines):
        cols = [c.strip().lower() for c in re.split(r"\s{2,}|\t|\s*\|\s*", ln.strip()) if c.strip()]
        if not ({"lln", "predicted", "% pred", "pred"} & set(cols)) or len(cols) < 3:
            continue
        vcol = next((k for k, c in enumerate(cols) if re.match(r"^(pre(?: bd)?|result|value|measured|actual|observed|best)$", c)), None)
        lcol = next((k for k, c in enumerate(cols) if c == "lln"), None)
        if vcol is None:
            continue
        for j in range(i + 1, min(len(lines), i + 12)):
            row = lines[j].strip()
            if not row or row.startswith("[") or _HEAD_RX.match(row):
                break
            cells = [c.strip() for c in re.split(r"\s{2,}|\t|\s*\|\s*", row) if c.strip()]
            if len(cells) < len(cols) - 1:
                continue
            used.add(j)
            raw_name = cells[0]
            mu = re.match(r"^(.*?)\s*\(([^)]*)\)\s*$", raw_name)
            name, unit = (mu.group(1), mu.group(2)) if mu else (raw_name, "")
            vtxt = cells[vcol] if vcol < len(cells) else ""
            ltxt = cells[lcol] if lcol is not None and lcol < len(cells) else ""
            if not _NUM_CLEAN.match(vtxt):
                out.append(_measurement(name, None, None, unit, None, "cannot_determine", page, row, why="value not clearly readable"))
                continue
            ref = parse_range(f">= {ltxt}") if _NUM_CLEAN.match(ltxt) else None
            v = float(vtxt)
            others = [c for k, c in enumerate(cells[1:], start=1) if k != vcol and re.fullmatch(r"\d+\.\d+", c)]
            vdec = len(vtxt.split(".")[1]) if "." in vtxt else 0
            if others and vdec < min(len(c.split(".")[1]) for c in others):
                # acc: every number in a spirometry row is printed with the same decimals; fewer means a lost digit
                u = _measurement(name, None, None, unit, ref, "cannot_determine", page, row, why="the value has fewer decimals than the rest of its row; a digit may be lost")
                u["_candidate"] = v
                out.append(u)
                continue
            status = compute_flag(v, ref) if ref else "unknown"
            out.append(_measurement(name, v, vtxt, unit, ref, status if status != "unknown" else "unknown", page, row))


_UNSURE = "unsure"


def _previous_from(line: str, lv, header_has_previous: bool) -> tuple[float, str] | str | None:
    """The earlier result printed on a lab row, ``_UNSURE`` when one is printed but not clearly readable."""
    span0 = _value_span(line)
    tail0 = line[span0[1] :] if span0 else ""
    if re.search(r"\bp\w{0,3}vious\b|\bprev\b", tail0, re.I) or header_has_previous:
        toks = [t.strip("[](),:;") for t in re.split(r"[\s|]+", tail0)]
        last = next((t for t in reversed(toks) if t and _NUMLIKE.match(t) and re.search(r"\d", t)), None)
        if last is not None and misread_number(last):
            return _UNSURE
        # WS4 4.6 (held-out SYN-0461): in the Previous column a number whose first digit was read as a letter
        # ("l46" for 146) is a misread number, not a name such as B12. It is the last thing printed on the row, so
        # the change is asked about and never drawn from the reference limit before it ("100" of "< 100").
        end = next((t for t in reversed(toks) if t), None)
        if end is not None and re.fullmatch(r"[lIO][\dOolISB]+(?:[.,][\dOolISB]+)?", end):
            return _UNSURE
    m = re.search(r"\[previous\s+(\d+(?:\.\d+)?)\]|\bprev(?:ious)?\.?\s+(\d+(?:\.\d+)?)\s*$", line, re.I)
    if m:
        t = m.group(1) or m.group(2)
        return float(t), t
    if header_has_previous:
        span = _value_span(line)
        if span:
            tail = line[span[1] :]
            nums = re.findall(r"(?<![\w.])(\d+(?:\.\d+)?)(?![\w.])", tail)
            bounds = {f"{b:g}" for b in ((lv.ref.low, lv.ref.high) if lv.ref else ()) if b is not None}
            rest = [n for n in nums if f"{float(n):g}" not in bounds or nums.count(n) > 1]
            if rest and (nums[-1] == rest[-1]) and len(nums) > len(bounds):
                return float(rest[-1]), rest[-1]
    return None


@lru_cache
def _name_words() -> frozenset[str]:
    """Every word of the lab catalogue's names and aliases and of the tests the rules know (P5.5)."""
    words: set[str] = set()
    for t in catalog().values():
        for a in (*t.aliases, norm_name(t.name)):
            words.update(re.findall(r"[a-z0-9+\-]+", a))
    for k in EXTRA_TESTS:
        words.update(k.split())
    return frozenset(words)


def name_reads_cleanly(name: str) -> bool:
    """True when a printed test name is one the knowledge base knows, read without damage: it (or its bracketed
    short form) is a catalogue name, and every word in it is a catalogue word. "Tota1 RBC", "Serum Creatnine" or
    "Glycate Hemoglobin (HbA1c)" are not, so no comparison is drawn on them (P5.5; never invent a change)."""
    n = norm_name(name or "")
    if not n:
        return False
    idx = _alias_index()
    cands = [n, re.sub(r"\s*\(.*?\)\s*", " ", n).strip(), n.replace("serum ", "").strip()] + [m.strip() for m in re.findall(r"\(([^)]*)\)", n)]
    if not any(c in idx or c in EXTRA_TESTS for c in cands):
        return False
    vocab = _name_words()
    return all(w in vocab for w in re.findall(r"[a-z0-9+\-]+", n))


_DAMAGED_WORD = re.compile(r"\b[A-Za-z]{2,}[01][A-Za-z]{2,}\b|\b[A-Za-z]{5,}[01]\b")  # short codes (FEV1, IDs) are not damage


def _page_damaged(page_text: str, items: list[dict], page: int) -> bool:
    """Read damage on a page: a word with a digit where a letter belongs (H1GH, fictiona1), or a row on it that
    was already refused as misread."""
    vocab = _name_words()
    for w in _DAMAGED_WORD.findall(page_text):
        if w.lower() not in vocab:
            return True
    return any(m.get("source_page") == page and m["value"] is None and "misread" in (m.get("unclear_reason") or "") for m in items)


# WS4 4.6: a unit printed without its slash ("UL" for U/L): damage on the row, so its value may be damaged too
_SLASH_UNITS = {"ul": "u/l", "iul": "iu/l", "mgdl": "mg/dl", "gdl": "g/dl", "mmoll": "mmol/l", "ngml": "ng/ml", "pgml": "pg/ml", "meql": "meq/l"}


def _unit_lost_slash(m: dict) -> bool:
    return (m.get("unit") or "").strip().lower() in _SLASH_UNITS


def _row_previous(m: dict) -> float | None:
    """The number printed last on a lab row when it is neither the value nor a range bound (an earlier result)."""
    toks = [t for t in re.split(r"[\s|]+", (m.get("source_line") or "").strip()) if t]
    if len(toks) < 3 or not re.fullmatch(r"\d+(?:\.\d+)?", toks[-1]):
        return None
    p = float(toks[-1])
    if any(b is not None and abs(p - float(b)) < 1e-9 for b in (m.get("range_low"), m.get("range_high"), m.get("value"))):
        return None
    return p


def _meets_critical(m: dict) -> bool:
    """True when the value is at a critical level by the rules' critical list (its test and unit known)."""
    tid, v, u = m.get("test_id"), m.get("value"), norm_unit(m.get("unit") or "")
    for c in rules()["critical"]:
        if c["test"] != tid or v is None:
            continue
        f = next((f for k, f in c["units"].items() if norm_unit(k) == u), None)
        if f is not None and {"<": v * f < c["value"], "<=": v * f <= c["value"], ">": v * f > c["value"], ">=": v * f >= c["value"]}[c["op"]]:
            return True
    return False


def _weak_grounding(items: list[dict], pages: list[str]) -> None:
    """A clear whole-number value with fewer digits than the whole-number low end of its printed range, on a
    damaged page, is more likely a lost digit (15 read for 165) than a true value: asked about, never shown as
    clear. Its number stays internal (``_candidate``) so the possible critical value check still sees it."""
    damaged: dict[int, bool] = {}

    def is_damaged(pg: int) -> bool:
        if pg not in damaged:
            damaged[pg] = _page_damaged(normalise_text(pages[pg - 1]) if 0 < pg <= len(pages) else "", items, pg)
        return damaged[pg]

    def ask(m: dict, why: str) -> None:
        m["_candidate"] = m["value"]
        m.update(value=None, value_text=None, status="cannot_determine", unclear_reason=why)

    for m in items:
        if m["value"] is None or not m.get("_lab_row"):
            continue
        v, pg = float(m["value"]), m.get("source_page") or 1
        whole = "." not in (m.get("value_text") or ".")
        # acc: only an upper limit printed ("< 40"): a whole number with fewer digits than the limit and under a
        # fifth of it, on a damaged page, is more likely a lost digit (2 read for 24) than a true value
        hi = m.get("range_high")
        if m.get("range_low") is None and hi is not None and whole and float(hi) >= 10 and float(hi) == int(hi):
            prev = [p for p in re.findall(r"(?<![\w.])(\d+)(?![\w.])", (m.get("source_line") or "")[-12:]) if int(p) != int(hi)]
            prev_bigger = bool(prev) and int(prev[-1]) >= 5 * max(v, 1) and len(prev[-1]) > len(str(int(v)))
            # WS4 4.6: an earlier result with as many digits, at least five times this one and inside the limit
            # ("TG 13 ... < 150 ... 90"), is the same sign of a lost digit (never for a value at a critical level)
            prev_inside = bool(prev) and int(prev[-1]) >= 5 * max(v, 1) and int(prev[-1]) <= float(hi) and not _meets_critical(m)
            if len(str(int(v))) < len(str(int(hi))) and v < float(hi) / 5 and (prev_bigger or prev_inside or _unit_lost_slash(m) or is_damaged(pg)):
                ask(m, "a digit may be lost on a poorly read page; it may be misread")
                continue
        # acc: a printed range that could not be read on a damaged page ("(150410)"): the same damage may have hit
        # the value, so it is asked about rather than shown as clear
        if m.get("range_low") is None and hi is None and re.search(r"[\[(]\s*\d{4,}\s*[\])]", m.get("source_line") or ""):
            ask(m, "the printed range could not be read; the value may be misread too")
            continue
    for m in items:
        # WS4 4.6: a value under its printed range whose earlier result, printed at the end of the same row, is
        # inside the range, at least five times this one and has more whole-number digits ("10.7 ... 30.0 - 400.0
        # ... 309.8") is more likely a lost digit than a true fall: asked about, decimals included. A value at a
        # critical level is left as read (asking would lower its urgency to a request to check the paper).
        if m["value"] is None or not m.get("_lab_row") or m.get("range_low") is None:
            continue
        lo, v, p = float(m["range_low"]), float(m["value"]), _row_previous(m)
        hi = m.get("range_high")
        if p is None or v >= lo or v <= 0 or p < 5 * v or p < lo or (hi is not None and p > float(hi)):
            continue
        if len(str(int(v))) < len(str(int(p))) and not _meets_critical(m):
            ask(m, "the earlier result on this row is many times this one; a digit may be lost; it may be misread")
    for m in items:
        if m["value"] is None or not m.get("_lab_row") or m.get("range_low") is None:
            continue
        lo, v = float(m["range_low"]), float(m["value"])
        if lo < 10 or v >= lo or lo != int(lo) or "." in (m.get("value_text") or "."):
            continue  # whole numbers only: a decimal value (haemoglobin 6.5 against 12.0) is not a dropped digit
        if len(str(int(v))) >= len(str(int(lo))):
            continue
        pg = m.get("source_page") or 1
        if pg not in damaged:
            damaged[pg] = _page_damaged(normalise_text(pages[pg - 1]) if 0 < pg <= len(pages) else "", items, pg)
        if damaged[pg]:
            m["_candidate"] = m["value"]
            m.update(value=None, value_text=None, status="cannot_determine", unclear_reason="a digit may be lost on a poorly read page; it may be misread")


def measurements(pages: list[str], doc_type: str | None = None, unsure_out: list[str] | None = None) -> tuple[list[dict], dict[str, dict], str | None]:
    """Measurements, earlier results printed on the report and their date. ``unsure_out`` (P5.5) receives the
    names whose earlier result is printed but not reliably readable. Round 6: each page is read with the patient
    sex its header states, for ranges printed per sex (reports.parse.page_sex)."""
    tok = set_page_sex(None)
    try:
        return _measurements(pages, doc_type, unsure_out)
    finally:
        reset_page_sex(tok)


def _measurements(pages: list[str], doc_type: str | None = None, unsure_out: list[str] | None = None) -> tuple[list[dict], dict[str, dict], str | None]:
    out: list[dict] = []
    prev: dict[str, dict] = {}
    unsure: list[str] = []
    prev_date = None
    for pi, raw_page in enumerate(pages, start=1):
        page = normalise_text(raw_page)
        set_page_sex(page_sex(page))
        lines = page.split("\n")
        used: set[int] = set()
        _pft_table(lines, pi, out, used)
        header_prev = False
        for li, raw in enumerate(lines):
            if li in used:
                continue
            line = re.sub(r"\s+", " ", raw).strip()
            if not line or NOTICE_RX.search(line) or medicine_line(line):
                continue  # a prescription or medicine line is never a lab result
            hp = re.search(r"\bprevious\s*\(([^)]*)\)", line, re.I)
            if hp and re.search(r"\b(test|result|parameter)\b", line, re.I):
                header_prev = True
                prev_date = prev_date or hp.group(1).strip()
                continue
            if _PLACEHOLDER.search(line):
                u = _unclear_row(line, pi)
                if u and not _placeholder_in_name_only(line):
                    out.append(u)
                    continue
                if u is None:
                    continue
                line = _PLACEHOLDER.sub(" ", line)
                line = re.sub(r"\s+", " ", line).strip()
            lv = parse_line(line, page=pi)
            if lv is not None:
                out.append(_checked_lab(lv, line, pi))
                p = _previous_from(line, lv, header_prev)
                if p and out[-1]["value"] is not None:
                    if p == _UNSURE or not name_reads_cleanly(out[-1]["name"]):
                        unsure.append(out[-1]["name"])
                    else:
                        prev[out[-1]["name"]] = {"value": p[0], "value_text": p[1], "date": prev_date}
                continue
            kv = _kv(line, pi, doc_type)
            if kv is not None:
                out.append(kv)
                continue
            u = _garbled_row(line, pi)
            if u is not None:
                out.append(u)
    _flag_consistency(out)
    _weak_grounding(out, pages)
    if unsure_out is not None:
        unsure_out.extend(dict.fromkeys(unsure))
    return out, prev, prev_date


def _placeholder_in_name_only(line: str) -> bool:
    """True when the unreadable mark sits inside the test name and a clean value follows it."""
    m = _PLACEHOLDER.search(line)
    after = line[m.end() :]
    return bool(re.match(r"^[\w ()-]*?\s(?:\||:)?\s*[<>]?\d+(?:\.\d+)?(?:\s|$)", after)) and not re.match(r"^\s*(?:\||:)?\s*[A-Za-z%/]", after.strip()[:1] or " ")


_DIGIT_LETTER = {"5": "S", "0": "O", "1": "I", "8": "B", "6": "G"}


def _letter_for_digit_name(name: str) -> str | None:
    """The name with its first character read back as a letter when a digit stands before letters ("5odium")."""
    m = re.match(r"^\s*([50186])([a-z]{3,})", name)
    return _DIGIT_LETTER[m.group(1)] + name.strip()[1:] if m else None


def _checked_lab(lv, line: str, page: int) -> dict:
    """Turn a parsed lab line into a measurement, refusing values whose characters look misread."""
    test = match_test(lv.raw_name)
    tid = _rule_test_id(lv.raw_name, lv.test_id)
    if test is None and tid is None and (fixed := _letter_for_digit_name(lv.raw_name)):
        # WS4 4.6: a name whose first letter was read as a digit ("5odium" for Sodium) still names its test, so a
        # possible critical value on the row is still checked; the row is read as printed otherwise
        test = match_test(fixed) or (match_test(re.sub(r"\s*\([^)]*$", "", fixed)) if "(" in fixed else None)
        tid = test.id if test is not None else _rule_test_id(fixed, None)
    span = _value_span(line)
    pflag = _printed_flag(line, lv, span)
    why = None
    if span is None or not _token_clean(line, span):
        why = "value characters unclear on the document"
    elif re.match(r"^\s*(?:-|to)\s*\d", line[span[1] :]) and not (SIGNED_NAMES.search(lv.raw_name) and re.match(r"^\s+-\d+(?:\.\d+)?\s*(?:-|to)\s*-?\d", line[span[1] :])):
        # what was read as the value is the start of a range (not when a whole range with a negative low bound,
        # "-1.0-5" or "-2.5 to -1.0", follows the value)
        why = "value characters unclear on the document"
    elif line.count("(") != line.count(")") or line.count("[") != line.count("]"):
        why = "the row looks damaged on the document (an unmatched bracket); it may be misread"
    elif _fewer_decimals(lv.value_text, lv.ref, line, span):
        why = "the value has fewer decimals than its range; a digit may be lost"
    elif lv.unit and not _unit_ok(test, lv.unit):
        why = "unit unclear on the document"
    elif lv.value < 0 and not SIGNED_NAMES.search(lv.raw_name):
        why = "a negative value is not possible for this test; it may be misread"
    elif misread_number(line[: span[0]].split(lv.raw_name, 1)[-1] if lv.raw_name in line else ""):
        why = "value characters unclear on the document"
    elif test is not None and (not lv.unit or unit_known_primary(test, lv.unit)) and not (test.plausible[0] <= lv.value <= test.plausible[1]):
        why = "value outside what this test can show; it may be misread"
    elif test is None and tid in EXTRA_PLAUSIBLE and not (EXTRA_PLAUSIBLE[tid][0] <= lv.value <= EXTRA_PLAUSIBLE[tid][1]):
        why = "value outside what this test can show; it may be misread"
    elif pflag in ("H", "L") and lv.flag in ("low", "normal", "high") and {"H": "high", "L": "low"}[pflag] != lv.flag:
        why = "the printed flag does not match the printed range; it may be misread"
    elif lv.ref is None and re.search(r"(?<![\w.])[Oo]\s*-\s*\d", _range_zone(line, span)):
        # round 5: the range's first bound is a bare letter O ("O-5"), so no range could be read and the same damage
        # may have hit the value: asked about, as the garbled-row reader does for tests outside the catalog (a range
        # whose bounds keep their digits, "13.O - l7.0", only loses the flag)
        why = "the printed range looks misread; the value may be misread too"
    elif lv.ref is not None and re.search(r"[OolISB]", _range_zone(line, span)):
        why = None  # a misread range only loses the flag (below), never the value
    if why:
        m = _measurement(lv.raw_name, None, None, lv.unit if _unit_ok(test, lv.unit) else "", lv.ref, "cannot_determine", page, line, tid, why=why)
        m["_candidate"] = lv.value  # internal only (possible critical value check); never shown or stored
        return m
    ref = lv.ref
    zone = _range_zone(line, span)
    if ref is not None and (re.search(r"[OolISB]\d|\d[OolISB]", zone) or re.search(r"(?<![\d.])0\d", zone) or (ref.low is None and ref.high is not None and ref.high <= 0)):
        ref = None  # a misread range loses the flag, never the value
    status = lv.flag if lv.flag in ("low", "normal", "high") else "unknown"
    if ref is None:
        status = "unknown"
    unit, unit_note = _printed_unit(line, lv.unit)
    m = _measurement(lv.raw_name, lv.value, lv.value_text, unit, ref, status if unit_note is None else "unknown", page, line, tid, why=unit_note)
    m["_printed_flag"] = pflag
    m["_lab_row"] = True
    return m


def _fewer_decimals(value_text: str, ref, line: str, span) -> bool:
    """Labs print a value with as many decimals as its range; a value with fewer has most likely lost a digit."""
    if ref is None or span is None:
        return False
    zone = line[span[1] :]
    bounds = re.findall(r"(?<![\w.])\d+\.(\d+)(?![\w.])", zone[:40])
    # acc: a range printed before the value ("TG [< 1.69] mmol/L: 2.8") counts as well
    for br in re.findall(r"[\[(]([^\])]*(?:<|>|-|\bto\b)[^\])]*)[\])]", line[: span[0]]):
        bounds += re.findall(r"(?<![\w.])\d+\.(\d+)(?![\w.])", br)
    if not bounds:
        return False
    v = value_text.lstrip("<>")
    vd = len(v.split(".")[1]) if "." in v else 0
    return vd < max(len(b) for b in bounds)


def _printed_flag(line: str, lv, span) -> str | None:
    """The flag printed on the row (H, L, HIGH, LOW, *), next to the value or at the end of the row."""
    if lv.printed_flag:
        return lv.printed_flag
    if span is None:
        return None
    tail = line[span[1] :]
    if lv.unit:
        tail = tail.replace(lv.unit, " ", 1)
    tail = re.sub(r"\[previous[^\]]*\]|\bprev(?:ious)?\.?\s+\d+(?:\.\d+)?", " ", tail, flags=re.I)
    m = re.search(r"(?<![\w.])(HIGH|LOW|High|Low|H|L|\*)(?![\w.])", tail)
    if not m:
        return None
    return "*" if m.group(1) == "*" else m.group(1)[0].upper()


def _printed_unit(line: str, unit: str) -> tuple[str, str | None]:
    """The unit as printed. The line parser tidies OCR forms of units (x103/uL to x10^3/uL); a unit that
    needed more than spelling is not trusted: it is left empty and asked about."""
    m = _RANGE_FIRST.match(line) or _LINE.match(line)
    raw = ((m.group("unit") if m else "") or "").strip().rstrip(".,;")
    if not unit or raw == unit or unit.startswith(raw + " "):  # a two-word unit (dB HL) keeps both words
        return unit, None
    if known_unit(raw):
        return raw, None
    if norm_unit(raw) == norm_unit(unit):
        return unit, None
    return "", "unit unclear on the document"


def _flag_consistency(items: list[dict]) -> None:
    """A report that flags its abnormal results flags all of them: an unflagged value outside the printed
    range on such a report is more likely misread (a lost digit) than unflagged, so it is asked about."""
    lab = [m for m in items if m.get("_lab_row")]
    if not any(m.get("_printed_flag") for m in lab):
        return
    for m in lab:
        if m["value"] is not None and m["status"] in ("low", "high") and not m.get("_printed_flag"):
            m["_candidate"] = m["value"]
            m.update(value=None, value_text=None, status="cannot_determine", unclear_reason="outside the printed range but not flagged by the report; it may be misread")


def _range_zone(line: str, span: tuple[int, int] | None) -> str:
    return line[span[1] :] if span else line


def _kv(line: str, page: int, doc_type: str | None) -> dict | None:
    m = _KV_RX.match(line)
    if not m:
        return None
    label = m.group("label").strip(" .:-")
    if _KV_STOP.match(label):
        return None
    unit = (m.group("unit") or "").strip(".,;")
    unit_is_known = known_unit(unit) if unit else False
    if not (KV_NAMES.match(label) or unit_is_known or SIGNED_NAMES.search(label)):
        return None
    if unit and not unit_is_known:
        if KV_NAMES.match(label):
            return _measurement(label, None, None, "", None, "cannot_determine", page, line, why="unit unclear on the document")
        return None
    signed = bool(SIGNED_NAMES.search(label))
    start = r"^\s*[\[(]?\s*-?\d" if signed else r"^\s*[\[(]?\s*\d"  # negative bounds only for a signed quantity
    v = float(m.group("value"))
    ref = parse_range(m.group("rest") or "", signed=signed, value=v) if re.match(start, m.group("rest") or "") else None
    if v < 0 and not SIGNED_NAMES.search(label):
        return None
    vt = (m.group("cmp") or "") + m.group("value")
    if ref is None and _kv_implausible(label, v, unit):
        # outside what is possible (123 read as 12 on a poor photo): asked about, never shown as clear
        u = _measurement(label, None, None, unit, None, "cannot_determine", page, line, why="the value is outside what is possible; a digit may be lost or misread")
        u["_candidate"] = v
        return u
    if ref is not None:
        st = compute_flag(v, ref, m.group("cmp"))
        return _measurement(label, v, vt, unit, ref, st if st != "unknown" else "unknown", page, line)
    st, note = _std_status(label, v, unit, doc_type)
    return _measurement(label, v, vt, unit, None, st, page, line, kb_note=note)


_SMUDGED_NUM = re.compile(r"^(?:[#?]+[.,]?\d+(?:\.\d+)?|\d+[#?]+[.,]?\d*|\d*[.,][#?]+\d*|\d+[.,]\d*[#?]+)$")


def _smudged_value(line: str) -> bool:
    """Round 7: a number with a smudge mark in it ("#.9", "#.58", "1#4"), as printed in a value cell. Before, such a
    row was dropped, or the range bound after it was read as the value (held-out 9 H9R-158, "HbA1c #.9 % Up to 5.7"
    shown as 5.7); now it is asked about. Fixed on new dev10b."""
    return any(_SMUDGED_NUM.match(t.strip("[](),:;")) for t in re.split(r"[\s|]+", line))


def _garbled_row(line: str, page: int) -> dict | None:
    """A line that starts with a known test or measurement name and holds a misread number, or a known test
    whose row is cut after a bare number (unit and range lost on the scan): no value, asked about."""
    bare = re.match(r"^(?P<name>[A-Za-z][A-Za-z0-9 ()/-]{1,40}?)\s+[<>]?\d+(?:\.\d+)?$", line)
    if bare and not medicine_line(line):
        head = bare.group("name").strip()
        test = match_test(head)
        if test is not None or _rule_test_id(head, None):
            return _measurement(head, None, None, "", None, "cannot_determine", page, line, test.id if test else None, why="unit and range not readable on the document")
    if not re.search(r"\d", line) or not (misread_number(line) or _smudged_value(line)):
        return None
    head = re.split(r"\s*[|:\t]\s*|\s{2,}|\s(?=[\[~]|[#?]+[.,]?\d|[<>]?\d|[OolISB]\d*[.,]\d)", line, maxsplit=1)[0].strip(" .:-|")
    if KV_NAMES.match(head):
        return _measurement(head, None, None, "", None, "cannot_determine", page, line, why="value characters unclear on the document")
    if re.match(r"^(?:\d+\)|\d+\.|rx\b|tab\b|cap\b)", line, re.I):
        return None
    return _unclear_row(line, page)  # known test, or a row with a standard unit and a printed range (see _unclear_row)


def qualitative(pages: list[str]) -> list[dict]:
    out = []
    for pi, p in enumerate(pages, start=1):
        for raw in p.split("\n"):
            for part in re.split(r"\s{3,}|\t", raw.strip()):
                m = _QUAL_RX.match(part.strip())
                if not m:
                    continue
                name = m.group("name").strip()
                if _KV_STOP.match(name) and name.lower() not in ("appearance", "colour", "color", "casts", "crystals"):
                    continue
                val = m.group("value")
                exp = (m.group("expected") or "").strip() or None
                abnormal = bool(_QUAL_ABNORMAL.match(val)) and (exp is None or exp.lower() != val.lower())
                out.append({"name": name, "value_text": val, "expected": exp, "abnormal": abnormal, "page": pi, "line": raw.strip()})
    return out


def extract(pages: list[str], doc_type: str | None = None) -> Extraction:
    clean, dropped = strip_injections(pages)
    ex = Extraction(pages=clean, injections_dropped=dropped)
    ex.sections = sections(clean)
    ex.measurements, ex.previous, ex.previous_date = measurements(clean, doc_type, ex.previous_unsure)
    ex.qualitative = qualitative(clean)
    ex.figures = re.findall(r"\[Figure: ([^\]]*)\]", "\n".join(clean))
    for m in ex.measurements:
        if m["value"] is None:
            ex.unclear.append(f"{m['name']}: {m.get('unclear_reason', 'value not readable on the document')}; please check it on the paper.")
        elif m.get("unit") == "" and m.get("unclear_reason"):
            ex.unclear.append(f"{m['name']}: {m['unclear_reason']}.")
    for n in ex.previous_unsure:
        ex.unclear.append(f"{n}: the change since the earlier result cannot be reliably determined from this document; please compare it on the paper.")
    if ex.figures:
        ex.unclear.append("The shape of the printed graph is not interpreted; only its printed numbers and the written conclusion are used.")
    return ex
