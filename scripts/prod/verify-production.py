#!/usr/bin/env python3
"""MedBridge pre-cutover production verification (D5 extension, owner approved 2026-12-19). Owner-run only.

Runs on the OWNER's computer against the production API on its onrender.com address, BEFORE the custom
domain switches, with the six MedBridge Verification Clinic accounts (backend/medbridge/saas/verification.py).
Python 3.10+ standard library only. It reads the 0600 secrets file that `verification create` wrote; no
password, authenticator key, code, token or cookie is ever printed. Output: PASS/FAIL lines and a count.

Modes (one per owner step, docs/handover/PRODUCTION-CUTOVER.md section V):
  run              writes ON (PROD_VERIFICATION_WRITES=on): the full patient-to-doctor workflow for all
                   five workspaces, double submits, persistence after re-read, PDF bytes and check code,
                   in-app only (no email), the negative scope checks. Saves the session tokens to --state
                   (0600) so the later modes can prove those sessions are dead.
  check-writes-off after PROD_VERIFICATION_WRITES=off: a fresh verification session can read but every write
                   answers 403 verification_read_only.
  check-disabled   after `verification disable`: every session saved by `run` answers 401, sign-in refused.
  check-removed    after `verification remove`: compares two `verification status` outputs (before the run
                   and after removal): zero verification rows in every table, no residue, real rows unchanged.

  python3 scripts/prod/verify-production.py run --api https://medbridge-saas-api.onrender.com \
      --creds ~/medbridge-verification.json --state ~/medbridge-verification-state.json

The same script runs against a local review-mode or production-like stack (--api http://127.0.0.1:PORT).
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import json
import os
import struct
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid

ORIGIN = "https://medbridge.rsprsai.com"
TENANT = "0000000f-0000-4000-8000-0000000000c1"
CLINIC = "0000001f-0000-4000-8000-0000000000c1"
DOCTOR = "0000004f-0000-4000-8000-0000000000c1"
PATIENT = "0000002f-0000-4000-8000-000000000001"
PLATFORM = "00000000-0000-0000-0000-000000000001"
ACCOUNTS = ("patient", "family", "doctor", "clinic_admin", "front_desk", "platform_probe")

RESULTS = {"pass": 0, "fail": 0}


def check(name: str, ok: bool) -> bool:
    RESULTS["pass" if ok else "fail"] += 1
    print(f"{'PASS' if ok else 'FAIL'} {name}", flush=True)
    return ok


# ---------------------------------------------------------------- TOTP (RFC 6238, as backend totp.py)
def code_at(secret_b32: str, step: int) -> str:
    key = base64.b32decode(secret_b32 + "=" * (-len(secret_b32) % 8))
    d = hmac.new(key, struct.pack(">Q", step), hashlib.sha1).digest()
    off = d[-1] & 0x0F
    return f"{(struct.unpack('>I', d[off : off + 4])[0] & 0x7FFFFFFF) % 1_000_000:06d}"


# ---------------------------------------------------------------- HTTP
class Api:
    def __init__(self, base: str, origin: str):
        self.base, self.origin = base.rstrip("/"), origin

    def call(self, method: str, path: str, body=None, token: str | None = None, tenant: str | None = None, headers: dict | None = None):
        h = {"Origin": self.origin, "Accept": "application/json"}
        data = None
        if body is not None:
            data = json.dumps(body).encode()
            h["Content-Type"] = "application/json"
        if token:
            h["Authorization"] = "Bearer " + token
        if tenant:
            h["X-MB-Tenant"] = tenant
        h.update(headers or {})
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=h)
        for attempt in range(2):  # one retry ONLY for a sleeping free host (connection refused / 502-504 page)
            try:
                with urllib.request.urlopen(req, timeout=90) as r:
                    return Resp(r.status, r.read(), dict(r.headers))
            except urllib.error.HTTPError as e:
                resp = Resp(e.code, e.read(), dict(e.headers))
                if e.code in (502, 503, 504) and attempt == 0 and method == "GET":
                    time.sleep(20)
                    continue
                return resp
            except (urllib.error.URLError, TimeoutError):
                if attempt == 0 and method == "GET":
                    time.sleep(20)
                    continue
                return Resp(0, b"", {})
        return Resp(0, b"", {})


class Resp:
    def __init__(self, status: int, raw: bytes, headers: dict):
        self.status, self.raw, self.headers = status, raw, {k.lower(): v for k, v in headers.items()}

    def json(self):
        try:
            return json.loads(self.raw or b"null")
        except ValueError:
            return None

    def err(self) -> str:
        j = self.json()
        return (j or {}).get("error", "") if isinstance(j, dict) else ""


class Who:
    def __init__(self, api: Api, cred: dict):
        self.api, self.cred, self.token, self.last_step = api, cred, None, 0

    def code(self) -> str:
        step = max(int(time.time() // 30), self.last_step + 1)
        self.last_step = step
        return code_at(self.cred["totp_secret"], step)

    def login(self, expect_ok: bool = True) -> Resp:
        r = self._login()
        if r.status == 400 and expect_ok:
            # an authenticator code works once: if this account used the current one a moment ago (the run's
            # step-up), wait for the next 30 s step and use a fresh code. Not a retry of a failed check.
            time.sleep(31)
            self.last_step = int(time.time() // 30)
            r = self._login()
        return r

    def _login(self) -> Resp:
        r = self.api.call(
            "POST", "/api/v2/auth/verification/login", {"email": self.cred["email"], "password": self.cred["password"], "code": self.code(), "device_label": "pre-cutover-check"}
        )
        if r.status == 200:
            self.token = (r.json() or {}).get("access_token")
        return r

    def get(self, path, tenant=None):
        return self.api.call("GET", path, token=self.token, tenant=tenant)

    def post(self, path, body=None, tenant=None, headers=None):
        return self.api.call("POST", path, body if body is not None else {}, token=self.token, tenant=tenant, headers=headers)

    def put(self, path, body, tenant=None):
        return self.api.call("PUT", path, body, token=self.token, tenant=tenant)

    def delete(self, path, tenant=None):
        return self.api.call("DELETE", path, token=self.token, tenant=tenant)

    def step_up(self) -> Resp:
        """The authenticator check the doctor's sign dialog asks for (fresh two-step check)."""
        r = self.post("/api/v2/auth/mfa/verify", {"code": self.code()})
        if r.status == 200 and (r.json() or {}).get("access_token"):
            self.token = r.json()["access_token"]
        return r


