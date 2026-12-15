"""fix-latency-style: per-stage timings, LLM deadline, write-behind counters, warmup, embedding
cache, answer style (prompt + block formatting through the unchanged source checks), and the
personal-data lane (report values in the question or history never reach Gemini, never cached)."""

import json
import logging
import re
import sys
import threading
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from medbridge.hosted import timing
from medbridge.hosted.app import create_app
from medbridge.hosted.chat import _render_blocks, split_blocks
from medbridge.hosted.privacy import history_has_personal_data, states_personal_values
from medbridge.hosted.prompts import STYLE_RULES, system_prompt
from medbridge.hosted.providers import GeminiProvider, GroqProvider, LLMResult, call_timeout
from medbridge.hosted.store import UpstashStore, build_store

from .fake_upstash import FakeUpstash
from .helpers import FakeProvider, ProviderError, ProviderPool, client, settings

Q = {"question": "What is cholesterol?", "language": "en"}
CTX = {"profile": {"age": 58, "sex": "female"}, "results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100"}]}


def sources(messages) -> dict[int, str]:
    """Passage number -> passage text, from the prompt's SOURCES block."""
    content = messages[-1]["content"]
    block = content.split("SOURCES:\n", 1)[1].split("\n\n<", 1)[0]
    out = {}
    for part in re.split(r"\n\n(?=\[\d+\] )", block):
        m = re.match(r"\[(\d+)\] [^\n]*\n(.*)", part, re.S)
        if m:
            out[int(m.group(1))] = m.group(2).strip()
    return out


def sents(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?])\s+", text) if len(s) > 20]


# ── timings ──────────────────────────────────────────────────────────────
def test_server_timing_header_has_stages_and_attempts_but_no_content():
    c = client(ProviderPool([FakeProvider()]))
    r = c.post("/api/v1/chat", json={"question": "What is cholesterol? zebra-marker-42", "language": "en"})
    st = r.headers["server-timing"]
    for stage in ("rate_limit", "cache", "safety", "retrieval", "prompt", "llm", "checks", "total"):
        assert re.search(rf"\b{stage};dur=\d+(\.\d+)?", st), stage
    assert "a1_answer;dur=" in st and 'desc="gemini:fake-model ok"' in st
    assert "zebra" not in st and "cholesterol" not in st.lower()
    # the v1 JSON body keeps exactly its contract fields
    assert set(r.json()) == {"answer", "sections", "citations", "emergency", "emergency_message", "language", "mode", "provider", "notice"}


def test_server_timing_for_rewrite_cache_and_errors():
    c = client(ProviderPool([FakeProvider()]), cache_ttl_s=600)
    st = c.post("/api/v1/chat", json={"question": "కొలెస్ట్రాల్ అంటే ఏమిటి?", "language": "te"}).headers["server-timing"]
    assert "rewrite;dur=" in st and "a1_rewrite;" in st and "a2_answer;" in st
    c.post("/api/v1/chat", json=Q)
    st2 = c.post("/api/v1/chat", json=Q).headers["server-timing"]
    assert 'cache_hit;desc="cached"' in st2 and "llm;" not in st2
    assert "server-timing" in c.post("/api/v1/chat", json={"question": "x" * 2000}).headers


def test_cors_exposes_server_timing():
    c = client()
    r = c.post("/api/v1/chat", json=Q, headers={"Origin": "https://ramakrishnachepuri.github.io"})
    assert "server-timing" in r.headers.get("access-control-expose-headers", "").lower()


def test_failed_attempt_is_recorded_with_error_class():
    g1 = FakeProvider("gemini", "m1", error=ProviderError("gemini m1 error 503", status=503, error_class="APIError 503 UNAVAILABLE"))
    g2 = FakeProvider("gemini", "m2")
    st = client(ProviderPool([g1, g2])).post("/api/v1/chat", json=Q).headers["server-timing"]
    assert "a1_answer;dur=" in st and "gemini:m1 error err=APIError 503 UNAVAILABLE" in st and "gemini:m2 ok" in st


