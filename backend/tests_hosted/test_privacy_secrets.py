"""Identifier scrubbing, what reaches the LLM, key handling and a repository secret scan."""

import logging
import subprocess
from pathlib import Path

import pytest

from medbridge.hosted.privacy import clean_context, flag, scrub
from medbridge.hosted.providers import ProviderError
from medbridge.hosted.schemas import Context
from medbridge.hosted.settings import KEY_PATTERNS, redact

from .helpers import FakeProvider, ProviderPool, client

REPO = Path(__file__).resolve().parents[2]


def test_scrub_identifiers():
    s = scrub("My name is Ravi Kumar, email ravi@example.com, phone +91 98765 43210, Aadhaar 1234 5678 9012, MRN: 55A21")
    for leaked in ("Ravi", "ravi@example.com", "98765", "1234 5678 9012", "55A21"):
        assert leaked not in s, leaked
    assert "glucose 126 mg/dL range 70-100" == scrub("glucose 126 mg/dL range 70-100")


def test_context_keeps_only_allowed_fields():
    ctx = Context.model_validate(
        {
            "profile": {"age": 60, "sex": "female", "name": "Asha"},
            "results": [{"test": "HbA1c", "value": "6.8", "unit": "%", "range": "4.0-5.6", "date": "2026-11-01", "lab": "City Lab"}],
            "medicines": ["metformin", "<script>"],
        }
    )
    c = clean_context(ctx)
    dumped = c.model_dump_json()
    assert "Asha" not in dumped and "City Lab" not in dumped and "<script>" not in dumped
    assert c.medicines == ["metformin", "script"]


def test_names_never_reach_the_llm():
    groq = FakeProvider("groq", "g", private_ok=True)
    body = {
        "question": "My name is Sunita Sharma, phone 9876543210. What is LDL?",
        "context": {
            "profile": {"age": 61, "sex": "female", "name": "Sunita Sharma", "full_name": "Sunita Sharma"},
            "results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100"}],
        },
        "history": [{"role": "user", "content": "I am Sunita, email s@x.org"}],
    }
    client(ProviderPool([groq]), mb_report_values_no_llm=False, mb_private_no_llm=False).post("/api/v1/chat", json=body)  # LLM private lane opt-in
    sent = str(groq.calls)
    assert "Sunita" not in sent and "9876543210" not in sent and "s@x.org" not in sent
    assert "162" in sent and "LDL Cholesterol" in sent


def test_flag_uses_report_range_only():
    assert flag(162, "0-100") == "high" and flag(3.1, "3.5 - 5.0") == "low" and flag(90, "70-100") == "normal"
    assert flag(5, "< 5.7") == "normal" and flag(6, "<5.7") == "high" and flag(40, "> 40") == "normal"
    assert flag("n/a", "0-100") is None and flag(5, None) is None and flag(5, "see note") is None


def _fake_key():
    return "AIza" + "Q" * 35  # built at runtime so this file never contains a key-shaped literal


def test_redact_and_errors_hide_keys(caplog):
    key = _fake_key()
    assert key not in redact(f"bad key {key}")
    assert key not in str(ProviderError(f"failed with {key}"))
    caplog.set_level(logging.INFO)
    fake = FakeProvider(error=ProviderError(f"upstream said {key}", status=400))
    d = client(ProviderPool([fake])).post("/api/v1/chat", json={"question": "What is LDL?"})
    assert key not in d.text and key not in caplog.text


def test_health_never_exposes_keys():
    c = client(gemini_api_key=_fake_key())
    assert _fake_key() not in c.get("/api/v1/health").text


def test_question_text_not_logged(caplog):
    caplog.set_level(logging.INFO)
    client().post("/api/v1/chat", json={"question": "What is LDL zebra-marker-123?"})
    assert "zebra-marker-123" not in caplog.text and "mode=" in caplog.text


