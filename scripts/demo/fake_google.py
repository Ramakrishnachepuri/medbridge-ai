"""Local stand-in for Google's token endpoint and signing keys, for the local end-to-end demo ONLY
(scripts/demo/local-demo-api.sh, SAAS_ENV=dev, synthetic @example.test people). Never deployed, never reached
from the internet, listens on 127.0.0.1 only.

The API's redirect flow (oidc.py) is unchanged: the browser goes to https://accounts.google.com/o/oauth2/v2/auth
(the demo spec stands in for that page with Playwright and sends the browser back with a one-time code), then the
API exchanges the code here (SAAS_GOOGLE_TOKEN_URL) and verifies the ID token against the keys here
(SAAS_GOOGLE_JWKS_URL, SAAS_GOOGLE_ISSUER), exactly as it does with Google. The demo's code carries the nonce
and the synthetic email the stand-in page was asked for (base64url JSON), so this server can sign a matching
ID token. Both overrides are refused by flags.py outside dev and test.

    python scripts/demo/fake_google.py --port 8797 --client-id demo-client.apps.example.test
"""

from __future__ import annotations

import argparse
import base64
import json
import time
import uuid
from html import escape
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlsplit

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa

ISSUER = "https://fake-google.example.test"
KID = "demo-k1"


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def unb64u(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, required=True)
    ap.add_argument("--client-id", required=True)
    a = ap.parse_args()
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    n = key.public_key().public_numbers()
    jwks = {"keys": [{"kty": "RSA", "kid": KID, "alg": "RS256", "use": "sig", "n": b64u(n.n.to_bytes(256, "big")), "e": b64u(n.e.to_bytes(3, "big"))}]}

    def mint(nonce: str, email: str, name: str) -> str:
        now = int(time.time())
        sub = "demo" + uuid.uuid5(uuid.NAMESPACE_URL, email).hex[:16]
        claims = {"iss": ISSUER, "aud": a.client_id, "azp": a.client_id, "sub": sub, "email": email, "email_verified": True, "name": name, "iat": now, "exp": now + 600, "nonce": nonce}
        head = {"alg": "RS256", "kid": KID, "typ": "JWT"}
        signing = f"{b64u(json.dumps(head).encode())}.{b64u(json.dumps(claims).encode())}"
        sig = key.sign(signing.encode(), padding.PKCS1v15(), hashes.SHA256())
        return f"{signing}.{b64u(sig)}"

    class H(BaseHTTPRequestHandler):
        def _send(self, code: int, body: dict) -> None:
            data = json.dumps(body).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def _html(self, code: int, body: str, location: str = "") -> None:
            data = body.encode()
            self.send_response(code)
            if location:
                self.send_header("Location", location)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            # no form-action: Chrome applies it to the 302 back to MedBridge (another origin) and stops there
            self.send_header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):  # noqa: N802
            # M14 (TRY-IT-LOCALLY.md, SAAS_GOOGLE_AUTH_URL=http://127.0.0.1:<port>/auth): a page where a person trying
            # MedBridge locally picks a synthetic Google account; it sends the browser back exactly as Google would.
            u = urlsplit(self.path)
            q = {k: v[0] for k, v in parse_qs(u.query).items()}
            if u.path in ("/auth", "/auth/choose"):
                back = q.get("redirect_uri", "")
                b = urlsplit(back)
                if q.get("client_id") != a.client_id or b.hostname not in ("127.0.0.1", "localhost") or not q.get("state") or not q.get("nonce"):
                    return self._html(400, "<p>Not a request from the local MedBridge demo.</p>")
                email = q.get("email", "").strip().lower()
                local = email[: -len("@example.test")] if email.endswith("@example.test") else ""
                if u.path == "/auth/choose" and local and "@" not in local and not any(ch.isspace() for ch in local):
                    code = b64u(json.dumps({"nonce": q["nonce"], "email": email, "name": q.get("name", "").strip()[:80] or email.split("@")[0]}).encode())
                    return self._html(302, "", f"{back}?{urlencode({'code': code, 'state': q['state'], 'scope': 'openid email profile'})}")
                hidden = "".join(f'<input type=hidden name="{k}" value="{escape(q.get(k, ""))}">' for k in ("client_id", "redirect_uri", "state", "nonce"))
                note = "<p style='color:#800020'>Please use an address that ends with @example.test.</p>" if u.path == "/auth/choose" else ""
                return self._html(
                    200,
                    "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Google stand-in (local demo)</title>"
                    "<style>body{font:16px system-ui;margin:24px;max-width:480px}label{display:block;margin:12px 0 4px}input{font:16px system-ui;padding:8px;width:100%}button{margin-top:16px;padding:10px 16px;font:16px system-ui}</style>"
                    "<h1>Google stand-in</h1><p>Local MedBridge demo only. Nothing goes to Google. Choose a made-up account.</p>" + note + f"<form action='/auth/choose' method=get>{hidden}"
                    "<label for=e>Email (made up, ends with @example.test)</label><input id=e name=email value='new.person@example.test' required>"
                    "<label for=n>Name</label><input id=n name=name value='New Person (synthetic)'><button type=submit>Continue</button></form>",
                )
            if self.path == "/certs":
                return self._send(200, jwks)
            if self.path == "/health":
                return self._send(200, {"ok": True})
            return self._send(404, {"error": "not_found"})

        def do_POST(self):  # noqa: N802
            if self.path != "/token":
                return self._send(404, {"error": "not_found"})
            form = parse_qs(self.rfile.read(int(self.headers.get("Content-Length", "0"))).decode())
            try:
                c = json.loads(unb64u(form["code"][0]))
                assert form["client_id"][0] == a.client_id and form["grant_type"][0] == "authorization_code" and form["code_verifier"][0]
            except Exception:  # noqa: BLE001
                return self._send(400, {"error": "invalid_grant"})
            return self._send(200, {"id_token": mint(c["nonce"], c["email"], c.get("name", "")), "access_token": "demo-not-used", "token_type": "Bearer", "expires_in": 600, "scope": "openid email profile"})

        def log_message(self, *args):  # quiet
            pass

    ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()


if __name__ == "__main__":
    main()
