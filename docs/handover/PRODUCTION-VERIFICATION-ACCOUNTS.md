# Decision D5 for the owner: a MedBridge Verification Clinic on production (OFF until you approve)

Status: **built and tested, switched off.** Nothing exists on production until you approve D5 and run the
one-time script yourself. Default: `PROD_VERIFICATION_ACCOUNTS=off` in `render.production.yaml`.

## The problem

Production refuses synthetic data while real patient onboarding is off: the API will not start on a database
that holds the synthetic seed, the seed cannot be loaded there, and synthetic organisations cannot be used
there. That is right for people's records, but it means the post-production checks
(`scripts/prod/post-production-checks.sh`) can only test what a signed-out visitor sees. Nobody can prove,
signed in, that each of the five workspaces (patient, family, doctor, clinic admin, platform admin) really
works on production.

## Your choice

| Option | What it means |
|---|---|
| **A. Keep it off** (the default) | Post-production checks stay signed-out only. The first signed-in check on production is your own real account, once onboarding opens |
| **B. Approve D5** (recommended if you want signed-in proof on the day) | One clearly labelled synthetic organisation, "MedBridge Verification Clinic", with six read-only test accounts, used only by the post-production checks. You can remove it at any time with one command |

## What option B creates (only when you run the script)

| Account | Workspace it checks | Role |
|---|---|---|
| verify.patient@example.test | Patient | patient (their own synthetic record) |
| verify.family@example.test | Family | family member, linked to that record with the patient's consent (view summary, reports, appointments) |
| verify.doctor@example.test | Doctor | doctor of the Verification Clinic (council `SYNTH-VERIFY`) |
| verify.clinicadmin@example.test | Clinic admin | clinic admin of the Verification Clinic |
| verify.frontdesk@example.test | Clinic admin (front desk) | front desk of the Verification Clinic |
| verify.platform@example.test | Platform admin | **no platform role**: the check proves the platform workspace refuses it |

Plus one synthetic organisation and clinic named "MedBridge Verification Clinic" and one synthetic patient
record. Every name says "verification" or "synthetic"; every address ends in `@example.test` (a domain that can
never receive mail).

## The safeguards (each one is tested: `backend/tests_saas/test_prod_local_auth.py`)

* **Off twice over.** Nothing exists until you run the script, and even then nobody can sign in unless the
  API also has `PROD_VERIFICATION_ACCOUNTS=on`. With the switch off, the production API refuses to start
  while these accounts exist (so they cannot be forgotten switched off): you either remove them or turn the
  switch on. The switch is refused on every environment except production.
* **Read-only.** A verification session can only read. Any other request (saving, booking, changing,
  revoking) answers `403 verification_read_only`. Only signing out is allowed.
* **Kept apart from real people.** The database keeps synthetic and real data apart (no record, grant or
  booking can cross). On production the doctor directory and booking list only real doctors, so real people
  never find, search or book the verification doctor. A verification session can act only in the
  Verification Clinic (and, for the patient and family accounts, on their own synthetic record), never in a
  real clinic.
* **No platform power.** A synthetic account never gets the platform admin role on production. The platform
  workspace check signs in with `verify.platform` and confirms the platform API refuses it.
* **Strong sign-in.** Each account signs in with a random 24-character password AND an authenticator code
  (single use, rate limited). Only the scrypt hash and the encrypted authenticator key are stored.
* **Secrets only to you.** The script writes the six passwords and authenticator keys once, to a file you name
  (permissions 0600; it refuses to overwrite a file), and prints only the six addresses. Keep the file in your
  password manager or offline; delete it from disk after.
* **Audited.** Creating, every sign-in (and every refused one) and removal are written to the audit log
  (counts only, never a secret). The audit log is append-only and keeps those rows after removal.
* **Removable.** One command deletes the organisation, clinic, record, the six accounts, their sign-in
  factors, sessions and devices. If anything else ever pointed at them, it refuses and changes nothing.

## Steps if you approve (owner session, after the first production deploy)

Prerequisite: the production platform tenant exists (PROD-G10, `scripts/prod/platform-tenant.sql`, runbook
step R6a).

1. On your computer, in the repo's `backend` folder, with the production values from your password manager
   (never typed into a chat):
   `read -rs SAAS_DATABASE_URL && read -rs SAAS_TOTP_KEY && read -rs SAAS_FIELD_KEY && read -rs SAAS_JWT_SECRET && export SAAS_DATABASE_URL SAAS_TOTP_KEY SAAS_FIELD_KEY SAAS_JWT_SECRET SAAS_ENV=prod AUTH_PROVIDER=local SAAS_ALLOWED_ORIGINS=https://medbridge.rsprsai.com SAAS_DB_SSLMODE=verify-full`
   (`SAAS_DATABASE_URL` = `MB prod owner URL`; the three keys = the API's values, which you copied at R5.)
2. `python -m medbridge.saas.verification create --out ~/medbridge-verification.json --confirm "MedBridge Verification Clinic"`
   You should see: `created the verification clinic; accounts: verify.patient@example.test, ...`
3. Render > `medbridge-saas-api` > Environment: set `PROD_VERIFICATION_ACCOUNTS` to `on`, Save (the API restarts).
4. `PROD_VERIFICATION_ACCOUNTS=on VERIFY_CREDENTIALS=~/medbridge-verification.json bash scripts/prod/post-production-checks.sh`
   You should see section 15: for each account, signed in, every read 200, a write refused as read-only,
   signed out; the platform probe refused by the platform API; the directory without the verification
   doctor; last line `== N passed, 0 failed`.
5. Status any time: `python -m medbridge.saas.verification status`.
6. To remove: set `PROD_VERIFICATION_ACCOUNTS` back to `off` in Render **and in the same minute** run
   `python -m medbridge.saas.verification remove --confirm "MedBridge Verification Clinic"` (the API refuses to
   start with the switch off while the accounts exist, so remove first, then save the switch). Then delete
   `~/medbridge-verification.json`.

## Residual risks (for your decision)

* The six accounts are real sign-ins on production. Whoever holds the credentials file can read the synthetic
  Verification Clinic (nothing real). Keep the file like a password.
* The front desk and clinic admin accounts see only the Verification Clinic. The patient and family accounts
  are members of the platform tenant (the database requires patients there); they see only their own
  synthetic record, and they can only read.
* Production has no platform tenant until PROD-G10 is run; the script refuses before that.
* The checks sign in six times per run (six audit rows and six short sessions each run).
