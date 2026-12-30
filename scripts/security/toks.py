"""toks.py: sign synthetic roles in to the LOCAL security stack (127.0.0.1:8890) and print/return bearer headers.
Authenticator secrets of the synthetic staff accounts are cached in /tmp/sec-mfa.json (local, synthetic, never
committed) so a second sign-in can answer the authenticator challenge. Never a remote host.
Usage: python toks.py role [role...]  -> writes /tmp/sec-tokens.json {role: access_token}
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "backend"))
from medbridge.saas import totp  # noqa: E402

BASE = "http://127.0.0.1:8890"
ORIGIN = "http://127.0.0.1:4180"
CACHE = Path("/tmp/sec-mfa.json")
T = {"platform": "00000000-0000-0000-0000-000000000001", "solo": "00000000-0000-0000-0000-0000000000d1",
     "clinic": "00000000-0000-0000-0000-0000000000c1", "org": "00000000-0000-0000-0000-0000000000e1"}
ROLES = {
    "patient": ("asha.patient@example.test", None, False),
    "patient2": ("ravi.patient@example.test", None, False),
    "family": ("meena.family@example.test", None, False),
    "doctor_solo": ("kiran.doctor@example.test", T["solo"], True),
    "doctor_clinic": ("farah.doctor@example.test", T["clinic"], True),
    "clinic_admin": ("clinic.admin@example.test", T["clinic"], True),
    "front_desk": ("front.desk@example.test", T["clinic"], True),
    "platform_admin": ("platform.admin1@example.test", T["platform"], True),
    "auditor": ("auditor@example.test", T["platform"], True),
    "stranger": ("stranger@example.test", None, False),
}


def sign_in(c: httpx.Client, role: str, label: str = "sec") -> dict | None:
    email, tenant, mfa = ROLES[role]
    r = c.post("/api/v2/auth/otp/start", json={"email": email}, headers={"Origin": ORIGIN})
    if r.status_code != 200:
        return None
    code = c.get("/api/v2/dev/mailbox", params={"email": email}).json().get("code")
    r = c.post("/api/v2/auth/otp/verify", json={"challenge_id": r.json()["challenge_id"], "code": code, "device_label": label}, headers={"Origin": ORIGIN})
    if r.status_code != 200:
        return None
    tok = r.json()
    if mfa:
        cache = json.loads(CACHE.read_text()) if CACHE.exists() else {}
        h = {"Authorization": f"Bearer {tok['access_token']}", "Origin": ORIGIN}
        if email not in cache:
            e = c.post("/api/v2/auth/mfa/enrol", headers=h)
            if e.status_code == 200:
                cache[email] = e.json()["secret"]
                CACHE.write_text(json.dumps(cache))
        if email in cache:
            step = totp.current_step()
            for s in (step, step + 1):
                v = c.post("/api/v2/auth/mfa/verify", json={"code": totp.code_at(cache[email], s)}, headers=h)
                if v.status_code == 200:
                    tok = v.json()
                    break
    tok["tenant"] = tenant
    return tok


def headers(tok: dict) -> dict:
    h = {"Authorization": f"Bearer {tok['access_token']}", "Origin": ORIGIN}
    if tok.get("tenant"):
        h["X-MB-Tenant"] = tok["tenant"]
    return h


if __name__ == "__main__":
    c = httpx.Client(base_url=BASE, timeout=20, trust_env=False)
    out = {}
    for role in sys.argv[1:]:
        t = sign_in(c, role)
        out[role] = {"access_token": t["access_token"], "tenant": t.get("tenant")} if t else None
        print(role, "ok" if t else "FAILED")
    Path("/tmp/sec-tokens.json").write_text(json.dumps(out))
