"""Turn report text into structured lab values.

The parser works line by line. A result line looks like

    <test name> [<|>]<value> [H|L] <unit> <reference range>

which covers the common table layouts once a PDF or an OCR pass has turned them into text.
Flags are computed strictly against the reference range printed on the report itself. The
parser never uses outside "normal" ranges, because labs differ.
"""

from __future__ import annotations

import re
from contextvars import ContextVar

from pydantic import ValidationError

from ..models import Flag, LabValue, RefRange, ReportMeta
from .catalog import NATIVE_LETTERS, match_test, strip_line_codes
from .units import signed_quantity, standard_unit

NUM = r"\d+(?:\.\d+)?"
# WS6 (owner 2027-01-01, same rule as frontend/src/demo/parse.ts): a result printed with an inequality ("<0.5",
# "> 60", "<=5", "≥ 90" (read as ">= 90" by normalise_text), "less than 1.0") keeps its operator and its number as
# printed. Before, "<=5" and "less than 1.0" were read as a bare number of a test named "... <=" / "... less than".
CMP = r"<=|>=|<|>|(?:[Ll]ess|LESS|[Mm]ore|MORE|[Gg]reater|GREATER)\ (?:[Tt]han|THAN)"
_OPERATOR = re.compile(r"^\s*(<=|>=|≤|≥|<|>|less than|more than|greater than)", re.I)


def value_operator(text: str | None) -> str | None:
    """The operator a printed value starts with ("<0.5", "<= 5", "≥ 90", "less than 1.0"): "<", "<=", ">", ">=" or None."""
    m = _OPERATOR.match(text or "")
    if not m:
        return None
    w = m.group(1).lower()
    return {"≤": "<=", "≥": ">=", "less than": "<", "more than": ">", "greater than": ">"}.get(w, w)


def _value_text(cmp: str | None, value: str) -> str:
    if not cmp:
        return value
    return (cmp if cmp[0] in "<>" else cmp + " ") + value


# A signed number: the minus must start the token (never the dash of a range such as 3.5-5.1).
SNUM = r"(?:(?<![\w.])-)?\d+(?:\.\d+)?"

