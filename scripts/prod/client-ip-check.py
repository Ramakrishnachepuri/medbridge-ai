#!/usr/bin/env python3
"""Runbook V3 (PRODUCTION-CUTOVER.md): the client IP the API records, direct and through the /api/* rewrite.

Production finding 2026-12-21 (docs/security/client-ip.md): through the static-site rewrite the API counted
every browser under one Render outbound address. With SAAS_REWRITE_PROXIES set, a refused sign-in sent
direct and one sent through the rewrite must both be counted under the sender's own public IP.

  send:    python3 scripts/prod/client-ip-check.py send --web https://medbridge-web-aqjr.onrender.com \
               --api https://medbridge-saas-api.onrender.com --origin https://medbridge.rsprsai.com
           sends ONE refused password sign-in direct to the API and ONE through the web rewrite, for an
           address that has no account (nothing is created, no personal data), and prints the HTTP codes.
  expect:  python3 scripts/prod/client-ip-check.py expect <the sender's public IP>
           prints the bucket names the sender's tries must be counted under, and the read-only SQL the
           owner runs to list the pw_login_ip buckets of the last 30 minutes.

Standard library only. Prints no secret: a bucket is sha256(ip)[:24] (medbridge/saas/auth.py _limit).
"""

from __future__ import annotations

import argparse
import hashlib
import ipaddress
import json
import ssl
import sys
import urllib.error
import urllib.request

KIND = "pw_login_ip"
SQL = (
    "SELECT bucket, count(*) AS tries, max(created_at) AS last FROM mb_auth.attempts "
    f"WHERE bucket LIKE '{KIND}:%' AND created_at > now() - interval '30 minutes' GROUP BY bucket ORDER BY last DESC;"
)


def bucket(ip: str) -> str:
    a = ipaddress.ip_address(ip.strip())
    if a.version == 6 and a.ipv4_mapped is not None:
        a = a.ipv4_mapped
    return f"{KIND}:{hashlib.sha256(str(a).encode()).hexdigest()[:24]}"


def _post(url: str, origin: str) -> int:
    body = json.dumps(
        {
            "email": "v3-client-ip-check@example.invalid",
            "password": "not-the-password-v3",
            "device_label": "V3 check",
        }
    ).encode()
    req = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={"Content-Type": "application/json", "Origin": origin},
    )
    try:
        with urllib.request.urlopen(
            req, timeout=60, context=ssl.create_default_context()
        ) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    sub = ap.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("send")
    s.add_argument("--web", required=True)
    s.add_argument("--api", required=True)
    s.add_argument("--origin", required=True)
    e = sub.add_parser("expect")
    e.add_argument("ip")
    a = ap.parse_args(argv)
    if a.cmd == "send":
        path = "/api/v2/auth/password/login"
        direct = _post(a.api.rstrip("/") + path, a.origin)
        rewrite = _post(a.web.rstrip("/") + path, a.origin)
        print(
            f"direct {direct} rewrite {rewrite} (a refusal such as 400 or 401 is expected; 429 means wait 15 minutes)"
        )
        return 0 if direct < 500 and rewrite < 500 else 1
    print(
        f"expected bucket {bucket(a.ip)}: 2 tries (one direct, one through the rewrite)"
    )
    print(
        f"expected bucket {KIND}:rewrite: at least 1 try (every try through the rewrite also counts here)"
    )
    print("no other new bucket from this check; owner SQL (read only):")
    print(SQL)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
