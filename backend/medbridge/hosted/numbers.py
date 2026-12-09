"""Numbers in Telugu and Hindi answers, for the post-generation source check.

The check is: every number a sentence states must also be stated by the MedlinePlus passages its
citation points to. Before 2026-12-09 it compared raw digits only, which rejected correct Telugu
and Hindi answers (and sent them to the stored summary):

* MedlinePlus often writes small numbers as words ("over the past two to three months", "less than
  five minutes"), while a Hindi or Telugu draft writes "2-3 महीने" or "5 నిమిషాలు";
* Devanagari (०-९) and Telugu (౦-౯) digits never matched the English passage's 0-9;
* a test name written in the answer's script ("एचबीए1सी", "बी12", "టీ4") counted its digit as a number.

It also never saw numbers the draft wrote as words ("छह महीने", "ఆరు నెలలు"), so a wrong number
written that way passed. Both directions are handled here; the rule itself is unchanged.
"""

from __future__ import annotations

import re

_DIGITS = str.maketrans("०१२३४५६७८९౦౧౨౩౪౫౬౭౮౯", "01234567890123456789")

# A digit glued to a letter on its left is part of a name (HbA1c, B12, T4, एचबीए1सी, బీ12).
# Letters and vowel signs of Devanagari (U+0900-0963, 0971-097F) and Telugu (U+0C00-0C65, 0C70-0C7F),
# Latin letters, zero-width joiners, other digits and a decimal point.
_LEFT = r"A-Za-z\u0900-\u0963\u0971-\u097F\u0C00-\u0C65\u0C70-\u0C7F\u200c\u200d"
_NUM = re.compile(rf"(?<![{_LEFT}\d.])\d+(?:\.\d+)?")

_EN_UNITS = {
    "zero": 0, "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9,
    "ten": 10, "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16,
    "seventeen": 17, "eighteen": 18, "nineteen": 19,
}  # fmt: skip
_EN_TENS = {"twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60, "seventy": 70, "eighty": 80, "ninety": 90}
_EN_OTHER = {"once": 1, "twice": 2, "hundred": 100, "dozen": 12, "half": 0.5}
_EN_WORD = re.compile(
    r"\b(?:(" + "|".join(_EN_TENS) + r")(?:[\s-](" + "|".join(k for k in _EN_UNITS if _EN_UNITS[k] < 10 and k != "zero") + r"))?"
    r"|(" + "|".join(_EN_UNITS) + r")|(" + "|".join(_EN_OTHER) + r"))\b",
    re.I,
)

# Number words in Hindi and Telugu answers. "एक"/"ఒక" are left out on purpose: they also mean "a".
HI_WORDS = {
    "दो": 2, "तीन": 3, "चार": 4, "पाँच": 5, "पांच": 5, "छह": 6, "छः": 6, "छे": 6, "सात": 7, "आठ": 8, "नौ": 9,
    "दस": 10, "ग्यारह": 11, "बारह": 12, "पंद्रह": 15, "बीस": 20, "तीस": 30, "चालीस": 40, "पैंतालीस": 45,
    "पचास": 50, "साठ": 60, "सौ": 100,
}  # fmt: skip
TE_WORDS = {
    "రెండు": 2, "మూడు": 3, "నాలుగు": 4, "ఐదు": 5, "అయిదు": 5, "ఆరు": 6, "ఏడు": 7, "ఎనిమిది": 8,
    "తొమ్మిది": 9, "పది": 10, "పదకొండు": 11, "పన్నెండు": 12, "పదిహేను": 15, "ఇరవై": 20, "ముప్పై": 30,
    "నలభై": 40, "నలభై ఐదు": 45, "యాభై": 50, "అరవై": 60, "వంద": 100,
}  # fmt: skip
# A number word counts as a number only right before a unit or count word (or joined to another
# number word: "दो से तीन महीने", "రెండు మూడు నెలల"), so "बता दो" (tell) or "ఆరు" inside a phrase
# without a unit is never read as a number.
_HI_UNITS = r"(?:महीन[ेाो]|महीनों|साल|सालों|वर्ष|वर्षों|दिन|दिनों|घंट[ेा]|घंटों|हफ़?्त[ेा]|हफ़?्तों|सप्ताह|मिनट|सेकंड|बार|गुना|प्रतिशत|गोली|गोलियां|गोलियाँ)"
_TE_UNITS = r"(?:నెల|సంవత్సర|ఏళ్|ఏండ్|రోజు|రోజుల|గంట|వార|నిమిష|సెకన|సార్లు|సారి|శాతం|రెట్లు|మాత్ర)"
_JOIN_HI = r"(?:\s*(?:से|या|-|–|,)\s*|\s+)"
_JOIN_TE = r"(?:\s*(?:నుంచి|నుండి|లేదా|-|–|,)\s*|\s+)"


def _word_alt(words: dict[str, float]) -> str:
    return "|".join(sorted(map(re.escape, words), key=len, reverse=True))


_HI_PHRASE = re.compile(rf"(?<![\u0900-\u097F])((?:{_word_alt(HI_WORDS)})(?:{_JOIN_HI}(?:{_word_alt(HI_WORDS)}))*)\s+{_HI_UNITS}")
_TE_PHRASE = re.compile(rf"(?<![\u0C00-\u0C7F])((?:{_word_alt(TE_WORDS)})(?:{_JOIN_TE}(?:{_word_alt(TE_WORDS)}))*)\s*{_TE_UNITS}")


def _fmt(n: float) -> str:
    return str(int(n)) if float(n).is_integer() else str(n)


def ascii_digits(text: str) -> str:
    return text.translate(_DIGITS)


def stated_numbers(text: str, lang: str = "en") -> list[str]:
    """Numbers a sentence states: digits in any of the three scripts (not those inside a name), and
    for Telugu/Hindi the number words written before a unit."""
    text = ascii_digits(text)
    out = _NUM.findall(text)
    phrase, words = {"hi": (_HI_PHRASE, HI_WORDS), "te": (_TE_PHRASE, TE_WORDS)}.get(lang, (None, None))
    if phrase is not None:
        alt = re.compile(_word_alt(words))
        for m in phrase.finditer(text):
            out.extend(_fmt(words[w]) for w in alt.findall(m.group(1)))
    return out


def source_text_with_numbers(text: str) -> str:
    """The passage text plus the numbers it writes as English words ("two to three months" adds
    "2 3"), so a number can be looked up in it whichever way either side wrote it."""
    text = ascii_digits(text)
    found = []
    for m in _EN_WORD.finditer(text):
        tens, unit, single, other = (g.lower() if g else None for g in m.groups())
        if tens:
            found.append(_EN_TENS[tens] + (_EN_UNITS[unit] if unit else 0))
        elif single:
            found.append(_EN_UNITS[single])
        elif other:
            found.append(_EN_OTHER[other])
    return text if not found else f"{text} \n{' '.join(_fmt(n) for n in found)}"


def supported(number: str, source: str) -> bool:
    """True when `number` is stated in `source` (already passed through source_text_with_numbers)."""
    return bool(re.search(rf"(?<![\d.]){re.escape(number)}(?!\d)", source))
