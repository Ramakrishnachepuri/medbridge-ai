# MedBridge production database: backups, verification, restore and retention (owner-run)

Production database: Neon Free, PostgreSQL 16, project `medbridge-prod` (AWS Singapore), database `medbridge`,
owner login `mb_owner`, read-only backup login `mb_backup`. Neon Free keeps only 6 hours of instant restore and
one manual snapshot, with no scheduled backups (PRODUCTION-LIMITS.md), so the owner keeps encrypted backups on
their own computer. Every script below was tested end to end on synthetic data with
`scripts/prod/rehearse-local.sh` (two TLS-only PostgreSQL 16 servers that behave like Neon).

**Secrets rule.** Connection strings, passwords and the dump passphrase live in your password manager only.
Never paste them into Hark, a chat, an email, a ticket or a screenshot. Hark never needs them; you run every
step yourself. Load them with `read -rs` so they never enter your shell history.

## 1. What protects a backup

| Safeguard | Where | What it does |
|---|---|---|
| Certificate and host name checked | `scripts/prod/prod-db.sh` (used by every script through `MB_PROD_DB=1`) | Only `sslmode=verify-full` is accepted (a URL without `sslmode` gets `verify-full&sslrootcert=system`); `require`, `verify-ca`, `prefer`, `allow`, `disable` are refused (exit 5); the session is then confirmed encrypted on your side (`\conninfo`). Neon's proxy terminates TLS, so the server-side check of the review scripts cannot be used here |
| Read-only login | `scripts/review-backup-role.sql` (`mb_backup`) | Reads every row through its own SELECT-only policies; cannot write, cannot switch role |
| No partial backup | `scripts/review-export.sh` | Refuses (exit 4) and names the table when the login cannot read every row of every MedBridge table |
| Encryption at rest | `scripts/review-export.sh` | AES-256 (`openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -salt`) with your passphrase (24+ characters for production); the plain dump is deleted at once |
| Tamper and swap detection | `scripts/prod/hmac_tag.py` | An HMAC-SHA256 tag keyed by your passphrase beside each encrypted file: a changed byte, a swapped file or a different passphrase is refused (exit 3), even if the `.sha256` was changed too |
| Restore ledger | `scripts/review-ledger.sh` | Every deletion and revocation (ids and times, no health details), encrypted beside each backup. Restoring an older backup replays the NEWEST ledger, so nothing deleted or revoked since comes back |
| Safe restore | `scripts/prod/restore.sh` | Verifies first; refuses any database that already has MedBridge data (exit 2); restores sealed; replay opens it; row counts compared (exit 7 when they differ) |
| Manifest | `.manifest.json` | Time, git commit, tool versions, sizes, sha256, table count. No host, login, password or data |

## 2. One-time setup (owner session, about 20 minutes)

Needs, on your computer: PostgreSQL 16 client tools (`psql`, `pg_dump`, `pg_restore`; on Windows use WSL
Ubuntu), `openssl`, `python3`, `bash`, and the repository on branch `saas-production`. That branch does not
exist until the cutover: Hark creates it from the approved SHA (the review commit the owner approves for
production) after the owner's yes ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) timeline T-7 days and step R2).
Before then, check out that approved SHA instead (`git checkout <approved SHA>`); the scripts are the same.

Certificates: `psql`, `pg_dump` and `pg_restore` use your computer's own libpq and its list of certificate
authorities, so `sslrootcert=system` works with them as they are. The Python commands that open the database
from the repo's `backend` folder (`python -m medbridge.saas.bootstrap`, `python -m medbridge.saas.verification`)
use psycopg[binary], which carries its own OpenSSL and looks for that list in a file most computers do not have:
before them, `export SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt` (Linux and WSL Ubuntu) or
`export SSL_CERT_FILE=/etc/ssl/cert.pem` (macOS), or they answer `certificate verify failed`. `scripts/prod/*.py`
(prune, HMAC tag, the HTTPS verification run) do not open the database.

1. Neon Console > project `medbridge-prod` > Connect > role `mb_owner`, database `medbridge`, **direct**
   connection (not pooled) > copy the string into the password manager as `MB prod owner URL`. Add
   `&sslrootcert=system` if it is not there (keep `sslmode=verify-full`; change `require` to `verify-full`).
2. Create the backup login (the setup file never sets a password):
   ```bash
   read -rs OWNER_URL && export OWNER_URL
   psql "$OWNER_URL" -v ON_ERROR_STOP=1 -f scripts/review-backup-role.sql
   psql "$OWNER_URL" -v ON_ERROR_STOP=1 -c "GRANT CONNECT ON DATABASE medbridge TO mb_backup"
   ```
