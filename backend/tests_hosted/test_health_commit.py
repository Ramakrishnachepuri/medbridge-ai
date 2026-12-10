"""The health response names the deployed commit so a deploy can be verified (Render sets RENDER_GIT_COMMIT)."""

from .helpers import client

SHA = "0123456789abcdef0123456789abcdef01234567"


def test_health_commit_from_render(monkeypatch):
    monkeypatch.setenv("RENDER_GIT_COMMIT", SHA)
    d = client().get("/api/v1/health").json()
    assert d["commit"] == SHA[:12]
    assert d["version"].endswith("-v1")  # the version field is kept


def test_health_commit_unknown_without_render(monkeypatch):
    monkeypatch.delenv("RENDER_GIT_COMMIT", raising=False)
    assert client().get("/api/v1/health").json()["commit"] == "unknown"


def test_health_commit_ignores_a_value_that_is_not_a_sha(monkeypatch):
    monkeypatch.setenv("RENDER_GIT_COMMIT", "<script>alert(1)</script>")
    assert client().get("/api/v1/health").json()["commit"] == "unknown"