# ── deadline ─────────────────────────────────────────────────────────────
class Slow(FakeProvider):
    def __init__(self, *a, delay=0.0, **k):
        super().__init__(*a, **k)
        self.delay = delay

    def generate(self, *a, **k):
        time.sleep(self.delay)
        return super().generate(*a, **k)


def test_deadline_stops_the_chain_and_answers_from_retrieval():
    g1 = Slow("gemini", "m1", delay=0.5, error=ProviderError("timeout", error_class="ReadTimeout"))
    g2 = FakeProvider("gemini", "m2")
    c = TestClient(create_app(settings(chat_llm_deadline_s=0.6, llm_min_attempt_s=0.3), pool=ProviderPool([g1, g2])))
    r = c.post("/api/v1/chat", json=Q)
    d = r.json()
    assert len(g1.calls) == 1 and g2.calls == []  # not enough time left for another call
    assert d["mode"] == "fallback" and d["citations"] and d["answer"].strip()
    assert "skipped:deadline" in r.headers["server-timing"]


def test_build_pool_takes_min_attempt_from_settings():
    from medbridge.hosted.providers import build_pool

    assert build_pool(settings(llm_min_attempt_s=4.5)).min_attempt_s == 4.5


def test_call_timeout_is_shortened_to_the_deadline():
    assert call_timeout(25.0) == 25.0  # outside a request: own limit
    tok = timing.activate(timing.Timings(deadline_s=5.0))
    try:
        assert 4.0 < call_timeout(25.0) <= 5.0 and call_timeout(2.0) == 2.0
    finally:
        timing.reset(tok)


def test_defaults_latency_settings():
    s = settings()
    assert s.gemini_thinking_level == "minimal" and s.gemini_timeout_s == 12.0 and s.chat_llm_deadline_s == 35.0 and s.upstash_write_behind is True


def test_gemini_call_sends_minimal_thinking_and_per_call_timeout(monkeypatch):
    seen = {}

    class R:
        text = '{"general": "x"}'
        usage_metadata = None

    class C:
        class models:
            @staticmethod
            def generate_content(model, contents, config):
                seen["config"] = config
                return R()

    p = GeminiProvider("k", "gemini-3.5-flash-lite", settings())
    monkeypatch.setattr(p, "_c", lambda: C())
    tok = timing.activate(timing.Timings(deadline_s=4.0))
    try:
        p.generate("sys", [{"role": "user", "content": "q"}])
    finally:
        timing.reset(tok)
    cfg = seen["config"]
    assert str(cfg.thinking_config.thinking_level).upper().endswith("MINIMAL")
    assert 1000 <= cfg.http_options.timeout <= 4000  # what was left of the deadline, in ms


def test_groq_timeout_follows_deadline(monkeypatch):
    import httpx

    seen = {}

    class Resp:
        status_code = 200
        headers = {}

        def json(self):
            return {"choices": [{"message": {"content": "{}"}}], "usage": {"total_tokens": 10}}

    def post(url, headers, json, timeout):
        seen["timeout"] = timeout
        return Resp()

    monkeypatch.setattr(httpx, "post", post)
    tok = timing.activate(timing.Timings(deadline_s=3.0))
    try:
        GroqProvider("k", "openai/gpt-oss-120b", settings()).generate("s", [{"role": "user", "content": "q"}])
    finally:
        timing.reset(tok)
    assert 1.0 <= seen["timeout"] <= 3.0


def test_attempt_tokens_are_recorded():
    class Tok(FakeProvider):
        def generate(self, *a, **k):
            r = super().generate(*a, **k)
            return LLMResult(r.text, r.provider, r.model, r.ms, tokens=1234)

    st = client(ProviderPool([Tok()])).post("/api/v1/chat", json=Q).headers["server-timing"]
    assert "tok=1234" in st


