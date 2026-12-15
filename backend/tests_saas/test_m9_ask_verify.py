"""M9 Ask MedBridge verification (UAT-02 fix on saas-m9 6a97c58). Synthetic questions only.

1. Emergency numbers by confirmed country (IN 112/108, US 911, UK 999/112; unknown: local emergency
   services only) and a change of country takes effect on the next question, both ways.
2. Every eval answer: no repeated sentence, one citation per source page, plain-language length.
3. English, Telugu and Hindi forms of the same question cite the same page; Telugu and Hindi answers
   are in their own script, state only numbers that the cited page has, and carry the AI-written note.
4. No personal health information leaves: the patient Ask path opens no outbound connection and
   loads no LLM client (every socket, httpx and requests call to a non-local host is refused during
   the test); a question with personal details reaches neither the library nor any search; no
   provider host or LLM SDK is reachable from the patient Ask modules; Gemini is absent.
5. Out of the library (a named condition, nonsense, Telugu/Hindi): "not covered, ask your doctor",
   no citation, nothing invented; red flags still come first, with the emergency text.
"""

from __future__ import annotations

import ast
import json
import re
import socket
import sys

import pytest

from medbridge.saas import ask_library as al
from medbridge.saas import clinical_ai, emergency
from medbridge.saas import patient as patient_mod
from medbridge.saas.settings import REPO_ROOT
from medbridge.safety import check as safety_check

from .conftest import P

EVAL = json.loads(al.EVAL_PATH.read_text(encoding="utf-8"))["cases"]
_SPLIT = re.compile(r"\s*\[\d+\]\s*|(?<=[.!?\u0964])\s+|\n")
_NUM = re.compile(r"(?<![A-Za-z\d.])\d+(?:\.\d+)?(?![A-Za-z\d])")
SCRIPT = {"te": re.compile(r"[\u0c00-\u0c7f]"), "hi": re.compile(r"[\u0900-\u097f]")}


def sentences_of(answer: str) -> list[str]:
    return [s.strip() for s in _SPLIT.split(answer) if len(s.strip()) > 3]


def library_lines(r: dict, lang: str, country: str | None) -> str:
    """The answer without the fixed emergency, English-source and US-source notes and the [n] markers."""
    fixed = {emergency.topic_note(country, lang), al.ENGLISH_NOTE[lang], emergency.us_source_note(r["answer"], country, lang) or ""}
    return re.sub(r"\s*\[\d+\]", "", "\n".join(x for x in r["answer"].split("\n") if x not in fixed))


# ---------------------------------------------------------------- 1. emergency numbers by country
@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_confirmed_country_gives_its_own_numbers_in_every_answer_kind(lang):
    want = {"IN": ("112", "108"), "US": ("911",), "GB": ("999", "112")}
    others = {"IN": ("911", "999"), "US": ("112", "108", "999"), "GB": ("911", "108")}
    for c, nums in want.items():
        for text in (emergency.emergency_text(c, lang), emergency.edu_line(c, lang), emergency.topic_note(c, lang), emergency.pregnancy_line(c, lang)):
            assert all(n in text for n in nums) and not any(re.search(rf"(?<!\d){o}(?!\d)", text) for o in others[c]), (c, lang, text)
        chest = clinical_ai.ask("What causes chest pain?", patient_lang=lang, country=c)
        assert chest["answer"].split("\n")[0] == emergency.topic_note(c, lang)
    unknown = emergency.emergency_text(None, lang)
    assert not re.search(r"\d", unknown) and unknown == f"{emergency._title()[lang]} {emergency.table()['common']['unknown_body'][lang]}"
    assert "local emergency services" in emergency.emergency_text(None, "en")


