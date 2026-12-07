"""Retrieval over the committed FAISS index and the no-key (fallback) mode in all three languages."""

import pytest

from medbridge.hosted.lang import offline_english_query
from medbridge.hosted.prompts import STYLE, system_prompt
from medbridge.hosted.rag import get_rag

from .helpers import FakeProvider, ProviderPool, client

CASES = [
    ("What is HbA1c?", "hemoglobin-a1c"),
    ("What does LDL cholesterol mean?", "ldl"),
    ("What is a TSH test?", "tsh"),
    ("Why is creatinine measured?", "creatinine"),
    ("What is anemia?", "anemia"),
    ("What does a complete blood count measure?", "complete-blood-count"),
]


def _script(text, lo, hi):
    return sum(lo <= ord(c) <= hi for c in text)


def test_index_matches_corpus():
    rag = get_rag()
    assert rag.index.faiss.ntotal == 376 and rag.index.pages == 52
    assert rag.index.meta["model"] == "sentence-transformers/all-MiniLM-L6-v2"


def test_index_is_up_to_date_with_corpus():
    """Fails if data/corpus/medlineplus.jsonl changed without rebuilding the committed index."""
    import hashlib

    from medbridge.knowledge.store import load_chunks

    h = hashlib.sha1()
    chunks = load_chunks()
    for c in chunks:
        h.update(c.id.encode() + c.text.encode())
    meta = get_rag().index.meta
    assert meta["corpus_sha1"] == h.hexdigest()[:12] and meta["passages"] == len(chunks)
    assert [c.id for c in get_rag().index.chunks] == [c.id for c in chunks]


@pytest.mark.parametrize("q,slug", CASES)
def test_retrieval_top3(q, slug):
    urls = [h.chunk.url for h in get_rag().search(q)[:3]]
    assert any(slug in u for u in urls), (q, urls)


def test_retriever_is_a_langchain_retriever():
    from langchain_core.retrievers import BaseRetriever

    rag = get_rag()
    assert isinstance(rag.retriever, BaseRetriever)
    docs = rag.retriever.invoke("thyroid test")
    assert docs and docs[0].metadata["url"].startswith("https://medlineplus.gov/")


@pytest.mark.parametrize(
    "q,expect",
    [("థైరాయిడ్ పరీక్ష అంటే ఏమిటి?", "thyroid"), ("कोलेस्ट्रॉल क्या है?", "cholesterol"), ("naaku sugar ekkuva undi", "glucose"), ("khoon ki kami kya hai", "anemia")],
)
def test_offline_query_mapping(q, expect):
    assert expect in offline_english_query(q).lower()


def test_fallback_telugu_answer_is_telugu():
    d = client().post("/api/v1/chat", json={"question": "థైరాయిడ్ పరీక్ష అంటే ఏమిటి?", "language": "te"}).json()
    assert d["mode"] == "fallback" and _script(d["answer"], 0x0C00, 0x0C7F) > 40 and d["citations"]
    assert "AI" in d["notice"]


def test_fallback_hindi_answer_is_hindi():
    d = client().post("/api/v1/chat", json={"question": "कोलेस्ट्रॉल क्या है?", "language": "hi"}).json()
    assert d["mode"] == "fallback" and _script(d["answer"], 0x0900, 0x097F) > 40 and d["citations"]


def test_fallback_hinglish_and_tenglish():
    for q, lang, lo, hi in [("cholesterol kya hota hai", "hi", 0x0900, 0x097F), ("thyroid test ante enti", "te", 0x0C00, 0x0C7F)]:
        d = client().post("/api/v1/chat", json={"question": q, "language": lang}).json()
        assert d["mode"] == "fallback" and _script(d["answer"], lo, hi) > 40, q


def test_out_of_scope_not_found():
    d = client().post("/api/v1/chat", json={"question": "What is the capital of France?"}).json()
    assert d["citations"] == [] and "could not find" in d["answer"]


def test_system_prompt_language_rules():
    te = system_prompt("te", False)
    assert "Telugu" in te and "conversational" in te and "English letters" in te and "Tenglish" in te
    assert "Hinglish" in system_prompt("hi", True) and "<user_data>" in system_prompt("hi", True)
    assert "Always null" in te
    assert set(STYLE) == {"en", "te", "hi"}


def test_llm_gets_question_translated_for_retrieval():
    fake = FakeProvider(reply=lambda s, m, j: "what is thyroid stimulating hormone test" if not j else '{"general": "NOT_FOUND"}')
    client(ProviderPool([fake])).post("/api/v1/chat", json={"question": "థైరాయిడ్ పరీక్ష అంటే ఏమిటి?", "language": "te"})
    assert fake.calls[0]["json_mode"] is False and "TSH" in fake.calls[1]["messages"][-1]["content"]
    assert "Telugu" in fake.calls[1]["system"]
