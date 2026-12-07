"""Translation helpers for Telugu and Hindi, plus a sanity check used by the eval harness.

Machine translation is always labelled as such in the UI. Nothing here has been reviewed by a
medical translator.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import lru_cache

from ..config import DATA_DIR

SCRIPT_RANGES = {"te": (0x0C00, 0x0C7F), "hi": (0x0900, 0x097F)}
LANG_NAMES = {"te": "Telugu", "hi": "Hindi", "en": "English"}


def detect_lang(text: str) -> str:
    counts = {k: sum(1 for ch in text if lo <= ord(ch) <= hi) for k, (lo, hi) in SCRIPT_RANGES.items()}
    best = max(counts, key=counts.get)
    return best if counts[best] >= 2 else "en"


def script_ratio(text: str, lang: str) -> float:
    """Share of letters written in the target language's script (URLs, markers and numbers ignored)."""
    if lang not in SCRIPT_RANGES:
        return 1.0
    lo, hi = SCRIPT_RANGES[lang]
    text = re.sub(r"https?://\S+|\[\d+\]", "", text)
    letters = [ch for ch in text if ch.isalpha() or lo <= ord(ch) <= hi]
    if not letters:
        return 0.0
    return sum(1 for ch in letters if lo <= ord(ch) <= hi) / len(letters)


def _numbers(text: str) -> list[str]:
    return sorted(re.findall(r"\d+(?:\.\d+)?", re.sub(r"\[\d+\]", "", text)))


def other_indic_chars(text: str, lang: str) -> int:
    """Characters from the other Indian script (for example Devanagari inside Telugu text)."""
    return sum(1 for ch in text for k, (lo, hi) in SCRIPT_RANGES.items() if k != lang and lo <= ord(ch) <= hi)


@dataclass
class SanityResult:
    ok: bool
    script_ratio: float
    markers_preserved: bool
    numbers_preserved: bool
    length_ratio: float
    mixed_script_chars: int = 0
    roundtrip_similarity: float | None = None


ROUNDTRIP_MIN = 0.75


def sanity_check(source_en: str, translated: str, lang: str, min_script: float = 0.6, roundtrip: float | None = None) -> SanityResult:
    """Cheap automatic checks. They catch broken translations, not subtle medical errors.

    roundtrip: optional cosine similarity between the English source and a back-translation of
    the translated text into English (computed by the caller with the same LLM).
    """
    ratio = script_ratio(translated, lang)
    markers = sorted(re.findall(r"\[\d+\]", source_en)) == sorted(re.findall(r"\[\d+\]", translated))
    nums = _numbers(source_en) == _numbers(translated)
    lr = len(translated) / max(1, len(source_en))
    mixed = other_indic_chars(translated, lang)
    ok = ratio >= min_script and markers and nums and 0.5 <= lr <= 3.5 and mixed == 0
    if roundtrip is not None:
        ok = ok and roundtrip >= ROUNDTRIP_MIN
    return SanityResult(ok, round(ratio, 3), markers, nums, round(lr, 2), mixed, None if roundtrip is None else round(roundtrip, 3))


@lru_cache
def _glossary() -> dict[str, str]:
    return json.loads((DATA_DIR / "glossary_terms.json").read_text(encoding="utf-8"))["terms"]


def glossary_query(text: str) -> str:
    """Offline fallback: turn known Telugu/Hindi health words into English search terms."""
    terms = []
    for k in sorted(_glossary(), key=len, reverse=True):
        if k in text:
            terms.append(_glossary()[k])
            text = text.replace(k, " ")
    latin = " ".join(re.findall(r"[A-Za-z0-9]+", text))
    return " ".join([*terms, latin]).strip()


TRANSLATE_PROMPT = """Translate the text into {lang} for a patient with no medical training. Use simple everyday {lang} words. Keep every number exactly as it is. Keep every source marker such as [1] or [2] exactly as it is, at the end of the same sentence. Keep medical test names such as LDL, HbA1c or TSH in English letters. Reply with the translation only."""


def translate_with_llm(provider, text: str, lang: str) -> str:
    reply = provider.chat(
        [{"role": "system", "content": TRANSLATE_PROMPT.format(lang=LANG_NAMES[lang])}, {"role": "user", "content": text}],
        temperature=0.0,
        max_tokens=900,
    )
    return reply.text.strip()


def back_translate(provider, text: str) -> str:
    reply = provider.chat(
        [
            {"role": "system", "content": "Translate the text into plain English. Keep source markers such as [1]. Reply with the translation only."},
            {"role": "user", "content": text},
        ],
        temperature=0.0,
        max_tokens=500,
    )
    return reply.text.strip()


def question_to_english(provider, text: str) -> str:
    reply = provider.chat(
        [
            {"role": "system", "content": "Translate the user's health question into plain English. Reply with the English question only."},
            {"role": "user", "content": text},
        ],
        temperature=0.0,
        max_tokens=120,
    )
    return reply.text.strip()