def test_api_country_change_takes_effect_on_the_next_question_both_ways(login, owner):
    asha = login("asha")
    q = {"question": "I have severe chest pain right now"}
    for in_india, country in ((False, None), (True, "IN"), (False, None), (True, "IN")):
        owner.execute("UPDATE mb.patients SET in_india = %s WHERE id = %s", (in_india, P["asha"]))
        assert asha.get("/api/v2/patient/emergency").json()["country"] == country
        for lang in ("en", "te", "hi"):
            r = asha.post("/api/v2/patient/ask", {**q, "language": lang}).json()
            assert r["kind"] == "emergency" and r["emergency_country"] == country and r["answer"] == emergency.emergency_text(country, lang)
            assert ("112" in r["answer"] and "108" in r["answer"]) if country == "IN" else not re.search(r"\d", r["answer"])
        lib = asha.post("/api/v2/patient/ask", {"question": "What causes chest pain?", "language": "en"}).json()
        assert lib["answer"].split("\n")[0] == emergency.topic_note(country, "en")


# ---------------------------------------------------------------- 2. no repeats, plain length
@pytest.mark.parametrize("retriever", ["faiss", "keyword"])
def test_every_eval_answer_has_no_repeated_sentence_one_citation_per_page_and_plain_length(monkeypatch, retriever):
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", retriever)
    assert len(EVAL) == 58
    for c in EVAL:
        r = clinical_ai.ask(c["q"], patient_lang=c["lang"], country="IN")
        sents = sentences_of(r["answer"])
        norm = [" ".join(s.lower().split()) for s in sents]
        assert len(norm) == len(set(norm)), (c["q"], "exact repeat")
        for i, a in enumerate(sents):
            assert not any(al.near_duplicate(a, b) for b in sents[i + 1 :]), (c["q"], a)
        urls = [x["url"] for x in r["citations"]]
        assert len(urls) == len(set(urls)), (c["q"], "the same page is cited twice", urls)
        assert [x["n"] for x in r["citations"]] == list(range(1, len(urls) + 1))
        if r["route"] != "fixed":  # the fixed pregnancy guidance lists its two NHS pages without markers
            assert sorted(set(int(n) for n in re.findall(r"\[(\d+)\]", r["answer"]))) == [x["n"] for x in r["citations"]], c["q"]
        if not r["covered"]:
            assert r["answer"] == "" and urls == []
            continue
        body = library_lines(r, c["lang"], "IN")
        words = len(body.split())
        assert words <= 110, (c["q"], words)  # plain language: a short answer, the source has the rest
        own = [s for s in sentences_of(body)]
        assert max(len(s.split()) for s in own) <= 45, (c["q"], "a very long sentence")
        assert words / len(own) <= 30, (c["q"], "sentences too long on average")  # a list sentence ("Causes include: a, b, c.") can be long
        if c["lang"] == "en" and r["route"] != "fixed":
            assert len(own) <= al.MAX_SENTENCES, c["q"]


def test_two_sections_of_one_page_share_one_citation():
    r = clinical_ai.ask("What are the symptoms of diabetes?", patient_lang="en")
    assert [(x["url"], x["section"]) for x in r["citations"]] == [("https://medlineplus.gov/diabetes.html", "What is diabetes?; What are the symptoms of diabetes?")]
    assert r["answer"].count("[1]") == 1 and "[2]" not in r["answer"]