_LINE = re.compile(
    rf"""^(?P<name>[A-Za-z0-9({NATIVE_LETTERS}](?:[^:]|:(?=[A-Za-z]))*?)\s*:?\s+
        (?P<cmp>{CMP})?\s?(?P<value>-?{NUM})(?![\d/])\s*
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
_UNIT_IN_NAME = re.compile(
    r"(?:x?10\^\d+/\S+|\b(?:m?g|[uµμ]g|pg|ng|mmol|[uµμ]mol|mEq|m?IU|U)/(?:d?L|mL|[uµμ]L|L)\b|\s/hpf\b"
    r"|\bmL/min\b|\bmm/(?:1st\s)?hr\b|\bmmHg\b|\b(?:cells|lakhs?|mill)/cumm\b|\bgms?/dl\b)",  # round 6: more units seen in names
    re.I,
)
# P5.1: range-first layout, e.g. "Haemoglobin (Hb) [13.0 - 17.0] g/dL: 14.7 H". The bracketed range comes
# before the unit and the value; without this rule the range's upper bound was read as the result.
_RANGE_FIRST = re.compile(
    rf"""^(?P<name>[A-Za-z0-9({NATIVE_LETTERS}][^\[:]*?)\s*\[(?P<range>[^\]]*\d[^\]]*)\]\s*
        (?P<unit>(?:x?10\^\d+/\S+)|(?:[A-Za-z%µμ/][^\s:]*))?\s*:\s*
        (?P<cmp>{CMP})?\s?(?P<value>-?{NUM})(?![\d/.,A-Za-z])\s*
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


# Round 6. A flag printed BEFORE the value ("Hemoglobin  [L] 9.8 g/dl", "L.D.L. : HIGH 187 mg/dl", "*H 16.8",
# "విటమిన్ డి3  తక్కువ 10.3", "अधिक 210") is moved after the value, where the flag is read; before, the flag word
# became part of the test name or the row was not read at all (held-out 8 mechanism; fixed on dev 8).
# A bare H or L counts only after a column gap (two spaces, a tab, ": " or "| "), so a name ending in a letter
# ("PTA L 25") is not split by a single space.
_FLAG_BEFORE = re.compile(
    r"(?:(?<=[\s:|])(?P<f>\[(?:H|L)\]|\*[HL]|HIGH|LOW|High|Low|ఎక్కువ|అధికం|తక్కువ|अधिक|ज़्यादा|ज्यादा|उच्च|कम|निम्न|↑|↓)"
    r"|(?:(?<=\S  )|(?<=\t)|(?<=[:|] ))(?P<b>H|L))"
    r"[ \t]+(?P<v>[<>]?\d+(?:\.\d+)?)(?=[ \t|]|$)",
    re.M,
)


_NAME_START = re.compile(f"^[A-Za-z({NATIVE_LETTERS}]")


def _value_before(prefix: str) -> bool:
    """True when the text before a flag already holds a value or a unit: a token with a digit that does not start
    like a name (7.46, ?.19, #5.1) or a unit-like token (mg/dl, million/uL). Then the flag is not before the value."""
    for tok in re.split(r"[\s|:]+", prefix):
        if re.search(r"\d", tok) and not _NAME_START.match(tok):
            return True
        if re.search(r"[A-Za-z%]/[A-Za-z]|^%$", tok):
            return True
    return False


def _flag_after(m: re.Match) -> str:
    line_start = m.string.rfind("\n", 0, m.start()) + 1
    if _value_before(m.string[line_start : m.start()]):
        return m.group(0)  # a value is already printed before it: this flag follows the value or unit (round 5)
    f = (m.group("f") or m.group("b")).strip("[]*")
    return f"{m.group('v')} {f}"


# Round 6. Telugu and Hindi range words: "12 నుండి 16", "12 से 16" (from ... to), "40 వరకు", "40 तक" (up to),
# "60 కంటే ఎక్కువ", "60 से अधिक" (more than), "5 కంటే తక్కువ", "5 से कम" (less than). Read as the same ranges in
# digits; before, these rows were shown with no status.
_RANGE_MORE = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)[ \t]*(?:కంటే|కన్నా|से)[ \t]*(?:ఎక్కువ|అధికం|अधिक|ज़्यादा|ज्यादा)(?=[ \t|)]|$)", re.M)
_RANGE_LESS = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)[ \t]*(?:కంటే|కన్నా|से)[ \t]*(?:తక్కువ|कम)(?=[ \t|)]|$)", re.M)
_RANGE_UPTO = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)[ \t]*(?:వరకు|तक)(?=[ \t|)]|$)", re.M)
_RANGE_FROM = re.compile(r"(?<![\d.])(\d+(?:\.\d+)?)[ \t]*(?:నుండి|నుంచి|से)[ \t]*(?=\d)", re.M)


_CLEAN_NUM = re.compile(r"^[<>]?\d{1,3}(?:,\d{2,3})*(?:\.\d+)?$")
_DAMAGED_TOKEN = re.compile(r"\d.*[?#▒_~]|[?#▒_~].*\d")


def _clean_value_before(text: str, at: int) -> bool:
    """A cleanly printed number (the value) before position ``at`` on its line, and no damaged number (?.19, #5.1).
    A Telugu or Hindi range is rewritten only then, so a smudged value never leaves a range bound to be read."""
    toks = re.split(r"[\s|:]+", text[text.rfind("\n", 0, at) + 1 : at])
    if any(_DAMAGED_TOKEN.search(t) for t in toks):
        return False
    return any(_CLEAN_NUM.match(t) for t in toks)


def _native_ranges(text: str) -> str:
    def sub(rx: re.Pattern, rep: str, t: str) -> str:
        return rx.sub(lambda m: m.expand(rep) if _clean_value_before(m.string, m.start()) else m.group(0), t)

    text = sub(_RANGE_MORE, r"> \1", text)
    text = sub(_RANGE_LESS, r"< \1", text)
    text = sub(_RANGE_UPTO, r"up to \1", text)
    return sub(_RANGE_FROM, r"\1 - ", text)


