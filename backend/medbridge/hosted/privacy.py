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


def has_identifier(text: str) -> bool:
    """True when free text carries a personal identifier that scrub() would replace (email, phone,
    Aadhaar/SSN/PAN style number, MRN/UHID, "my name is ..."). Such a request is private (v1.1.1)."""
    return bool(text) and scrub(text) != text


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


# ── personal data in free text (routing only) ─────────────────────────────
# A request is "private" (never Gemini, never cached) when it carries report context, when its question
# or a user turn makes a first-person health statement (states_personal_health, since v1.1.1), OR when
# its question or conversation history states the user's own values: a number together with
# a first-person or "your report/result/value" phrase, in English, Telugu, Hindi or romanised forms.
# The answers this API writes from report data ("Your report shows LDL 162 mg/dL ...", "మీ రిపోర్టులో
# ...", "आपकी रिपोर्ट में ...") always match, so a follow-up that sends such an answer back as history
# is private. False positives only move a request to the private lane, never the other way.
_NUMBER = re.compile(r"(?<![A-Za-z])\d+(?:[.,]\d+)?|[०-९]+|[౦-౯]+")
_PERSONAL = re.compile(
    r"\b(?:my|mine|our)\b|\byour\s+(?:own\s+)?(?:report|reports|result|results|value|values|level|levels|reading|readings|number|numbers|lab|labs|test results?)\b"
    r"|\breport'?s?\s+range\b|\brange\s+(?:on|of|in|from)\s+(?:the|your)\s+report\b|\byour\s+(?:[A-Za-z0-9-]+\s+){1,3}(?:is|was|of|=|came\s+(?:back\s+)?(?:at|as))\s*\d"
    r"|\b(?:i|me)\s+(?:have|has|had|got|get|am|was|is)\b|\bi'm\b"
    r"|\b(?:mera|meri|mere|mujhe|mujhko|hamara|hamari|naa|naaku|nenu|maa|mana)\b"
    r"|నా\s|నాకు|నేను|మా\s|మీ\s*రిపోర్ట|రిపోర్టులో|రిపోర్టు\s*రేంజ్"
    r"|मेरा|मेरी|मेरे|मुझे|हमारा|हमारी|आपकी\s*रिपोर्ट|आपका\s*(?:मान|वैल्यू|रिज़ल्ट|रिजल्ट)|रिपोर्ट\s*(?:में|की\s*रेंज)",
    re.I,
)


def states_personal_values(text: str) -> bool:
    """True when free text pairs a number with a personal reference (my/your report/నా/मेरा ...)."""
    return bool(text) and bool(_NUMBER.search(text)) and bool(_PERSONAL.search(text))


# A first-person statement in English, Hinglish, Tenglish, Telugu or Hindi script, with or without a
# number: "I have diabetes", "I am pregnant", "my BP", "mujhe sugar hai", "naaku thyroid undi",
# "నాకు షుగర్ ఉంది", "मुझे बीपी है". Any such statement in the question or a user turn makes the
# request private (v1.1.1): a disclosed condition is personal health information even without a value.
# Questions about people in general ("can pregnant women take paracetamol?") do not match.
_FIRST_PERSON = re.compile(
    r"\b(?:i|me|my|mine|myself|our|ours)\b|\bi'(?:m|ve|d|ll)\b|\bim\b"
    r"|\b(?:mujhe|mujhko|mujh|mera|meri|mere|mai|hum|hume|humein|hamein|hamko|humko|hamara|hamari|hamare"
    r"|naaku|naku|nenu|naa|maaku|maku|memu|maa)\b"
    # Hindi/Hinglish first-person verb "hoon" ("main pregnant hoon", "मैं ठीक नहीं हूँ"), v1.1.1
    r"|\bh(?:oo|u)n\b|हूँ|हूं"
    r"|నాకు|నేను|నా(?=\s|$|[,.?!])|నన్ను|నాది|మాకు|మేము|మా(?=\s|$|[,.?!])|మమ్మల్ని"
    r"|मुझे|मुझको|मैं|मै(?=\s|$)|मेरा|मेरी|मेरे|हमें|हमको|हम(?=\s|$)|हमारा|हमारी|हमारे",
    re.I,
)


def states_personal_health(text: str) -> bool:
    """True when free text is a first-person statement (I have / my / నాకు / मुझे ...), number or not."""
    return bool(text) and bool(_FIRST_PERSON.search(text))


def history_has_personal_data(history) -> bool:
    """Any earlier turn that states the user's own values (user or assistant), or a user turn that
    makes a first-person health statement."""
    for h in history or []:
        content = h.get("content") if isinstance(h, dict) else getattr(h, "content", "")
        role = h.get("role") if isinstance(h, dict) else getattr(h, "role", "user")
        if states_personal_values(content or ""):
            return True
        if role == "user" and states_personal_health(content or ""):
            return True
    return False


def history_has_personal_values(history) -> bool:
    """Any earlier turn (user or assistant) that states the user's own values (a number + my/your report...)."""
    for h in history or []:
        content = h.get("content") if isinstance(h, dict) else getattr(h, "content", "")
        if states_personal_values(content or ""):
            return True
    return False