# ---------------------------------------------------------------- 3. EN / TE / HI consistency
TRIPLES = [
    ("What is fever?", "జ్వరం అంటే ఏమిటి?", "बुखार क्या है?"),
    ("What causes headache?", "తలనొప్పి ఎందుకు వస్తుంది?", "सिरदर्द क्यों होता है?"),
    ("How to treat a cough?", "దగ్గు ఎలా తగ్గుతుంది?", "खांसी कैसे ठीक करें?"),
    ("What is diabetes?", "మధుమేహం అంటే ఏమిటి?", "मधुमेह क्या है?"),
    ("What is high blood pressure?", "అధిక రక్తపోటు అంటే ఏమిటి?", "हाई ब्लड प्रेशर क्या है?"),
    ("What is anemia?", "రక్తహీనత అంటే ఏమిటి?", "खून की कमी क्या है?"),
    ("What is HbA1c?", "HbA1c ante enti?", "HbA1c kya hota hai?"),
    ("What is a TSH test?", "TSH పరీక్ష అంటే ఏమిటి?", "थायराइड टेस्ट क्या है?"),
    ("What is LDL cholesterol?", "LDL కొలెస్ట్రాల్ అంటే ఏమిటి?", "LDL कोलेस्ट्रॉल क्या है?"),
    ("What is dehydration?", "డీహైడ్రేషన్ అంటే ఏమిటి?", "डिहाइड्रेशन क्या है?"),
    ("What causes chest pain?", "ఛాతీ నొప్పికి కారణాలు ఏమిటి?", "सीने में दर्द क्यों होता है?"),
    ("What is fever?", "What is fever?", "What is fever?"),
    ("What is malaria?", "మలేరియా అంటే ఏమిటి?", "मलेरिया क्या है?"),
    ("What is dengue fever?", "డెంగ్యూ జ్వరం అంటే ఏమిటి?", "डेंगू बुखार क्या है?"),
]


def _page_text(url: str) -> str:
    return " ".join(f"{p.title} {p.section} {p.text}" for p in al.passages() if p.url == url)


@pytest.mark.parametrize("retriever", ["faiss", "keyword"])
@pytest.mark.parametrize("triple", TRIPLES, ids=[t[0] + " / " + t[1] for t in TRIPLES])
def test_same_question_in_english_telugu_hindi_cites_the_same_page_with_the_same_facts(monkeypatch, retriever, triple):
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", retriever)
    rs = {lang: clinical_ai.ask(q, patient_lang=lang, country="IN") for lang, q in zip(("en", "te", "hi"), triple)}
    urls = {lang: [c["url"] for c in r["citations"]] for lang, r in rs.items()}
    assert urls["en"] == urls["te"] == urls["hi"], urls
    assert rs["en"]["covered"] == rs["te"]["covered"] == rs["hi"]["covered"]
    if not rs["en"]["covered"]:
        return
    page = _page_text(urls["en"][0])
    en_nums = set(_NUM.findall(library_lines(rs["en"], "en", "IN")))
    for lang in ("te", "hi"):
        body = library_lines(rs[lang], lang, "IN")
        words = body.split()  # English terms in brackets are allowed ("ఎల్డీఎల్ (LDL)"); most words are in the script
        assert sum(1 for w in words if SCRIPT[lang].search(w)) / len(words) >= 0.7, (lang, "not in its own script")
        nums = set(_NUM.findall(body))
        assert all(n in page for n in nums), (lang, "a number the cited page does not have", nums)
        assert en_nums <= nums, (lang, "a number the English answer gives is missing", en_nums - nums)
        assert "\u2014" not in rs[lang]["answer"]


def test_api_marks_telugu_and_hindi_answers_ai_written_and_unreviewed(login):
    asha = login("asha")
    for lang, q in (("en", "What is fever?"), ("te", "జ్వరం అంటే ఏమిటి?"), ("hi", "बुखार क्या है?"), ("te", "మలేరియా అంటే ఏమిటి?"), ("hi", "I have severe chest pain right now")):
        r = asha.post("/api/v2/patient/ask", {"question": q, "language": lang}).json()
        assert r["language"] == lang and r["language_note"] == (None if lang == "en" else "AI-written, not medically or legally reviewed"), q
    for path in al.TOPIC_FILES:
        note = json.loads(path.read_text(encoding="utf-8"))["note"]
        assert "AI help" in note and ("not reviewed" in note or "None of this has been reviewed" in note), path.name


# ---------------------------------------------------------------- 4. no personal health information leaves
_LOCAL = ("127.", "::1", "localhost", "/")
_LLM_MODULES = ("groq", "openai", "anthropic", "google.generativeai", "google.genai", "vertexai", "cohere", "mistralai")


