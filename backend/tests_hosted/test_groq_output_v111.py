"""v1.1.1: gpt-oss-120b (Groq) style outputs and the English source check.

Root cause seen live on 2026-12-13 (only Groq configured): English answers came back as
"did not pass our source check" with every sentence removed in under a millisecond, while Telugu
passed. The English verifier checks each sentence against the exact passage it cites; gpt-oss
cites the first passage of a page ([1]) for facts stated in another section of the same page
(the Telugu/Hindi check already works per page). It may also write citation markers as 【n】 or
【n†L1-L3】. The fix reads those markers as [n] and, for a sentence its cited passage does not
support, re-runs the unchanged verifier against each other retrieved passage of the SAME cited
page; the sentence is kept only if one such passage fully supports it on its own.

The recorded outputs below are synthetic, written in the shapes gpt-oss produces; the check
itself is never relaxed, which the negative tests prove.
"""

import json
import re

import pytest

from medbridge.hosted.chat import normalize_markers

from .helpers import FakeProvider, ProviderPool, client

Q = {"question": "What is HbA1c?", "language": "en"}


def passages(messages) -> list[tuple[int, str, str]]:
    """(n, 'title - section', text) for each numbered source in the prompt."""
    content = messages[-1]["content"]
    block = content.split("SOURCES:\n", 1)[1].split("\n\n<user_", 1)[0]
    out = []
    for m in re.finditer(r"\[(\d+)\] ([^\n]*)\n(.*?)(?=\n\n\[\d+\] |\Z)", block, re.S):
        out.append((int(m.group(1)), m.group(2), m.group(3)))
    return out


def first_sentence(text: str) -> str:
    return re.split(r"(?<=[.!?])\s+", text.strip())[0].rstrip(".")


def by_section(messages, needle: str) -> tuple[int, str]:
    for n, head, text in passages(messages):
        if needle.lower() in head.lower():
            return n, text
    raise AssertionError(f"no source with {needle!r}: {[h for _, h, _ in passages(messages)]}")


def groq_like(make):
    def reply(system, messages, json_mode=True):
        if not json_mode:
            return "hba1c test"
        return json.dumps({"general": make(messages), "from_your_data": None, "needs_clarification": False})

    return reply


def ask(make, q=Q):
    groq = FakeProvider("groq", "openai/gpt-oss-120b", private_ok=True, reply=groq_like(make))
    r = client(ProviderPool([groq])).post("/api/v1/chat", json=q)
    assert r.status_code == 200
    return r.json(), groq


def definition_cited_to_first_passage(messages):
    n_def, text = by_section(messages, "What is a hemoglobin")
    assert n_def != 1, "precondition: the definition is not the first passage"
    return f"{first_sentence(text)} [1]."


# ── recorded shapes that failed before v1.1.1 and pass now ───────────────


def test_fact_cited_to_another_passage_of_the_same_page_is_kept():
    d, _ = ask(definition_cited_to_first_passage)
    assert d["mode"] == "llm", d
    assert "blood test" in d["sections"]["general"] and d["citations"][0]["url"].endswith("/hemoglobin-a1c-hba1c-test/")


@pytest.mark.parametrize("marker", ["【{n}】", "【{n}†L1-L4】", "[{n}†source]", "［{n}］", "[^{n}]"])
def test_gpt_oss_citation_markers_are_read_as_plain_numbers(marker):
    def make(messages):
        n, text = by_section(messages, "What is a hemoglobin")
        return f"{first_sentence(text)}{marker.format(n=n)}."

    d, _ = ask(make)
    assert d["mode"] == "llm", d
    assert "【" not in d["answer"] and "†" not in d["answer"] and re.search(r"\[1\]", d["answer"])


def test_multi_paragraph_answer_with_page_level_citations_keeps_order():
    def make(messages):
        _, t_def = by_section(messages, "What is a hemoglobin")
        _, t_how = by_section(messages, "What happens during")
        return f"{first_sentence(t_def)} [1].\n\n{first_sentence(t_how)} [1]."

    d, _ = ask(make)
    g = d["sections"]["general"]
    assert d["mode"] == "llm" and g.index("blood test that shows") < g.index("health care professional"), g


def test_normalize_markers_only_touches_markers():
    assert normalize_markers("A [1] B【2】 C【3†L1-L2】 D[4†x] E［5］ F[^6]") == "A [1] B[2] C[3] D[4] E[5] F[6]"
    assert normalize_markers("no markers, 8.2 % and [a]") == "no markers, 8.2 % and [a]"
    assert normalize_markers("") == ""