def normalise_text(text: str) -> str:
    text = _B_12.sub(r"\g<1>12", fold_text(text))
    text = _native_ranges(text)
    text = _FLAG_BEFORE.sub(_flag_after, text)
    text = _LOW_WORD.sub(r"\1L", _HIGH_WORD.sub(r"\1H", text))
    text = text.replace("–", "-").replace("—", "-").replace("−", "-").replace("\u00a0", " ")
    text = text.replace("≤", "<=").replace("≥", ">=")
    # round 6: Indian digit grouping 2,45,000 or 1,50,000 (lakhs) -> 245000; before, the value was asked about and a
    # range written this way was not read
    text = re.sub(r"(?<![\d,.])\d{1,2}(?:,\d{2})+,\d{3}(?![\d,])", lambda m: m.group(0).replace(",", ""), text)
    # round 7: "mg %" / "gm %" printed with a space is the unit mg% / gm% (before, the unit was read as "mg" and a
    # critical glucose matched no alert rule)
    text = re.sub(r"(?<![A-Za-z])(mgs?|gms?)[ \t]+%", r"\1%", text, flags=re.I)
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
    # round 6: legacy Indian report spellings of the same units (gm/dl, gm% = g/100 mL = g/dL; lakhs/cumm)
    (re.compile(r"^gms?/dl$", re.I), "g/dL"),
    (re.compile(r"^gms?%$", re.I), "g/dL"),
    (re.compile(r"^lakhs/cumm$", re.I), "lakh/cumm"),
    # round 7: mg% (mg per 100 mL) = mg/dL
    (re.compile(r"^mgs?\s?%$", re.I), "mg/dL"),
]


def clean_unit(unit: str) -> str:
    unit = unit.strip().rstrip(".,;")
    for rx, rep in _UNIT_FIXES:
        if rx.match(unit):
            return rx.sub(rep, unit)
    return unit


# Round 6. A range printed per sex ("M: 13.0-17.0 / F: 12.0-15.0", Telugu "పు: ... / స్త్రీ: ...", Hindi
# "पु: ... / म: ...") is read with the pair for the patient's sex printed on the same page; when the page states no
# sex (or both), the row gets no range, so its status is unknown. Taking the first pair (as before) showed a woman's
# haematocrit of 46.4 against 40-50 as normal (held-out 8). The page's sex is set by the caller for each page.
_SEX_LAB = (
    r"(?:females?|women|f(?=\s*:)|స్త్రీలు|స్త్రీ|महिलाएं|महिला|स्त्री|म(?=\s*:)|"
    r"males?|men|m(?=\s*:)|పురుషులు|పురుషుడు|పు(?=\s*:)|पुरुष|पु(?=\s*:))"
)
_SEX_RANGE = re.compile(
    rf"(?<![\w\u0900-\u097f\u0c00-\u0c7f])(?P<a>{_SEX_LAB})\s*:?\s*(?P<r1>{NUM}\s*(?:-|to)\s*{NUM})\s*[/,;|]?\s*"
    rf"(?P<b>{_SEX_LAB})\s*:?\s*(?P<r2>{NUM}\s*(?:-|to)\s*{NUM})",
    re.I,
)
_PAGE_SEX: ContextVar[str | None] = ContextVar("page_sex", default=None)
_SEX_EN = re.compile(r"\b(?:sex|gender)\b[^\n]{0,25}?\b(male|female|m|f)\b", re.I)
_SEX_TE = re.compile(r"లింగం[^\n]{0,30}?(పురుషుడు|స్త్రీ)")
_SEX_HI = re.compile(r"लिंग[^\n]{0,30}?(पुरुष|महिला|स्त्री)")


def _sex_word(w: str) -> str:
    w = w.lower()
    return "F" if w.startswith(("f", "w", "స్త్రీ", "म", "स्त्री")) else "M"