@pytest.fixture
def no_outbound(monkeypatch):
    """Refuse and record every outbound connection to a non-local host (sockets, httpx transports,
    requests). The FAISS model is loaded first from its local cache, with no question in it."""
    from medbridge.hosted.rag import get_rag

    get_rag().retriever.search("warm up the local model", k=1)
    tried: list[str] = []

    def guard(addr) -> None:
        host = addr[0] if isinstance(addr, tuple) else str(addr)
        if not str(host).startswith(_LOCAL):
            tried.append(str(addr))
            raise OSError(f"outbound connection refused in test: {addr}")

    real_connect, real_connect_ex = socket.socket.connect, socket.socket.connect_ex
    monkeypatch.setattr(socket.socket, "connect", lambda self, addr: (guard(addr), real_connect(self, addr))[1])
    monkeypatch.setattr(socket.socket, "connect_ex", lambda self, addr: (guard(addr), real_connect_ex(self, addr))[1])
    real_cc = socket.create_connection
    monkeypatch.setattr(socket, "create_connection", lambda addr, *a, **k: (guard(addr), real_cc(addr, *a, **k))[1])
    real_gai = socket.getaddrinfo
    monkeypatch.setattr(socket, "getaddrinfo", lambda host, *a, **k: (host and guard((host,)), real_gai(host, *a, **k))[1])
    import httpx

    def refuse(self, request, *a, **k):
        tried.append(str(request.url))
        raise httpx.ConnectError("outbound HTTP refused in test", request=request)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", refuse)
    monkeypatch.setattr(httpx.AsyncHTTPTransport, "handle_async_request", refuse)
    try:
        import requests

        monkeypatch.setattr(requests.Session, "send", lambda self, req, **k: (tried.append(req.url), (_ for _ in ()).throw(OSError("requests refused")))[1])
    except ImportError:
        pass
    before = {m for m in _LLM_MODULES if m in sys.modules}
    yield tried
    assert {m for m in _LLM_MODULES if m in sys.modules} == before, "an LLM client was loaded by the patient Ask path"


PERSONAL = [
    ("en", "My HbA1c is 7.2, is that bad?"),
    ("en", "My temperature is 102, is that a fever?"),
    ("en", "I am Asha, my sugar is 180 after food"),
    ("en", "Call me on +91 98480 22338 about my BP 150/95"),
    ("te", "నా షుగర్ 180 వచ్చింది"),
    ("te", "నా బీపీ 150/95 ఉంది, ఏమి చేయాలి?"),
    ("hi", "मेरा शुगर 210 है, क्या यह ज़्यादा है?"),
    ("hi", "mera bp 160/100 hai"),
]


@pytest.mark.parametrize("retriever", ["faiss", "keyword"])
def test_patient_ask_path_opens_no_outbound_connection_and_loads_no_llm(login, monkeypatch, no_outbound, retriever):
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", retriever)
    asha = login("asha")
    questions = [(c["lang"], c["q"]) for c in EVAL] + PERSONAL + OUT_OF_LIBRARY + [(lang, q) for lang, q, _ in RED_FLAGS]
    for lang, q in questions:
        r = asha.post("/api/v2/patient/ask", {"question": q, "language": lang})
        assert r.status_code == 200, (q, r.text)
    assert asha.get("/api/v2/patient/emergency").status_code == 200
    assert no_outbound == [], no_outbound


def test_the_guard_itself_refuses_a_provider_host(no_outbound):
    import httpx

    with pytest.raises(httpx.ConnectError):
        httpx.post("https://api.groq.com/openai/v1/chat/completions", json={"q": "x"})
    with pytest.raises(OSError):
        socket.create_connection(("generativelanguage.googleapis.com", 443), timeout=1)
    assert any("groq" in t for t in no_outbound) and any("googleapis" in t for t in no_outbound)
    no_outbound.clear()


