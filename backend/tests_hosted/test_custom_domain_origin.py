"""v1.1.0: the app moved to https://medbridge.rsprsai.com; the old GitHub Pages origin stays allowed."""

from medbridge import __version__
from medbridge.hosted.settings import DEFAULT_ORIGINS, HostedSettings

from .helpers import client

NEW = "https://medbridge.rsprsai.com"
OLD = "https://ramakrishnachepuri.github.io"


def _preflight(c, origin):
    return c.options("/api/v1/chat", headers={"Origin": origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"})


def test_default_origins_include_new_domain_and_keep_github_io():
    origins = [o.strip() for o in DEFAULT_ORIGINS.split(",")]
    assert NEW in origins and OLD in origins
    assert HostedSettings.model_fields["allowed_origins"].default == DEFAULT_ORIGINS


def test_cors_preflight_allows_new_domain_and_old_origin_rejects_lookalikes():
    c = client()
    for ok in (NEW, OLD):
        r = _preflight(c, ok)
        assert r.status_code == 200 and r.headers.get("access-control-allow-origin") == ok, ok
    for bad in ("https://medbridge.rsprsai.com.evil.com", "http://medbridge.rsprsai.com", "https://evil.rsprsai.com", "https://rsprsai.com"):
        r = _preflight(c, bad)
        assert r.headers.get("access-control-allow-origin") is None, bad


def test_health_reports_version_1_1_0():
    assert __version__ == "1.1.0"
    d = client().get("/api/v1/health").json()
    assert d["version"] == "1.1.0-v1"