# ── write-behind counters ────────────────────────────────────────────────
def test_write_behind_sends_off_the_request_thread_and_merges(monkeypatch):
    fake = FakeUpstash(time.time)
    threads = []
    orig = fake.handler

    def handler(req):
        threads.append(threading.current_thread().name)
        return orig(req)

    fake.handler = handler
    st = UpstashStore("https://example-fake.upstash.io", "fake-token-not-real", client=fake.client(), write_behind=True)
    k = "quota:gemini:m1:d:2026-12-09:req"
    assert st.incr_many([(k, 1, 100)]) is None and st.incr_many([(k, 2, 100)]) is None
    st.set_many([("cooldown:gemini:m1", 1999999999, 60)])
    assert st.flush(5.0)
    assert fake.data[k] == 3 and fake.ttl_set[k] == 100 and fake.data["cooldown:gemini:m1"] == 1999999999
    assert threads and set(threads) == {"upstash-writer"}
    # reads stay synchronous
    assert st.get_many([k]) == [3]


def test_write_behind_still_rejects_foreign_keys():
    st = UpstashStore("https://x.upstash.io", "t", client=FakeUpstash(time.time).client(), write_behind=True)
    with pytest.raises(ValueError):
        st.incr_many([("question:hello", 1, 10)])


def test_build_store_uses_write_behind_setting():
    s = settings(upstash_redis_rest_url="https://x.upstash.io", upstash_redis_rest_token="t")
    assert build_store(s).write_behind is True
    assert build_store(settings(upstash_redis_rest_url="https://x.upstash.io", upstash_redis_rest_token="t", upstash_write_behind=False)).write_behind is False


def test_chat_does_not_wait_for_upstash_writes():
    fake = FakeUpstash(time.time)
    orig = fake.handler

    def slow(req):
        if b"INCRBY" in req.content:
            time.sleep(0.4)
        return orig(req)

    fake.handler = slow
    store = UpstashStore("https://example-fake.upstash.io", "fake-token-not-real", client=fake.client(), write_behind=True, timeout_s=5)
    c = TestClient(create_app(settings(), pool=ProviderPool([FakeProvider()]), store=store))
    c.post("/api/v1/chat", json=Q)  # first request: embedder load, hydration
    t0 = time.perf_counter()
    c.post("/api/v1/chat", json={"question": "What is HDL?"})
    assert time.perf_counter() - t0 < 0.4 + 0.3  # never two or three 0.4 s writes in a row
    assert store.flush(10.0)
    assert any(k.startswith("rl:ip:") for k in fake.data)


# ── warmup and embedding cache ───────────────────────────────────────────
def test_warmup_runs_all_steps():
    g = FakeProvider()
    warmed = []
    g.warm = lambda: warmed.append(1)
    app = create_app(settings(warmup_on_start=True), pool=ProviderPool([g]))
    with TestClient(app):
        for _ in range(200):
            if app.state.warm.get("done"):
                break
            time.sleep(0.05)
    assert app.state.warm["done"] and warmed == [1]
    assert set(app.state.warm["steps_ms"]) == {"rag", "caches", "providers", "counters", "global_cap"}


def test_similarity_cache_gives_the_same_result_and_skips_re_embedding():
    from medbridge.hosted.rag import get_rag

    kb = get_rag().kb
    passage = sents(get_rag().index.chunks[0].text)[:6] or [get_rag().index.chunks[0].text]
    a = "This test shows your average blood sugar."
    import numpy as np

    m = np.asarray(kb.embeddings.embed_documents([a, *passage]), dtype=np.float32)
    plain = float((m[1:] @ m[0]).max())
    first = kb.max_similarity(a, passage)
    calls = []
    orig = kb.embeddings.embed_documents
    kb.embeddings.embed_documents = lambda texts: calls.append(len(texts)) or orig(texts)
    try:
        second = kb.max_similarity(a, passage)
    finally:
        kb.embeddings.embed_documents = orig
    assert abs(first - plain) < 1e-4 and abs(second - plain) < 1e-4
    assert calls == [1]  # only the answer sentence was embedded again


# ── style prompt ─────────────────────────────────────────────────────────
@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_style_rules_in_every_language(lang):
    p = system_prompt(lang, False)
    assert STYLE_RULES in p
    assert '"### "' in p and '"- "' in p and 'Never leave "general" empty' in p and "As an AI" in p
    assert "Use ONLY facts from the numbered SOURCES" in p and "NOT_FOUND" in p  # grounding rules unchanged
    if lang == "en":
        assert "Indian English" in p and "em dash (—)" in p
    else:
        assert "word-for-word translation" in p and "Use these words for these terms" in p


