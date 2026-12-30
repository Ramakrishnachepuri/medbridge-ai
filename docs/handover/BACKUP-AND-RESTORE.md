# Backup and restore: one page for every MedBridge database

> Synthetic data only on review. Production is prepared, not deployed. Connection strings, passwords and passphrases live only in the owner's password manager: never in the repository, a chat, an email, a ticket or a screenshot. You run every step below yourself; nobody else needs those values.

This page is the overview. Each environment has a detailed, tested procedure; follow that one step by step:

- Review: [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) (and [REVIEW-DEPLOY.md](REVIEW-DEPLOY.md) section 7 for the first backup)
- Production: [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) (and [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) for backups around the cutover, [PRODUCTION-DATA-PROTECTION.md](PRODUCTION-DATA-PROTECTION.md) section B for the checklist)

## 1. What is backed up where

| | Review | Production (prepared) | v1.1.1 (live today) |
|---|---|---|---|
| Database | Render free PostgreSQL 16 `medbridge-review-db` | Neon Free, PostgreSQL 16, project `medbridge-prod` | none: personal data stays in each person's browser |
| Provider backups | **none** (Render keeps no backups of free databases and deletes them 30 days after creation, plus a 14-day grace period) | 6-hour instant restore, one manual snapshot, no scheduled backups | not applicable |
| MedBridge backups | owner-run encrypted export from the owner's computer | owner-run encrypted backup with HMAC tags and a manifest | each person's own "backup file" from the app |
| Scripts | `scripts/review-export.sh`, `review-verify-export.sh`, `review-restore.sh`, `review-ledger.sh`, `review-replay.sh`, `review-table-counts.sh`, `review-backup-role.sql` | `scripts/prod/backup.sh`, `verify-backup.sh`, `restore.sh`, `prune-backups.py`, `hmac_tag.py`, `prod-db.sh`, `neon-owner.sql`, `rls-check.sql` (they reuse the review scripts through `MB_PROD_DB=1`) | in the app (Privacy) |
| Connection | `sslmode=require` (Render's certificates are self-signed); database closed to the internet (`ipAllowList: []`), opened only to the owner's own `/32` during a backup | `sslmode=verify-full` only, certificate and host checked | |
| Login used | read-only `mb_backup` | read-only `mb_backup` | |

## 2. What every backup has in common

- **Encrypted at once**: `openssl enc -aes-256-cbc -pbkdf2 -iter 600000` with the owner's passphrase; the plain dump is deleted immediately. Production adds an HMAC-SHA256 tag per file, so a changed byte, a swapped file or a wrong passphrase is refused (exit 3).
- **Complete or nothing**: the export refuses (exit 4) and names the table when the backup login cannot read every row of every MedBridge table. `backend/tests_saas/test_backup_coverage.py` checks that every table is covered.
- **Restore ledger**: every deletion and revocation (ids and times only, no health details) is exported beside the backup. Restoring an older backup replays the **newest** ledger, so a record a person deleted, or an access they revoked, does not come back.
- **Restore gate** (migration 0024): a restored database starts **sealed** and the API refuses to serve it until the ledger replay and checks open it.
- **Safe restore**: refuses any target that already holds MedBridge data (exit 2), restores in one transaction, compares row counts (the audit log may grow by the replay's own entries; every other table must match).
- **Plain text refused**: weaker `sslmode` values are refused before connecting (exit 5).
- **Proven in CI**: job `backup-roundtrip` in `.github/workflows/ci.yml` runs the real review scripts between two TLS-only PostgreSQL 16 servers with Render-like owners. The production scripts were rehearsed end to end with `scripts/prod/rehearse-local.sh`.
- **GAPS (0058, 0059, 0070)**: the same job checks that the owner-id lock, the deletion ledger and account deletion come back identical on the restored copy and that the lock still refuses there. Honest recovery point and recovery time on the free tier: PRODUCTION-BACKUPS.md section 8 (up to 7 days of data with weekly backups unless the damage is caught within Neon's 6-hour instant restore; about 1 to 2 hours of owner work, no on-call).

## 3. Schedule

| When | Review | Production |
|---|---|---|
| Weekly | export and verify ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 3) | backup, verify, prune ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) sections 3 to 5) |
| Before every deploy that carries a migration, and before manual database changes | export | backup plus the one Neon manual snapshot |
| Every 30 days | renew the free database by restoring into a fresh one ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 4, reminder at day 25; the current review database must be renewed by 2027-01-07) | |
| Monthly | | restore drill into a throwaway database, then `rls-check.sql` ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) section 6) |

Retention (production, `scripts/prod/prune-backups.py`, UTC): every backup of the last 14 days, the newest of each week for 8 weeks, the newest of each month for 12 months, and always the 3 newest. Dry run by default; `--apply` deletes. Keep a second copy in another private place you control. Review: keep a few weeks of exports.

## 4. Short versions of the main steps

These are reminders only. Use the detailed page for the real run, because the order of steps matters.

**Review export** (from your own computer, bash):

```bash
read -rs DATABASE_URL && export DATABASE_URL         # the review backup URL
read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE   # the review dump passphrase
bash scripts/review-export.sh ~/mb-review-backups
bash scripts/review-verify-export.sh ~/mb-review-backups/medbridge-review-<time>.dump.enc
unset DATABASE_URL DUMP_PASSPHRASE
```

Open your `/32` in Render > database > Networking before, and delete the rule after.

**Production backup**:

```bash
read -rs DATABASE_URL && export DATABASE_URL          # the production backup URL
read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE
bash scripts/prod/backup.sh ~/mb-prod-backups
bash scripts/prod/verify-backup.sh ~/mb-prod-backups/medbridge-prod-<time>.dump.enc
python3 scripts/prod/prune-backups.py ~/mb-prod-backups      # add --apply after reading the list
unset DATABASE_URL DUMP_PASSPHRASE
```

**Production restore** (drill or disaster): within 6 hours of damage, first try Neon's instant restore (no file needed). Otherwise suspend `medbridge-saas-api`, create an empty target with `scripts/prod/neon-owner.sql`, run `bash scripts/prod/restore.sh <backup>.dump.enc <newest>.ledger.enc` against the new `mb_owner` URL, run `scripts/prod/rls-check.sql`, then point `SAAS_DATABASE_URL` at it and resume ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) section 7).

On Windows, run these scripts in WSL Ubuntu or Git Bash with the PostgreSQL 16 client tools, `openssl` and `python3` on PATH ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) section 2).

## 5. Keys are part of a restore

A backup holds encrypted columns. Restoring it is useful only with the **same** `SAAS_FIELD_KEY` and `SAAS_TOTP_KEY` the source environment used (and `SAAS_RX_VERIFY_KEY` if set, for printed prescription codes). These keys are not in any backup. The owner keeps offline copies of each environment's keys (Render generates them once per environment; see [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md) section 2). A restore into a stack with different keys shows the affected values as "could not be opened" (lenient reads) instead of failing, but the data stays unreadable.

## 6. What a backup does not contain

- The keys above, and any owner secret (Resend, Google, database passwords).
- The GitHub repository and CI history (GitHub keeps those; the owner may also keep a local clone).
- Render service settings and environment values (recreate them from the Blueprints and the owner's password manager).
- v1.1.1 records in people's browsers (each person keeps their own backup file).
- The review GitHub workflows `review-export.yml` and `review-restore.yml` are **not used**: the review database is closed to the internet, and GitHub runs scheduled workflows only from `main`. Do not store database URLs in GitHub secrets ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 5).
