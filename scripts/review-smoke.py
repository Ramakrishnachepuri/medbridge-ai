#!/usr/bin/env python3
"""Smoke test for any MedBridge review deployment (Render, docker compose, a VM, CI). Stdlib only.

  BASE=https://<web> API_BASE=https://<api> python3 scripts/review-smoke.py            read-only
  BASE=http://localhost:8080 REVIEW_BOOTSTRAP_TOKEN=... python3 scripts/review-smoke.py --enrol
  SMOKE_STATE=state.json python3 scripts/review-smoke.py --signin                     after a restore

Read-only (default): API health, noindex headers on the static pages, and that sign-in refuses a
wrong password and code with the generic message. Safe on the live review site at any time.
--enrol uses the one-time enrolment page, signs every invited account in with password + computed
TOTP code and reads /api/v2/me. It CONSUMES the one-time secrets: use it only on a throwaway stack
(CI). With SMOKE_STATE set it saves the issued passwords and secrets there (mode 600, CI only).
--signin reads SMOKE_STATE and signs every account in again (for example on a restored database,
which proves the encrypted TOTP secrets and password hashes survived the export).
Never prints a password, a secret or a token.
Encrypted connections only: BASE and API_BASE must be https:// unless the host is localhost,
127.0.0.1 or ::1 (local and CI stacks); anything else is refused (exit 2) before any request is sent.
Certificates are verified (Python's default TLS context).
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import html
import json
import os
import re
import struct
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = os.environ.get("BASE", "http://localhost:8080").rstrip("/")
API = os.environ.get("API_BASE", BASE).rstrip("/")
STATE = os.environ.get("SMOKE_STATE", "")
GENERIC = "That email, password or code is not right."
fails = 0


LOCAL_HOSTS = ("localhost", "127.0.0.1", "::1")


def require_tls(url: str) -> str:
    """Refuse plain-text http:// to anything that is not this machine (and every other scheme)."""
    p = urllib.parse.urlsplit(url)
    if p.scheme == "https" and p.hostname:
        return url
    if p.scheme == "http" and p.hostname in LOCAL_HOSTS:
        return url
    raise SystemExit(f"refusing: {p.scheme or '(no scheme)'}://{p.hostname or ''} is not https (only localhost may use http)")


def check(cond: bool, msg: str) -> None:
    global fails
    print(("PASS " if cond else "FAIL ") + msg)
    fails += 0 if cond else 1


def req(method: str, url: str, body: bytes | None = None, headers: dict | None = None, timeout: int = 90):
    r = urllib.request.Request(url, data=body, method=method, headers=headers or {})
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            return resp.status, {k.lower(): v for k, v in resp.headers.items()}, resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in e.headers.items()}, e.read().decode("utf-8", "replace")


def totp(secret_b32: str, step: int) -> str:
    key = base64.b32decode(secret_b32 + "=" * (-len(secret_b32) % 8))
    h = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    o = h[-1] & 0x0F
    return f"{(struct.unpack('>I', h[o : o + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}"


def login(email: str, password: str, code: str):
    body = json.dumps({"email": email, "password": password, "code": code, "device_label": "review-smoke"}).encode()
    return req("POST", f"{API}/api/v2/auth/review/login", body, {"Content-Type": "application/json"})


def fresh_step(after: int) -> int:
    """A TOTP step newer than `after` with at least 5 seconds left (waits up to about a minute)."""
    while True:
        now = time.time()
        step = int(now // 30)
        if step > after and 30 - now % 30 >= 5:
            return step
        time.sleep(1)


def sign_in_all(accounts: dict) -> None:
    for email, a in accounts.items():
        step = fresh_step(a.get("step", 0))
        s, _, b = login(email, a["password"], totp(a["secret"], step))
        tok = json.loads(b).get("access_token", "") if s == 200 else ""
        s2, _, _ = req("GET", f"{API}/api/v2/me", headers={"Authorization": f"Bearer {tok}"})
        check(s == 200 and s2 == 200, f"{email.split('@')[0]} signs in (password + code) and reads /me (got {s}/{s2})")
        a["step"] = step


def main() -> int:
    for u in (BASE, API):
        try:
            require_tls(u)
        except SystemExit as e:
            print(e, file=sys.stderr)
            return 2
    # 1. API health (the first call may take about a minute while a free instance spins up)
    s, h, b = req("GET", f"{API}/api/v2/health", timeout=150)
    check(s == 200 and '"env":"review"' in b.replace(" ", ""), f"API health 200, env review (got {s})")
    check("noindex" in h.get("x-robots-tag", ""), "API sends X-Robots-Tag noindex")
    # 2. static site serves the workspaces with noindex
    for page in () if os.environ.get("SKIP_STATIC") else ("/", "/doctor.html", "/patient.html", "/family.html", "/admin.html"):
        s, h, _ = req("GET", BASE + page)
        check(s == 200 and "noindex" in h.get("x-robots-tag", ""), f"{page} 200 + noindex")
    # 3. wrong password and code are refused with the generic message (no hint which factor)
    s, _, b = login("kiran.doctor@example.test", "wrong-password-0123456789", "000000")
    check(s == 429 or (s == 400 and GENERIC in b), f"wrong password + code refused generically (got {s})")
    s, _, _ = req("POST", f"{API}/api/v2/auth/otp/start", json.dumps({"email": "kiran.doctor@example.test"}).encode(), {"Content-Type": "application/json"})
    check(s == 404, f"email-code sign-in is off on review (got {s})")
    if "--enrol" in sys.argv:
        tok = os.environ["REVIEW_BOOTSTRAP_TOKEN"]
        s, _, page = req(
            "POST", f"{API}/api/v2/review/enrol", urllib.parse.urlencode({"token": tok, "reissue": ""}).encode(), {"Content-Type": "application/x-www-form-urlencoded"}
        )
        accounts = {}
        for card in page.split("<div class='card'>")[1:]:
            m = re.match(r"<b>[^<]+</b><br>([^<]+)<br>.*?Password[^<]*</span> <code>([^<]+)</code>.*?<code>([A-Z2-7]+)</code>", card, re.DOTALL)
            if m:
                accounts[html.unescape(m.group(1))] = {"password": html.unescape(m.group(2)), "secret": m.group(3)}
        check(s == 200 and len(accounts) == 5, f"enrolment page issued 5 accounts (got {len(accounts)})")
        sign_in_all(accounts)
        if STATE:
            fd = os.open(STATE, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                json.dump(accounts, f)
    if "--signin" in sys.argv:
        with open(STATE, encoding="utf-8") as f:
            accounts = json.load(f)
        check(len(accounts) == 5, f"state holds 5 accounts (got {len(accounts)})")
        sign_in_all(accounts)
    print(f"{'OK' if not fails else 'FAILED'}: {fails} failure(s)")
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
