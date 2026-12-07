"""Strip personal identifiers before anything is sent to an LLM.

The hosted demo is meant for synthetic data. Even so:
* `context` only keeps age, sex, test results and medicine names (schemas.py ignores other fields);
* free text (question, history, test and medicine names) has emails, phone numbers, Aadhaar/SSN/PAN
  style numbers, long ID-like numbers and "my name is ..." phrases replaced with placeholders;
* test and medicine names are restricted to a plain character set and length.
"""

from __future__ import annotations

import re

from .schemas import Context

_PATTERNS = [
    (re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+"), "[email]"),
    (re.compile(r"\b\d{4}\s?\d{4}\s?\d{4}\b"), "[id-number]"),  # Aadhaar style
    (re.compile(r"\b\d{3}-\d{2}-\d{4}\b"), "[id-number]"),  # SSN style
    (re.compile(r"\b[A-Z]{5}\d{4}[A-Z]\b"), "[id-number]"),  # PAN style
    (re.compile(r"(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)"), "[phone]"),  # Indian mobile
    (re.compile(r"(?<!\d)(?:\+?\d{1,3}[\s-]?)?(?:\(?\d{3,5}\)?[\s-]?)\d{3,4}[\s-]?\d{3,4}(?!\d)"), "[phone]"),
    (re.compile(r"\b(?:MRN|UHID|patient id|patient no|reg(?:istration)? no)\.?\s*[:#]?\s*\w+", re.I), "[id-number]"),
    (re.compile(r"\b(my name is|i am called|naa peru|na peru|mera naam|meraa naam)\s+[^\s,.!?]+(?:\s+[A-Z][a-z]+)?", re.I), r"\1 [name]"),
    (re.compile(r"\b(I am|I'm|this is|Myself)\s+(?!(?:A|An|The|Not|So|Very|Diabetic|Pregnant|Worried|Scared|On|In|At)\b)[A-Z][a-z]+(?:\s+[A-Z][a-z]+)?"), r"\1 [name]"),
    (re.compile(r"(నా\s*పేరు|मेरा\s*नाम)\s*\S+"), r"\1 [name]"),
]


def scrub(text: str) -> str:
    for rx, repl in _PATTERNS:
        text = rx.sub(repl, text)
    return text


_SAFE_NAME = re.compile(r"[^A-Za-z0-9\u0900-\u097F\u0C00-\u0C7F .,%/()+\-]")


def _clean_name(s: str, limit: int) -> str:
    return _SAFE_NAME.sub("", scrub(s)).strip()[:limit]


def clean_context(ctx: Context | None) -> Context | None:
    if ctx is None:
        return None
    out = Context(profile=ctx.profile, results=[], medicines=[])
    for r in ctx.results:
        test = _clean_name(r.test, 60)
        if not test:
            continue
        value = r.value if isinstance(r.value, (int, float)) else (_clean_name(str(r.value), 20) if r.value is not None else None)
        out.results.append(
            r.model_copy(
                update={
                    "test": test,
                    "value": value,
                    "unit": _clean_name(r.unit, 20) if r.unit else None,
                    "range": _clean_name(r.range, 40) if r.range else None,
                    "date": re.sub(r"[^0-9\-/.A-Za-z ]", "", r.date)[:12] if r.date else None,
                }
            )
        )
    out.medicines = [m for m in (_clean_name(x, 40) for x in ctx.medicines) if m]
    if not out.results and not out.medicines and (out.profile is None or (out.profile.age is None and out.profile.sex is None)):
        return None
    return out


def context_block(ctx: Context) -> str:
    """Plain text block of the user's data for the prompt. No names, only values."""
    lines = []
    if ctx.profile and (ctx.profile.age is not None or ctx.profile.sex):
        lines.append(f"Profile: age {ctx.profile.age if ctx.profile.age is not None else 'unknown'}, sex {ctx.profile.sex or 'unknown'}")
    for r in ctx.results:
        lines.append(
            f"Result: {r.test} = {r.value if r.value is not None else 'unknown'} {r.unit or ''}; report range: {r.range or 'not given'}; date: {r.date or 'not given'}".replace(
                "  ", " "
            )
        )
    if ctx.medicines:
        lines.append("Medicines the user listed (as prescribed by their doctor): " + ", ".join(ctx.medicines))
    return "\n".join(lines)


def parse_range(rng: str | None) -> tuple[float | None, float | None]:
    if not rng:
        return None, None
    s = rng.replace(",", "").replace("–", "-").replace("—", "-")
    m = re.search(r"(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)", s)
    if m:
        return float(m.group(1)), float(m.group(2))
    m = re.search(r"(?:<|≤|<=|below|less than|upto|up to)\s*(\d+(?:\.\d+)?)", s, re.I)
    if m:
        return None, float(m.group(1))
    m = re.search(r"(?:>|≥|>=|above|more than|greater than)\s*(\d+(?:\.\d+)?)", s, re.I)
    if m:
        return float(m.group(1)), None
    return None, None


def flag(value, rng: str | None) -> str | None:
    """high / low / normal strictly against the report's own range, or None when unknown."""
    try:
        v = float(str(value).replace(",", ""))
    except (TypeError, ValueError):
        return None
    lo, hi = parse_range(rng)
    if lo is None and hi is None:
        return None
    if hi is not None and v > hi:
        return "high"
    if lo is not None and v < lo:
        return "low"
    return "normal"