def page_sex(text: str) -> str | None:
    """'M' or 'F' when the page header states the patient's sex (English, Telugu or Hindi), else None."""
    found = {_sex_word(m.group(1)) for rx in (_SEX_EN, _SEX_TE, _SEX_HI) for m in rx.finditer(text or "")}
    return found.pop() if len(found) == 1 else None


def set_page_sex(sex: str | None):
    """Set the patient sex used for sex-specific ranges while one page is read; returns a token for reset_page_sex."""
    return _PAGE_SEX.set(sex)


def reset_page_sex(token) -> None:
    _PAGE_SEX.reset(token)


def _pair(r: str) -> tuple[float, float]:
    lo, hi = re.split(r"\s*(?:-|to)\s*", r.strip(), maxsplit=1)
    return float(lo), float(hi)


def _sex_pick(s: str, value: float | None = None) -> str | None:
    """For a sex-specific range: the pair for the page's sex. When the page states no sex, a pair is still used if
    the value has the same status against both pairs (below both, above both or inside both), so the status is
    right for either sex; otherwise '' (no range, status unknown). None when ``s`` is not a sex-specific range."""
    m = _SEX_RANGE.search(s)
    if not m:
        return None
    a, b = _sex_word(m.group("a")), _sex_word(m.group("b"))
    sex = _PAGE_SEX.get()
    if a != b and sex is not None:
        return m.group("r1") if sex == a else m.group("r2")
    if value is None:
        return ""
    (l1, h1), (l2, h2) = _pair(m.group("r1")), _pair(m.group("r2"))
    if value < l1 and value < l2:
        return m.group("r1") if l1 <= l2 else m.group("r2")  # the lower bound: below it is low for either sex
    if value > h1 and value > h2:
        return m.group("r1") if h1 >= h2 else m.group("r2")
    if max(l1, l2) <= value <= min(h1, h2):
        return m.group("r1")  # inside both: normal for either sex
    return ""


def parse_range(s: str, signed: bool = False, value: float | None = None) -> RefRange | None:
    """The reference range in ``s``. Negative bounds only when ``signed`` (a quantity that can be negative, such
    as a T-score); otherwise a dash is a separator, so "4 mg -0-1" or "1-0-1" never gives a range below zero."""
    s = s.strip().strip("()[] ").strip()
    if not s:
        return None
    picked = _sex_pick(s, value)
    if picked is not None:
        if not picked:
            return None  # a per-sex range and no stated sex: no range rather than the first pair
        s = picked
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
    """low / normal / high strictly against the report's own range. A value printed with an operator (censored: "<v" is
    somewhere in [0, v), "<=v" in [0, v], ">v" above v, ">=v" at or above v) gets a status only when every value it can
    stand for has that status; otherwise "unknown" (shown as printed, no status). comparator: "<", "<=", ">", ">="."""
    if ref is None:
        return "unknown"
    if comparator is None:
        if _below(value, ref):
            return "low"
        if _above(value, ref):
            return "high"
        return "normal"
    inc = len(comparator) == 2
    if comparator[0] == "<":
        if ref.low is not None and (value < ref.low if inc and ref.low_inclusive else value <= ref.low):
            return "low"
        from_zero = ref.low is None or ref.low < 0 or (ref.low == 0 and ref.low_inclusive)
        if from_zero and ref.high is not None and (value < ref.high if inc and not ref.high_inclusive else value <= ref.high):
            return "normal"
        return "unknown"
    if ref.high is not None and (value > ref.high if inc and ref.high_inclusive else value >= ref.high):
        return "high"
    if ref.high is None and ref.low is not None and (value > ref.low if inc and not ref.low_inclusive else value >= ref.low):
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


