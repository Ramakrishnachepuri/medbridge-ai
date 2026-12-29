"""P5.1 automatic document type detection (requirements 1.6 to 1.20; synthetic documents only)."""

from __future__ import annotations

import json

import pytest

from medbridge.medical import doctype
from medbridge.medical.answers import DOC_TYPES
from medbridge.medical.synthetic.generate import generate


@pytest.fixture(scope="module")
def docs():
    return generate(300)


def test_every_owner_type_is_detected_in_the_first_300_clean_and_observed(docs):
    seen = set()
    for d in docs:
        for view in ("pages", "observed_pages"):
            r = doctype.detect(d[view])
            assert r.type == d["gold"]["type"], (d["id"], view, r.type, r.scores)
        seen.add(d["gold"]["type"])
    assert seen == set(DOC_TYPES) - {"other"}


def test_confidence_and_alternatives_are_reported(docs):
    r = doctype.detect(docs[0]["pages"])
    assert 0.5 <= r.confidence <= 0.99 and r.alternatives and r.written_report


def test_unknown_document_is_other_with_a_free_label_from_its_title():
    pages = ["Sunrise Clinic\nAllergy Panel Report\nPatient Name: Test Person TP-1\nHouse dust mite: class 3\nCat dander: class 0\nGrass pollen: class 2\nNotes: values in kU/L"]
    r = doctype.detect(pages)
    assert r.type == "other" and r.label == "allergy panel report"


def test_a_page_without_written_text_is_not_a_written_report():
    r = doctype.detect(["SYNTHETIC TEST DOCUMENT - NOT A REAL PERSON OR REAL RESULT\n  [image]  "])
    assert r.type == "other" and r.written_report is False and "not interpreted" in r.reason


def test_the_title_survives_a_reader_that_puts_digits_in_words():
    pages = ["Pennar Valley District Hospital\nCOL0NOSCOPY REPORT\nPatient Name: Test Person TP-2\nFINDINGS\nNormal mucosa up to the caecum.\nIMPRESSION\nNormal study."]
    assert doctype.detect(pages).type == "colonoscopy"
    assert doctype.ocr_letters("PRESCR1PTION 12 lead").lower() == "prescription 12 lead"


def test_the_organisation_name_is_not_read_as_the_title():
    pages = ["Clearview Eye and Dental Care\nRing Road | Phone 020\nDental examination and OPG report\nFindings\nDental caries in tooth 36.\nImpression\nDental caries."]
    assert doctype.detect(pages).type == "dental"


def test_the_profile_list_is_open_a_new_profile_needs_no_code(tmp_path):
    raw = json.loads(doctype.PROFILES_PATH.read_text())
    raw["types"].append(
        {
            "id": "sleep_study",
            "label": "sleep study report",
            "title": ["polysomnograph", "sleep study"],
            "title_words": [],
            "body": ["apnoea|apnea", "\\bahi\\b", "oxygen saturation"],
        }
    )
    p = tmp_path / "types.json"
    p.write_text(json.dumps(raw))
    doctype.profiles.cache_clear()
    orig = doctype.PROFILES_PATH
    try:
        doctype.PROFILES_PATH = p
        r = doctype.detect(
            [
                "Night Lab\nSleep study (polysomnography) report\nPatient Name: Test Person TP-3\nAHI 22 events per hour\nLowest oxygen saturation 84 %\nModerate obstructive sleep apnoea."
            ]
        )
        assert r.type == "other" and r.label == "sleep study report" and r.profile == "sleep_study"
    finally:
        doctype.PROFILES_PATH = orig
        doctype.profiles.cache_clear()