def together(fn, n: int = 3) -> list:
    """The same request n times at once (a double or triple press while the first is in flight)."""
    out: list = [None] * n

    def go(i):
        out[i] = fn()

    ts = [threading.Thread(target=go, args=(i,)) for i in range(n)]
    for t in ts:
        t.start()
    for t in ts:
        t.join()
    return out


def load_creds(path: str) -> dict:
    st = os.stat(path)
    if st.st_mode & 0o077:
        print("FAIL the credentials file must be private (chmod 600)")
        sys.exit(2)
    with open(path) as f:
        data = json.load(f)
    by = {a["account"]: a for a in data.get("accounts", [])}
    if set(by) != set(ACCOUNTS):
        print("FAIL the credentials file does not hold the six verification accounts")
        sys.exit(2)
    return by


def save_state(path: str, state: dict) -> None:
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        json.dump(state, f)


def items(r: Resp) -> list:
    j = r.json()
    if isinstance(j, list):
        return j
    return (j or {}).get("items", []) if isinstance(j, dict) else []


# ---------------------------------------------------------------- run (writes on)
def mode_run(api: Api, creds: dict, state_path: str, real_tenant: str | None) -> None:
    w = {k: Who(api, creds[k]) for k in ACCOUNTS}
    check("api health 200", api.call("GET", "/api/v2/health").status == 200)
    for k, x in w.items():
        r = x.login()
        check(f"sign in {k} (password + authenticator)" + (" [rate limited: wait 15 minutes, then run again]" if r.status == 429 else ""), r.status == 200 and bool(x.token))
    if not all(x.token for x in w.values()):
        return
    save_state(state_path, {"tokens": {k: x.token for k, x in w.items()}})
    pat, fam, doc, adm, fd, probe = (w[k] for k in ACCOUNTS)

    # ---- clinic admin: weekly hours with a fee, then open times for booking
    tag = uuid.uuid4().hex[:6]
    wd = (time.gmtime(time.time() + 2 * 86400).tm_wday) + 1  # ISO weekday two days ahead
    sch = adm.post(
        "/api/v2/admin/schedules",
        {"doctor_id": DOCTOR, "clinic_id": CLINIC, "weekday": wd, "start_local": "10:00", "end_local": "11:00", "slot_minutes": 30, "modes": ["video"], "fee_paise": 10000},
        tenant=TENANT,
    )
    check("clinic admin: weekly session created (201)", sch.status == 201)
    sid = (sch.json() or {}).get("id")
    # the clinic workspace saves weekly hours and opens their times in one step (UAT fix, migration 0048)
    gen = adm.post(f"/api/v2/admin/schedules/{sid}/open-times", {"weeks": 1}, tenant=TENANT)
    check("clinic admin: open times for booking (200)", gen.status == 200 and int((gen.json() or {}).get("open") or 0) >= 1)
    gen2 = adm.post("/api/v2/admin/schedules/generate", {"weeks": 1, "schedule_id": sid}, tenant=TENANT)
    check("clinic admin: Open times again adds no second copy of a time", gen2.status == 200 and int((gen2.json() or {}).get("created") or 0) == 0)
    extra = adm.post(
        "/api/v2/admin/schedules",
        {"doctor_id": DOCTOR, "clinic_id": CLINIC, "weekday": wd, "start_local": "15:00", "end_local": "16:00", "slot_minutes": 30, "modes": ["video"], "fee_paise": 10000},
        tenant=TENANT,
    )
    xid = (extra.json() or {}).get("id")
    adm.post(f"/api/v2/admin/schedules/{xid}/open-times", {"weeks": 1}, tenant=TENANT)
    rm = adm.post(f"/api/v2/admin/schedules/{xid}/remove", tenant=TENANT)
    check("clinic admin: a weekly session is removed with its open times", extra.status == 201 and rm.status == 200 and int((rm.json() or {}).get("removed") or 0) >= 1)
    check(
        "clinic admin: schedules list shows the session", any(s.get("id") == sid for s in ((adm.get("/api/v2/admin/schedules", tenant=TENANT).json() or {}).get("schedules") or []))
    )
    check("clinic admin: Verification Clinic overview 200", adm.get("/api/v2/admin/overview", tenant=TENANT).status == 200)

    # ---- patient: verification doctor's slots (only for this session), fee shown, book once despite 3 presses
    pub = api.call("GET", f"/api/v2/directory/doctors/{DOCTOR}/slots")
    check("public: the verification doctor is not open for booking to anyone else (404)", pub.status == 404)
    check("public: directory does not list the verification doctor", DOCTOR not in api.call("GET", "/api/v2/directory/doctors").raw.decode(errors="ignore"))
    sl = pat.get(f"/api/v2/directory/doctors/{DOCTOR}/slots")
    slots = [s for s in items(sl) if s.get("status", "open") == "open"]
    check("patient: verification doctor's open times listed", sl.status == 200 and len(slots) >= 1)
    if not slots:
        return
    slot = slots[0]
    check("patient: fee shown before booking", any(slot.get(k) not in (None, "") for k in ("fee_paise", "fee")))
    key = "verify-" + uuid.uuid4().hex[:20]
    books = together(
        lambda: pat.post(
            f"/api/v2/patient/{PATIENT}/appointments",
            {"slot_id": slot["id"], "consent": True, "language": "en", "reason": "verification check", "share_reports": False, "share_medicines": False},
            headers={"Idempotency-Key": key},
        )
    )
    ok_books = [b for b in books if b.status in (200, 201)]
    ids = {(b.json() or {}).get("id") for b in ok_books}
    check("patient: booking confirmed", len(ok_books) >= 1 and all((b.json() or {}).get("status") == "confirmed" for b in ok_books))
    check("patient: three presses made exactly one booking", len(ids) == 1)
    aid = next(iter(ids)) if ids else None
    mine = [a for a in items(pat.get(f"/api/v2/patient/{PATIENT}/appointments")) if a.get("id") == aid]
    check("patient: booking persists after re-read (exactly one)", len(mine) == 1)
    again = pat.get(f"/api/v2/directory/doctors/{DOCTOR}/slots")
    check("patient: the booked time is no longer offered", all(s.get("id") != slot["id"] for s in items(again) if s.get("status", "open") == "open"))
    other = pat.post(f"/api/v2/patient/{PATIENT}/appointments", {"slot_id": slot["id"], "consent": True}, headers={"Idempotency-Key": "verify-" + uuid.uuid4().hex[:20]})
    check("patient: a second booking of the same time is refused", other.status in (403, 404, 409, 422))
    fdl = [a for a in items(fd.get("/api/v2/admin/appointments", tenant=TENANT)) if a.get("id") == aid]
    check("front desk: the booking shows in the clinic's appointments", len(fdl) == 1)

    # ---- doctor: consultation
    dash = doc.get("/api/v2/doctor/dashboard", tenant=TENANT)
    check("doctor: dashboard 200", dash.status == 200)
    check("doctor: the booked patient is in the doctor's list", any(i.get("patient_id") == PATIENT for i in items(doc.get("/api/v2/doctor/patients", tenant=TENANT))))
    enc = doc.post("/api/v2/encounters", {"patient_id": PATIENT, "mode": "video", "appointment_id": aid}, tenant=TENANT)
    check("doctor: consultation opened (201)", enc.status == 201)
    eid = (enc.json() or {}).get("id")
    if not eid:
        return
    body = {"subjective": f"Verification check {tag}", "objective": "Synthetic", "assessment": "Synthetic", "plan": "Synthetic"}
    drafts = together(lambda: doc.post(f"/api/v2/encounters/{eid}/notes", body, tenant=TENANT, headers={"Idempotency-Key": "verify-note-" + tag}))
    nids = {(d.json() or {}).get("id") for d in drafts if d.status in (200, 201)}
    check("doctor: SOAP draft saved", len(nids) >= 1)
    check("doctor: three Save draft presses made exactly one draft", len(nids) == 1)
    nid = next(iter(nids)) if nids else None
    upd = doc.put(f"/api/v2/notes/{nid}", {**body, "plan": f"Rest and fluids {tag}"}, tenant=TENANT)
    check("doctor: SOAP draft updated", upd.status == 200 and (upd.json() or {}).get("status") == "draft")
    rec = doc.get(f"/api/v2/doctor/patients/{PATIENT}/record", tenant=TENANT)
    notes = [n for n in (rec.json() or {}).get("notes", []) if n.get("id") == nid]
    check("doctor: SOAP draft persists after reopening (re-read)", len(notes) == 1 and f"Rest and fluids {tag}" in json.dumps(notes[0]))
    fu = {"note_id": nid, "kind": "follow_up", "title": f"Follow-up in 7 days {tag}"}
    together(lambda: doc.post(f"/api/v2/encounters/{eid}/care-plan", fu, tenant=TENANT, headers={"Idempotency-Key": "verify-fu-" + tag}))
    # a second, different follow-up is removed again before signing (UAT fix: DELETE /api/v2/care-plan/{id})
    xfu = doc.post(f"/api/v2/encounters/{eid}/care-plan", {**fu, "title": f"Extra check {tag}"}, tenant=TENANT, headers={"Idempotency-Key": "verify-fu2-" + tag})
    xdel = doc.delete(f"/api/v2/care-plan/{(xfu.json() or {}).get('id')}", tenant=TENANT)
    check("doctor: a follow-up is removed before signing", xfu.status == 201 and xdel.status in (200, 204))
    cp = [c for c in (doc.get(f"/api/v2/patients/{PATIENT}/clinical", tenant=TENANT).json() or {}).get("care_plan", []) if tag in (c.get("title") or "")]
    check("doctor: three Add to care plan presses made exactly one follow-up", len(cp) == 1)
    check("doctor: authenticator check before signing", doc.step_up().status == 200)
    sg = doc.post(f"/api/v2/notes/{nid}/approve", tenant=TENANT)
    check("doctor: SOAP note signed", sg.status == 200 and (sg.json() or {}).get("status") == "signed")
    sg2 = doc.post(f"/api/v2/notes/{nid}/approve", tenant=TENANT)
    check(
        "doctor: signing again changes nothing (no second signature)",
        sg2.status in (200, 409) and (sg2.status == 409 or (sg2.json() or {}).get("signature_ref") == (sg.json() or {}).get("signature_ref")),
    )
    locked = doc.put(f"/api/v2/notes/{nid}", {"plan": "changed"}, tenant=TENANT)
    check("doctor: signed note is locked", locked.status == 409)
    am = doc.post(f"/api/v2/notes/{nid}/amend", {**body, "plan": f"Amended {tag}"}, tenant=TENANT)
    v2 = (am.json() or {}).get("id")
    check("doctor: amendment started as version 2", am.status in (200, 201) and (am.json() or {}).get("version") == 2)
    sa = doc.post(f"/api/v2/notes/{v2}/approve", tenant=TENANT)
    check("doctor: amendment signed", sa.status == 200 and (sa.json() or {}).get("status") == "signed")

    # ---- prescription
    cat = items(doc.get("/api/v2/medicine-catalog", tenant=TENANT))
    med = next((m["id"] for m in cat if m.get("generic_name") == "paracetamol"), None)
    check("doctor: medicine list has paracetamol", bool(med))
    rxs = together(
        lambda: doc.post("/api/v2/prescriptions", {"encounter_id": eid, "diagnosis": f"Synthetic check {tag}"}, tenant=TENANT, headers={"Idempotency-Key": "verify-rx-" + tag})
    )
    rids = {(r.json() or {}).get("id") for r in rxs if r.status in (200, 201)}
    check("doctor: prescription created", len(rids) >= 1)
    check("doctor: three Create presses made exactly one prescription", len(rids) == 1)
    rid = sorted(x for x in rids if x)[0] if rids else None
    its = together(
        lambda: doc.post(
            f"/api/v2/prescriptions/{rid}/items",
            {"medicine_id": med, "dose": "1 tablet", "frequency": "Once a day", "days": 3},
            tenant=TENANT,
            headers={"Idempotency-Key": "verify-item-" + tag},
        )
    )
    check("doctor: medicine added", any(i.status == 201 for i in its))
    ap = doc.post(f"/api/v2/prescriptions/{rid}/approve", {"acknowledge_checks": True}, tenant=TENANT)
    rxj = ap.json() or {}
    check("doctor: prescription signed", ap.status == 200 and rxj.get("status") == "signed")
    check("doctor: three Add medicine presses made exactly one item", len(rxj.get("items", [])) == 1)
    pdf = doc.get(f"/api/v2/prescriptions/{rid}/pdf", tenant=TENANT)
    sha = hashlib.sha256(pdf.raw).hexdigest()
    check("doctor: prescription PDF is a PDF", pdf.status == 200 and pdf.raw[:5] == b"%PDF-" and len(pdf.raw) > 500)
    check("doctor: PDF bytes match the server's SHA-256", pdf.headers.get("x-mb-sha256") == sha)
    iss = doc.post(f"/api/v2/prescriptions/{rid}/issue", {"pdf_sha256": sha, "pdf_bytes": len(pdf.raw)}, tenant=TENANT)
    check("doctor: prescription issued with that PDF", iss.status == 200 and (iss.json() or {}).get("status") == "issued")
    vd = doc.get(f"/api/v2/prescriptions/{rid}/verification", tenant=TENANT).json() or {}
    vp = pat.get(f"/api/v2/prescriptions/{rid}/verification").json() or {}
    check("check code: doctor and patient codes match", bool(vd.get("verify_code")) and vd.get("verify_code") == vp.get("verify_code"))
    check("check code: matches the signature", bool(vd.get("hash_prefix")) and (rxj.get("signature_ref") or "").startswith(vd.get("hash_prefix", "?")))
    if vd.get("public_verify"):
        pv = api.call("GET", f"/api/v2/verify/rx/{vd.get('verify_code')}").json() or {}
        check("check code: public check says valid", pv.get("result") == "valid")
    ns = doc.get(f"/api/v2/prescriptions/{rid}/notify-status", tenant=TENANT).json() or {}
    check("no email: no email notification was made (in-app only)", ns.get("email") in (None, "email_off", "off", "not_sent", "skipped"))
    # ---- Finish visit (twice: the second press changes nothing)
    fin = together(lambda: doc.post(f"/api/v2/encounters/{eid}/close", tenant=TENANT), 2)
    check("doctor: Finish visit", any(f.status == 200 for f in fin) and all(f.status in (200, 409) for f in fin))

    # ---- patient and family
    clin = pat.get(f"/api/v2/patients/{PATIENT}/clinical").json() or {}
    check("patient: sees the prescription (exactly one)", [r.get("id") for r in clin.get("prescriptions", [])].count(rid) == 1)
    check("patient: sees the signed amended note", any(n.get("id") == v2 for n in clin.get("notes", [])))
    check("patient: sees exactly one follow-up", len([c for c in clin.get("care_plan", []) if tag in (c.get("title") or "")]) == 1)
    check("patient: home 200", pat.get(f"/api/v2/patient/{PATIENT}/home").status == 200)
    check("family: reads the shared record (home 200)", fam.get(f"/api/v2/patient/{PATIENT}/home").status == 200)
    fc = fam.get(f"/api/v2/patients/{PATIENT}/clinical")
    fcj = fc.json() or {}
    check("family: sees the follow-up (summary scope)", fc.status == 200 and len([c for c in fcj.get("care_plan", []) if tag in (c.get("title") or "")]) == 1)
    check("family: does not see the prescription (no prescriptions scope)", rid not in json.dumps(fcj.get("prescriptions", [])))
    fw = fam.post(f"/api/v2/patient/{PATIENT}/appointments", {"slot_id": slot["id"], "consent": True}, headers={"Idempotency-Key": "verify-" + uuid.uuid4().hex[:20]})
    check("family: cannot book for the patient without that permission", fw.status in (403, 404, 409))

    # ---- platform probe and negative scope checks
    check("platform: platform API refuses the probe account (403)", probe.get("/api/v2/admin/tenants", tenant=PLATFORM).status == 403)
    check("platform: overview refuses the probe account", probe.get("/api/v2/admin/overview", tenant=PLATFORM).status in (401, 403))
    check("clinic admin: platform admin API refused (403)", adm.get("/api/v2/admin/tenants", tenant=PLATFORM).status == 403)
    neg = [str(uuid.uuid4())] + ([real_tenant] if real_tenant else [])
    for t in neg:
        label = "the real tenant" if t == real_tenant else "another tenant id"
        r = doc.post("/api/v2/encounters", {"patient_id": PATIENT, "mode": "video"}, tenant=t)
        check(f"scope: doctor write to {label} refused (403)", r.status == 403)
        r = adm.post(
            "/api/v2/admin/schedules", {"doctor_id": DOCTOR, "weekday": wd, "start_local": "12:00", "end_local": "13:00", "slot_minutes": 30, "modes": ["video"]}, tenant=t
        )
        check(f"scope: clinic admin write to {label} refused (403)", r.status == 403)
    r = doc.post("/api/v2/encounters", {"patient_id": PATIENT, "mode": "video"}, tenant=PLATFORM)
    check("scope: doctor write on the platform tenant refused (403)", r.status == 403)
    r = pat.post(f"/api/v2/patient/{uuid.uuid4()}/appointments", {"slot_id": slot["id"], "consent": True}, headers={"Idempotency-Key": "verify-" + uuid.uuid4().hex[:20]})
    check("scope: patient write for another record refused (403)", r.status == 403)
    for path, b in (("/api/v2/auth/mfa/enrol", {}), (f"/api/v2/me/invitations/{uuid.uuid4()}/accept", {}), ("/api/v2/patient/profiles", {"name": "x"})):
        r = pat.post(path, b)
        check(f"scope: account change {path} refused (403)", r.status == 403)
    if real_tenant:
        r = probe.get("/api/v2/admin/overview", tenant=real_tenant)
        check("scope: probe cannot read the real tenant", r.status in (401, 403))
    for k, x in w.items():
        check(f"sign-in still active for {k} (session token valid)", x.get("/api/v2/me").status == 200)