def test_env_example_has_placeholders_only():
    text = (REPO / "backend" / ".env.example").read_text()
    for line in text.splitlines():
        if line.startswith(("GEMINI_API_KEY", "GROQ_API_KEY")):
            assert line.split("=", 1)[1].strip() == "", line


def test_repository_secret_scan():
    """No tracked file may contain something shaped like a Google, Groq or OpenAI key."""
    files = subprocess.run(["git", "ls-files", "-co", "--exclude-standard"], cwd=REPO, capture_output=True, text=True, check=True).stdout.split()
    hits = []
    for f in files:
        p = REPO / f
        if not p.is_file() or p.stat().st_size > 2_000_000 or p.suffix in {".png", ".pdf", ".faiss", ".woff2", ".ico", ".jpg"}:
            continue
        try:
            text = p.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue
        for rx in KEY_PATTERNS:
            if rx.search(text):
                hits.append(f)
    assert hits == [], f"possible secrets in: {hits}"


def test_render_yaml_declares_keys_unsynced():
    text = (REPO / "render.yaml").read_text()
    for k in ("GEMINI_API_KEY", "GROQ_API_KEY"):
        block = text.split(f"key: {k}", 1)[1].split("- key:", 1)[0]
        assert "sync: false" in block and "value:" not in block


# ── v1.1.1 ────────────────────────────────────────────────────────────────


def test_default_report_request_with_names_reaches_no_llm_at_all():
    groq = FakeProvider("groq", "g", private_ok=True)
    body = {
        "question": "My name is Sunita Sharma, phone 9876543210. What is LDL?",
        "context": {"profile": {"age": 61, "sex": "female", "name": "Sunita Sharma"}, "results": [{"test": "LDL Cholesterol", "value": 162, "unit": "mg/dL", "range": "0-100"}]},
        "history": [{"role": "user", "content": "I am Sunita, email s@x.org"}],
    }
    d = client(ProviderPool([groq])).post("/api/v1/chat", json=body).json()
    assert groq.calls == [] and "162" in d["sections"]["from_your_data"] and "Sunita" not in d["answer"]


@pytest.mark.parametrize(
    ("lang", "q"),
    [
        ("en", "My name is Ravi Kumar, email ravi@example.org. I have diabetes, can I eat mango?"),
        ("te", "నా పేరు రవి, ఈమెయిల్ ravi@example.org. నాకు షుగర్ ఉంది, ఏమి తినాలి?"),
        ("hi", "मेरा नाम रवि है, ईमेल ravi@example.org. मुझे बीपी है, क्या करूँ?"),
    ],
)
def test_health_statement_without_numbers_is_private_scrubbed_and_never_gemini(lang, q):
    gem = FakeProvider("gemini", "m1")
    groq = FakeProvider("groq", "g", private_ok=True)
    c = client(ProviderPool([gem, groq]), cache_ttl_s=600, mb_private_no_llm=False)  # Groq private lane opt-in (scrub check)
    r1 = c.post("/api/v1/chat", json={"question": q, "language": lang})
    r2 = c.post("/api/v1/chat", json={"question": q, "language": lang})
    assert r1.status_code == r2.status_code == 200
    assert gem.calls == [] and groq.calls  # private lane: Groq only, never Gemini
    assert 'private;desc="1"' in r1.headers["server-timing"] and "cache_hit" not in r2.headers["server-timing"]
    sent = str(groq.calls)
    for pii in ("ravi@example.org", "Ravi Kumar", "రవి", "रवि"):
        assert pii not in sent, pii


def test_phone_number_with_a_personal_phrase_is_treated_as_values_and_reaches_no_llm():
    # a phone number counts as a "number with my ..." so the request takes the no-LLM path (safe side)
    groq = FakeProvider("groq", "g", private_ok=True)
    d = client(ProviderPool([groq])).post("/api/v1/chat", json={"question": "My phone is 9876543210. I have diabetes, can I eat mango?"}).json()
    assert groq.calls == [] and d["provider"] in ("medlineplus-retrieval", None) and "9876543210" not in d["answer"]
