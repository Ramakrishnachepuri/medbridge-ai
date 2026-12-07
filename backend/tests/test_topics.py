"""Checks on the browser demo's prewritten topic summaries and Telugu/Hindi recorded answers.

The summaries in data/topics.json were written with AI help from the cached MedlinePlus pages.
These tests keep them honest: one summary per cached page, every English sentence built from
words that appear on its own page, a citation in every language, and Telugu and Hindi text that
is really in Telugu and Devanagari script.
"""

import json
import re
from collections import defaultdict
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
TOPICS = json.loads((ROOT / "data" / "topics.json").read_text(encoding="utf-8"))["topics"]
RECORDED = json.loads((ROOT / "data" / "recorded" / "assistant-recorded.json").read_text(encoding="utf-8"))
PAGES: dict[str, str] = defaultdict(str)
for line in (ROOT / "data" / "corpus" / "medlineplus.jsonl").read_text(encoding="utf-8").splitlines():
    row = json.loads(line)
    PAGES[row["url"]] += " " + row["text"].lower()

STOP = set(
    "the a an and or of to in is are your you it its that this which with for as on by be can may also called "
    "such from into when their they them have has not but some other more most than then these those what how "
    "about over each well".split()
)
SCRIPT = {"te": re.compile(r"[\u0c00-\u0c7f]"), "hi": re.compile(r"[\u0900-\u097f]")}


def _stem(word: str) -> str:
    return re.sub(r"(ing|ed|es|s|ly)$", "", word)


def _numbers(text: str) -> set[str]:
    """Standalone numbers, leaving out citation markers and names like HbA1c or B12."""
    return set(re.findall(r"(?<![\w\[])\d+(?:\.\d+)?(?![\w\]])", text))


def _script_share(text: str, lang: str) -> float:
    text = re.sub(r"\([^)]*\)|\[\d+\]", "", text)
    letters = [c for c in text if c.isalpha() or 0x0900 <= ord(c) <= 0x0C7F]
    return sum(1 for c in letters if SCRIPT[lang].match(c)) / max(1, len(letters))


def test_one_summary_per_cached_page():
    assert len(TOPICS) == 52
    assert {t["url"] for t in TOPICS} == set(PAGES)
    assert len({t["id"] for t in TOPICS}) == 52


@pytest.mark.parametrize("topic", TOPICS, ids=lambda t: t["id"])
def test_english_summary_uses_only_its_page(topic):
    page_words = {_stem(w) for w in re.findall(r"[a-z0-9]+", PAGES[topic["url"]])}
    for sentence in re.split(r"\s*\[1\]\s*", topic["summary"]["en"]):
        words = [w for w in re.findall(r"[a-z0-9]+", sentence.lower()) if len(w) > 2 and w not in STOP]
        if not words:
            continue
        missing = [w for w in words if _stem(w) not in page_words]
        assert len(missing) / len(words) <= 0.15, f"{topic['id']}: {sentence!r} has words not on the page: {missing}"


@pytest.mark.parametrize("topic", TOPICS, ids=lambda t: t["id"])
def test_every_language_cites_and_reads_naturally(topic):
    for lang in ("en", "te", "hi"):
        text = topic["summary"][lang]
        assert "[1]" in text
        assert "\u2014" not in text and "\u2013" not in text
        assert topic["name"][lang]
    for lang in ("te", "hi"):
        assert _script_share(topic["summary"][lang], lang) > 0.8, (topic["id"], lang)
        # the same numbers as the English summary, so no figure was added or lost in translation
        assert _numbers(topic["summary"][lang]) == _numbers(topic["summary"]["en"]), (topic["id"], lang)


def test_recorded_telugu_and_hindi_answers_are_translated_and_labelled_honestly():
    for key, ans in RECORDED["answers"].items():
        lang = key.split("|", 1)[0]
        if lang == "en":
            continue
        assert ans["answer_lang"] == lang
        assert _script_share(ans["answer"], lang) > 0.8, key
        assert ans["translation"]["reviewed_by_medical_translator"] is False
        assert "failed" not in ans["answer"] and "విఫలమైంది" not in ans["answer"]
        assert ans["citations"], key
        # same citation markers as the English answer it was written from
        assert re.findall(r"\[\d+\]", ans["answer"]) == re.findall(r"\[\d+\]", ans["english_answer"]), key