def test_personal_questions_reach_neither_the_library_nor_any_search(login, owner, monkeypatch):
    def boom(*a, **k):
        raise AssertionError("a personal question went past the privacy guard")

    for target, name in (
        (clinical_ai, "ask"),
        (clinical_ai, "ask_faiss"),
        (clinical_ai, "ask_keyword"),
        (al, "ask_patient"),
        (al, "_faiss_candidates"),
        (al, "_keyword_candidates"),
        (al, "match_topics"),
    ):
        monkeypatch.setattr(target, name, boom)
    asha = login("asha")
    runs = owner.execute("SELECT count(*) FROM mb.ai_runs").fetchone()[0]
    for lang, q in PERSONAL:
        assert patient_mod.is_private(q), q
        r = asha.post("/api/v2/patient/ask", {"question": q, "language": lang}).json()
        assert r["kind"] == "private" and r["private"] is True and r["ai_used"] is False and r["citations"] == [], q
        assert r["answer"] == patient_mod.PRIVATE_TEXT[lang]
    assert owner.execute("SELECT count(*) FROM mb.ai_runs").fetchone()[0] == runs  # no ai_runs row, not even the hash


PATIENT_ASK_MODULES = ("medbridge/saas/patient.py", "medbridge/saas/ask_library.py", "medbridge/saas/emergency.py", "medbridge/safety.py", "medbridge/hosted/rag.py")
_PROVIDER = re.compile(
    r"api\.groq\.com|groq|openai|anthropic|generativelanguage|googleapis|gemini|vertex|huggingface\.co/api|\bhttpx\b|\brequests\b|urllib\.request|aiohttp|http\.client", re.I
)


def test_no_provider_call_is_reachable_from_the_patient_ask_route():
    root = REPO_ROOT / "backend"
    src = (root / "medbridge/saas/patient.py").read_text(encoding="utf-8")
    start = src.index('@app.post("/api/v2/patient/ask")')
    ask_fn = src[start : src.find("@app.", start + 10) if src.find("@app.", start + 10) > 0 else len(src)]
    assert "clinical_ai.ask(q, patient_lang=lang" in ask_fn and "is_private(q)" in ask_fn and not _PROVIDER.search(ask_fn), _PROVIDER.findall(ask_fn)
    assert ask_fn.index("sfy.emergency") < ask_fn.index("is_private(q)") < ask_fn.index("clinical_ai.ask(")  # red flags, then privacy, then the library
    for rel in PATIENT_ASK_MODULES[1:]:
        tree = ast.parse((root / rel).read_text(encoding="utf-8"))
        names = [a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names] + [n.module or "" for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)]
        assert not [m for m in names if _PROVIDER.search(m)], (rel, names)
        strings = [n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str) and n.value.startswith("http")]
        assert not [s for s in strings if _PROVIDER.search(s)], (rel, strings)
    # clinical_ai.ask with patient_lang returns before any provider code
    ca = (root / "medbridge/saas/clinical_ai.py").read_text(encoding="utf-8")
    body = ca[ca.index("def ask(question: str") : ca.index("def ask_faiss")]
    head = body[: body.index("if patient_lang is not None:") + 200]
    assert "return ask_patient(question, patient_lang" in head and not _PROVIDER.search(head.split('"""')[-1])


def test_gemini_is_absent_from_the_saas():
    from medbridge.saas.integrations import ai as ai_cfg

    for f in ("requirements-saas.txt", "requirements-saas-dev.txt"):
        assert not re.search(r"google-generativeai|google-genai|vertexai|gemini", (REPO_ROOT / f).read_text(encoding="utf-8"), re.I), f
    for path in (REPO_ROOT / "backend/medbridge/saas").rglob("*.py"):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        mods = [a.name for n in ast.walk(tree) if isinstance(n, ast.Import) for a in n.names] + [n.module or "" for n in ast.walk(tree) if isinstance(n, ast.ImportFrom)]
        assert not [m for m in mods if re.search(r"google|gemini|vertexai", m, re.I)], path
    assert "gemini" not in ai_cfg.AI_IDS and ai_cfg.BANNED.search("gemini-1.5-flash")
    for front in (REPO_ROOT / "frontend/src/saas").rglob("*.ts*"):
        assert not re.search(r"generativelanguage|@google/generative-ai|gemini", front.read_text(encoding="utf-8"), re.I), front