# ── the check is not weaker: unsupported claims still fail ────────────────


@pytest.mark.parametrize(
    "claim",
    [
        "HbA1c testing cures diabetes in most people",  # not stated anywhere
        "An A1C below 9.5 percent means you are healthy",  # number in no passage
        "You can lower your HbA1c by eating mangoes every day",  # unknown term, not in the page
    ],
)
@pytest.mark.parametrize("mark", ["[1]", "[2]", "【1】", "[1, 2, 3, 4]"])
def test_unsupported_claims_still_fail_whatever_passage_they_cite(claim, mark):
    d, _ = ask(lambda m: f"{claim} {mark}.")
    assert d["mode"] == "fallback" and claim not in d["answer"], d
    assert "source check" in d["notice"]


def test_a_supported_sentence_and_an_unsupported_one_only_the_supported_survives():
    d, _ = ask(lambda m: f"{definition_cited_to_first_passage(m)} HbA1c testing cures diabetes in most people [1].")
    assert d["mode"] == "llm" and "cures" not in d["answer"] and "blood test" in d["answer"]


def test_never_moves_a_citation_to_another_page():
    # A cholesterol question retrieves passages from two pages. A sentence that only a passage of
    # page B supports, cited to page A, must stay removed (it is never re-cited across pages).
    from medbridge.agent.verify import verify
    from medbridge.agent.writer import split_sentences
    from medbridge.hosted.rag import get_rag

    q = {"question": "anemia and iron", "language": "en"}
    rag = get_rag()
    hits = rag.search(q["question"])
    url_a = hits[0].chunk.url
    a_idx = [j for j, h in enumerate(hits, 1) if h.chunk.url == url_a]
    b_idx = [j for j, h in enumerate(hits, 1) if h.chunk.url != url_a]
    assert b_idx, "precondition: two pages retrieved"
    target = None
    for j in b_idx:
        for sent in split_sentences(hits[j - 1].chunk.text):
            sent = sent.strip().rstrip(".")
            if len(sent.split()) < 6:
                continue
            ok_b = verify(f"{sent} [{j}].", hits, rag.kb).kept
            ok_a = any(verify(f"{sent} [{i}].", hits, rag.kb).kept for i in a_idx)
            if ok_b and not ok_a:
                target = sent
                break
        if target:
            break
    assert target, "precondition: a sentence only page B supports"
    d, _ = ask(lambda m: f"{target} [1].", q)
    assert d["mode"] == "fallback" and d["provider"] == "medlineplus-retrieval", d
    # cited to its own page's passage it passes, so the only difference is the page
    j_b = next(j for j in b_idx if verify(f"{target} [{j}].", hits, rag.kb).kept)
    d2, _ = ask(lambda m: f"{target} [{j_b}].", q)
    assert d2["mode"] == "llm" and target.split()[0] in d2["answer"]


def test_sentence_without_any_citation_is_still_removed():
    d, _ = ask(lambda m: first_sentence(by_section(m, "What is a hemoglobin")[1]) + ".")
    assert d["mode"] == "fallback"


def test_moved_citation_is_exactly_as_strict_as_citing_the_right_passage_directly():
    # For sentences built from the page, the result citing [1] (page's first passage) equals the
    # result when the model cites each passage directly: the move adds no acceptance of its own.
    from medbridge.agent.verify import verify
    from medbridge.hosted.chat import _with_definition
    from medbridge.hosted.rag import get_rag

    rag = get_rag()
    hits = _with_definition(rag.search(Q["question"]), rag)
    texts = [h.chunk.text for h in hits]
    candidates = [
        re.split(r"(?<=[.!?])\s+", texts[1])[0].rstrip("."),
        re.split(r"(?<=[.!?])\s+", texts[1])[0].rstrip(".") + " and " + re.split(r"(?<=[.!?])\s+", texts[2])[0].rstrip(".").lower(),
        "HbA1c testing cures diabetes in most people",
        "An A1C test is done every 9.5 days",
    ]
    for sent in candidates:
        direct = any(verify(f"{sent} [{j}].", hits, rag.kb).kept for j in range(1, len(hits) + 1) if hits[j - 1].chunk.url == hits[0].chunk.url)
        d, _ = ask(lambda m, s_=sent: f"{s_} [1].")
        assert (d["mode"] == "llm") == direct, (sent, d["mode"], direct)
