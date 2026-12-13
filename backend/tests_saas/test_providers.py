"""Contract tests for every clinical AI adapter (M2): each provider, selected by env, returns the
same shape; unknown provider names fail closed; nothing in clinical code can select Gemini."""

from __future__ import annotations

import json

import pytest

from medbridge.saas import clinical_ai as ai


def _soap_ok(n: dict) -> None:
    assert set(ai.SOAP_KEYS) <= set(n) and all(isinstance(n[k], str) for k in ai.SOAP_KEYS) and n["label"] == "AI draft"


@pytest.mark.parametrize("script", [s for s in ai.scripts()])
def test_mock_transcriber_contract(script):
    t = ai.transcribe_mock(script)
    assert t["language"] in ("en", "te", "hi") and t["segments"] and all({"speaker", "text", "en", "tag"} <= set(s) for s in t["segments"])
    _soap_ok(ai.draft_note_mock(t))


def test_note_provider_contract_mock_and_groq_parser(monkeypatch):
    t = ai.transcribe_mock("fever-en")
    res = ai.draft_note(t, "test", synthetic=True)
    assert res["provider"] == "mock" and res["is_simulated"] and res["note"]["label"] == ai.SIMULATED_LABEL
    _soap_ok(ai.draft_note_mock(t))
    # the Groq adapter's reply parser enforces the same schema (no network in tests)
    _soap_ok(ai.parse_note_reply("Here you go: " + json.dumps({k: "x" for k in ai.SOAP_KEYS})))
    with pytest.raises(ai.AdapterError):
        ai.parse_note_reply('{"subjective": 3}')
    with pytest.raises(ai.AdapterError):
        ai.parse_note_reply("no json")
    monkeypatch.setenv("SAAS_NOTE_PROVIDER", "groq")
    with pytest.raises(ai.AIUnavailable):
        ai.draft_note(t, "prod", synthetic=True)  # Groq blocked by the guard in prod, no simulation in prod
    msgs = ai.build_note_messages(t)
    assert msgs[0]["role"] == "system" and "Use only what the transcript says" in msgs[0]["content"]


@pytest.mark.parametrize(
    "kind,env,bad", [("transcriber", "SAAS_TRANSCRIBER", "cloud"), ("notes", "SAAS_NOTE_PROVIDER", "gemini"), ("retriever", "SAAS_ASSISTANT_RETRIEVER", "web")]
)
def test_unknown_providers_fail_closed(monkeypatch, kind, env, bad):
    monkeypatch.setenv(env, bad)
    with pytest.raises(ai.AdapterError):
        ai.provider(kind)


def test_transcriber_default_is_mock_and_whisper_is_opt_in(monkeypatch):
    assert ai.provider("transcriber") == "mock" and not ai.whisper_enabled()
    monkeypatch.setenv("SAAS_TRANSCRIBER", "whisper_self")
    assert ai.whisper_enabled()


@pytest.mark.parametrize("retriever", ["faiss", "keyword"])
def test_retriever_contract(monkeypatch, retriever):
    monkeypatch.setenv("SAAS_ASSISTANT_RETRIEVER", retriever)
    for q, covered in (("What does a high HbA1c mean?", True), ("How to treat a snake bite?", False)):
        r = ai.ask(q)
        assert r["retrieval"] == retriever and r["covered"] is covered and "fallback_reason" not in r
        assert set(r) >= {"covered", "answer", "citations", "label", "disclaimer"}
        assert all(c["url"].startswith("https://medlineplus.gov/") for c in r["citations"])


def test_keyword_parity_fixture_for_the_browser():
    """Writes nothing: checks the fixture the frontend parity test reads is current."""
    fx = json.loads((ai.REPO_ROOT / "data" / "synthetic" / "assistant-parity.json").read_text())
    for case in fx["cases"]:
        r = ai.ask_keyword(case["question"])
        assert {"covered": r["covered"], "urls": [c["url"] for c in r["citations"]], "answer": r["answer"]} == case["expected"], case["question"]
