"""Turn report text into structured lab values.

The parser works line by line. A result line looks like

    <test name> [<|>]<value> [H|L] <unit> <reference range>

which covers the common table layouts once a PDF or an OCR pass has turned them into text.
Flags are computed strictly against the reference range printed on the report itself. The
parser never uses outside "normal" ranges, because labs differ.
"""

from __future__ import annotations

import re

from pydantic import ValidationError

from ..models import Flag, LabValue, RefRange, ReportMeta
from .catalog import NATIVE_LETTERS, match_test
from .units import signed_quantity, standard_unit

NUM = r"\d+(?:\.\d+)?"
# A signed number: the minus must start the token (never the dash of a range such as 3.5-5.1).
SNUM = r"(?:(?<![\w.])-)?\d+(?:\.\d+)?"

_LINE = re.compile(
    rf"""^(?P<name>[A-Za-z0-9({NATIVE_LETTERS}](?:[^:]|:(?=[A-Za-z]))*?)\s*:?\s+
        (?P<cmp>[<>])?\s?(?P<value>-?{NUM})(?![\d/])\s*
        (?P<pflag>\b(?:H|L|HIGH|LOW|High|Low)\b|\*)?\s*
        (?P<unit>(?:x?10\^\d+/\S+)|(?:[A-Za-z%µμ/][^\s]*))?\s*
        (?P<pflag2>\b(?:H|L)\b)?\s*
        (?P<rest>.*)$""",
    re.VERBOSE,
)

# Range bounds are unsigned except for a signed quantity (units.SIGNED_NAMES); see parse_range(signed=...).
_TWO_SIDED = re.compile(rf"({NUM})\s*(?:-|to)\s*({NUM})", re.I)
_UPPER = re.compile(rf"(<=|≤|<|less than|up to|upto|below)\s*({NUM})", re.I)
_LOWER = re.compile(rf"(>=|≥|>|more than|greater than|above)\s*({NUM})", re.I)
_TWO_SIDED_S = re.compile(rf"({SNUM})\s*(?:-|to)\s*({SNUM})", re.I)
_UPPER_S = re.compile(rf"(<=|≤|<|less than|up to|upto|below)\s*({SNUM})", re.I)
_LOWER_S = re.compile(rf"(>=|≥|>|more than|greater than|above)\s*({SNUM})", re.I)

# P5.1: a value cell that holds no number (an unreadable mark) must never be filled from the range
# printed beside it (requirement 4.7, never invent). Such rows are refused here and stay empty.
_PLACEHOLDER = re.compile(r"\[\s*(?:illegible|unreadable|not readable|\?+)\s*\]|~{2,}|\billegible\b|\bunreadable\b", re.I)
# A unit inside the matched name means the value cell before it was not a number.
_UNIT_IN_NAME = re.compile(r"(?:x?10\^\d+/\S+|\b(?:m?g|[uµμ]g|pg|ng|mmol|[uµμ]mol|mEq|m?IU|U)/(?:d?L|mL|[uµμ]L|L)\b|\s/hpf\b)", re.I)
# P5.1: range-first layout, e.g. "Haemoglobin (Hb) [13.0 - 17.0] g/dL: 14.7 H". The bracketed range comes
# before the unit and the value; without this rule the range's upper bound was read as the result.
_RANGE_FIRST = re.compile(
    rf"""^(?P<name>[A-Za-z0-9({NATIVE_LETTERS}][^\[:]*?)\s*\[(?P<range>[^\]]*\d[^\]]*)\]\s*
        (?P<unit>(?:x?10\^\d+/\S+)|(?:[A-Za-z%µμ/][^\s:]*))?\s*:\s*
        (?P<cmp>[<>])?\s?(?P<value>-?{NUM})(?![\d/.,A-Za-z])\s*
        (?P<pflag>\b(?:H|L|HIGH|LOW|High|Low)\b|\*)?\s*(?P<rest>.*)$""",
    re.VERBOSE,
)

_SKIP = re.compile(r"^(test|date|age|investigation|parameter|page \d|printed|report|sample|specimen|method|note|end of report)\b", re.I)
_META = {
    "patient": re.compile(r"(?:patient(?: name)?|name)\s*[:\-]\s*(?P<v>[A-Za-z .]+?)(?:\s{2,}|\s+(?:age|sex|gender|date|id)\b|$)", re.I),
    "report_date": re.compile(
        r"(?:report(?:ed)? date|collected(?: on)?|collection date|date)\s*[:\-]\s*(?P<v>\d{4}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\d{1,2} [A-Za-z]{3,9} \d{4})", re.I
    ),
}


