# MedBridge platform admin guide

For the MedBridge platform team (the platform admin workspace in `admin.html`) and the owner who runs the production service. Synthetic data only in testing; nothing here is a statement of HIPAA, DPDP or clinical compliance. Deep runbooks live in `docs/handover/` (named below).

Checked against branch `saas-rc-cleanup` on 2026-12-29.

## 1. Workspace tabs

| Tab | What you do there |
|---|---|
| **Home** | What needs a platform admin today, and numbers across clinics. |
| **Accounts** | Everyone with a MedBridge account, and public registration. View details, reset sign-in, suspend, and (when turned on) delete an account. |
| **Applications** | Doctors and clinics who applied. Approve or reject them here. |
| **Doctor checks** | Check registrations. Two different admins must agree before a doctor is verified. |
| **Organisations** | Clinics, groups and solo practices on MedBridge. |
| **Emergency access** | Urgent, time-limited access to one patient's records, approved by a second admin. The patient is told and can refuse. |
| **Platform settings** | Features (database feature flags) and service connections. Every change asks for your code. |
| **Platform team** | Platform admins, support and auditors. |
| **Activity log** | Every action on the platform. Nobody can change or delete it. |

Platform admins always need an authenticator (or passkey) and a fresh step-up for sensitive actions.

## 2. Platform admin accounts and protection

Production starts with no account. The owner creates platform admins from their own terminal with the production owner database URL (`mb_owner`); nobody can become a platform admin through the web. `backend/medbridge/saas/bootstrap.py`:

| Command | When |
|---|---|
| `create-owner` | Once: the first platform admin. Prints a single-use 24-hour setup link once. |
| `new-setup-link` | Only if that first link expired or was lost before use. |
| `add-platform-admin` | The second platform admin (exactly one active admin must exist). |
| `protect-platform-admins` | Locks Platform Admin to the owner's two accounts **by user id** (migration 0058). The database then refuses a third platform admin, and no web role can suspend, archive, re-address or delete a protected account or end its role. |
| `unprotect-platform-admins` | The owner's way back (for example before replacing an account). |
| `recover-platform-admin` | Break-glass reset when no other platform admin can reset sign-in. Removes the password, authenticator and passkeys and prints a new setup link; the second step is never skipped. |

`SAAS_PROTECTED_ADMIN_IDS` (at most 2 user ids) makes the API refuse the same changes as the database lock. Every command is audited without recording addresses, links or reasons.

## 3. Flags

There are two layers:

1. **Environment flags** (`SAAS_FLAG_*` and a few switches) set in the Render dashboard for `medbridge-saas-api`. All are off by default and pinned off in `render.production.yaml`; a Blueprint sync restores the pinned value, so turn a flag on with **Save only** in the dashboard, never by editing the Blueprint. A wrong or incomplete value stops the API at start-up (the previous deploy keeps running).
2. **Platform settings** (database feature flags), changed in the **Platform settings** tab with a fresh code.

Rules that hold always:

- Real patient onboarding and public registration stay off on production until the clinical, legal, privacy and security approvals exist.
- **Which Doctor to Consult?**, the **Voice Health Assistant** and **medicine reads** stay off until clinician (and, for medicine reads, pharmacist) review.
- Real payments, referral rewards, a non-zero messaging price and every paid adapter are refused at start-up.
- The OpenAI adapter (`SAAS_FLAG_AI_OPENAI`) needs owner approval, signed data terms, a key in the host secret store and a budget.
- The pilot flags (invite pilot, open pilot, email code sign-in) are production only and carry their own limits (allowed emails, end date at most 30 days away for the open pilot, 100 sign-ups in total and 20 a day by default, a daily email budget of 90 with 15 kept for staff codes).

The complete list with defaults is in the RC reference of variables and flags and in `docs/handover/SAAS-ENV.md`.

## 4. Deleting accounts and test data

| Action | Flag | How it works |
|---|---|---|
| **Delete test data** and **Run retention sweep** | `SAAS_FLAG_ADMIN_DELETION` (off) | Verified test accounts only (P4.3, migration 0059). |
| **Delete account** (a real user) | `SAAS_FLAG_ACCOUNT_DELETION` (off) | Needs a two-step session, a fresh step-up and a reason (5 to 200 characters). The account is suspended at once and its sessions end. A notice email goes to the account in its language (no health information). After the **grace period** (`SAAS_ACCOUNT_DELETION_GRACE_DAYS`, default 30, allowed 7 to 90) a platform admin finishes the deletion (or the scheduler job on the review stack). During the grace period it can be cancelled and the account gets its earlier status back. Refused for yourself, the protected admin accounts, accounts that still hold clinic or platform roles, and a second open request. Records a clinic must keep stay kept. Export before delete is an open owner decision and is not built. |
| **Retention job runner** | `SAAS_FLAG_JOB_SCHEDULER` (off) | Review stack only; production refuses it whatever the flag says. |

## 5. Backups and restore

- **Before every production deploy**: a fresh encrypted backup (`scripts/prod/backup.sh`, the owner's passphrase typed from the password manager) checked with `scripts/prod/verify-backup.sh`, plus a Neon snapshot.
- **After a deploy**: a post-deploy backup and `scripts/prod/post-production-checks.sh`.
- **Restore** into a new, empty database with `scripts/prod/restore.sh` (it refuses a non-empty target). The restored database is sealed until `scripts/review-replay.sh` replays deletions and revocations since the backup.
- Migrations 0001 to 0056 have no down scripts; their rollback is restore-from-backup. 0057 to 0070 have down scripts (see [database.md](database.md)).

Runbooks: `docs/handover/PRODUCTION-BACKUPS.md`, `BACKUP-AND-RESTORE.md`, `RECOVERY.md`, `PRODUCTION-CUTOVER.md`.

## 6. Monitoring

- `GET /api/v2/health` (no sign-in) reports the API and database state. Production has no HTTP health check on purpose, so Neon can scale to zero; the first request after a quiet period can take longer.
- The daily security check (`security_check.py`) raises alerts when refused actions, quarantined uploads, sign-in limiter rows or the age of the newest audit anchor pass their thresholds (`SAAS_ALERT_*`). With the default monitoring adapter (`noop`) alerts are not sent anywhere; `log` writes one log line per alert.
- `python -m medbridge.saas.audit_verify` recomputes the audit hash chain outside the database.

## 7. Emergency access (break glass)

A platform admin requests time-limited access to one patient's records with a reason; a **second** platform admin approves it with a fresh code. It is audited, the patient sees it in **Privacy**, and the patient can refuse it, which ends access already open.

See [troubleshooting.md](troubleshooting.md) for common problems.
