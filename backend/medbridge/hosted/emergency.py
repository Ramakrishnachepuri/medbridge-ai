"""Emergency numbers for the user's country (v1.1.1).

The web app sends an ISO 3166-1 alpha-2 hint ("IN", "US", ...) that it worked out on the device
(browser time zone, or the "Your country" setting stored in the browser). No geo-IP service is used.
The app sends it only after the person chose or confirmed their country (the browser time zone or
language is only a suggestion). The value is only read for the one request: it is never logged,
cached or stored. Anything that is not exactly two letters naming a country in data/emergency.json
counts as unknown, and unknown gives NO phone number at all, only advice to contact local emergency
services immediately (decision 2026-12-13). The emergency message is never left out.

Numbers and the official page each was checked against (2026-12-13) are in data/emergency.json:
IN 112 https://112.gov.in/, 108 https://nhm.gov.in/ (National Ambulance Service), Tele-MANAS 14416
https://telemanas.mohfw.gov.in/; US 911 https://www.911.gov/calling-911/, 988 https://988lifeline.org/;
CA 911 and 988 https://988.ca/; GB 999 https://www.nhs.uk/.../when-to-call-999/, 112
https://www.gov.uk/guidance/999-and-112-the-uks-national-emergency-numbers; AU 000
https://www.triplezero.gov.au/; AE 998 ambulance, 999 police https://u.ae/en/information-and-services/
justice-safety-and-the-law/Safety/handling-emergencies; SG 995 https://www.scdf.gov.sg/home/about-scdf/
emergency-medical-services, 999 police https://www.gov.sg/contact-us.
"""

from __future__ import annotations

import json
import re
from functools import lru_cache

from ..config import DATA_DIR
from ..i18n import t

_CODE = re.compile(r"[A-Za-z]{2}")


@lru_cache
def table() -> dict:
    return json.loads((DATA_DIR / "emergency.json").read_text(encoding="utf-8"))


def normalize_country(value: object) -> str | None:
    """A supported country code, or None. Never raises: a bad value must not cost the emergency text."""
    if not isinstance(value, str):
        return None
    v = value.strip()
    if not _CODE.fullmatch(v):
        return None
    v = v.upper()
    return v if v in table()["countries"] else None


def _pick(entry: dict, lang: str) -> str:
    return entry.get(lang) or entry["en"]


def body(country: str | None, lang: str) -> str:
    """The emergency body text (after emergency_title) for the country, in the language."""
    data = table()
    c = data["countries"].get(country or "")
    common = data["common"]
    if c is None:
        return _pick(common["unknown_body"], lang)
    crisis = _pick(c["crisis"], lang) if c.get("crisis") else _pick(common["crisis_generic"], lang).format(n=c["crisis_number"])
    return " ".join([_pick(c["call"], lang), _pick(common["wait"], lang), crisis, _pick(common["stay"], lang)])


def message(country: str | None, lang: str) -> str:
    return f"{t('emergency_title', lang)} {body(country, lang)}"


def topic_note(country: str | None, lang: str) -> str:
    """The line put before an answer on an urgent topic (chest pain, stroke ...)."""
    data = table()
    c = data["countries"].get(country or "")
    if c is None:
        return _pick(data["common"]["unknown_topic"], lang)
    return _pick(data["common"]["topic"], lang).format(n=_pick(c["topic_numbers"], lang))


def prompt_rule(country: str | None) -> str:
    """Rule 3 of the system prompt: what the model says about emergencies for this request."""
    data = table()
    c = data["countries"].get(country or "")
    if c is None:
        return data["common"]["unknown_prompt"]["en"]
    return data["common"]["prompt"]["en"].format(n=c["topic_numbers"]["en"])


def numbers(country: str | None) -> list[str]:
    data = table()
    c = data["countries"].get(country or "")
    return list(c["numbers"]) if c else []


# A US emergency number quoted from a US source (MedlinePlus), e.g. "call 911". Not part of a longer number.
_US_NUMBER = re.compile(r"(?<!\d)911(?!\d)")


def mentions_us_number(text: str | None) -> bool:
    return bool(text and _US_NUMBER.search(text))


def us_source_note(text: str | None, country: str | None, lang: str) -> str | None:
    """A short note to put under quoted source text that tells people to call 911 when the person's
    confirmed country is not the US (or is unknown). The quoted source itself is never changed.
    Unknown country: no number in the note. Known country: its own emergency number(s)."""
    if country == "US" or not mentions_us_number(text):
        return None
    data = table()
    c = data["countries"].get(country or "")
    if c is None:
        return _pick(data["common"]["us_source"], lang)
    return _pick(data["common"]["us_source_known"], lang).format(n=_pick(c["topic_numbers"], lang))