# A prescription or medicine line is never a lab result (dev 720 SYN-0532: "Tab. Oda-SYN (Ondanseton) 4 mg -0-1
# after food" was read as a value of 4 with a range -0..1). Three signals, each enough on its own: a dosage form
# starting the line (Tab./Cap./Syp./Inj. and the like), a dosing pattern of three small counts (1-0-1, 0-0-1, 1/2-0-1),
# or a dose (mg, mcg, mL, IU, units; never a lab unit such as mg/dL) with a frequency or duration (BD, after food,
# x 5 days, in English, Telugu or Hindi).
_MED_FORM = re.compile(
    r"^\s*(?:\d{1,2}[.)]\s*|rx\s*:?\s*)?(?:tabs?|tablets?|caps?|capsules?|syp|syr|syrup|inj|injection|oint|ointment|susp|suspension|inhaler|sachet|"
    r"టాబ్|ట్యాబ్|క్యాప్|సిరప్|ఇంజ|टैब|टेब|कैप|सिरप|इंज)\b\.?",
    re.I,
)
_DOSE_COUNT = r"(?:[0-4](?:\.5|½)?|½|1/2)"
_DOSING = re.compile(rf"(?<![\w.\-/]){_DOSE_COUNT}\s*-\s*{_DOSE_COUNT}\s*-\s*{_DOSE_COUNT}(?![\w.]|\s*-\s*\d)")
_DOSE = re.compile(r"(?<![\w.])\d+(?:\.\d+)?\s*(?:mg|mcg|µg|ug|g|ml|iu|units?)(?![\w/])", re.I)
_FREQ = re.compile(
    r"\b(?:od|bd|bid|tid|tds|qid|qds|hs|sos|prn|stat|once daily|twice daily|thrice daily|once a day|twice a day|at bedtime|"
    r"after (?:food|meals?|breakfast|lunch|dinner)|before (?:food|meals?|breakfast|lunch|dinner)|x\s*\d+\s*(?:days?|weeks?)|for\s*\d+\s*(?:days?|weeks?))\b"
    r"|భోజనం|రోజుకు|రాత్రి|खाने के|दिन में|रात को|रोज़|रोज",
    re.I,
)


_HIGH_WORDS = "ఎక్కువ|అధికం|అధిక|उच्च|अधिक|ज़्यादा|ज्यादा|↑"
_LOW_WORDS = "తక్కువ|కనిష్ఠం|कम|निम्न|↓"
_FLAG_AFTER_UNIT = re.compile(rf"^(HIGH|LOW|High|Low|H|L|\*|{_HIGH_WORDS}|{_LOW_WORDS})(?=\s|$)\s*(.*)$")


def _flag_letter(word: str | None) -> str | None:
    """H, L or * for a flag word printed after the unit (English, Telugu, Hindi or an arrow)."""
    if not word:
        return None
    if word == "*":
        return "*"
    if word[0] in "HL":
        return word[0]
    return "H" if re.fullmatch(_HIGH_WORDS, word) else "L"


_PROSE_AFTER_VALUE = re.compile(rf"^\s*(?:[HL*]\s+)?[{NATIVE_LETTERS}]")


def name_letters(name: str) -> int:
    """Letters in a test name: Latin, Telugu or Devanagari (round 5; a regional-language name is a name)."""
    return len(re.findall(f"[A-Za-z{NATIVE_LETTERS}]", name or ""))


def medicine_line(line: str) -> bool:
    """True when ``line`` is a prescription or medicine line (see above), which is never read as a lab result."""
    return bool(_MED_FORM.match(line) or _DOSING.search(line) or (_DOSE.search(line) and _FREQ.search(line)))


# Round 5. Telugu and Devanagari digits are the same digits (౧౨.౫ = 12.5); a dot leader between a test name and its
# value ("Blood Urea ........ 48", "Hemoglobin...10.2", "MCV . . . . 98") is layout, not part of the value; a flag word
# printed after the value in Telugu or Hindi (ఎక్కువ / అధికం, तक्कువ; अधिक / उच्च, कम / निम्न) is the H or L flag.
_NATIVE_DIGITS = str.maketrans("౦౧౨౩౪౫౬౭౮౯०१२३४५६७८९", "0123456789" * 2)
_LEADER = re.compile(r"(?<=\S)[ \t]*(?:\.[ \t]?){3,}:?[ \t]*(?=[<>]?[ \t]?-?\d)")
_HIGH_WORD = re.compile(r"(?<=\d)([ \t]+)(?:ఎక్కువ|అధికం|అధిక|उच्च|अधिक|ज़्यादा|ज्यादा|↑)(?=[ \t|]|$)", re.M)  # same words as _HIGH_WORDS
_LOW_WORD = re.compile(r"(?<=\d)([ \t]+)(?:తక్కువ|కనిష్ఠం|कम|निम्न|↓)(?=[ \t|]|$)", re.M)


def fold_text(text: str) -> str:
    """Native digits to ASCII and dot leaders to a space (also used by grounding, so source and answers agree)."""
    return _LEADER.sub(" ", text.translate(_NATIVE_DIGITS))