# ── formatting through the source checks ─────────────────────────────────
def test_split_blocks():
    b = split_blocks("Intro [1].\n\n### What it measures\n- **one** [1]\n* two [2]\n1. three [1]\nline a\nline b\n\n**Why it matters**\nend [2].")
    assert b == [
        ("p", "Intro [1]."),
        ("h", "What it measures"),
        ("li", "one [1]"),
        ("li", "two [2]"),
        ("li", "three [1]"),
        ("p", "line a line b"),
        ("h", "Why it matters"),
        ("p", "end [2]."),
    ]


def test_render_blocks_single_paragraph_is_unchanged():
    from medbridge.hosted.chat import _render
    from medbridge.hosted.rag import get_rag

    hits = get_rag().search("cholesterol")
    s = [("A b.", [1]), ("C d.", [2])]
    assert _render(s, hits)[0] == _render_blocks([("p", s)], hits)[0]
    text, _ = _render_blocks([("p", [("A.", [1])]), ("h", [("Why", [])]), ("li", [("B.", [1])]), ("li", [("C.", [1])]), ("p", [("D.", [1])])], hits)
    assert text == "A. [1]\n\n### Why\n- B. [1]\n- C. [1]\n\nD. [1]"


def structured_reply(heading="About cholesterol", bad_heading=None, extra_bullet=None, dash=True):
    def reply(system, messages, json_mode=True):
        if not json_mode:
            return "what is cholesterol"
        src = sources(messages)
        s1 = sents(src[1])
        s_all = [x for n in sorted(src) for x in sents(src[n])]
        first = s1[0].rstrip(".")
        lines = [f"{first.split(' ', 1)[0]} — {first.split(' ', 1)[1]}. [1]" if dash else f"{first}. [1]", ""]
        lines.append(f"### {heading}")
        for x in s_all[1:4]:
            n = next(k for k, v in src.items() if x in v)
            lines.append(f"- {x} [{n}]")
        if extra_bullet:
            lines.append(f"- {extra_bullet} [1]")
        if bad_heading:
            lines += ["", f"### {bad_heading}"]
        return json.dumps({"general": "\n".join(lines), "from_your_data": None, "needs_clarification": False})

    return reply


def test_headings_bullets_and_em_dash_survive_the_checks():
    d = client(ProviderPool([FakeProvider(reply=structured_reply())])).post("/api/v1/chat", json=Q).json()
    g = d["sections"]["general"]
    assert d["mode"] == "llm" and d["citations"]
    assert " — " in g.split("\n")[0]  # the em dash sentence passed the support check
    assert "\n\n### About cholesterol\n- " in g and g.count("\n- ") >= 2
    # every bullet keeps a citation
    assert all(re.search(r"\[\d+\]$", ln) for ln in g.split("\n") if ln.startswith("- "))


def test_unsupported_bullet_and_bad_headings_are_removed():
    reply = structured_reply(heading="Take 20 mg statins daily", extra_bullet="Cholesterol is cured by eating mangoes every day.", bad_heading="Orphan heading")
    d = client(ProviderPool([FakeProvider(reply=reply)])).post("/api/v1/chat", json=Q).json()
    g = d["answer"]
    assert "mangoes" not in g and "20 mg" not in g and "Orphan" not in g and "###" not in g
    assert d["mode"] == "llm" and g.count("\n- ") >= 2


def test_heading_with_words_not_in_sources_is_removed():
    d = client(ProviderPool([FakeProvider(reply=structured_reply(heading="Quantum crystal healing"))])).post("/api/v1/chat", json=Q).json()
    assert "Quantum" not in d["answer"] and d["mode"] == "llm"


def test_only_headings_never_give_a_blank_answer():
    reply = lambda s, m, j=True: json.dumps({"general": "### About cholesterol\n### More", "from_your_data": None}) if j else "q"  # noqa: E731
    d = client(ProviderPool([FakeProvider(reply=reply)])).post("/api/v1/chat", json=Q).json()
    assert d["answer"].strip() and d["mode"] == "fallback" and "###" not in d["answer"]


