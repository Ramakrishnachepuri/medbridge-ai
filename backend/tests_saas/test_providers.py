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


# ---------------- unit-aware number check and model licences ----------------
def _t(*lines):
    return {"language": "en", "segments": [{"speaker": "doctor", "text": x} for x in lines]}


def test_number_check_is_unit_aware():
    t = _t("Take the inhaler 30 minutes before exercise.", "Paracetamol 500 mg up to three times a day.", "Temperature 38.4 degrees.")
    ok = {"subjective": "Temp 38.4 °C.", "objective": "", "assessment": "", "plan": "Inhaler 30 min before exercise. Paracetamol 500 mg, 3 times a day."}
    assert ai.unsupported_numbers(ok, t) == []
    # the case the provider review found: "30 minutes" became "2 hours"
    assert ai.unsupported_numbers({**ok, "plan": "Inhaler 2 hours before exercise."}, t) == ["plan:2 h"]
    assert ai.unsupported_numbers({**ok, "plan": "Inhaler 30 hours before exercise."}, t) == ["plan:30 h"]
    assert ai.unsupported_numbers({**ok, "plan": "Paracetamol 500 mcg."}, t) == ["plan:500 mcg"]
    assert ai.unsupported_numbers({**ok, "plan": "Review in 7 days."}, t) == ["plan:7 d"]
    assert ai.unsupported_numbers({**ok, "objective": "Throat tenderness, someone at home is ill."}, t) == []  # no number words inside words
    with pytest.raises(ai.AdapterError, match="note_numbers_unsupported"):
        ai.check_note_numbers({**ok, "plan": "Inhaler 2 hours before exercise."}, t)


@pytest.mark.parametrize("script", [s for s in ai.scripts()])
def test_number_check_accepts_every_faithful_mock_note(script):
    t = ai.transcribe_mock(script)
    assert ai.unsupported_numbers(ai.draft_note_mock(t), t) == []


def test_a_generated_note_with_a_changed_unit_falls_back(monkeypatch):
    t = ai.transcribe_mock("fever-en")
    bad = {"subjective": "Fever for 3 weeks.", "objective": "", "assessment": "", "plan": "Rest."}
    monkeypatch.setitem(ai.NOTE_ADAPTERS, "local", (lambda _t: dict(bad), "l", "1", False))
    monkeypatch.setenv("SAAS_NOTE_PROVIDER", "local")
    res = ai.draft_note(t, "test", synthetic=True)
    assert res["provider"] == "mock" and res["tried"] == ["local:AdapterError"]
    with pytest.raises(ai.AIUnavailable):
        ai.draft_note(t, "prod", synthetic=False)


@pytest.mark.parametrize("model", ["qwen2.5:3b", "qwen2.5vl:3b", "Qwen2.5-VL-3B-Instruct", "ministral-8b-2410", "sarvam-1"])
def test_non_commercial_models_are_refused(monkeypatch, model):
    from medbridge.config import get_settings

    monkeypatch.setenv("OLLAMA_MODEL", model)
    get_settings.cache_clear()
    try:
        with pytest.raises(ai.AdapterError, match="model_licence_not_allowed"):
            ai.local_model()
    finally:
        monkeypatch.delenv("OLLAMA_MODEL")
        get_settings.cache_clear()


def test_local_default_model_is_qwen3(monkeypatch):
    from medbridge.config import get_settings

    monkeypatch.delenv("OLLAMA_MODEL", raising=False)
    get_settings.cache_clear()
    assert ai.local_model() == "qwen3:4b" == ai.LOCAL_DEFAULT_MODEL
