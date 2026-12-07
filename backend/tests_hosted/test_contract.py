"""API contract v1: response shapes, health, validation, limits on input size."""

from .helpers import FakeProvider, ProviderPool, client

CHAT_KEYS = {"answer", "sections", "citations", "emergency", "emergency_message", "language", "mode", "provider", "notice"}


def test_health_shape_no_keys():
    r = client().get("/api/v1/health")
    assert r.status_code == 200
    d = r.json()
    assert {"status", "llm_provider", "llm_available", "rag_ready", "version"} <= set(d)
    assert d["status"] == "ok" and d["rag_ready"] is True
    assert d["llm_available"] is False and d["llm_provider"] == "none"
    assert "18+" in d["notice"] and "not medical advice" in d["notice"]
    assert d["passages"] == 376 and d["pages"] == 52


def test_health_with_provider():
    d = client(ProviderPool([FakeProvider()])).get("/api/v1/health").json()
    assert d["llm_available"] is True and d["llm_provider"] == "gemini"


def test_chat_shape_fallback():
    r = client().post("/api/v1/chat", json={"question": "What is cholesterol?", "language": "en"})
    assert r.status_code == 200
    d = r.json()
    assert set(d) == CHAT_KEYS
    assert set(d["sections"]) == {"general", "from_your_data"}
    assert d["mode"] == "fallback" and d["language"] == "en" and d["emergency"] is False
    assert d["sections"]["from_your_data"] is None
    assert d["citations"] and all(set(c) == {"title", "url"} and c["url"].startswith("https://medlineplus.gov/") for c in d["citations"])
    assert "[1]" in d["sections"]["general"]


def test_chat_shape_llm():
    d = client(ProviderPool([FakeProvider()])).post("/api/v1/chat", json={"question": "What is cholesterol?"}).json()
    assert set(d) == CHAT_KEYS and d["mode"] == "llm" and d["provider"] == "gemini:fake-model"
    assert d["citations"] and "[1]" in d["answer"]


def test_validation_errors_do_not_echo_input():
    r = client().post("/api/v1/chat", json={"question": "secret value 12345", "language": "fr"})
    assert r.status_code == 422
    assert "12345" not in r.text and r.json()["error"] == "invalid_request"


def test_history_max_6():
    h = [{"role": "user", "content": "hi"}] * 7
    assert client().post("/api/v1/chat", json={"question": "What is LDL?", "history": h}).status_code == 422


def test_question_too_long():
    r = client().post("/api/v1/chat", json={"question": "a" * 1001})
    assert r.status_code == 413 and r.json()["error"] == "too_long"


def test_empty_question_rejected():
    assert client().post("/api/v1/chat", json={"question": ""}).status_code == 422


def test_unknown_context_fields_ignored():
    body = {
        "question": "Is my LDL high?",
        "context": {
            "profile": {"age": 60, "sex": "female", "name": "Asha Rao", "email": "a@b.com"},
            "results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100", "patient_name": "Asha"}],
        },
    }
    d = client().post("/api/v1/chat", json=body).json()
    assert "Asha" not in d["answer"]
    assert d["sections"]["from_your_data"] and "162" in d["sections"]["from_your_data"] and "above" in d["sections"]["from_your_data"]
