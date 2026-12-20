"""Emergency numbers by country for the patient Ask MedBridge (M9 UAT-02).

One table with v1.1.1: data/emergency.json (byte for byte the file on main, read only here). Each
number lists the official page it was checked against, for example India 112 https://112.gov.in/ and
108 https://nhm.gov.in/ (National Ambulance Service), United States 911 https://www.911.gov/, United
Kingdom 999 or 112 https://www.gov.uk/guidance/999-and-112-the-uks-national-emergency-numbers.
The texts are built the same way as v1.1.1 (backend/medbridge/hosted/emergency.py on main).

The country is used only when the person has confirmed it (v1.1.1 decision 2026-12-13). In the SaaS
workspace that is the patient's own profile: patients.in_india (asked at sign-up, consults are only for
patients in India), unless the person confirmed another country on the Ask screen (M9 parity #26:
India, the United States, the United Kingdom and every other country in the table; "other" = none of
them). Not in India and nothing confirmed, or no profile: the country is not known, and the text gives
no phone number at all, only "contact your local emergency services". A phone number's country code is not used:
it says where the number was issued, not where the person is now.
The browser copy (frontend/src/saas/patient/emergency.ts) reads the same table (vitest checks).
"""

from __future__ import annotations

import json
import re
from functools import lru_cache

from .settings import REPO_ROOT

TABLE_PATH = REPO_ROOT / "data" / "emergency.json"
I18N_PATH = REPO_ROOT / "data" / "i18n.json"
_US_NUMBER = re.compile(r"(?<!\d)911(?!\d)")


@lru_cache
def table() -> dict:
    return json.loads(TABLE_PATH.read_text(encoding="utf-8"))


@lru_cache
def _title() -> dict:
    return json.loads(I18N_PATH.read_text(encoding="utf-8"))["strings"]["emergency_title"]


def _pick(entry: dict, lang: str) -> str:
    return entry.get(lang) or entry["en"]


def _country(country: str | None) -> dict | None:
    return table()["countries"].get(country or "")


def country_for(in_india: bool | None) -> str | None:
    """The confirmed country for emergency numbers, or None when it is not known."""
    return "IN" if in_india is True else None


def confirmed(choice: str | None, in_india: bool | None) -> str | None:
    """M9 parity #26: the country the person confirmed (v1.1.1: the person picks, the time zone only
    suggests). A code from the table wins; "other" (or anything not in the table) means confirmed but not
    listed, so no number; no choice at all falls back to the profile rule (country_for)."""
    if choice is None or choice == "":
        return country_for(in_india)
    return choice if choice in table()["countries"] else None


def service_country() -> str | None:
    """UAT 2026-12-19 (owner item 5): the country MedBridge serves, for the emergency line of the staff
    workspaces (doctor, clinic admin, platform admin), which have no patient profile of their own. Every
    clinic on MedBridge is in India (consults are only for patients in India, clinics run on India time), so
    it is India unless SAAS_SERVICE_COUNTRY names another country of the table. Never the language, the
    browser or the device: those say nothing about where the clinic is."""
    import os

    c = os.environ.get("SAAS_SERVICE_COUNTRY", "IN").strip().upper() or "IN"
    return c if c in table()["countries"] else "IN"


def numbers(country: str | None) -> list[str]:
    c = _country(country)
    return list(c["numbers"]) if c else []


def body(country: str | None, lang: str) -> str:
    common = table()["common"]
    c = _country(country)
    if c is None:
        return _pick(common["unknown_body"], lang)
    crisis = _pick(c["crisis"], lang) if c.get("crisis") else _pick(common["crisis_generic"], lang).format(n=c["crisis_number"])
    return " ".join([_pick(c["call"], lang), _pick(common["wait"], lang), crisis, _pick(common["stay"], lang)])


def emergency_text(country: str | None, lang: str) -> str:
    """The whole answer when a question may describe an emergency."""
    return f"{_pick(_title(), lang)} {body(country, lang)}"


def edu_line(country: str | None, lang: str) -> str:
    """The emergency sentence above the Ask box."""
    common = table()["common"]
    c = _country(country)
    return _pick(common["edu"], lang).format(n=_pick(c["topic_numbers"], lang)) if c else _pick(common["unknown_edu"], lang)


def topic_note(country: str | None, lang: str) -> str:
    """The line before an answer on an urgent topic (chest pain, heart attack, stroke)."""
    common = table()["common"]
    c = _country(country)
    return _pick(common["topic"], lang).format(n=_pick(c["topic_numbers"], lang)) if c else _pick(common["unknown_topic"], lang)


def us_source_note(text: str, country: str | None, lang: str) -> str | None:
    """MedlinePlus is a US site: a quote that says 911 stays as it is, with this note under it when the
    confirmed country is not the US (unknown country: no number in the note)."""
    if country == "US" or not _US_NUMBER.search(text or ""):
        return None
    common = table()["common"]
    c = _country(country)
    return _pick(common["us_source_known"], lang).format(n=_pick(c["topic_numbers"], lang)) if c else _pick(common["us_source"], lang)


def pregnancy_line(country: str | None, lang: str) -> str:
    common = table()["common"]
    c = _country(country)
    return _pick(common["pregnancy_call"], lang).format(n=_pick(c["topic_numbers"], lang)) if c else _pick(common["pregnancy_unknown"], lang)


# ---------------------------------------------------------------- browser parity fixture
PARITY_PATH = REPO_ROOT / "data" / "synthetic" / "emergency-parity.json"
PARITY_COUNTRIES = ("IN", "US", "CA", "GB", "AU", "AE", "SG", None, "FR")


def parity_cases() -> list[dict]:
    out = []
    for c in PARITY_COUNTRIES:
        for lang in ("en", "te", "hi"):
            out.append(
                {
                    "country": c,
                    "lang": lang,
                    "numbers": numbers(c),
                    "emergency": emergency_text(c, lang),
                    "edu": edu_line(c, lang),
                    "topic": topic_note(c, lang),
                    "us_source": us_source_note("If you have chest pain, call 911.", c, lang),
                    "pregnancy": pregnancy_line(c, lang),
                }
            )
    return out


if __name__ == "__main__":  # python -m medbridge.saas.emergency  (rewrites the browser parity fixture)
    PARITY_PATH.write_text(
        json.dumps(
            {"note": "Generated by python -m medbridge.saas.emergency; frontend/src/saas/patient/emergency.ts must give the same texts.", "cases": parity_cases()},
            ensure_ascii=False,
            indent=1,
        )
        + "\n",
        encoding="utf-8",
    )
    print(f"wrote {PARITY_PATH}")
