"""The key-term glossary (data/medical_glossary.json): the words the AI answer should use in Telugu and
Hindi, and words known to be wrong for them.

* prompt_line(lang) goes into the system prompt, so answers use the same words as the app's own text.
* fix_terms(text, lang) replaces a known-wrong word in an AI draft with the right one, before the
  source check (the live Hindi LDL answer of 2026-12-09 said "वैट", a wrong word, for fat).
* known_wrong(lang) is what the tests scan the app's strings and saved summaries for.
Written for this project and not reviewed by a medical translator.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache

from ..config import DATA_DIR

_SCRIPT = {"hi": "\u0900-\u097f", "te": "\u0c00-\u0c7f"}


@lru_cache
def terms() -> list[dict]:
    return json.loads((DATA_DIR / "medical_glossary.json").read_text(encoding="utf-8"))["terms"]


def prompt_line(lang: str) -> str:
    if lang not in _SCRIPT:
        return ""
    pairs = "; ".join(f"{t['en']} = {t[lang]}" for t in terms() if t.get(lang))
    return f"Use these words for these terms: {pairs}."


def known_wrong(lang: str) -> dict[str, str]:
    """Known-wrong word -> the right word, for one language."""
    out: dict[str, str] = {}
    for t in terms():
        for w in t.get("avoid", {}).get(lang, []):
            out[w] = t.get("fix", {}).get(lang) or t[lang]
    return out


@lru_cache
def _pattern(lang: str) -> re.Pattern | None:
    wrong = known_wrong(lang)
    if not wrong:
        return None
    sc = _SCRIPT[lang]
    alt = "|".join(sorted(map(re.escape, wrong), key=len, reverse=True))
    # Hindi: whole words. Telugu adds suffixes to words, so only the start of the word must match.
    right = rf"(?![{sc}])" if lang == "hi" else ""
    return re.compile(rf"(?<![{sc}])({alt}){right}")


def fix_terms(text: str, lang: str) -> str:
    if lang not in _SCRIPT or not text:
        return text
    p = _pattern(lang)
    if p is None:
        return text
    wrong = known_wrong(lang)
    return p.sub(lambda m: wrong[m.group(1)], text)
