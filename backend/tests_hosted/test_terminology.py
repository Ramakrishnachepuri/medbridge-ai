"""Key medical terms in Telugu and Hindi (data/medical_glossary.json), and the 422 message for a body
that is not JSON.

Regression for 2026-12-09: the live Hindi LDL answer said "वैट" (a wrong word) for fat. The glossary
now goes into the prompt, known-wrong words are corrected in AI answers, and the app's own text and
saved summaries are checked for them. Synthetic questions only.
"""

import json
import re

from medbridge.config import DATA_DIR
from medbridge.hosted.glossary import fix_terms, known_wrong, prompt_line, terms
from medbridge.hosted.lang import NOTICES
from medbridge.hosted.prompts import system_prompt

from .helpers import FakeProvider, ProviderPool, client

KEY_TERMS = {"cholesterol", "LDL", "HDL", "fat", "blood sugar", "HbA1c", "haemoglobin", "thyroid", "kidney", "liver", "blood pressure", "dose", "side effect"}


def _display_texts() -> dict[str, str]:
    """Telugu and Hindi text people see: topic summaries, the app's fixed answers and the API notices."""
    out: dict[str, str] = {}
    for tp in json.loads((DATA_DIR / "topics.json").read_text(encoding="utf-8"))["topics"]:
        for lang in ("te", "hi"):
            if tp.get("summary", {}).get(lang):
                out[f"topics.json {tp['title']} [{lang}]"] = tp["summary"][lang]
    i18n = json.loads((DATA_DIR / "i18n.json").read_text(encoding="utf-8"))
    for key, val in i18n["strings"].items():
        if isinstance(val, dict):
            for lang in ("te", "hi"):
                if isinstance(val.get(lang), str):
                    out[f"i18n.json {key} [{lang}]"] = val[lang]
    out["lab_catalog.json"] = (DATA_DIR / "lab_catalog.json").read_text(encoding="utf-8")
    for key, val in NOTICES.items():
        for lang in ("te", "hi"):
            if isinstance(val, dict) and isinstance(val.get(lang), str):
                out[f"lang.py {key} [{lang}]"] = val[lang]
    return out


def test_glossary_covers_the_key_terms_in_all_three_languages():
    have = {t["en"] for t in terms()}
    assert KEY_TERMS <= have
    for t in terms():
        assert t["te"] and re.search(r"[\u0C00-\u0C7F]|[A-Za-z]", t["te"])
        assert t["hi"] and re.search(r"[\u0900-\u097F]|[A-Za-z]", t["hi"])
    assert known_wrong("hi")["वैट"] == "वसा"


def test_glossary_is_in_the_telugu_and_hindi_prompts():
    assert "fat = वसा" in system_prompt("hi", False) and "LDL = LDL" in system_prompt("hi", False)
    assert "fat = కొవ్వు" in system_prompt("te", True)
    assert prompt_line("en") == "" and "Use these words" not in system_prompt("en", False)


def test_saved_summaries_and_fixed_texts_contain_no_known_wrong_term():
    texts = _display_texts()
    assert len(texts) > 40
    bad = []
    for lang in ("te", "hi"):
        for wrong in known_wrong(lang):
            bad += [f"{where}: {wrong}" for where, text in texts.items() if wrong in text]
    assert not bad, bad


def test_known_wrong_word_in_an_ai_answer_is_corrected():
    assert fix_terms("यह वैट और प्रोटीन का संयोजन है।", "hi") == "यह वसा और प्रोटीन का संयोजन है।"
    assert fix_terms("वैटिकन", "hi") == "वैटिकन"  # whole words only
    assert fix_terms("LDL is fat and protein", "en") == "LDL is fat and protein"

    def reply(system, messages, json_mode):
        if not json_mode:
            return "what is ldl cholesterol"
        return json.dumps({"general": "LDL का मतलब low-density lipoproteins होता है। [1] यह वैट और प्रोटीन का संयोजन है। [1]", "from_your_data": None, "needs_clarification": False})

    d = client(ProviderPool([FakeProvider(reply=reply)])).post("/api/v1/chat", json={"question": "LDL कोलेस्ट्रॉल क्या होता है?", "language": "hi"}).json()
    assert d["mode"] == "llm" and "वैट" not in d["answer"] and "वसा और प्रोटीन" in d["answer"]


def test_malformed_json_gets_a_plain_message_and_no_byte_offset():
    c = client()
    r = c.post("/api/v1/chat", content='{"question": "What is LDL?", ', headers={"Content-Type": "application/json"})
    assert r.status_code == 422
    assert r.json() == {"error": "invalid_json", "message": "The request body is not valid JSON.", "fields": []}
    for body, ctype in (("[1, 2]", "application/json"), ('"just text"', "application/json"), ("hello", "text/plain")):
        r = c.post("/api/v1/chat", content=body, headers={"Content-Type": ctype})
        assert r.status_code == 422
        d = r.json()
        assert d["fields"] == [] and d["message"] and not any(ch.isdigit() for ch in json.dumps(d["fields"])), (body, d)
    # a real field error still names the field
    assert c.post("/api/v1/chat", json={"question": "x", "language": "fr"}).json() == {"error": "invalid_request", "fields": ["language"]}
