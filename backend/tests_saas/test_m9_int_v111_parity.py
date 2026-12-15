"""M9 integration (saas-m9-int): the SaaS Ask (saas-m9, UAT-02) and the v1.1.1 privacy release (saas-m9-v111)
meet on one branch. Both say the same emergency numbers and the same fixed NHS-based pregnancy guidance;
these checks keep the two copies identical so neither can drift after the merge. Synthetic data only.

* data/pregnancy_guidance.json (read by the SaaS Ask) equals medbridge.hosted.pregnancy (v1.1.1) word for
  word: patterns, fever and general texts in EN/TE/HI, and the two NHS sources.
* medbridge.saas.emergency and medbridge.hosted.emergency read the same data/emergency.json and give the
  same numbers, body and US-source note per country and language, and no number when the country is not known.
"""

from __future__ import annotations

import json
import re

import pytest

from medbridge.hosted import emergency as hosted_emergency
from medbridge.hosted import pregnancy as hosted_pregnancy
from medbridge.saas import ask_library
from medbridge.saas import emergency as saas_emergency

LANGS = ("en", "te", "hi")


def _guidance() -> dict:
    return json.loads(ask_library.PREGNANCY_PATH.read_text(encoding="utf-8"))


def test_pregnancy_patterns_are_the_v111_patterns():
    g = _guidance()
    assert g["pregnancy_pattern"] == hosted_pregnancy._PREGNANCY.pattern
    assert g["fever_pattern"] == hosted_pregnancy._FEVER.pattern


@pytest.mark.parametrize("lang", LANGS)
def test_pregnancy_texts_are_the_v111_texts_word_for_word(lang):
    g = _guidance()
    assert g["fever"][lang] == hosted_pregnancy._FEVER_TEXT[lang]
    assert g["general"][lang] == hosted_pregnancy._GENERAL_TEXT[lang]
    for t in (g["fever"][lang], g["general"][lang]):
        assert not re.search(r"\d", t), "no temperature threshold, medicine or dose"
        assert "\u2014" not in t


def test_pregnancy_sources_are_the_nhs_pages_of_v111():
    assert [s["url"] for s in _guidance()["sources"]] == [hosted_pregnancy.SOURCE_URL, hosted_pregnancy.FEVER_URL]


@pytest.mark.parametrize("lang", LANGS)
@pytest.mark.parametrize("country", ["IN", "US", "GB", None, "FR"])
def test_pregnancy_line_matches_v111(country, lang):
    assert saas_emergency.pregnancy_line(country, lang) == hosted_pregnancy.emergency_line(country, lang)


def test_one_emergency_table():
    assert saas_emergency.table() == hosted_emergency.table()


@pytest.mark.parametrize("lang", LANGS)
@pytest.mark.parametrize("country", sorted(hosted_emergency.table()["countries"]) + [None])
def test_emergency_numbers_and_body_match_v111(country, lang):
    assert saas_emergency.numbers(country) == hosted_emergency.numbers(country)
    assert saas_emergency.body(country, lang) == hosted_emergency.body(country, lang)
    note = "If you have chest pain, call 911."
    assert saas_emergency.us_source_note(note, country, lang) == hosted_emergency.us_source_note(note, country, lang)
    if country is None:
        assert saas_emergency.numbers(None) == []
        assert not re.search(r"\d", saas_emergency.body(None, lang))
