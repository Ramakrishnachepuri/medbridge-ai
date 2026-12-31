"""refprobe.py <base>: root cause of the refresh 403 seen in the earlier rehearsal run. Against an API started with
SAAS_ALLOWED_ORIGINS unset: sign in (no Origin header), then POST /auth/refresh with the cookie and the right CSRF
value (a) with Origin http://127.0.0.1:4180 (not the API's own origin), (b) the same cookie with no Origin, (c) the
rotated cookie with the API's own origin. Writes refprobe.json. LOCAL REHEARSAL ONLY (dev mailbox)."""
import json
import os
import sys
from pathlib import Path

import httpx

base = sys.argv[1].rstrip("/"); e = "ravi.patient@example.test"  # a seed user apismoke never signs in
c = httpx.Client(base_url=base, timeout=30, trust_env=False)
def cookie(r):
    for h in r.headers.get_list("set-cookie"):
        if h.startswith("mb_refresh="): return h.split(";", 1)[0].split("=", 1)[1]
if "--tokens" in sys.argv:  # reuse the newest session apismoke saved (no new sign-in: the sign-in rate limit is per IP)
    t = json.loads((Path(os.environ.get("REH_WORK", "/tmp/mb-rehearsal")) / "tokens.json").read_text())["asha"]; raw, csrf = t["refresh"], t["csrf"]
else:
    r = c.post("/api/v2/auth/otp/start", json={"email": e})
    if "challenge_id" not in r.text: print("otp/start", r.status_code, r.text[:160]); sys.exit(2)
    cid = r.json()["challenge_id"]
    code = c.get("/api/v2/dev/mailbox", params={"email": e}).json()["code"]
    r = c.post("/api/v2/auth/otp/verify", json={"challenge_id": cid, "code": code, "device_label": "refprobe"}); d = r.json()
    raw, csrf = cookie(r), d["csrf_token"]
out = {}
a = httpx.post(base + "/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={raw}", "X-MB-CSRF": csrf, "Origin": "http://127.0.0.1:4180"}, trust_env=False)
out["a_origin_4180_no_allowlist"] = [a.status_code, a.text[:90]]
b = httpx.post(base + "/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={raw}", "X-MB-CSRF": csrf}, trust_env=False)
out["b_same_cookie_no_origin"] = [b.status_code, "tokens issued" if b.status_code == 200 else b.text[:90]]
own = cookie(b); csrf2 = b.json().get("csrf_token") if b.status_code == 200 else None
if own:
    host = base.split("//", 1)[1]
    x = httpx.post(base + "/api/v2/auth/refresh", headers={"Cookie": f"mb_refresh={own}", "X-MB-CSRF": csrf2, "Origin": f"http://{host}"}, trust_env=False)
    out["c_api_own_origin_no_allowlist"] = [x.status_code, "tokens issued" if x.status_code == 200 else x.text[:90]]
(Path(os.environ.get("REH_OUT", Path(__file__).parent / "out")) / "refprobe.json").write_text(json.dumps(out, indent=1))
for k, v in out.items(): print(k, v[0], v[1])
