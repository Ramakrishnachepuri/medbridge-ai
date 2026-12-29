"""P5.V: e2e fixtures from the REAL dialogue manager (medical/voice_dialogue.py over medical/guidance.py) and the real
emergency text, wrapped in the envelopes voice_api.py returns. Synthetic words and synthetic doctors only. Usage (from
backend/): python ../scripts/p5v/make_e2e_fixtures.py  ->  frontend/e2e-saas/fixtures/p5v-voice.json"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
from medbridge.medical import guidance as G  # noqa: E402
from medbridge.medical import voice_dialogue as V  # noqa: E402
from medbridge.saas import emergency, voice_providers  # noqa: E402

DOCTORS = {
    "dermatology": [{"id": "40000000-0000-0000-0000-0000000000d1", "display_name": "Dr Lakshmi (synthetic)", "specialties": ["Dermatology"], "languages": ["en", "te"], "cities": ["Hyderabad"], "organisation": "Synthetic Skin Clinic", "next_slot": "Sun 2027-01-03 10:30 PM CST (UTC-06:00)", "synthetic": True, "label": None, "modes": ["video", "in_person"], "bookable": True}],
}
BASE = G.Context(age_years=40, sex="female", data_class="synthetic")


def options(lang: str, synthetic: bool) -> dict:
    return {"enabled": True, "schema": V.SCHEMA, "language": lang, "languages": list(G.LANGS), "speech": voice_providers.load("test").public(),
            "synthetic_account": synthetic, "on_device_only": not synthetic, "slow_rate": 0.75, "hello": V._t(V.SAY["hello"], lang),
            "max_utterance": V.MAX_UTTERANCE, "kb_version": G.kb_version(), "review_status": G.REVIEW_STATUS}


def play(lang: str, turns: list, synthetic: bool = True) -> list[dict]:
    st, out = None, []
    for t in turns:
        r = V.turn(st, t if isinstance(t, str) else None, lang, BASE, choice=t if isinstance(t, dict) else None, synthetic=synthetic)
        if r["status"] == "emergency":
            c = emergency.country_for(True)
            r["emergency"] = {"text": emergency.emergency_text(c, lang), "numbers": emergency.numbers(c), "country": c, "warning_signs": r.get("warning_signs") or []}
            r["say"] = r["emergency"]["text"]
        else:
            r["emergency"] = None
        st = r["state"]
        out.append(r)
    return out


def finish(last: dict, lang: str, sid: str) -> dict:
    st = V.State.of(last["state"])
    c = G.recommend(st.text(), V.context_of(st, BASE), lang)
    public = {k: v for k, v in c.items() if k != "duration_days"}
    return public | {"session_id": sid, "emergency_guidance": last["emergency"], "say": last["say"], "doctors": DOCTORS.get(c["book_specialty"], []), "doctors_fallback": False, "synthetic_only": True}


calm = play("en", ["I have an itchy red rash on my arm", {"id": "confirm", "values": ["yes"]}, {"id": "warning_signs", "values": ["none"]}, {"id": "duration", "values": ["days_4_7"]}, {"id": "severity", "values": ["mild"]}, {"id": "history", "values": ["none"]}])
out = {
    "note": "Real dialogue output (medical/voice_dialogue.py, kb " + G.kb_version() + ") on synthetic words; doctors are synthetic. Regenerate with scripts/p5v/make_e2e_fixtures.py.",
    "options": {lg: options(lg, True) for lg in G.LANGS},
    "options_real": {lg: options(lg, False) for lg in G.LANGS},
    "calm_en": calm,
    "calm_en_finish": finish(calm[-1], "en", "50000000-0000-0000-0000-0000000000a1"),
    "chest_hi": play("hi", ["मुझे सीने में तेज़ दर्द है"]),
    "typed_te": play("te", ["నాకు మోకాలి నొప్పి ఉంది"], synthetic=False),
}
assert [r["step"] for r in calm] == ["confirm", "warning_signs", "duration", "severity", "history", "done"], [r["step"] for r in calm]
p = ROOT / "frontend/e2e-saas/fixtures/p5v-voice.json"
p.write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
print({k: [r["status"] for r in v] if isinstance(v, list) else v.get("status") for k, v in out.items() if k.startswith(("calm", "chest", "typed"))})
