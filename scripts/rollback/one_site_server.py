"""M10 rollback rehearsal (local, synthetic data only): ONE site, as production will be.

Serves the static build in the directory the symlink ROOT points to (switching the symlink is a "deploy":
the next request gets the other build, on the same origin, so the browser keeps its IndexedDB, as a real
redeploy on medbridge.rsprsai.com would) and proxies /api/* to the local API, the way the Render static
site rewrites /api/* to the API service on review. /patient/*, /family/*, /doctor/*, /admin/* go to their
page, as the review routes do. Usage:
    python3 scripts/rollback/one_site_server.py ROOT_SYMLINK PORT API_URL
Never for real data, never exposed beyond 127.0.0.1."""

from __future__ import annotations

import http.server
import os
import sys
import urllib.error
import urllib.request

ROOT, PORT, API = sys.argv[1], int(sys.argv[2]), sys.argv[3].rstrip("/")
PAGES = {"/patient/": "/patient.html", "/family/": "/family.html", "/doctor/": "/doctor.html", "/admin/": "/admin.html"}
OPEN = urllib.request.build_opener(urllib.request.ProxyHandler({})).open  # never through a proxy: 127.0.0.1 only
HOP = {"connection", "keep-alive", "transfer-encoding", "te", "trailer", "upgrade", "proxy-authorization", "proxy-authenticate", "host", "content-length"}


class H(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=os.path.realpath(ROOT), **kw)  # resolved per request: the current build

    def log_message(self, *a):  # quiet: no request log (no personal data is ever sent here anyway)
        return

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _proxy(self):
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n) if n else None
        req = urllib.request.Request(API + self.path, data=body, method=self.command)
        for k, v in self.headers.items():
            if k.lower() not in HOP:
                req.add_header(k, v)
        try:
            r = OPEN(req, timeout=60)
        except urllib.error.HTTPError as e:
            r = e
        data = r.read()
        self.send_response(r.status)
        for k, v in r.headers.items():
            if k.lower() not in HOP:
                self.send_header(k, v)
        self.send_header("Content-Length", str(len(data)))
        super().end_headers()
        self.wfile.write(data)

    def _route(self):
        if self.path.startswith("/api/"):
            return self._proxy()
        for pre, page in PAGES.items():
            if self.path.startswith(pre):
                self.path = page
        return None

    def do_GET(self):
        if self._route() is None:
            super().do_GET()

    def do_HEAD(self):
        if self._route() is None:
            super().do_HEAD()

    def do_POST(self):
        if self.path.startswith("/api/"):
            return self._proxy()
        self.send_error(405)

    do_PUT = do_DELETE = do_PATCH = do_POST


http.server.SimpleHTTPRequestHandler.extensions_map[".js"] = "text/javascript"
http.server.ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
