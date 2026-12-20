"""Local stand-in for the PRODUCTION Render static site, for the local rehearsal only (synthetic data, 127.0.0.1).

It reads render.production.yaml and serves a built web folder over HTTPS (a throwaway certificate) with exactly
the Blueprint's response headers and routes: every `headers` entry whose path matches as Render
matches it (render_path_matches, render_header_path), the `/api/*` rewrite
(proxied to the local API instead of the onrender.com host), and the four page rewrites. A second HTTPS port
passes everything to the local API, standing in for the API's own onrender.com address. So
scripts/prod/post-production-checks.sh can be run end to end before anything exists on Render.

    python3 scripts/prod/local_render_site.py --dist DIR --web-port 8752 --api-port 8753 \
        --api http://127.0.0.1:8751 --cert CERT --key KEY [--no-headers]

--no-headers serves the same site WITHOUT the Blueprint headers (the negative test: the checks must fail).
Never for real data; binds 127.0.0.1 only.
"""

from __future__ import annotations

import argparse
import fnmatch
import http.server
import os
import ssl
import threading
import urllib.error
import urllib.request
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
HOP = {"connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "proxy-authorization", "proxy-authenticate", "host", "content-length"}
OPEN = urllib.request.build_opener(urllib.request.ProxyHandler({})).open


def blueprint() -> tuple[list[dict], list[dict]]:
    bp = yaml.safe_load((ROOT / "render.production.yaml").read_text(encoding="utf-8"))
    web = next(s for s in bp["services"] if s.get("runtime") == "static")
    return web.get("headers") or [], web.get("routes") or []


def proxy(handler: http.server.BaseHTTPRequestHandler, api: str) -> None:
    n = int(handler.headers.get("Content-Length") or 0)
    body = handler.rfile.read(n) if n else None
    req = urllib.request.Request(api + handler.path, data=body, method=handler.command)
    for k, v in handler.headers.items():
        if k.lower() not in HOP:
            req.add_header(k, v)
    req.add_header("True-Client-IP", handler.client_address[0])
    try:
        r = OPEN(req, timeout=60)
    except urllib.error.HTTPError as e:
        r = e
    data = r.read()
    handler.send_response(r.status)
    for k, v in r.headers.items():
        if k.lower() not in HOP:
            handler.send_header(k, v)
    handler.send_header("Content-Length", str(len(data)))
    http.server.BaseHTTPRequestHandler.end_headers(handler)
    handler.wfile.write(data)


def render_path_matches(pattern: str, path: str) -> bool:
    """A Blueprint header path as Render's static site applies it, modelled on what production answered
    (V1 run 1, 2026-12-20): `*` stays inside one path segment, except a trailing `/*` that covers everything
    below its folder; so `/*.html` matches /admin.html but not /records/index.html, and `/records/*` matches
    /records/ and /records/index.html (https://render.com/docs/static-site-headers says the same)."""
    if pattern.endswith("/*"):
        return path.startswith(pattern[:-1])
    p_parts, s_parts = pattern.split("/"), path.split("/")
    return len(p_parts) == len(s_parts) and all(fnmatch.fnmatchcase(s, p) for p, s in zip(p_parts, s_parts))


def render_header_path(request_path: str) -> str:
    """The path Render matches header rules against: the request path, with a folder request (`/records/`)
    taken as its index file (`/records/index.html`). That is why a rule for the exact path /records/ never
    applied on production, while the root `/` (taken as /index.html) is covered by `/*.html`."""
    path = request_path.split("?", 1)[0]
    return path + "index.html" if path.endswith("/") else path


def headers_for(request_path: str, headers: list[dict]) -> list[tuple[str, str]]:
    path = render_header_path(request_path)
    return [(h["name"], h["value"]) for h in headers if render_path_matches(h["path"], path)]


def make_web(dist: str, api: str, with_headers: bool):
    headers, routes = blueprint()
    rewrites = [(r["source"], r["destination"]) for r in routes if r.get("type") == "rewrite"]

    class Web(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw):
            super().__init__(*a, directory=dist, **kw)

        def log_message(self, *a):
            return

        def end_headers(self):
            if with_headers:
                # matched on the address the browser asked for (before any rewrite), as on Render
                for name, value in headers_for(getattr(self, "asked_path", self.path), headers):
                    self.send_header(name, value)
            super().end_headers()

        def _route(self) -> bool:
            self.asked_path = self.path
            path = self.path.split("?", 1)[0]
            for src, dst in rewrites:
                if fnmatch.fnmatch(path, src):
                    if src == "/api/*":
                        proxy(self, api)
                        return True
                    self.path = dst
                    return False
            return False

        def do_GET(self):
            if not self._route():
                super().do_GET()

        def do_HEAD(self):
            if not self._route():
                super().do_HEAD()

        def do_POST(self):
            if not self._route():
                self.send_error(405)

        do_PUT = do_DELETE = do_OPTIONS = do_POST

    return Web


def make_api(api: str):
    class Api(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a):
            return

        def handle_one(self):
            proxy(self, api)

        do_GET = do_POST = do_PUT = do_DELETE = do_OPTIONS = do_HEAD = handle_one

    return Api


def serve(handler, port: int, cert: str, key: str) -> http.server.ThreadingHTTPServer:
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", port), handler)
    ctx = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    ctx.load_cert_chain(cert, key)
    srv.socket = ctx.wrap_socket(srv.socket, server_side=True)
    return srv


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--dist", required=True)
    ap.add_argument("--web-port", type=int, required=True)
    ap.add_argument("--api-port", type=int, required=True)
    ap.add_argument("--api", required=True)
    ap.add_argument("--cert", required=True)
    ap.add_argument("--key", required=True)
    ap.add_argument("--no-headers", action="store_true")
    a = ap.parse_args()
    if not a.api.startswith("http://127.0.0.1:"):
        raise SystemExit("local only: --api must be http://127.0.0.1:<port>")
    web = serve(make_web(os.path.realpath(a.dist), a.api.rstrip("/"), not a.no_headers), a.web_port, a.cert, a.key)
    api = serve(make_api(a.api.rstrip("/")), a.api_port, a.cert, a.key)
    threading.Thread(target=api.serve_forever, daemon=True).start()
    web.serve_forever()


if __name__ == "__main__":
    main()
