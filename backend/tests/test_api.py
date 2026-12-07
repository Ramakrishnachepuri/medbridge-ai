from fastapi.testclient import TestClient

from medbridge.main import app

client = TestClient(app)


def test_health():
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json()["provider"] == "offline"


def test_upload_and_analyze(reports_dir):
    with open(reports_dir / "sita-2026-11-22.pdf", "rb") as f:
        r = client.post("/api/reports/analyze", files={"file": ("r.pdf", f, "application/pdf")}, data={"lang": "hi"})
    assert r.status_code == 200
    body = r.json()
    assert body["summary"] == {"low": 2, "normal": 5, "high": 2, "unknown": 0}
    assert body["machine_translated"] is True


def test_bad_upload_is_422():
    r = client.post("/api/reports/analyze", files={"file": ("x.txt", b"not a report", "text/plain")})
    assert r.status_code == 422
    assert "PDF, PNG or JPEG" in r.json()["detail"]


def test_ask_and_validation():
    assert client.post("/api/ask", json={"question": "What is ferritin?"}).json()["kind"] == "answer"
    assert client.post("/api/ask", json={"question": "x"}).status_code == 422
    assert client.post("/api/ask", json={"question": "What is ferritin?", "lang": "fr"}).status_code == 422


def test_medicines_endpoint_rejects_odd_names():
    assert client.post("/api/medicines", json={"names": ["metformin; drop table"]}).status_code == 422
    r = client.post("/api/medicines", json={"names": ["metformin", "levothyroxine"]})
    assert r.status_code == 200 and len(r.json()["interactions"]) == 1


def test_samples_and_path_traversal():
    assert any(s["name"].endswith(".png") for s in client.get("/api/samples").json())
    assert client.get("/api/samples/..%2Fi18n.json").status_code == 404
    assert client.get("/api/samples/arjun-2026-11-20.pdf").status_code == 200


def test_family_endpoints():
    assert client.get("/api/family/nobody/timeline").status_code == 404
    r = client.post("/api/doctor-questions", json={"member_id": "sita", "lang": "en"})
    assert r.status_code == 200 and len(r.json()["questions"]) >= 5
