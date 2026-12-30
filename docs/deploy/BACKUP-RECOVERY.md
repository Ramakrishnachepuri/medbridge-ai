# MedBridge backup and recovery for the coordinated deployment

Prepared 2026-12-29 CST. Source of truth for the tools: scripts/prod/backup.sh, verify-backup.sh, restore.sh, prune-backups.py and docs/handover/PRODUCTION-BACKUPS.md (unchanged between 4a35085 and the RC except section 8, recovery numbers, added by GAPS). This file says how they are used around this deploy. No key, passphrase, URL or password is recorded here or anywhere by Hark.

## 1. What exists today

| Item | State |
|---|---|
| Encrypted backups | owner-run on the owner's computer (~/mb-prod-backups plus a second copy); latest medbridge-prod-20261228T1639Z.dump.enc, 92 tables (mb, mb_auth, mb_meta), 927,440 bytes, ledger and HMAC OK |
| Backup login | mb_backup (read-only: SELECT grants plus one SELECT-only row policy per table; cannot write or switch role), Neon, sslmode=verify-full; URL in Bitwarden "MB prod backup URL" |
| Passphrase | DUMP_PASSPHRASE, 24 or more characters, in the owner's password manager; never in a file, a chat or a command line (read -rs) |
| Neon snapshots | manual, owner-made before each deploy ("production at <UTC> (manual)"); the free plan keeps a small number, the owner deleted older ones before |
| Neon point in time | instant restore of the production branch within the free plan's 6-hour history window |
| Schedule | weekly owner backup plus one before and one after every deploy; no automatic backup (free tier, no cron) |

## 2. Encrypted backup procedure (deploy steps A4 and F3)

On the owner's computer, in a checkout of the commit being deployed (scripts are the same in 4a35085 and the RC):

```bash
export SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt     # psycopg binary wheel; same fix as on Render
read -rs DATABASE_URL && export DATABASE_URL                 # mb_backup URL from Bitwarden (verify-full)
read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE           # from the password manager
bash scripts/prod/backup.sh ~/mb-prod-backups
bash scripts/prod/verify-backup.sh ~/mb-prod-backups/medbridge-prod-<UTC>.dump.enc
cp ~/mb-prod-backups/medbridge-prod-<UTC>.* <second copy location>/
unset DATABASE_URL DUMP_PASSPHRASE
```

What it does: pg_dump custom format through the read-only login (refuses, exit 4, if any MedBridge table is not readable), AES-256-CBC with PBKDF2 600,000 rounds (openssl enc) keyed by the passphrase, sha256, row counts, an encrypted deletion ledger, an HMAC-SHA256 tag over each encrypted file, a manifest without host, user or data, and a test decrypt.

Expected lines: before the deploy `backup OK: 92 tables`; after the deploy 109 (108 tables in mb and mb_auth plus mb_meta.schema_migrations), and only after step D1.

Step D1 is mandatory after the migrations: `psql "$OWNER_URL" -v ON_ERROR_STOP=1 -f scripts/review-backup-role.sql` as mb_owner. The script loops over every table, is idempotent, sets no password and grants mb_backup read-only access to the 17 new tables. Without it backup.sh refuses and names the first uncovered table. Rehearsed locally (BACKWARD-COMPAT.md section 5).

Key handling (owner only): the passphrase is generated and kept in the password manager; an offline copy is recommended (PRODUCTION-DATA-PROTECTION.md K3; the owner declined one on 2026-12-20, still open). Losing the passphrase makes every backup unreadable. Rotating it: new backups use the new passphrase; keep the old one as long as backups made with it are kept (section 5).

## 3. Neon branch snapshot (deploy step A5)

Neon Console, project medbridge-prod-pg16, Backup and Restore (or Branches, production), create a manual snapshot right after A4 and before B1. Write down its name and UTC time in the chat. If the free plan's snapshot limit is reached, delete the oldest manual snapshot first (as on 2026-12-27), never the one made for the previous deploy until this deploy is signed off.

Restore from it: ROLLBACK.md R4.

## 4. Restore drill (proves a backup before it is needed)

Monthly, and once before this deploy if the last drill is older than 30 days (none is recorded in memory since the cutover on 2026-12-20; owner to confirm):

1. Empty target: PostgreSQL 16 on the owner's computer or a throwaway Neon project medbridge-drill with scripts/prod/neon-owner.sql (PRODUCTION-CUTOVER.md N3).
2. `bash scripts/prod/restore.sh <newest .dump.enc> <newest .ledger.enc>` with the DRILL mb_owner URL. Expected `restore OK: ... row counts identical to the backup (audit log N -> N+2 ...), restore gate open`.
3. `psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -f scripts/prod/rls-check.sql`, expected `rls-check: all PASS`.
4. For this deploy, add: apply the RC migrations to the drill copy (`SAAS_ENV=prod python -m medbridge.saas.migrate` from the RC checkout with the drill owner URL and SSL_CERT_FILE) and run scripts/deploy/verify-post-migration.sql. This is the production-data version of the local rehearsal, on a copy, and is the strongest evidence available before the window. Recommended (owner decision D-6 in RELEASE-MANIFEST.md).
5. Delete the drill project or database.

Local evidence already in this package: pg_dump plus the same openssl encryption of a 0056 database (852,640 bytes encrypted for the synthetic seed), decrypt and pg_restore into a new database in under 1 second, identical row counts (BACKWARD-COMPAT.md section 5). The full production-shaped chain (TLS-only server, mb_backup, backup.sh, verify-backup.sh, restore.sh, replay) is rehearsed by scripts/prod/rehearse-local.sh and by CI job backup-roundtrip on every RC run.

## 5. Retention

scripts/prod/prune-backups.py (dry run by default, `--apply` to delete): every backup of the last 14 days, the newest of each week for 8 weeks, the newest of each month for 12 months, always the 3 newest. Run after each weekly backup on both copies. For this deploy: keep medbridge-prod-20261228T1639Z, the A4 pre-deploy backup and the F3 post-deploy backup at least until the release is signed off and one weekly backup has followed. Legal retention for real patient data (D4) is still an owner and counsel question; the policy above is operational only.

## 6. What a restore brings back (unchanged by this release, now covering the new tables)

- Deletions and revocations after the restored backup, up to the newest ledger, are applied again; real-user account deletions leave a tombstone (0070) so they stay deleted.
- The owner-id lock (0058, 0070), the deletion ledger (0059, 0070) and the protected flags travel inside the backup; on a new database the owner terminal is that database's own mb_owner.
- Everything written after the newest backup is gone (recovery point, ROLLBACK.md section 1).
