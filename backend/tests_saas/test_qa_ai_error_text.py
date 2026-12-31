"""UAT QA D2 regression: when an AI or transcriber adapter fails, the doctor gets a fixed plain message. The
adapter's own text (the provider chain it tried, internal codes such as whisper_self_disabled, exception
strings) never reaches the API answer."""

from __future__ import annotations

import pytest

from medbridge.saas import clinical_ai as ai
from medbridge.saas.clinical import AI_DOWN_MESSAGES

from .conftest import P, T
from .test_clinical import APPT_ASHA, encounter

LEAKS = ("groq", "openrouter", "mock", "whisper_self", "faster_whisper", "tried", "Traceback", "(")


@pytest.fixture
def farah(login):
    return login("farah", T["clinic"], mfa=True)


def _consented(farah) -> str:
    eid = encounter(farah, P["asha"], appt=APPT_ASHA)
    assert farah.post(f"/api/v2/encounters/{eid}/recording-consent", json={"language": "en", "patient_said_yes": True}).status_code == 201
    return eid


def _clean(r, code: str) -> None:
    assert r.status_code == 503, r.text
    j = r.json()
    assert j["error"] == code
    assert j["message"] == AI_DOWN_MESSAGES[code]
    for word in LEAKS:
        assert word not in j["message"], (word, j["message"])


def test_note_draft_provider_chain_is_not_shown(farah, monkeypatch):
    eid = _consented(farah)
    assert farah.post(f"/api/v2/encounters/{eid}/transcript", json={"script_id": "fever-en"}).status_code == 201

    def boom(*_a, **_k):
        raise ai.AIUnavailable("AI unavailable: no note provider could run here (groq: 401 invalid key, openrouter: timeout, mock: off).")

    monkeypatch.setattr(ai, "draft_note", boom)
    _clean(farah.post(f"/api/v2/encounters/{eid}/note-draft"), "ai_unavailable")


def test_transcript_and_rx_draft_simulation_off_is_plain(farah, monkeypatch):
    eid = _consented(farah)
    assert farah.post(f"/api/v2/encounters/{eid}/transcript", json={"script_id": "fever-en"}).status_code == 201

    def off(_env):
        raise ai.AIUnavailable("AI unavailable: the simulation provider is off in this environment and no real provider is set up.")

    monkeypatch.setattr(ai, "require_simulation", off)
    _clean(farah.post(f"/api/v2/encounters/{eid}/rx-draft"), "ai_unavailable")
    _clean(farah.post(f"/api/v2/encounters/{eid}/transcript", json={"script_id": "fever-en"}), "ai_unavailable")


def test_transcriber_internal_code_is_not_shown(farah, monkeypatch):
    eid = _consented(farah)
    monkeypatch.setattr(ai, "whisper_enabled", lambda: True)

    def disabled(*_a, **_k):
        raise ai.AdapterError("whisper_self_disabled")

    monkeypatch.setattr(ai, "transcribe_whisper_self", disabled)
    r = farah.c.post(
        f"/api/v2/encounters/{eid}/transcript-audio?language=en", content=b"RIFF0000WAVEfmt synthetic", headers={**farah.h(), "Content-Type": "application/octet-stream"}
    )
    _clean(r, "transcriber_unavailable")