def test_telugu_bullets_keep_number_check():
    def reply(system, messages, json_mode=True):
        if not json_mode:
            return "what is cholesterol"
        return json.dumps(
            {
                "general": "కొలెస్ట్రాల్ — శరీరంలో ఉండే కొవ్వు లాంటి పదార్థం. [1]\n\n### ఎందుకు ముఖ్యం\n- ఇది గుండె ఆరోగ్యానికి సంబంధించినది. [1]\n- దీని స్థాయి 987 mg/dL వరకు ఉండాలి. [1]",
                "from_your_data": None,
            }
        )

    d = client(ProviderPool([FakeProvider(reply=reply)])).post("/api/v1/chat", json={"question": "కొలెస్ట్రాల్ అంటే ఏమిటి?", "language": "te"}).json()
    assert d["mode"] == "llm" and "987" not in d["answer"] and "### ఎందుకు ముఖ్యం\n- " in d["answer"] and " — " in d["answer"]


# ── personal data lane ───────────────────────────────────────────────────
REPORT_ANSWER = "LDL is a type of cholesterol. [1]\n\nYour report shows LDL Cholesterol 162 mg/dL (the report's range is 0-100), which is above that range."


@pytest.mark.parametrize(
    "text",
    [
        "My LDL is 162, is that high?",
        REPORT_ANSWER,
        "Your HbA1c of 6.1 % is above the report's range.",
        "నా LDL 162 ఉంది",
        "మీ రిపోర్టులో LDL Cholesterol 162 mg/dL",
        "मेरा LDL 162 है",
        "आपकी रिपोर्ट में LDL Cholesterol 162 mg/dL",
        "mera sugar 180 hai",
        "naa sugar 180 undi",
        # from_your_data texts Groq wrote on the live service (2026-12-09 benchmark)
        "Your TSH result is 5.9 mIU/L, which is above the report range of 0.4-4.0.",
        "Your LDL cholesterol is 162 mg/dL, which is above the report range of 0-100. Your HbA1c is 6.1%, above the range of 4.0-5.6%.",
    ],
)
def test_personal_values_are_detected(text):
    assert states_personal_values(text)


@pytest.mark.parametrize(
    "text",
    [
        "What is HbA1c?",
        "HbA1c below 5.7 percent is normal [1].",
        "Adults should check cholesterol every 4 to 6 years. [1]",
        "Your doctor may want your A1C to be below 7 percent. [1]",
        "थायराइड टेस्ट क्या है?",
        "My HbA1c test: what is it?",
    ],
)
def test_general_text_is_not_personal(text):
    assert not states_personal_values(text)


def test_follow_up_with_report_answer_in_history_never_reaches_gemini():
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    body = {"question": "What does it mean?", "language": "en", "history": [{"role": "user", "content": "Is my LDL high?"}, {"role": "assistant", "content": REPORT_ANSWER}]}
    # LLM private lane (MB_REPORT_VALUES_NO_LLM=false); the default answers without a model (below)
    r = client(ProviderPool([gem, groq]), mb_report_values_no_llm=False, mb_private_no_llm=False).post("/api/v1/chat", json=body)
    assert gem.calls == [] and len(groq.calls) == 1 and r.json()["provider"].startswith("groq")
    assert 'private;desc="1"' in r.headers["server-timing"]


def test_follow_up_with_report_values_and_groq_down_uses_retrieval_not_gemini():
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True, error=ProviderError("groq 503", status=503))
    for lang, q, hist in [
        ("en", "and what about it?", REPORT_ANSWER),
        ("te", "దాని అర్థం ఏమిటి?", "మీ రిపోర్టులో LDL Cholesterol 162 mg/dL (రిపోర్టు రేంజ్ 0-100)."),
        ("hi", "इसका क्या मतलब है?", "आपकी रिपोर्ट में LDL Cholesterol 162 mg/dL (रिपोर्ट की रेंज 0-100)।"),
    ]:
        body = {"question": q, "language": lang, "history": [{"role": "user", "content": "LDL?"}, {"role": "assistant", "content": hist}]}
        d = client(ProviderPool([gem, groq])).post("/api/v1/chat", json=body).json()
        assert d["mode"] == "fallback" and d["answer"].strip(), lang
    assert gem.calls == []  # neither the rewrite nor the answer ever went to Gemini