3. Give it a password the Neon way (Neon accepts only plaintext passwords in SQL; `\password` does not work
   there, https://neon.com/docs/manage/roles): first a throwaway one, then let Neon generate the real one:
   ```bash
   psql "$OWNER_URL" -v ON_ERROR_STOP=1 -v tmp="$(openssl rand -base64 30)Aa1!" <<< "ALTER ROLE mb_backup NOLOGIN PASSWORD :'tmp'"
   ```
   Neon Console > Roles > `mb_backup` > Reset password > copy the new connection string into the password
   manager as `MB prod backup URL` (with `sslmode=verify-full&sslrootcert=system`). Then:
   ```bash
   psql "$OWNER_URL" -c "ALTER ROLE mb_backup LOGIN"
   ```
4. Dump passphrase: let the password manager generate 32 random characters, save as `MB prod dump passphrase`.
   It is different from every review passphrase. Without it no backup can ever be opened, and Hark cannot
   recover it. Keep a second copy offline (PRODUCTION-DATA-PROTECTION.md K3).
5. Check that the backup login connects with the certificate check and sees every table:
   ```bash
   read -rs DATABASE_URL && export DATABASE_URL       # MB prod backup URL
   MB_PROD_DB=1 bash scripts/review-table-counts.sh "$DATABASE_URL" | wc -l   # 87 tables at migration 0044
   unset OWNER_URL DATABASE_URL
   ```

After any migration that adds a table, the backup refuses (exit 4) and names the table: run step 2 again.

## 3. Taking a backup (10 minutes)

When: **weekly** (same day each week), **right before every production deploy or migration**, and before any
manual change in the Neon Console. Also take the one Neon manual snapshot right before a deploy (Neon Console >
Backup & Restore > Create snapshot; it replaces the previous one).

```bash
read -rs DATABASE_URL && export DATABASE_URL          # MB prod backup URL
read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE    # MB prod dump passphrase
bash scripts/prod/backup.sh ~/mb-prod-backups          # last line: the .dump.enc path
unset DATABASE_URL DUMP_PASSPHRASE
```

Expected: `backup OK: 87 tables with data entries, ... ledger OK; HMAC tags OK` at migration 0044 (the table count grows with
migrations; read the real number with `review-table-counts.sh` as in section 2, and see [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 2 step 4). Eight files per backup: `.dump.enc` (+ `.sha256`, `.hmac`, `.counts`), `.ledger.enc` (+ `.sha256`,
`.hmac`) and `.manifest.json`. A line "note: exporting with the owner login" means you pasted the owner URL:
it works, but use the backup URL next time. Exit codes: 5 connection not verify-full or certificate check
failed, 4 the login cannot read every table, 1 other.

Copy the whole folder to a second private place you control (an encrypted USB disk, or your own cloud drive).
The files are encrypted, but never share them.

## 4. Verifying a backup without a database (2 minutes)

```bash
read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE
bash scripts/prod/verify-backup.sh ~/mb-prod-backups/medbridge-prod-<time>.dump.enc
```
Expected: `backup OK: ...`. Exit 3 = changed, swapped or another passphrase: do not use that backup.

## 5. Retention

Policy (`scripts/prod/prune-backups.py`, UTC): keep every backup of the last **14 days**, the newest of each
week for **8 weeks**, the newest of each month for **12 months**, and always the **3 newest** whatever their age.
Run it after each weekly backup; it only prints unless you add `--apply`, deletes whole backup sets only, and
never touches any other file:
```bash
python3 scripts/prod/prune-backups.py ~/mb-prod-backups           # dry run
python3 scripts/prod/prune-backups.py ~/mb-prod-backups --apply   # delete what it listed
```
Do the same in the second copy. Before real patients, the owner confirms this policy against the legal advice
for D4 (records may need to be kept longer, or deleted sooner on a person's request; a person's "Delete my data"
is honoured on restore by the ledger replay).

## 6. Monthly restore drill (30 minutes; first one before the cutover)

A backup that was never restored is not proven. Once a month, restore the newest backup into a throwaway
database and compare:

1. Make an empty target, either PostgreSQL 16 on your computer, or a second Neon Free project
   `medbridge-drill` (projects are free up to 100) where you run `scripts/prod/neon-owner.sql` exactly as in
   PRODUCTION-CUTOVER.md N3 and copy its `mb_owner` string.
2. ```bash
   read -rs DATABASE_URL && export DATABASE_URL        # the DRILL mb_owner URL, never production
   read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE
   bash scripts/prod/restore.sh ~/mb-prod-backups/medbridge-prod-<newest>.dump.enc ~/mb-prod-backups/medbridge-prod-<newest>.ledger.enc
   psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -f scripts/prod/rls-check.sql
   ```
   Expected: `restore OK: ... row counts identical to the backup (audit log N -> N+2: the replay's own entries),
   restore gate open` and `rls-check: all PASS`.
3. Delete the drill project (Neon Console > Settings > Delete project) or the local database.
4. Tell Hark "restore drill done" with the two result lines (no URL, no passphrase); Hark records it.

## 7. Real disaster restore (production data lost or damaged)

1. Within 6 hours of the damage: first try Neon's own instant restore (Neon Console > Backup & Restore >
   restore the production branch to a time before the damage). It needs no backup file. Then go to step 6.
2. Otherwise: Render > `medbridge-saas-api` > **Suspend** (a running API must not touch the new database).
3. Create a new Neon project (or a new database in the same project) and run `scripts/prod/neon-owner.sql`
   there (PRODUCTION-CUTOVER.md N3).
4. `bash scripts/prod/restore.sh <newest good backup> <NEWEST ledger>` with that new `mb_owner` URL. Use the
   newest ledger you have, even when you restore an older backup.
5. Render > `medbridge-saas-api` > Environment > `SAAS_DATABASE_URL` = the new `mb_owner` URL > Save, then
   Resume and Manual Deploy.
6. `bash scripts/prod/post-production-checks.sh`; sign in once with your own account; everyone else signs in
   again (the replay ends every session).
7. Data lost between the backup and the damage is gone: write down the window and tell Hark; the owner decides
   whether anyone must be told.

## 8. How much data can be lost, and how long a restore takes (free tier, honest numbers)

There is no service level here: no paid plan, no scheduled backup, nobody on call. These are the numbers the
current setup can actually give, so nobody promises more.

| | Recovery point (data that can be lost) | Recovery time (until people can sign in again) |
|---|---|---|
| Damage noticed within 6 hours, change history under 1 GB | Close to none: Neon instant restore goes back to a moment before the damage (section 7 step 1) | About 30 to 60 minutes of owner work once the owner starts (Neon restore, then section 7 step 6) |
| Damage noticed later, a deploy happened since the last weekly backup | Everything written since the Neon manual snapshot taken right before that deploy | About 1 to 2 hours of owner work (snapshot restore or section 7 steps 2 to 6) |
| Damage noticed later, otherwise | Everything written since the newest owner-held backup: **up to 7 days** with the weekly rhythm, more if a weekly backup was missed | About 1 to 2 hours of owner work: section 7 steps 2 to 6 (the monthly drill measures the restore part at about 30 minutes), plus the Render deploy and the free API's cold start |
| Neon project or account lost | As the row above (owner-held backups are the only copy outside Neon) | As the row above, plus creating the new Neon project (PRODUCTION-CUTOVER.md N3) |

What these numbers do not include: the time until someone notices, and the time until the owner is available.
Both are unbounded today. The restore itself is proven: CI job `backup-roundtrip` restores with the same
`scripts/review-restore.sh` that `scripts/prod/restore.sh` runs.

What a restore brings back and what it cannot:

- Deletions and revocations made after the restored backup, up to the NEWEST ledger, are applied again (section 7
  step 4); nothing newer than the newest ledger can be replayed. A real-user account deletion that was carried out
  writes a deletion tombstone, so it stays deleted after a restore. A deletion that was inside its grace period at
  backup time comes back as waiting, with its original end date; one requested after the backup must be asked again.
- The owner-id lock (migrations 0058 and 0070), the deletion ledger (0059 and 0070) and the account deletion
  functions come back exactly as on the source; CI compares every function, trigger, policy and index of the
  three migrations and checks that the lock still refuses on the restored copy. The protected flags travel with
  the backup. On the new database the "owner's terminal" is that database's own owner login (`mb_owner` of the
  new project), not the old one.
- Everything written after the newest backup (new accounts, bookings, uploads, messages) is gone. Section 7
  step 7 applies.

The review database (`medbridge-review-db`, Render free, synthetic data only) has no backups from Render at
all; its recovery point is the newest owner-run export (REVIEW-BACKUPS.md), and it expires 30 days after
creation whatever happens.
