"""D5 authenticated, READ-ONLY post-production pass (used by post-production-checks.sh ONLY when
PROD_VERIFICATION_ACCOUNTS=on and VERIFY_CREDENTIALS names the owner's file from
`python -m medbridge.saas.verification create`). Standard library only; prints PASS/FAIL/INFO lines and never
a password, code, token or cookie.

For each of the six MedBridge Verification Clinic accounts: sign in (password + authenticator code) through
the web origin's /api/* rewrite, read its workspace with GETs only, check that a write is refused
(verification_read_only), and sign out. The platform workspace probe must be refused by the platform API (it
holds no platform role). Also checks that the public doctor directory never lists the verification doctor.

    python3 scripts/prod/verification_pass.py WEB ORIGIN CREDENTIALS_FILE [CA_FILE]
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import ssl
import struct
import sys
import time
import urllib.error
import urllib.request

TENANT = "0000000f-0000-4000-8000-0000000000c1"  # medbridge.saas.verification.TENANT
PATIENT = "0000002f-0000-4000-8000-000000000001"
DOCTOR = "0000004f-0000-4000-8000-0000000000c1"
PLATFORM = "00000000-0000-0000-0000-000000000001"
UA = "MedBridge-post-production-check/1.0 (verification pass)"
# account -> GET reads (path, X-MB-Tenant or None, expected status)
READS = {
    "patient": [("/api/v2/me", None, 200), ("/api/v2/patient/profiles", None, 200), (f"/api/v2/patient/{PATIENT}/home", None, 200)],
    "family": [("/api/v2/me", None, 200), ("/api/v2/family/people", None, 200)],
    "doctor": [("/api/v2/me", None, 200), ("/api/v2/doctor/dashboard", TENANT, 200)],
    "clinic_admin": [("/api/v2/me", None, 200), ("/api/v2/admin/overview", TENANT, 200)],
    "front_desk": [("/api/v2/me", None, 200), ("/api/v2/admin/appointments", TENANT, 200)],
    "platform_probe": [("/api/v2/me", None, 200), ("/api/v2/admin/tenants", PLATFORM, 403)],
}
WORKSPACE = {
    "patient": "patient",
    "family": "family",
    "doctor": "doctor",
    "clinic_admin": "clinic admin",
    "front_desk": "clinic admin (front desk)",
    "platform_probe": "platform admin",
}
fails = 0


def out(kind: str, msg: str) -> None:
    global fails
    if kind == "FAIL":
        fails += 1
    print(f"{kind} {msg}", flush=True)


def code_at(secret: str, step: int) -> str:
    key = base64.b32decode(secret + "=" * (-len(secret) % 8))
    d = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    o = d[-1] & 0x0F
    return f"{(struct.unpack('>I', d[o : o + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}"


def main() -> int:
    web, origin, cred_file = sys.argv[1], sys.argv[2], sys.argv[3]
    ctx = ssl.create_default_context(cafile=sys.argv[4] if len(sys.argv) > 4 and sys.argv[4] else None)

    def call(method: str, path: str, body: dict | None = None, token: str = "", tenant: str | None = None) -> tuple[int, dict, dict]:
        h = {"User-Agent": UA, "Origin": origin, "Content-Type": "application/json"}
        if token:
            h["Authorization"] = "Bearer " + token
        if tenant:
            h["X-MB-Tenant"] = tenant
        req = urllib.request.Request(web + path, data=json.dumps(body).encode() if body is not None else None, headers=h, method=method)
        try:
            with urllib.request.urlopen(req, context=ctx, timeout=90) as r:
                raw, st, hd = r.read(), r.status, dict(r.headers)
        except urllib.error.HTTPError as e:
            raw, st, hd = e.read(), e.code, dict(e.headers)
        try:
            data = json.loads(raw or b"{}")
        except ValueError:
            data = {}
        return st, (data if isinstance(data, dict) else {"items": data}), {k.lower(): v for k, v in hd.items()}

    with open(cred_file, encoding="utf-8") as f:
        creds = {c["account"]: c for c in json.load(f)["accounts"]}
    if set(creds) != set(READS):
        out("FAIL", f"verification credentials file lists {sorted(creds)}, want the six accounts")
        return 1
    st, d, _ = call("GET", "/api/v2/directory/doctors")
    out("PASS" if st == 200 and DOCTOR not in json.dumps(d) else "FAIL", f"public directory does not list the verification doctor ({st})")
    for key, reads in READS.items():
        c, ws = creds[key], WORKSPACE[key]
        token = ""
        for attempt in (1, 2):  # a code may be used once: a second run inside the same 30 s waits for the next one
            st, d, h = call(
                "POST",
                "/api/v2/auth/verification/login",
                {"email": c["email"], "password": c["password"], "code": code_at(c["totp_secret"], int(time.time() // 30)), "device_label": "post-production-check"},
            )
            if st == 200:
                token = d.get("access_token", "")
                break
            if attempt == 1:
                time.sleep(31 - time.time() % 30)
        if not token:
            out("FAIL", f"{ws}: verification sign-in answered {st} {d.get('error', '')}")
            continue
        cookie = h.get("set-cookie", "").lower()
        out("PASS" if "refresh_token" not in d and d.get("aal") == "aal2" else "FAIL", f"{ws}: signed in with password + authenticator (aal2), refresh token not in the body")
        out("PASS" if "httponly" in cookie and "secure" in cookie else "FAIL", f"{ws}: refresh cookie HttpOnly and Secure")
        for path, tenant, want in reads:
            st, d, _ = call("GET", path, token=token, tenant=tenant)
            ok = st == want and (key not in ("patient", "family") or path == "/api/v2/me" or PATIENT in json.dumps(d))
            out("PASS" if ok else "FAIL", f"{ws}: GET {path} answered {st} (want {want})")
        st, d, _ = call("POST", "/api/v2/auth/sessions/revoke-others", {}, token=token, tenant=TENANT)
        out("PASS" if st == 403 and d.get("error") == "verification_read_only" else "FAIL", f"{ws}: a write is refused as read-only ({st} {d.get('error', '')})")
        st, _, _ = call("POST", "/api/v2/auth/logout", {}, token=token)
        out("PASS" if st in (200, 204) else "FAIL", f"{ws}: signed out ({st})")
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