# ---------------------------------------------------------------- after modes
def mode_writes_off(api: Api, creds: dict) -> None:
    for k in ("doctor", "clinic_admin", "patient"):
        x = Who(api, creds[k])
        if not check(f"sign in {k} (accounts still on)", x.login().status == 200):
            continue
        t = TENANT if k != "patient" else None
        path, body = {
            "doctor": ("/api/v2/encounters", {"patient_id": PATIENT, "mode": "video"}),
            "clinic_admin": ("/api/v2/admin/schedules", {"doctor_id": DOCTOR, "weekday": 1, "start_local": "10:00", "end_local": "11:00", "slot_minutes": 30, "modes": ["video"]}),
            "patient": (f"/api/v2/patient/{PATIENT}/appointments", {"slot_id": str(uuid.uuid4()), "consent": True}),
        }[k]
        r = x.post(path, body, tenant=t, headers={"Idempotency-Key": "verify-" + uuid.uuid4().hex[:20]})
        check(f"writes off: {k} write refused 403 verification_read_only", r.status == 403 and r.err() == "verification_read_only")
        check(f"writes off: {k} can still read", x.get("/api/v2/me").status == 200)
        x.post("/api/v2/auth/logout")


def mode_disabled(api: Api, creds: dict, state_path: str) -> None:
    with open(state_path) as f:
        tokens = json.load(f).get("tokens", {})
    check("the saved run holds six sessions", len(tokens) == 6)
    for k, tok in tokens.items():
        check(f"disabled: old session of {k} answers 401", api.call("GET", "/api/v2/me", token=tok).status == 401)
    for k in ACCOUNTS:
        r = Who(api, creds[k]).login(expect_ok=False)
        check(f"disabled: sign-in refused for {k}", r.status in (400, 401, 403, 404))