# UAT 2026-12-31 (saas-uat-triage, same rule as frontend/src/demo/parse.ts): reference labs print a performing-lab code
# ("01", "02") in its own column between the test name and the result ("WBC 01 7.3 x10E3/uL 3.4-10.8"). The first number
# was taken as the result, so every row read "01" with no unit and was flagged against the real range. A two-digit zero
# padded number followed by the real result is that code and is skipped; a result in words after it ("Negative", "None
# seen") has no number to read, so the row is left out. A previous result and its date printed before the unit are read
# past. A second plain number right after the value with no unit leaves the row without a range (status asked).
_LAB_CODE = re.compile(r"^0\d$")
_AFTER_CODE_NUMBER = re.compile(r"^(?:[<>]=?\s?)?\d")
_AFTER_CODE_WORD = re.compile(r"^(?:negative|positive|none|nil|absent|present|trace|not\s+detected|detected|normal|abnormal|clear|cloudy|yellow|amber|pale)\b", re.I)
_RANGE_START = re.compile(rf"^{NUM}\s*(?:-|to)\s*{NUM}", re.I)
_PREV_DATED = re.compile(rf"^(?:[<>]=?\s?)?{NUM}(?:\s+(?:H|L|High|Low))?\s+\d{{1,2}}[/.-]\d{{1,2}}[/.-]\d{{2,4}}\s+", re.I)
_SECOND_NUMBER = re.compile(rf"^{NUM}(?!\s*(?:-|to)\s*\d)(?:\s|$)", re.I)


def parse_line(line: str, page: int = 1, _code_skipped: bool = False) -> LabValue | None:
    """One report line. rc2 lab-code fix (same as frontend parseLine): a line that names no catalogue test as printed
    is read again without a lab code at its start (strip_line_codes), and that reading is kept only when it names a
    test, so the critical floor applies to "[PT1187] Platelet Count 14 ..." on every route."""
    full = _parse_line(line, page, _code_skipped)
    if full is not None and full.test_id:
        return full
    bare = strip_line_codes(line)
    if bare == " ".join(line.split()):
        return full
    v = parse_line(bare, page, _code_skipped)
    return v if v is not None and v.test_id else full