def test_report_context_and_groq_down_never_uses_gemini_in_any_language():
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True, error=ProviderError("429", quota=True, status=429))
    for lang, q in [("en", "Is my LDL high?"), ("te", "నా LDL ఎక్కువా?"), ("hi", "क्या मेरा LDL ज़्यादा है?")]:
        d = client(ProviderPool([gem, groq])).post("/api/v1/chat", json={"question": q, "language": lang, "context": CTX}).json()
        assert d["mode"] == "fallback" and "162" in (d["sections"]["from_your_data"] or "")
    assert gem.calls == []


def test_question_with_own_values_goes_groq_only_and_is_not_cached():
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    c = client(ProviderPool([gem, groq]), cache_ttl_s=600, mb_report_values_no_llm=False, mb_private_no_llm=False)
    q = {"question": "My LDL is 162 mg/dL, what is LDL?", "language": "en"}
    c.post("/api/v1/chat", json=q)
    c.post("/api/v1/chat", json=q)
    assert gem.calls == [] and len(groq.calls) == 2  # answered twice: never served from the cache
    assert "cache_hit" not in c.post("/api/v1/chat", json=q).headers["server-timing"]


def test_personal_lane_logs_no_content(caplog):
    caplog.set_level(logging.DEBUG)
    groq = FakeProvider("groq", "g", private_ok=True)
    c = client(ProviderPool([FakeProvider("gemini", "m1"), groq]))
    c.post(
        "/api/v1/chat",
        json={"question": "Is my zebra-LDL high?", "language": "en", "context": {"results": [{"test": "Zebratest", "value": 987.6, "unit": "mg/dL", "range": "0-100"}]}},
    )
    body = {"question": "what now?", "history": [{"role": "assistant", "content": "Your report shows Zebratest 987.6 mg/dL."}]}
    r = c.post("/api/v1/chat", json=body)
    for secret in ("zebra", "Zebratest", "987.6", "what now"):
        assert secret not in caplog.text and secret not in r.headers["server-timing"]
    assert "private=1" in caplog.text


# ── measurement script ───────────────────────────────────────────────────
def test_measure_script_parses_server_timing():
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    from measure_latency import HARD_CAP, parse_server_timing

    assert parse_server_timing('rate_limit;dur=2.1, a1_answer;dur=812.5;desc="gemini:m ok", cache_hit;desc="cached", total;dur=900') == {
        "rate_limit": 2.1,
        "a1_answer": 812.5,
        "total": 900.0,
    }
    assert HARD_CAP <= 10


def test_history_detector_reads_dicts_and_turn_objects():
    from medbridge.hosted.schemas import Turn

    assert history_has_personal_data([{"role": "assistant", "content": REPORT_ANSWER}])
    assert history_has_personal_data([Turn(role="user", content="mera LDL 162 hai")])
    assert not history_has_personal_data([{"role": "user", "content": "What is LDL?"}, {"role": "assistant", "content": "LDL is a type of cholesterol. [1]"}])