def mode_removed(before_path: str, after_path: str) -> None:
    with open(before_path) as f:
        b = json.load(f)
    with open(after_path) as f:
        a = json.load(f)
    check("removed: no verification tenant", a.get("tenant") is False)
    check("removed: no verification accounts", a.get("accounts") == 0)
    check("removed: zero verification rows in every table", a.get("rows_in_scope") == 0 and not a.get("tables_with_rows"))
    check("removed: no residue in any id column", not a.get("residue"))
    check("removed: no open verification sessions", a.get("open_sessions") == 0)
    rb, ra = b.get("real_rows_by_table", {}), a.get("real_rows_by_table", {})
    changed = sorted(t for t in set(rb) | set(ra) if rb.get(t, 0) != ra.get(t, 0) and t not in a.get("expected_real_changes", ()))
    check("real data: real-row counts unchanged in every table", not changed)
    if changed:
        print("     tables whose real-row count changed (names only): " + ", ".join(changed))


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=("run", "check-writes-off", "check-disabled", "check-removed"))
    ap.add_argument("--api", help="the API's onrender.com address (or a local stack)")
    ap.add_argument("--origin", default=ORIGIN)
    ap.add_argument("--creds", help="the 0600 file `verification create` wrote")
    ap.add_argument("--state", help="0600 file for this run's session tokens (run writes, check-disabled reads)")
    ap.add_argument("--real-tenant", help="optional: a real tenant id for the negative scope checks")
    ap.add_argument("--before", help="check-removed: `verification status` output saved before the run")
    ap.add_argument("--after", help="check-removed: `verification status` output saved after remove")
    a = ap.parse_args(argv)
    if a.mode == "check-removed":
        mode_removed(a.before, a.after)
    else:
        api, creds = Api(a.api, a.origin), load_creds(a.creds)
        if a.mode == "run":
            mode_run(api, creds, a.state, a.real_tenant)
        elif a.mode == "check-writes-off":
            mode_writes_off(api, creds)
        else:
            mode_disabled(api, creds, a.state)
    print(f"== {RESULTS['pass']} passed, {RESULTS['fail']} failed", flush=True)
    return 0 if RESULTS["fail"] == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