# "Vitamin B 12 191 pg/mL" (also Telugu బి 12, Hindi बी 12): the 12 is part of the name, never the value.
_B_12 = re.compile(r"(?<![\w\u0900-\u097f\u0c00-\u0c7f])(B|బి|बी)[ -]12(?![\d.])")


def normalise_text(text: str) -> str:
    text = _B_12.sub(r"\g<1>12", fold_text(text))
    text = _LOW_WORD.sub(r"\1L", _HIGH_WORD.sub(r"\1H", text))
    text = text.replace("–", "-").replace("—", "-").replace("−", "-").replace("\u00a0", " ")
    text = text.replace("≤", "<=").replace("≥", ">=")
    # thousands separators like 7,800 -> 7800 (never touch decimals)
    text = re.sub(r"(?<=\d),(?=\d{3}\b)", "", text)
    # stray OCR marks between columns ("5.3 _ H", "104 H = mg/dL")
    text = re.sub(r"(?<=\s)[_=|~'‘’\"`]+(?=\s)", " ", text)
    return text


_UNIT_FIXES = [
    (re.compile(r"^x?10[4^*°]?\s?([369])/(?:u|µ|μ|p)l$", re.I), r"x10^\1/uL"),  # OCR reads "^" as "4"
    (re.compile(r"^m[lI1]U/(m?l)$", re.I), r"mIU/\1"),
    (re.compile(r"^(?:u|µ|μ|p)[lI1]U/ml$", re.I), "uIU/mL"),
    (re.compile(r"^mg/dl$"), "mg/dL"),
    (re.compile(r"^g/dl$"), "g/dL"),
    (re.compile(r"^(?:u|µ|μ|p)g/dl$", re.I), "ug/dL"),
]


def clean_unit(unit: str) -> str:
    unit = unit.strip().rstrip(".,;")
    for rx, rep in _UNIT_FIXES:
        if rx.match(unit):
            return rx.sub(rep, unit)
    return unit


def parse_range(s: str, signed: bool = False) -> RefRange | None:
    """The reference range in ``s``. Negative bounds only when ``signed`` (a quantity that can be negative, such
    as a T-score); otherwise a dash is a separator, so "4 mg -0-1" or "1-0-1" never gives a range below zero."""
    s = s.strip().strip("()[] ").strip()
    if not s:
        return None
    two, upper, lower = (_TWO_SIDED_S, _UPPER_S, _LOWER_S) if signed else (_TWO_SIDED, _UPPER, _LOWER)
    m = two.search(s)
    if m and (re.match(r"\s*-\s*\d", s[m.end() :]) or (m.start() > 0 and s[m.start() - 1] == "-")):
        return None  # a chain of dashed numbers (dosing 1-0-1, "4 mg -0-1", a phone or date) is not a range
    try:
        if m:
            lo, hi = float(m.group(1)), float(m.group(2))
            return RefRange(low=lo, high=hi, text=f"{m.group(1)} - {m.group(2)}")
        m = upper.search(s)
        if m:
            op = m.group(1).lower()
            inclusive = op not in ("<", "less than", "below")
            return RefRange(high=float(m.group(2)), high_inclusive=inclusive, text=f"{'<=' if inclusive else '<'} {m.group(2)}")
        m = lower.search(s)
        if m:
            op = m.group(1).lower()
            inclusive = op not in (">", "more than", "greater than", "above")
            return RefRange(low=float(m.group(2)), low_inclusive=inclusive, text=f"{'>=' if inclusive else '>'} {m.group(2)}")
    except ValidationError:
        return None
    return None


def _below(v: float, r: RefRange) -> bool:
    return r.low is not None and (v < r.low if r.low_inclusive else v <= r.low)


def _above(v: float, r: RefRange) -> bool:
    return r.high is not None and (v > r.high if r.high_inclusive else v >= r.high)


def compute_flag(value: float, ref: RefRange | None, comparator: str | None = None) -> Flag:
    """low / normal / high strictly against the report's own range."""
    if ref is None:
        return "unknown"
    if comparator is None:
        if _below(value, ref):
            return "low"
        if _above(value, ref):
            return "high"
        return "normal"
    # Censored value: "<v" means somewhere in [0, v); ">v" means somewhere above v.
    if comparator == "<":
        if ref.low is not None and value <= ref.low:
            return "low"
        if (ref.low is None or ref.low <= 0) and ref.high is not None and value <= ref.high:
            return "normal"
        return "unknown"
    if ref.high is not None and value >= ref.high:
        return "high"
    if ref.high is None and ref.low is not None and value >= ref.low:
        return "normal"
    return "unknown"


