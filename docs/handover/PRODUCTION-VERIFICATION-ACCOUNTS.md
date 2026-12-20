# Decision D5: the MedBridge Verification Clinic on production (APPROVED 2026-12-19, writes for the pre-cutover run only)

Status: **approved by the owner 2026-12-19 21:11 CST and extended**: temporary synthetic verification accounts
test ALL five workspaces on the new production Render `onrender.com` addresses BEFORE the custom domain
switches, including the write workflows that failed in manual UAT. Afterwards the accounts are disabled,
every session is revoked and every synthetic row is removed. Public registration and real patient onboarding
stay off throughout. Defaults: `PROD_VERIFICATION_ACCOUNTS=off` and `PROD_VERIFICATION_WRITES=off`, both
pinned off in `render.production.yaml`.

## Why

Production refuses synthetic data while real patient onboarding is off (the API will not start on a database
holding the synthetic seed). That protects people's records, but without D5 nobody can prove, signed in,
that the five workspaces (patient, family, doctor, clinic admin, platform admin) really work on production.

## What `create` makes

| Account | Workspace | Role |
|---|---|---|
| verify.patient@example.test | Patient | patient (owner of the one synthetic record) |
| verify.family@example.test | Family | family member of that record, with the patient's consent (summary, reports, appointments; no prescriptions) |
| verify.doctor@example.test | Doctor | doctor of the Verification Clinic (council `SYNTH-VERIFY`) |
| verify.clinicadmin@example.test | Clinic admin | clinic admin of the Verification Clinic |
| verify.frontdesk@example.test | Clinic admin (front desk) | front desk of the Verification Clinic |
| verify.platform@example.test | Platform admin | **no platform role**: the run proves the platform API refuses it |

Plus one synthetic organisation and clinic "MedBridge Verification Clinic" and one synthetic patient record.
Every name says verification or synthetic; every address ends in `@example.test` (it can never receive mail).

## Safeguards (each one tested: `backend/tests_saas/test_prod_local_auth.py`, `test_uatfix_verification_writes.py`)

* **Off three times over.** Nothing exists until the owner runs `create`. Nobody can sign in unless the API
  also has `PROD_VERIFICATION_ACCOUNTS=on`. Nothing can be written unless the API also has
  `PROD_VERIFICATION_WRITES=on` with `PROD_VERIFICATION_WRITES_UNTIL` (an ISO time with a zone, in the future,
  at most 24 hours away). Both switches are refused on every environment except production, and the writes
  switch is refused without the accounts switch.
* **Writes end by themselves.** After `PROD_VERIFICATION_WRITES_UNTIL` the running API answers every
  verification write `403 verification_writes_expired`, and a restart with the switch still on is refused
  (the flag check fails). The API also refuses to start with the writes switch on once the clinic was removed.
  With the switch off, verification sessions are read-only exactly as before (`403 verification_read_only`).
* **Never on the custom domain.** Decision: the writes switch must be off, and the clinic removed, BEFORE the
  custom domain switches (gate G9 and step C1 in PRODUCTION-CUTOVER.md). The 24-hour cap plus the start-up
  refusal mean a forgotten switch cannot outlive the window. (The API cannot itself see when DNS changes, so
  the gate is the runbook check; the time cap is the code check that backs it up.)
* **Writes only on an allow-list, only in the Verification Clinic.** `verification.write_refusal`: only the
  workflow paths (weekly hours, open times, booking, consultation, notes, sign, amend, follow-up,
  prescription, items, sign, issue, Finish visit, the authenticator step-up). Nothing about the account itself
  (password, factors, passkeys, Google link, profiles, invitations, export, erasure) and no platform action.
  `X-MB-Tenant` must be the Verification Clinic (or the platform tenant, which `context_allowed` opens only to
  the patient and family roles); the patient may write only for the one synthetic record. Anything else:
  `403 verification_scope`. The database boundary (0009) still keeps synthetic and real rows apart.
* **The verification doctor is never shown to real people.** On production the directory, the public slots
  list and booking list only real doctors. Only a verification session with writes on sees the verification
  doctor, through `pt_listed(..., 'prod_verification')` (migration 0051), which lists exactly that one
  synthetic doctor and nobody else, so the verification patient can book nobody real.
* **No email, SMS or payment.** The mailer never sends to a verification address on production (in-app notices
  only); there is no SMS and no payment adapter on production; the run asserts the prescription's email
  status is not sent.
* **No platform power.** A synthetic account never gets a platform role on production; the run checks the
  platform API refuses the probe account and the clinic admin.
