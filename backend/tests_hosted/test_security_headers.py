"""Security headers on every API response (SEC-1) and no raw IPs or server banner from uvicorn (BUG-2)."""

import os
import pathlib
import shlex
import socket
import subprocess
import sys
import time

import httpx
import yaml

from .helpers import client

REPO = pathlib.Path(__file__).resolve().parents[2]
PAGES = "https://ramakrishnachepuri.github.io"
STRICT_CSP = "default-src 'none'; frame-ancestors 'none'"


def _assert_security_headers(r, no_store: bool):
    h = r.headers
    assert h.get("x-content-type-options") == "nosniff"
    assert h.get("referrer-policy") == "no-referrer"
    assert h.get("x-frame-options") == "DENY"
    assert h.get("content-security-policy") == STRICT_CSP
    if no_store:
        assert h.get("cache-control") == "no-store"


def test_health_has_security_headers():
    r = client().get("/api/v1/health")
    assert r.status_code == 200
    _assert_security_headers(r, no_store=False)


def test_chat_has_security_headers_and_no_store():
    c = client()
    r = c.post("/api/v1/chat", json={"question": "What is cholesterol?"}, headers={"Origin": PAGES})
    assert r.status_code == 200
    _assert_security_headers(r, no_store=True)
    assert r.headers.get("access-control-allow-origin") == PAGES  # CORS still applied on the real request


def test_error_responses_have_security_headers():
    c = client(rate_per_min=1)
    _assert_security_headers(c.post("/api/v1/chat", json={"question": ""}), no_store=True)  # 422
    _assert_security_headers(c.post("/api/v1/chat", json={"question": "x" * 1001}), no_store=True)  # 413
    ip = {"X-Forwarded-For": "203.0.113.9"}
    c.post("/api/v1/chat", json={"question": "What is LDL?"}, headers=ip)
    r = c.post("/api/v1/chat", json={"question": "What is LDL?"}, headers=ip)
    assert r.status_code == 429 and r.headers["Retry-After"]
    _assert_security_headers(r, no_store=True)
    nf = c.get("/nope")
    assert nf.status_code == 404
    _assert_security_headers(nf, no_store=False)


def test_cors_preflight_still_works_with_security_headers():
    c = client()
    r = c.options(
        "/api/v1/chat",
        headers={"Origin": PAGES, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type"},
    )
    assert r.status_code == 200
    assert r.headers.get("access-control-allow-origin") == PAGES
    assert "POST" in r.headers.get("access-control-allow-methods", "")
    assert "content-type" in r.headers.get("access-control-allow-headers", "").lower()
    assert r.headers.get("access-control-max-age") == "600"
    _assert_security_headers(r, no_store=True)
    bad = c.options("/api/v1/chat", headers={"Origin": "https://evil.example.com", "Access-Control-Request-Method": "POST"})
    assert bad.headers.get("access-control-allow-origin") is None


def test_docs_page_still_loads_without_strict_csp():
    r = client().get("/api/v1/docs")
    assert r.status_code == 200
    assert "content-security-policy" not in r.headers  # Swagger UI loads from a CDN
    assert r.headers.get("x-content-type-options") == "nosniff"


def _start_command() -> str:
    y = yaml.safe_load((REPO / "render.yaml").read_text())
    return y["services"][0]["startCommand"]


def test_render_start_command_disables_access_log_and_server_header():
    args = shlex.split(_start_command())
    assert "--no-access-log" in args
    assert "--no-server-header" in args


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _run_and_log(tmp_path, command: str):
    """Start `command` (a uvicorn command line) on a free local port, make one request with a forged
    X-Forwarded-For, stop it, and return (response, everything the server printed)."""
    port = _free_port()
    args = shlex.split(command.replace("$PORT", str(port)))
    assert args[0] == "uvicorn"
    args = [sys.executable, "-m", *args]
    i = args.index("--host")
    args[i + 1] = "127.0.0.1"
    log_path = tmp_path / "server.log"
    env = {**os.environ, "GEMINI_API_KEY": "", "GROQ_API_KEY": "", "WARMUP_ON_START": "false"}
    with log_path.open("wb") as logf:
        proc = subprocess.Popen(args, cwd=REPO, env=env, stdout=logf, stderr=subprocess.STDOUT)
        try:
            http = httpx.Client(trust_env=False)
            base = f"http://127.0.0.1:{port}"
            r = None
            for _ in range(120):
                try:
                    r = http.get(f"{base}/api/v1/health", headers={"X-Forwarded-For": "198.51.100.23"}, timeout=2)
                    break
                except httpx.HTTPError:
                    time.sleep(0.5)
            assert r is not None and r.status_code == 200
            time.sleep(0.5)
        finally:
            proc.terminate()
            proc.wait(10)
    out = log_path.read_text(errors="replace")
    assert "Uvicorn running" in out or "Application startup complete" in out  # the log was captured
    return r, out.replace(f"http://127.0.0.1:{port}", "")


def _assert_no_ip_logged(out: str):
    assert "198.51.100.23" not in out
    assert "127.0.0.1:" not in out  # no "<ip>:<port> - GET ..." line
    assert "GET /api/v1/health" not in out


def test_real_uvicorn_with_render_flags_logs_no_ip_and_sends_no_server_header(tmp_path):
    """Run the exact Render start command (only the port and the interpreter differ) and check what
    uvicorn writes: no access-log line with the client IP, and no `server: uvicorn` header."""
    r, out = _run_and_log(tmp_path, _start_command())
    assert "server" not in r.headers
    assert r.headers.get("x-content-type-options") == "nosniff"
    _assert_no_ip_logged(out)


def test_access_log_is_silenced_even_without_the_flag(tmp_path):
    """If the start command is changed in the Render dashboard (or the app is started by hand) without
    --no-access-log, the app still keeps uvicorn's access log, and so client IPs, out of the logs."""
    cmd = _start_command().replace(" --no-access-log", "")
    assert "--no-access-log" not in cmd
    _, out = _run_and_log(tmp_path, cmd)
    _assert_no_ip_logged(out)