def parse_meta(text: str) -> ReportMeta:
    meta = ReportMeta(synthetic="synthetic" in text.lower())
    for key, rx in _META.items():
        m = rx.search(text)
        if m:
            setattr(meta, key, m.group("v").strip())
    first = next((ln.strip() for ln in text.splitlines() if ln.strip()), "")
    meta.lab = first[:80] or None
    return meta


def parse_line(line: str, page: int = 1) -> LabValue | None:
    line = re.sub(r"\s+", " ", line).strip()
    if len(line) < 4 or _SKIP.match(line) or _PLACEHOLDER.search(line) or medicine_line(line):
        return None
    rf = _RANGE_FIRST.match(line)
    if rf:
        return _range_first(rf, line, page)
    m = _LINE.match(line)
    if not m:
        return None
    name = m.group("name").strip(" .:-")
    if _UNIT_IN_NAME.search(name) or re.search(r"\[[^\]]*\d[^\]]*\]", name):
        return None
    if _PROSE_AFTER_VALUE.match(line[m.end("value") :]):
        return None  # "మీ హిమోగ్లోబిన్ 10.2 గా ఉంది", "విటమిన్ డి 3 చుక్కలు": a Telugu or Hindi word after the number is prose
    test = match_test(name)
    rest = (m.group("rest") or "").strip()
    unit_raw = m.group("unit") or ""
    two = re.match(r"^([A-Za-z]{1,6})\b\s*(.*)$", rest)
    if unit_raw and two and standard_unit(unit_raw + " " + two.group(1)) and not standard_unit(two.group(1)):
        unit_raw, rest = unit_raw + " " + two.group(1), two.group(2)  # a unit printed in two words (dB HL)
    # round 5: a flag printed after the unit ("455 U/L High 44 - 147", "68.0 fL * 80-100", "72 x10^3/uL తక్కువ")
    after = None
    if not (m.group("pflag") or m.group("pflag2")):
        fa = _FLAG_AFTER_UNIT.match(rest)
        if fa:
            after, rest = fa.group(1), fa.group(2)
    signed = signed_quantity(name)
    ref = parse_range(rest, signed=signed)
    # A line is only a result if the test is known, or if it carries a reference range
    # right after the unit (so lines like "Age: 34 years" or dates are not mistaken for results).
    # A dash glued to the value (phone 040-0000-1001, date 12-03-2026) is not the sign of a range bound.
    glued = line[m.end("value") : m.end("value") + 1] == "-"
    if test is None and (ref is None or glued or not re.match(rf"^[(\[]?\s*(?:[<>]=?|{'-?' if signed else ''}\d|less|more|up|below|above|greater)", rest, re.I)):
        return None
    if test is None and name_letters(name) < 2:
        return None
    unit = clean_unit(unit_raw)
    if unit.lower() in ("to", "-"):
        unit = ""
    value_text = (m.group("cmp") or "") + m.group("value")
    pflag = m.group("pflag") or m.group("pflag2") or _flag_letter(after)
    try:
        lv = LabValue(
            raw_name=name,
            test_id=test.id if test else None,
            name=test.name if test else name,
            value=float(m.group("value")),
            value_text=value_text,
            comparator=m.group("cmp"),
            unit=unit,
            ref=ref,
            printed_flag=pflag.upper()[0] if pflag and pflag != "*" else pflag,
            line=line,
            page=page,
        )
    except ValidationError:
        return None
    lv.flag = compute_flag(lv.value, lv.ref, lv.comparator)
    return lv


def _range_first(m: re.Match, line: str, page: int) -> LabValue | None:
    name = m.group("name").strip(" .:-")
    test = match_test(name)
    ref = parse_range(m.group("range"), signed=signed_quantity(name))
    if ref is None or (test is None and name_letters(name) < 2):
        return None
    unit = clean_unit(m.group("unit") or "")
    pflag = m.group("pflag")
    try:
        lv = LabValue(
            raw_name=name,
            test_id=test.id if test else None,
            name=test.name if test else name,
            value=float(m.group("value")),
            value_text=(m.group("cmp") or "") + m.group("value"),
            comparator=m.group("cmp"),
            unit=unit,
            ref=ref,
            printed_flag=pflag.upper()[0] if pflag and pflag != "*" else pflag,
            line=line,
            page=page,
        )
    except ValidationError:
        return None
    lv.flag = compute_flag(lv.value, lv.ref, lv.comparator)
    return lv


def parse_text(text: str, pages: list[str] | None = None) -> tuple[ReportMeta, list[LabValue]]:
    text = normalise_text(text)
    page_texts = [normalise_text(p) for p in pages] if pages else [text]
    values: list[LabValue] = []
    for pi, ptxt in enumerate(page_texts, start=1):
        for ln in ptxt.splitlines():
            lv = parse_line(ln, page=pi)
            if lv:
                values.append(lv)
    return parse_meta(text), values