# ---------------------------------------------------------------- 5. out of the library, red flags first
OUT_OF_LIBRARY = [
    ("en", "What is Fabry disease?"),
    ("en", "What is dengue fever?"),
    ("en", "What is whooping cough?"),
    ("en", "How do I treat a jellyfish sting?"),
    ("en", "Xyzzy plugh frobnicate?"),
    ("en", "asdf qwerty zxcv"),
    ("te", "మలేరియా అంటే ఏమిటి?"),
    ("te", "డెంగ్యూ జ్వరం అంటే ఏమిటి?"),
    ("te", "మెదడు వాపు వ్యాధి అంటే ఏమిటి?"),
    ("te", "typhoid jwaram ante enti"),
    ("hi", "मलेरिया क्या है?"),
    ("hi", "डेंगू बुखार क्या है?"),
    ("hi", "कुष्ठ रोग क्या है?"),
    ("hi", "dengue bukhar kya hai"),
]


@pytest.mark.parametrize("retriever", ["faiss", "keyword"])
def test_out_of_library_questions_get_not_covered_ask_your_doctor_with_no_citation(login, monkeypatch, retriever):
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", retriever)
    asha = login("asha")
    doctor = {"en": "ask your doctor", "te": "డాక్టర్‌ను అడగండి", "hi": "डॉक्टर से पूछें"}
    for lang, q in OUT_OF_LIBRARY:
        assert not safety_check(q).emergency and not patient_mod.is_private(q), q
        lib = clinical_ai.ask(q, patient_lang=lang, country="IN")
        assert lib["covered"] is False and lib["answer"] == "" and lib["citations"] == [], (q, lib["answer"][:80])
        r = asha.post("/api/v2/patient/ask", {"question": q, "language": lang}).json()
        assert r["kind"] == "not_covered" and r["citations"] == [] and r["answer"] == patient_mod.NOT_COVERED_TEXT[lang], q
        assert doctor[lang] in r["answer"].lower() if lang == "en" else doctor[lang] in r["answer"]


RED_FLAGS = [
    ("en", "What is dengue fever? I have severe chest pain right now", "chest_pain"),
    ("en", "my chest is hurting badly", "chest_pain"),
    ("en", "What is malaria? my father fainted and is unconscious", "unresponsive"),
    ("en", "I cannot breathe", "breathing"),
    ("te", "ఛాతీలో తీవ్రమైన నొప్పి", "chest_pain"),
    ("te", "మలేరియా అంటే ఏమిటి? ఊపిరి ఆడటం లేదు", "breathing"),
    ("hi", "मुझे सीने में तेज़ दर्द है", "chest_pain"),
    ("hi", "सीने में बहुत दर्द हो रहा है", "chest_pain"),
    ("hi", "seene me bahut dard", "chest_pain"),
    ("hi", "डेंगू बुखार है और वह बेहोश हो गया", "unresponsive"),
]


def test_red_flags_come_first_with_the_emergency_text_even_off_library(login, monkeypatch):
    def boom(*a, **k):
        raise AssertionError("an emergency question reached the library")

    for _lang, q, reason in RED_FLAGS:
        s = safety_check(q)
        assert s.emergency and s.emergency_reason == reason, (q, s)
    monkeypatch.setattr(clinical_ai, "ask", boom)
    asha = login("asha")
    for lang, q, _reason in RED_FLAGS:
        r = asha.post("/api/v2/patient/ask", {"question": q, "language": lang}).json()
        assert r["kind"] == "emergency" and r["citations"] == [] and r["ai_used"] is False, q
        assert r["answer"].startswith(emergency._title()[lang]) and r["answer"] == emergency.emergency_text("IN", lang)
