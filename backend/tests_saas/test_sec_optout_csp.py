"""Security assessment SEC-06 (2026-12-30): the HTML one-tap opt-out page (GET and POST /api/v2/rx-email/optout)
carries its own Content-Security-Policy. The app-wide API policy (default-src 'none') has no form-action and blocks
the page's inline styles; the page policy allows inline styles only, lets the form post back to the same origin only,
forbids a base element and framing, and still allows no script. Every other response keeps the API policy.
Synthetic data only."""

from __future__ import annotations

from .m10_support import make_client

PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
API_CSP = "default-src 'none'; frame-ancestors 'none'"


def _directives(csp: str) -> dict[str, str]:
    return {d.strip().split(" ", 1)[0]: d.strip().partition(" ")[2] for d in csp.split(";") if d.strip()}


def test_optout_page_has_its_own_csp_on_every_answer(db_url, monkeypatch):
    c = make_client(monkeypatch)
    try:
        answers = [
            c.get("/api/v2/rx-email/optout?t=bad"),  # 404 expired page
            c.get("/api/v2/rx-email/optout?t=" + "A" * 43),  # well-formed token: the confirm form (no lookup on GET)
            c.post("/api/v2/rx-email/optout?t=" + "A" * 43),  # unknown token: 404 page
            c.post("/api/v2/rx-email/optout?t=bad"),
        ]
        assert [r.status_code for r in answers] == [404, 200, 404, 404]
        assert "<form method='post'" in answers[1].text
        for r in answers:
            assert r.headers["content-type"].startswith("text/html")
            assert r.headers["Content-Security-Policy"] == PAGE_CSP
            d = _directives(r.headers["Content-Security-Policy"])
            assert d["form-action"] == "'self'" and d["base-uri"] == "'none'" and d["frame-ancestors"] == "'none'"
            assert d["default-src"] == "'none'" and "script-src" not in d and "unsafe-eval" not in r.headers["Content-Security-Policy"]
            assert r.headers["X-Frame-Options"] == "DENY" and r.headers["X-Content-Type-Options"] == "nosniff"
            assert r.headers["Cache-Control"] == "no-store" and r.headers["Referrer-Policy"] == "no-referrer"
        # JSON API answers keep the strict API policy
        assert c.get("/api/v2/health").headers["Content-Security-Policy"] == API_CSP
    finally:
        c.__exit__(None, None, None)