* **Strong sign-in.** Random 24-character password AND an authenticator code (single use, rate limited). Only
  the scrypt hash and the encrypted authenticator key are stored.
* **Secrets only on the owner's computer.** `create` writes the six passwords and keys once to a 0600 file
  (refuses an existing file) and prints only the addresses. `verify-production.py` reads that file locally,
  refuses it unless it is 0600, and prints only PASS/FAIL lines. Hark never sees a password, key, code or token.
* **Audited.** Create, every sign-in (and refusal), disable, revoke-sessions and remove write audit rows
  (counts only). The audit log is append-only and keeps them after removal.
* **Disable and revoke-sessions, separate from remove.** `disable`: sign-in off for the six accounts and every
  session, refresh token and device revoked at once (old tokens answer 401). `revoke-sessions`: sessions only.
* **Complete, safe removal.** `remove` finds every row the verification run made from the database catalog
  (the verification tenant's rows, the six accounts' rows, and through every foreign key everything that
  points at them: signed notes and amendments, prescriptions and items, PDF documents and check codes,
  follow-ups, bookings, slots, schedules, notifications, uploads, consents, grants, sessions, devices,
  factors), deletes them in ONE transaction as `mb_definer`, then checks: zero rows left in every table, no
  verification id left in any uuid column of any table (residue scan), and every real-row count unchanged.
  If any check fails, or any real row (a real tenant's row, a non-synthetic user, patient, doctor or tenant)
  points at the clinic, it refuses and changes nothing. Signed prescription items are deleted only through
  the existing 0021 erasure rule (`mb_definer` with `app.erasing` set to the synthetic verification patient);
  no trigger, guard or function is changed, so the immutable and append-only rules for real data stay exactly
  as they are. Kept by design: the audit log and the revocation ledger (append-only; ids and counts only).
* **Status.** `status` prints per-table counts of verification rows, the residue scan, active accounts, open
  sessions and the real-row totals per table (counts only), for the before and after comparison.

## Steps (owner, on your computer; one action per row, also in PRODUCTION-CUTOVER.md V5a to V5l)

Prerequisite: the production platform tenant exists (R6a). In the repo's `backend` folder, set the production
values from your password manager (never typed into a chat):
`read -rs SAAS_DATABASE_URL && read -rs SAAS_TOTP_KEY && read -rs SAAS_FIELD_KEY && read -rs SAAS_JWT_SECRET && export SAAS_DATABASE_URL SAAS_TOTP_KEY SAAS_FIELD_KEY SAAS_JWT_SECRET SAAS_ENV=prod AUTH_PROVIDER=local SAAS_ALLOWED_ORIGINS=https://medbridge.rsprsai.com SAAS_DB_SSLMODE=verify-full SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt`
(`SAAS_DATABASE_URL` = `MB prod owner URL`: user `mb_owner`, path `/medbridge`; check with
`psql "$SAAS_DATABASE_URL" -XAtc 'SELECT current_user, current_database()'`, which must print `mb_owner|medbridge`;
the commands refuse any other role or database; the keys = the API's values copied at R5). `SSL_CERT_FILE` is your
computer's list of public certificate authorities: `/etc/ssl/certs/ca-certificates.crt` on Linux and WSL Ubuntu,
`/etc/ssl/cert.pem` on macOS. The database driver (psycopg[binary]) carries its own OpenSSL, which looks for that
list in a file most computers do not have, so `sslrootcert=system` trusts nothing without it and the commands
answer `certificate verify failed` (this is what stopped the API's first start on Render, 2026-12-20). `API` below is the
API's onrender.com address (R4), for example `https://medbridge-saas-api.onrender.com`.

| # | Action | You should see |
|---|---|---|
| 1 | `python -m medbridge.saas.verification status > ~/mbv-before.json` | `"tenant": false, "accounts": 0` in the file |
| 2 | `python -m medbridge.saas.verification create --out ~/medbridge-verification.json --confirm "MedBridge Verification Clinic"` | `created the verification clinic; accounts: verify.patient@example.test, ...` |
| 3 | Render > `medbridge-saas-api` > Environment: `PROD_VERIFICATION_ACCOUNTS=on`, `PROD_VERIFICATION_WRITES=on`, `PROD_VERIFICATION_WRITES_UNTIL=<now + 3 h, UTC, e.g. 2027-01-04T18:00:00Z>` > Save | API restarts, Live |
| 4 | `python3 ../scripts/prod/verify-production.py run --api $API --creds ~/medbridge-verification.json --state ~/mbv-state.json` | PASS lines only; `== N passed, 0 failed` (75 in the local rehearsal of the integrated UAT fix build, 2026-12-20) |
| 5 | Render: `PROD_VERIFICATION_WRITES=off`, delete `PROD_VERIFICATION_WRITES_UNTIL` > Save | Live |
| 6 | `python3 ../scripts/prod/verify-production.py check-writes-off --api $API --creds ~/medbridge-verification.json` | `== 9 passed, 0 failed` |
| 7 | `python -m medbridge.saas.verification disable` | `{"accounts_disabled": 6, ...}` |
| 8 | `python3 ../scripts/prod/verify-production.py check-disabled --api $API --creds ~/medbridge-verification.json --state ~/mbv-state.json` | `== 13 passed, 0 failed` |
| 9 | `python -m medbridge.saas.verification remove --confirm "MedBridge Verification Clinic"` | `{"removed": {...}, "real_rows_unchanged": N}` |
| 10 | `python -m medbridge.saas.verification status > ~/mbv-after.json` | file written |
| 11 | `python3 ../scripts/prod/verify-production.py check-removed --before ~/mbv-before.json --after ~/mbv-after.json` | `== 6 passed, 0 failed` |
| 12 | Render: `PROD_VERIFICATION_ACCOUNTS=off` > Save | Live |
| 13 | Delete `~/medbridge-verification.json` and `~/mbv-state.json` | gone |

Only then the cutover (C1, gate G9). If a sign-in line says `rate limited`, wait 15 minutes and run that step
again (30 sign-in attempts per 15 minutes per address; the whole sequence uses about 16). The API on the free
plan may sleep: the script waits once for a sleeping host on a read, never on a write.

## What the run proves (`scripts/prod/verify-production.py run`)

Clinic admin: weekly session with a fee, its times opened in the same step (open-times, as the clinic workspace does), Open times again adds no copy, a second session removed with its open times, overview. Public: the verification doctor
is not listed and its times are not open to anyone else. Patient: the verification doctor's times and fee,
booking (three presses at once make exactly one booking), re-read, the booked time no longer offered, a
second booking of that time refused. Front desk: the booking in the clinic's list. Doctor: dashboard and
patient list, consultation, SOAP draft (three Save presses make one draft), update, persistence after
reopening, follow-up (three presses make exactly one; a second follow-up removed again before signing), authenticator step-up, sign, a second sign changes
nothing, signed note locked, amendment version 2 signed, prescription (three Create presses make one),
medicine (three presses make one item), sign, PDF bytes equal the server's SHA-256, issue with that PDF,
check code equal for doctor and patient and matching the signature (and the public check when it is on), no
email made, Finish visit (twice). Patient: exactly one prescription, the amended note, exactly one follow-up.
Family: the record and the follow-up, not the prescription, no booking. Platform: the probe and the clinic
admin refused by the platform API. Scope: writes to another tenant id (and `--real-tenant <id>` if you
give one), to the platform tenant as staff, for another record, and account changes are refused.

## Browser check before the cutover (what you can and cannot see)

Production allows exactly one browser origin, `https://medbridge.rsprsai.com` (`SAAS_ALLOWED_ORIGINS` in
`render.production.yaml`; prod_guard C2). A browser on the web's onrender.com address (`https://medbridge-web-aqjr.onrender.com`,
PRODUCTION-CUTOVER.md R8; `medbridge-web.onrender.com` is not ours) sends that
address as its Origin, so the API refuses the session bootstrap (`/api/v2/auth/session` requires an allowed
Origin: `cookies.csrf_bootstrap`) and every cookie call (`origin_ok` in `app.py`), and the refresh cookie is
host-only. **Signing in from a browser is therefore impossible before the cutover, by design.** Before the
cutover you can visually check only signed-out pages on `medbridge-web-aqjr.onrender.com`: the home and sign-in
pages render, language switch (EN, TE, HI), legal and help pages, the emergency numbers footer, layout on
phone, tablet and desktop. Everything signed in is proved by the script (it sends the allowed Origin from
your computer). After the cutover, the signed-in screens are checked in the browser with your own account.

## Residual risks

* The accounts are real sign-ins on production during the window. Whoever holds the credentials file can use
  the synthetic clinic only. Keep the file like a password and delete it at step 13.
* A backup taken during the window contains the synthetic rows; if it were ever restored, the API refuses to
  start while verification accounts exist with the switch off (remove them again first).
* Track A and B of the UAT fix batch change clinical idempotency and booking: the integrator re-checks the
  script's paths after those merges (VERIFY-REPORT.md).