def _parse_line(line: str, page: int = 1, _code_skipped: bool = False) -> LabValue | None:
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
    rest0 = (m.group("rest") or "").strip()
    code_like = not _code_skipped and _LAB_CODE.match(m.group("value")) and not m.group("cmp") and not m.group("pflag") and re.search(r"[A-Za-z]", name)
    if code_like and _AFTER_CODE_WORD.match(f"{m.group('unit') or ''} {rest0}".strip()):
        return None
    if code_like and not m.group("unit") and not m.group("pflag2"):
        if _RANGE_START.match(rest0):
            if _TWO_SIDED.search(_RANGE_START.sub("", rest0, count=1)):
                return None  # "RBC 01 0-2 /hpf 0-2": a code and a result that is a range
        elif _AFTER_CODE_NUMBER.match(rest0):
            return parse_line(f"{name} {rest0}", page, True)
    if not m.group("unit") and _PREV_DATED.match(rest0):
        fw = m.group("pflag") or m.group("pflag2")
        return parse_line(f"{name} {m.group('cmp') or ''}{m.group('value')}{' ' + fw if fw else ''} {_PREV_DATED.sub('', rest0, count=1)}", page, True)
    if _UNIT_IN_NAME.search(name) or re.search(r"\[[^\]]*\d[^\]]*\]", name):
        return None
    if any(_DAMAGED_TOKEN.search(t) for t in name.split()):
        # round 7: a damaged value ("#.9", "1?.4") left in the name means the number read next is a range bound
        # ("HbA1c #.9 % Up to 5.7" was read as 5.7); never a value (found at held-out 9 H9R-158; fixed on dev10b)
        return None
    if _PROSE_AFTER_VALUE.match(line[m.end("value") :]):
        return None  # "మీ హిమోగ్లోబిన్ 10.2 గా ఉంది", "విటమిన్ డి 3 చుక్కలు": a Telugu or Hindi word after the number is prose
    test = match_test(name)
    rest = (m.group("rest") or "").strip()
    unit_raw = m.group("unit") or ""
    two = re.match(r"^([A-Za-z]{1,6})\b\s*(.*)$", rest)
    if unit_raw and two and standard_unit(unit_raw + " " + two.group(1)) and not standard_unit(two.group(1)):
        unit_raw, rest = unit_raw + " " + two.group(1), two.group(2)  # a unit printed in two words (dB HL)
    elif re.fullmatch(r"mm/1st", unit_raw, re.I) and two and two.group(1).lower() in ("hr", "hour"):
        unit_raw, rest = "mm/hr", two.group(2)  # round 6: ESR "mm/1st hr" is mm/hr
    # round 5: a flag printed after the unit ("455 U/L High 44 - 147", "68.0 fL * 80-100", "72 x10^3/uL తక్కువ")
    after = None
    if not (m.group("pflag") or m.group("pflag2")):
        fa = _FLAG_AFTER_UNIT.match(rest)
        if fa:
            after, rest = fa.group(1), fa.group(2)
    signed = signed_quantity(name)
    ambiguous = not unit_raw and after is None and bool(_SECOND_NUMBER.match(rest))
    ref = None if ambiguous else parse_range(rest, signed=signed, value=float(m.group("value")))
    # A line is only a result if the test is known, or if it carries a reference range
    # right after the unit (so lines like "Age: 34 years" or dates are not mistaken for results).
    # A dash glued to the value (phone 040-0000-1001, date 12-03-2026) is not the sign of a range bound.
    glued = line[m.end("value") : m.end("value") + 1] == "-"
    sexr = bool(_SEX_RANGE.match(rest.lstrip("([ ")))  # round 6: a range printed per sex ("M: 4.5-5.5 / F: 3.8-4.8")
    if test is None and (ref is None or glued or not (sexr or re.match(rf"^[(\[]?\s*(?:[<>]=?|{'-?' if signed else ''}\d|less|more|up|below|above|greater)", rest, re.I))):
        return None
    if test is None and name_letters(name) < 2:
        return None
    unit = clean_unit(unit_raw)
    if unit.lower() in ("to", "-", "abnormal", "normal", "high", "low"):
        unit = ""  # a range start, or a printed status word, is not a unit
    value_text = _value_text(m.group("cmp"), m.group("value"))
    pflag = m.group("pflag") or m.group("pflag2") or _flag_letter(after)
    try:
        lv = LabValue(
            raw_name=name,
            test_id=test.id if test else None,
            name=test.name if test else name,
            value=float(m.group("value")),
            value_text=value_text,
            comparator=(value_operator(m.group("cmp")) or "")[:1] or None,
            unit=unit,
            ref=ref,
            printed_flag=pflag.upper()[0] if pflag and pflag != "*" else pflag,
            line=line,
            page=page,
        )
    except ValidationError:
        return None
    lv.flag = compute_flag(lv.value, lv.ref, value_operator(m.group("cmp")))
    return lv


def _range_first(m: re.Match, line: str, page: int) -> LabValue | None:
    name = m.group("name").strip(" .:-")
    test = match_test(name)
    ref = parse_range(m.group("range"), signed=signed_quantity(name), value=float(m.group("value")))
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
            value_text=_value_text(m.group("cmp"), m.group("value")),
            comparator=(value_operator(m.group("cmp")) or "")[:1] or None,
            unit=unit,
            ref=ref,
            printed_flag=pflag.upper()[0] if pflag and pflag != "*" else pflag,
            line=line,
            page=page,
        )
    except ValidationError:
        return None
    lv.flag = compute_flag(lv.value, lv.ref, value_operator(m.group("cmp")))
    return lv


def parse_text(text: str, pages: list[str] | None = None) -> tuple[ReportMeta, list[LabValue]]:
    text = normalise_text(text)
    page_texts = [normalise_text(p) for p in pages] if pages else [text]
    values: list[LabValue] = []
    for pi, ptxt in enumerate(page_texts, start=1):
        tok = set_page_sex(page_sex(ptxt))
        try:
            for ln in ptxt.splitlines():
                lv = parse_line(ln, page=pi)
                if lv:
                    values.append(lv)
        finally:
            reset_page_sex(tok)
    return parse_meta(text), values