@pytest.mark.parametrize(
    ("lang", "q", "own"),
    [
        ("en", "What does my HbA1c result mean?", "This means your result is slightly high but not yet diabetes."),
        ("te", "నా HbA1c ఫలితం అంటే ఏమిటి?", "అంటే మీ రక్త చక్కెర స్థాయిలు సాధారణానికి కంటే కొంచెం ఎక్కువగా ఉండవచ్చు."),
        ("hi", "मेरी HbA1c रिपोर्ट का क्या मतलब है?", "इसका मतलब है कि आपका शुगर स्तर थोड़ा ज़्यादा है।"),
    ],
)
def test_with_report_context_general_never_interprets_the_users_values(lang, q, own):
    general_ok = {
        "en": None,
        "te": "HbA1c పరీక్ష గత మూడు నెలల సగటు రక్తంలో చక్కెరను చూపిస్తుంది.",
        "hi": "HbA1c टेस्ट पिछले तीन महीनों की औसत शुगर दिखाता है।",
    }[lang]

    def reply(system, messages, json_mode=True):
        if not json_mode:
            return "what is hba1c test"
        first = general_ok or sents(sources(messages)[1])[0]
        return json.dumps({"general": f"{first} [1] {own} [1]", "from_your_data": None})

    groq = FakeProvider("groq", "g", private_ok=True, reply=reply)
    d = client(ProviderPool([groq]), mb_report_values_no_llm=False, mb_private_no_llm=False).post("/api/v1/chat", json={"question": q, "language": lang, "context": CTX}).json()
    g = d["sections"]["general"]
    assert own.rstrip(".।") not in g and d["mode"] == "llm" and g.strip()
    assert "Never mention, compare or interpret the user's own values" in groq.calls[-1]["system"]


# ── v1.1.1: report values never reach any model (MB_REPORT_VALUES_NO_LLM, default on) ──


def test_default_follow_up_with_report_answer_in_history_reaches_no_model():
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    c = client(ProviderPool([gem, groq]), cache_ttl_s=600)
    for lang, q, hist in [
        ("en", "What does it mean?", REPORT_ANSWER),
        ("te", "దాని అర్థం ఏమిటి?", "మీ రిపోర్టులో LDL Cholesterol 162 mg/dL (రిపోర్టు రేంజ్ 0-100)."),
        ("hi", "इसका क्या मतलब है?", "आपकी रिपोर्ट में LDL Cholesterol 162 mg/dL (रिपोर्ट की रेंज 0-100)।"),
    ]:
        body = {"question": q, "language": lang, "history": [{"role": "user", "content": "Is my LDL high?"}, {"role": "assistant", "content": hist}]}
        r = c.post("/api/v1/chat", json=body)
        d = r.json()
        assert r.status_code == 200 and d["mode"] == "fallback" and d["answer"].strip(), lang
        assert 'private;desc="1"' in r.headers["server-timing"] and 'llm_calls;desc="0"' in r.headers["server-timing"]
    assert gem.calls == [] and groq.calls == []


def test_default_question_with_own_values_reaches_no_model_and_is_not_cached():
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    c = client(ProviderPool([gem, groq]), cache_ttl_s=600)
    for q in ("My LDL is 162 mg/dL, what is LDL?", "मेरा LDL 162 है, क्या यह ज़्यादा है?", "నా LDL 162 ఉంది, ఇది ఎక్కువా?"):
        for _ in range(2):
            r = c.post("/api/v1/chat", json={"question": q, "language": "en"})
            assert r.json()["provider"] == "medlineplus-retrieval" and "cache_hit" not in r.headers["server-timing"]
    assert gem.calls == [] and groq.calls == []


@pytest.mark.parametrize("lang", ["en", "te", "hi"])
def test_default_report_context_answer_uses_values_notice_in_language(lang):
    groq = FakeProvider("groq", "g", private_ok=True)
    q = {"en": "What does my HbA1c result mean?", "te": "నా HbA1c ఫలితం అంటే ఏమిటి?", "hi": "मेरी HbA1c रिपोर्ट का क्या मतलब है?"}[lang]
    ctx = {"results": [{"test": "HbA1c", "value": 8.2, "unit": "%", "range": "4.0-5.6"}], "profile": {"age": 45}}
    d = client(ProviderPool([groq])).post("/api/v1/chat", json={"question": q, "language": lang, "context": ctx}).json()
    assert groq.calls == []
    assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval" and d["citations"]
    from medbridge.hosted.lang import notice

    assert notice("values_no_llm", lang) in d["notice"] and notice("fallback_english", lang) not in d["notice"] or lang == "en"
    assert "8.2" in d["sections"]["from_your_data"] and d["sections"]["general"].strip()
    if lang != "en":
        script = "[\u0c00-\u0c7f]" if lang == "te" else "[\u0900-\u097f]"
        import re

        assert re.search(script, d["sections"]["from_your_data"]) and re.search(script, d["notice"])
