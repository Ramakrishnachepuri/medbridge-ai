"""apismoke.py <base_url> <label> [--reuse]: API smoke for the LOCAL rehearsal (SAAS_ENV=test, dev mailbox).
Signs synthetic seed users in through the real API (email code via /api/v2/dev/mailbox, as tests_saas does),
reads one page per workspace, checks that features new in the RC answer 404 while their flags are off, and with
--reuse first proves that the session (access token AND refresh cookie) issued by the OTHER code version is still
accepted. Writes api-<label>.json. Never pointed at production (the dev mailbox does not exist there)."""
import json
import os
import sys
import time
from pathlib import Path

import httpx

base, label = sys.argv[1].rstrip("/"), sys.argv[2]
reuse = "--reuse" in sys.argv
H = Path(os.environ.get("REH_OUT", Path(__file__).parent / "out")); H.mkdir(parents=True, exist_ok=True); TOK = Path(os.environ.get("REH_WORK", "/tmp/mb-rehearsal")) / "tokens.json"
WHO = {"asha": "asha.patient@example.test", "meena": "meena.family@example.test", "kiran": "kiran.doctor@example.test",
       "clinicadmin": "clinic.admin@example.test", "padmin1": "platform.admin1@example.test"}
c = httpx.Client(base_url=base, timeout=30, trust_env=False, headers={"Origin": "http://127.0.0.1:4180"})
res = {"label": label, "base": base, "checks": []}
def ok(name, cond, detail=""):
    res["checks"].append({"check": name, "pass": bool(cond), "detail": str(detail)[:200]}); return cond
def refresh_cookie(r):
    for h in r.headers.get_list("set-cookie"):
        if h.startswith("mb_refresh="): return h.split(";", 1)[0].split("=", 1)[1]
def sign_in(who):
    e = WHO[who]
    r = c.post("/api/v2/auth/otp/start", json={"email": e})
    if r.status_code != 200: return None, r
    code = c.get("/api/v2/dev/mailbox", params={"email": e}).json().get("code")
    r = c.post("/api/v2/auth/otp/verify", json={"challenge_id": r.json()["challenge_id"], "code": code, "device_label": f"rehearsal {who}"})
    if r.status_code != 200: return None, r
    d = r.json(); return {"access": d["access_token"], "csrf": d["csrf_token"], "refresh": refresh_cookie(r)}, r
t0 = time.time()
r = c.get("/api/v2/health"); ok("health 200 + db ok", r.status_code == 200 and "ok" in r.text, r.text)
r = c.get("/api/v2/auth/options"); ok("auth/options 200", r.status_code == 200, r.text[:160])
if reuse and TOK.exists():
    old = json.loads(TOK.read_text())
    for who, t in old.items():
        r = c.get("/api/v2/me", headers={"Authorization": f"Bearer {t['access']}"})
        ok(f"{who}: access token from previous version accepted (/me)", r.status_code == 200, r.status_code)
        # negative control first: a foreign Origin is refused before the token is looked at (token not consumed)
        r = c.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={t['refresh']}", "X-MB-CSRF": t["csrf"], "Origin": "https://evil.example"})
        ok(f"{who}: refresh from a foreign Origin refused (403 origin_not_allowed)", r.status_code == 403 and "origin_not_allowed" in r.text, f"{r.status_code} {r.text[:100]}")
        r = c.post("/api/v2/auth/session", headers={"Cookie": f"mb_refresh={t['refresh']}"})
        ok(f"{who}: /auth/session bootstrap returns the same CSRF for the previous version's cookie", r.status_code == 200 and r.json().get("csrf_token") == t["csrf"], r.status_code)
        r = c.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={t['refresh']}", "X-MB-CSRF": t["csrf"]})
        ok(f"{who}: refresh cookie from previous version accepted (stays signed in)", r.status_code == 200, r.status_code if r.status_code == 200 else f"{r.status_code} {r.text[:120]}")
toks = {}
for who in WHO:
    t, r = sign_in(who)
    if not ok(f"{who}: email-code sign-in", t, r.status_code if r is not None else ""): continue
    # control: a refresh with the cookie this same version just issued (rotates it; the rotated one is kept for the next version)
    rr = c.post("/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={t['refresh']}", "X-MB-CSRF": t["csrf"]})
    if ok(f"{who}: refresh with this version's own cookie", rr.status_code == 200, rr.status_code if rr.status_code == 200 else f"{rr.status_code} {rr.text[:120]}"):
        d = rr.json(); t = {"access": d["access_token"], "csrf": d["csrf_token"], "refresh": refresh_cookie(rr) or t["refresh"]}
    toks[who] = t
    me = c.get("/api/v2/me", headers={"Authorization": f"Bearer {t['access']}"})
    ok(f"{who}: /me 200", me.status_code == 200, me.status_code)
    hd = {"Authorization": f"Bearer {t['access']}"}
    if who in ("asha", "meena"):
        r = c.get("/api/v2/patient/profiles", headers=hd); ok(f"{who}: patient/profiles 200", r.status_code == 200, r.status_code)
        try:
            pid = (r.json().get("profiles") or r.json().get("items") or [{}])[0].get("id")
        except (ValueError, KeyError, IndexError, AttributeError, TypeError):
            pid = None
        if pid:
            for p in ("home", "records", "appointments", "medicines"):
                x = c.get(f"/api/v2/patient/{pid}/{p}", headers=hd); ok(f"{who}: patient/{{pid}}/{p} 200", x.status_code == 200, x.status_code)
    if who == "kiran":
        r = c.get("/api/v2/doctor/patients", headers=hd); ok("kiran: doctor/patients answers (200 or 403 step-up/tenant)", r.status_code in (200, 403), r.status_code)
    if who in ("clinicadmin", "padmin1"):
        r = c.get("/api/v2/admin/overview", headers=hd); ok(f"{who}: admin/overview answers (200 or 403 MFA/tenant)", r.status_code in (200, 403), r.status_code)
# features new in the RC must be invisible while their flags are off (route 404); harmless on 4a35085 (also 404)
for path in ("/api/v2/threads", "/api/v2/credits/balance", "/api/v2/patient/which-doctor/options", "/api/v2/patient/voice/options", "/api/v2/messaging/doctors"):
    if "asha" in toks:
        r = c.get(path, headers={"Authorization": f"Bearer {toks['asha']['access']}"})
        ok(f"flag-off route {path} 404/405", r.status_code in (404, 405), r.status_code)
TOK.write_text(json.dumps(toks)); TOK.chmod(0o600)
res["seconds"] = round(time.time() - t0, 1)
res["passed"] = sum(x["pass"] for x in res["checks"]); res["failed"] = sum(not x["pass"] for x in res["checks"])
(H / f"api-{label}.json").write_text(json.dumps(res, indent=1))
print(label, "passed", res["passed"], "failed", res["failed"], "in", res["seconds"], "s")
for x in res["checks"]:
    if not x["pass"]: print("  FAIL", x["check"], x["detail"])
