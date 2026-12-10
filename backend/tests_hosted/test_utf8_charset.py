"""fix-utf8-charset: every JSON answer says it is UTF-8, so clients that do not assume UTF-8 for
application/json (Windows PowerShell 5.1) decode em dashes, Telugu and Hindi correctly."""

import json

from .helpers import FakeProvider, ProviderPool, client

UTF8 = "application/json; charset=utf-8"


def _ct(r) -> str:
    return r.headers.get("content-type", "").replace(" ", "").lower()


def test_chat_answer_declares_utf8_and_bytes_are_utf8():
    c = client(ProviderPool([FakeProvider()]))
    for lang, q in [("en", "What is cholesterol?"), ("te", "కొలెస్ట్రాల్ అంటే ఏమిటి?"), ("hi", "कोलेस्ट्रॉल क्या है?")]:
        r = c.post("/api/v1/chat", json={"question": q, "language": lang})
        assert r.status_code == 200
        assert _ct(r) == UTF8.replace(" ", "")
        body = json.loads(r.content.decode("utf-8"))
        assert body["answer"]


def test_errors_and_health_declare_utf8():
    c = client()
    assert _ct(c.get("/api/v1/health")) == UTF8.replace(" ", "")
    r = c.post("/api/v1/chat", content=b"{not json", headers={"Content-Type": "application/json"})
    assert r.status_code == 422 and _ct(r) == UTF8.replace(" ", "")
    r = c.post("/api/v1/chat", json={"question": "x" * 5000, "language": "en"})
    assert r.status_code == 413 and _ct(r) == UTF8.replace(" ", "")


def test_non_ascii_text_round_trips_as_utf8_bytes():
    from medbridge.hosted.app import JSONResponse

    raw = JSONResponse(content={"t": "HbA1c — తెలుగు — हिन्दी"}).body
    assert "—".encode() in raw and "తెలుగు".encode() in raw and "हिन्दी".encode() in raw
