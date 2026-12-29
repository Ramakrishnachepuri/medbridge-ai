"""P5.2: e2e fixtures from the REAL rules engine (medical/guidance.py) and the real options/emergency code, wrapped in
the API envelope guidance_api.py returns. Synthetic text and synthetic doctors only. Usage (from backend/):
python ../scripts/p52/make_e2e_fixtures.py  ->  frontend/e2e-saas/fixtures/p52-which-doctor.json"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from medbridge.medical import guidance as G  # noqa: E402
from medbridge.saas import emergency  # noqa: E402

DURATIONS = ["today", "days_1_3", "days_4_7", "weeks_1_2", "weeks_2_4", "months_1_3", "over_3_months"]
DOCTORS = {
    "dermatology": [{"id": "40000000-0000-0000-0000-0000000000d1", "display_name": "Dr Lakshmi (synthetic)", "specialties": ["Dermatology"], "languages": ["en", "te"], "cities": ["Hyderabad"], "organisation": "Synthetic Skin Clinic", "next_slot": "2027-01-04T04:30:00Z", "synthetic": True, "label": None, "modes": ["video", "in_person"], "bookable": True}],
}


def options(lang: str) -> dict:
    kb = G.kb()
    return {"enabled": True, "schema": G.SCHEMA, "kb_version": G.kb_version(), "review_status": G.REVIEW_STATUS, "language": lang,
            "checklist": G.checklist(lang, pregnant=True), "history": [{"id": k, "text": G._t(v, lang)} for k, v in kb["history"].items()],
            "durations": DURATIONS, "severities": ["mild", "moderate", "severe"], "max_text": G.MAX_TEXT,
            "translation_note": G._t(kb["text"]["translation_note"], lang) or None}


def card(text: str, lang: str, ticks: tuple[str, ...], sid: str, duration: str | None = None, severity: str | None = None) -> dict:
    c = G.recommend(text, G.Context(age_years=40, data_class="synthetic", warning_signs=ticks, duration=duration, severity=severity), lang)
    em = c["status"] == "emergency"
    country = emergency.country_for(True)
    public = {k: v for k, v in c.items() if k != "duration_days"}
    return public | {"session_id": sid, "emergency_guidance": {"text": emergency.emergency_text(country, lang), "numbers": emergency.numbers(country), "country": country} if em else None,
                     "doctors": DOCTORS.get(c["book_specialty"], []), "doctors_fallback": False, "synthetic_only": True}


out = {
    "note": "Real engine output (medical/guidance.py, kb " + G.kb_version() + ") on synthetic text; doctors are synthetic. Regenerate with scripts/p52/make_e2e_fixtures.py.",
    "options": {lg: options(lg) for lg in ("en", "te", "hi")},
    "rash_en": card("Itchy red rash on my arms for two weeks", "en", (), "50000000-0000-0000-0000-000000000001", "weeks_1_2", "mild"),
    "chest_tick_en": card("", "en", ("chest",), "50000000-0000-0000-0000-000000000002"),
    "rash_te": card("చర్మం మీద దురద దద్దుర్లు", "te", (), "50000000-0000-0000-0000-000000000003"),
    "chest_tick_hi": card("", "hi", ("chest",), "50000000-0000-0000-0000-000000000004"),
}
p = ROOT / "frontend/e2e-saas/fixtures/p52-which-doctor.json"
p.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print({k: (v.get("status"), v.get("specialty", {}).get("code"), v.get("urgency", {}).get("tier")) for k, v in out.items() if isinstance(v, dict) and "status" in v})
