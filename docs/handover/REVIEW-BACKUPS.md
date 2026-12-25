# Review database: backups, restore and the monthly renewal

Updated 13 December 2026 (M3, branch `saas-review`); restore gate 15 December 2026 (M9 revoke, migration 0024). Scope: the review database
`medbridge-review-db` (Render free PostgreSQL 16, synthetic data only). Render keeps **no backups**
of free databases and deletes them 30 days after creation (plus a 14-day grace period), so the
review keeps its own encrypted exports. Production is not involved.

**Secrets rule.** The database URLs, the backup password and the dump passphrase go into **your
password manager only**. Never paste them into Hark, a chat, an email, a ticket or a screenshot.
Hark never needs them: you run every step below yourself.

## 1. Safeguards and what each one does

| Safeguard | Where | What it does |
|---|---|---|
| External access closed | `render.review.yaml`: `ipAllowList: []` (CI checks it stays empty) | Nobody on the internet can even try a password. The API still reaches the database over Render's private network. For a backup you open only **your own** address (`/32`) for a few minutes and close it again (section 3) |
| Encrypted connections | `scripts/review-dburl.sh`, used by every database script | A remote URL without `sslmode` gets `sslmode=require`; `disable`, `allow` or `prefer` are refused (exit 5) before connecting; after connecting the script checks `pg_stat_ssl` and refuses a session that is not encrypted. `REVIEW_DB_SSLROOTCERT=system` switches to `verify-full` (see 6) |
| Encrypted API to database hop | `render.review.yaml`: `SAAS_DB_SSLMODE=require` | The API adds `sslmode=require` to its internal database URL and refuses to start with a weaker one |
| Read-only backup login | `scripts/review-backup-role.sql` (`mb_backup`) | Reads every row (one SELECT-only policy per table, for this login only), cannot write, cannot switch to any MedBridge role, read-only transactions by default, 3 connections at most. You set its password; nobody else ever sees it |
| No partial backups | `scripts/review-export.sh` | Refuses (exit 4) and names the table when the login cannot read every row of every MedBridge table |
| Encrypted backups | `scripts/review-export.sh` | `openssl enc -aes-256-cbc -pbkdf2 -iter 600000` with **your** passphrase; the plain dump is deleted at once; `.sha256` checksum and `.counts` row counts beside it |
| Safe restore | `scripts/review-restore.sh` | Checks the checksum, **refuses (exit 2) any database that already has MedBridge data**, restores in one transaction, and leaves the copy **sealed** (M9 revoke, below) |
| Restore gate (M9, migration 0024) | `scripts/review-restore-seal.sql`, `scripts/review-replay.sh`, `scripts/review-ledger.sh` | The seal is written **before** the data arrives (schema `mb_gate`, never inside a backup). While sealed the API **refuses to start**, `/api/v2/health` answers 503 `restore_pending` and every request gets 503. `review-replay.sh` replays the **newest** ledger (every deletion tombstone and revocation record since the backup), checks each one is in force, ends every session that came back with the backup and only then removes the seal, in one transaction; any error leaves it sealed (exit 6). Running it again changes nothing |
| Verification | `scripts/review-verify-export.sh`, `scripts/review-table-counts.sh` | Opens an export without any database (checksum, passphrase, table list); exact row counts to compare after a restore |
| Smoke test over HTTPS | `scripts/review-smoke.py` | Refuses plain `http://` to anything but `localhost` |
| CI proof | job `backup-roundtrip` in `.github/workflows/ci.yml` | Two PostgreSQL 16 servers with Render-like owners that **reject every non-TLS connection**; the backup role is created and shown to add no privilege to any other role (one checksum over every policy, grant, role and RLS flag, before and after); 13 write and role-switch attempts by `mb_backup` fail with "permission denied"; export as `mb_backup`; plain text, a wrong passphrase, a partial export and a non-empty target are refused; identical row counts for every table; all five accounts sign in again on the restored copy |

### Why the backup login works this way (and its limits)

Render's owner login is not a superuser (it has CREATEROLE, not BYPASSRLS), and every MedBridge
table has FORCE ROW LEVEL SECURITY, which even hides rows from the owner. Tested on PostgreSQL 16
with exactly that kind of owner:

- `GRANT pg_read_all_data TO ...` is **refused** ("Only roles with the ADMIN option on role
  pg_read_all_data may grant this role"), and it would not get past row security anyway.
- `CREATE ROLE ... BYPASSRLS` is **refused** ("Only roles with the BYPASSRLS attribute may create
  roles with the BYPASSRLS attribute").
- What works: a normal login `mb_backup` with SELECT grants and one `FOR SELECT TO mb_backup USING
  (true)` policy per table. Row security stays on and forced everywhere. Its dump was byte-for-byte
  the same as the owner's (apart from pg_dump's random session key), and the restore had identical
  row counts in all 56 tables (the schema at that time, M3; 87 tables at migration 0044, see section 2 step 4).

Limits that remain, plainly:

- `mb_backup` can **read everything** in the review database, including password hashes and the
  encrypted columns (as ciphertext). That is what a backup is. The encryption keys
  (`SAAS_FIELD_KEY`, `SAAS_TOTP_KEY`) are not in the database, so a stolen backup or backup login does
  not reveal names, notes or authenticator secrets.
- The **owner** URL is still needed for: the one-time setup (section 2), every restore, and the
  monthly renewal. Keep it in the password manager and use it only for those.
- After a migration that adds a table, the export refuses until you run the setup file again
  (it tells you the table name). The API itself is not affected. **M4** (migration 0013, the Clinic
  and Admin workspace) adds five tables (`member_invitations`, `clinic_settings`,
  `schedule_exceptions`, `appointment_checkins`, `payment_refunds`): after deploying M4, run section 2
  step 4 again (the password stays as it is). **M6** (migration 0015, provider adapters) adds one more,
  `notification_outbox`: run step 4 again after deploying M6 too. **M9 revoke** (migration 0024) adds
  `revocation_records`, which belongs to the internal `mb_definer` role (append-only); the setup file
  covers it in its own block (it switches to `mb_definer` for that table only): run step 4 again after
  deploying it. The setup file now also checks at the end that every
  table is fully readable and stops with the table names if one is not. The tests
  `backend/tests_saas/test_backup_coverage.py` prove this on the migrated schema.
- Render's dashboard does not create or show this login; it exists only inside the database.
  Render's own docs do not say whether custom logins may connect from outside; PostgreSQL itself
  allows it and Render checks only the network rule and the password, but confirm it the first
  time (section 2, step 6). If it is refused, export with the owner URL instead (the script still
  dumps as the internal `mb_definer` role, with all rows) and tell Hark.

## 2. One-time setup after the first deploy (15 minutes)

Needs, on your own computer: PostgreSQL 16 client tools (`psql`, `pg_dump`, `pg_restore`; on
Windows use WSL), `openssl`, `bash`, and a copy of the repository on branch `saas-review`.

1. **Your address.** Open https://ifconfig.me (or `curl -4 https://ifconfig.me`) and note the IPv4
   address, for example `203.0.113.7`.
2. **Open the door for yourself only.** Render > `medbridge-review-db` > **Networking** (on the
   Info page) > add a source `203.0.113.7/32` (your address plus `/32`, which means exactly one
   address), description `owner temporary` > Save. Do **not** add `0.0.0.0/0`.
3. **Owner URL.** Render > `medbridge-review-db` > **Connect** > External > copy the **External
   Database URL** straight into a new password-manager entry `MB review DB owner URL`.
4. In a terminal in the repository folder, load it without it going into your shell history:
   ```bash
   read -rs OWNER_URL && export OWNER_URL      # paste, press Enter (nothing is shown)
   psql "$OWNER_URL?sslmode=require" -v ON_ERROR_STOP=1 -f scripts/review-backup-role.sql
   ```
   Expected last line: `mb_backup ready: read-only on 87 tables; now set its password ...` for a
   database at migration 0044 (the M10 batch build `1a35c3e`). The number grows when a migration adds a
   table: 56 after 0012, 61 after 0013, 62 after 0015, 65 after 0021, 66 after 0024, 79 after 0029,
   80 after 0030, 85 after 0031, 86 after 0040, 87 after 0041 (0043 and 0044 add none).
   **Read the real number** of your database, rather than trusting this page, with either:
   ```bash
   bash scripts/review-table-counts.sh "$OWNER_URL" | wc -l      # one line per table
   psql "$OWNER_URL?sslmode=require" -tAc "SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname IN ('mb','mb_auth','mb_meta') AND c.relkind IN ('r','p')"
   ```
   Both must equal the number in the `mb_backup ready` line. Which migrations a database has applied:
   `psql "$OWNER_URL?sslmode=require" -tAc "SELECT max(version) FROM mb_meta.schema_migrations WHERE version LIKE 'migrations/%'"`.
5. **Backup password.** Let your password manager generate a 32+ character password (letters and
   digits only), save it as `MB review backup password`, then:
   ```bash
   psql "$OWNER_URL?sslmode=require" -c '\password mb_backup'   # paste it twice when asked
   ```
   psql hashes it on your computer before sending, so it never appears in any log.
6. **Backup URL.** In the password manager, create `MB review backup URL`: take the owner URL and
   replace the user and password, so it reads
   `postgresql://mb_backup:<backup password>@<same host>/<same database>`.
   Check it once:
   ```bash
   read -rs DATABASE_URL && export DATABASE_URL   # paste the backup URL
   psql "$DATABASE_URL?sslmode=require" -tAc "SELECT current_user, (SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid())"
   ```
   Expected: `mb_backup|t`.
7. **Dump passphrase.** Generate a 24+ character passphrase, save it as `MB review dump passphrase`.
   Without it no backup can ever be opened; Hark cannot recover it.
8. **Close the door.** Render > `medbridge-review-db` > Networking > delete the `/32` rule > Save.
   Then `unset OWNER_URL DATABASE_URL`.

## 3. Manual export (10 minutes; weekly, and always before the monthly renewal)

1. Note your current address (section 2, step 1) and add it as `/32` in Render > database >
   **Networking** (section 2, step 2). Your address can change between days; always check.
2. Run:
   ```bash
   read -rs DATABASE_URL && export DATABASE_URL         # paste MB review backup URL
   read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE   # paste MB review dump passphrase
   bash scripts/review-export.sh ~/mb-review-backups    # prints the path of the .dump.enc file
   ```
   It writes five files: `medbridge-review-<time>.dump.enc` (the encrypted backup),
   `.dump.enc.sha256` (checksum), `.dump.enc.counts` (row count per table, not secret), and
   `medbridge-review-<time>.ledger.enc` + `.sha256` (M9 revoke: the restore ledger, every deletion
   tombstone and revocation record, ids and times only, encrypted with the same passphrase).
   A line "note: exporting with the owner login" means you pasted the owner URL by mistake: it still
   works, but use the backup URL next time.
3. **Verify** (no database needed):
   ```bash
   bash scripts/review-verify-export.sh ~/mb-review-backups/medbridge-review-<time>.dump.enc
   ```
   Expected: `export OK: 87 tables with data entries, ...` for a database at migration 0044. The number
   must equal the line count of the `.counts` file beside the export (`wc -l < <file>.dump.enc.counts`),
   which the script also checks; it is the real table count of the database you exported (step 4 above).
4. **Close the door**: delete the `/32` rule in Networking. `unset DATABASE_URL DUMP_PASSPHRASE`.
5. Keep the three files in a private place (for example your own cloud drive). They are encrypted,
   but do not share them. Delete exports older than a few weeks.

Exit codes: `5` plain-text connection refused, `4` the login cannot read every table (run the
setup file again as owner, section 2 steps 2 to 4 and 8), `1` other error (message shown).

## 4. Restore into a fresh free database (the monthly renewal, 25 to 35 minutes)

The free database expires 30 days after creation. Put a calendar reminder at **day 25**.

1. **Fresh export and verify** (section 3). Keep the passphrase at hand.
2. **Suspend the API**: Render > `medbridge-review-api` > Settings > **Suspend**. Important: a
   running API seeds a new, empty database on start, and the restore then refuses it as not empty.
3. **New database.** Render: delete the old `medbridge-review-db` (a workspace has one free
   database), then **Blueprints > your Blueprint > Manual Sync**. Render creates a new, empty
   `medbridge-review-db`, again **closed** to the internet (`ipAllowList: []`), and points the
   API's `SAAS_DATABASE_URL` at it.
4. **Open the door** on the **new** database: Networking > your `/32` (section 2, steps 1 to 2).
5. Copy the new **External Database URL** into the `MB review DB owner URL` entry (replace the old one).
6. **Restore** (owner URL; the backup login cannot restore):
   ```bash
   read -rs DATABASE_URL && export DATABASE_URL         # paste the NEW owner URL
   read -rs DUMP_PASSPHRASE && export DUMP_PASSPHRASE
   bash scripts/review-restore.sh ~/mb-review-backups/medbridge-review-<time>.dump.enc
   ```
   Expected last line: `restored users=13, all synthetic=true` (the number may differ), then
   `SEALED: the API stays closed until scripts/review-replay.sh <newest ledger> succeeds`.
   Exit `2` = the database is not empty (step 2 was missed: delete it and repeat from step 3).
6b. **Replay and open (M9 revoke).** The restored copy is sealed: the API will not start on it. Replay
   the **newest** ledger, which is the `.ledger.enc` beside your **newest** export (for the monthly
   renewal that is the export you just restored; after restoring an OLDER export, still use the newest
   ledger, or run `bash scripts/review-ledger.sh "<old database URL>" > ledger.json` on the old database
   if it is still reachable). Same owner URL and passphrase:
   ```bash
   bash scripts/review-replay.sh ~/mb-review-backups/medbridge-review-<newest time>.ledger.enc
   ```
   Expected: `replayed: {...}` and `restore gate open: start (resume) the API now`. Anything else (exit
   6) means nothing changed and the database stays sealed; do not resume the API, and tell Hark the
   message. The replay re-applies every delete (Your data, a single report or medicine, a draft
   prescription item) and every revocation (a doctor's access, a family link, a consent, a staff
   invitation, a voided prescription) made since that backup, never one of a later re-grant, and signs
   every device out: everyone signs in again, and a doctor approves a restored draft only with a fresh
   sign-in and authenticator code.
7. **Compare row counts** with the export:
   ```bash
   bash scripts/review-table-counts.sh "$DATABASE_URL" | diff ~/mb-review-backups/medbridge-review-<time>.dump.enc.counts - && echo "counts identical"
   ```
8. **Backup login on the new database**: the restore brought its policies back, but the new database
   server has a new, password-less login. Repeat section 2, steps 4 to 6 (`OWNER_URL` = the new
   owner URL), with a **new** backup password, and update `MB review backup password` and
   `MB review backup URL`.
9. **Close the door**: delete the `/32` rule. `unset DATABASE_URL DUMP_PASSPHRASE OWNER_URL`.
10. **Resume the API** (Settings > Resume). Open `https://<api>/api/v2/health` (expect
    `"database":"ok"`) and sign in with any review account. Your password-manager and authenticator
    entries keep working: password hashes and encrypted authenticator secrets came back with the
    data, and `SAAS_TOTP_KEY` / `SAAS_FIELD_KEY` belong to the API service, not to the database.
11. Move the calendar reminder to day 25 of the new database.

Clean start instead of a restore: skip steps 4 to 8 (and 6b), resume the API; it seeds fresh synthetic data.
Then repeat the enrolment ([REVIEW-DEPLOY.md](REVIEW-DEPLOY.md), section 6) and section 2 here;
old authenticator entries stop working.

## 5. GitHub workflows (not used)

`.github/workflows/review-export.yml` and `review-restore.yml` exist but are **not part of the
setup**: the database is closed to the internet and GitHub runner addresses change, so they could
only work if external access were open to everyone, which the review does not do. GitHub also runs
scheduled and manual workflows only from `main`, which Hark does not touch. Do not store database
URLs in GitHub secrets. `review-health.yml` (HTTP checks of the public site) is unaffected.

## 6. Stricter certificate check (optional)

The scripts use `sslmode=require`: always encrypted, as Render requires. Render does not document
which authority signs its external certificates. To also verify the certificate and host name, set
`export REVIEW_DB_SSLROOTCERT=system` before running a script (needs PostgreSQL 16 client tools; uses
your computer's trusted authorities, `sslmode=verify-full`). If the connection then fails with a
certificate error, unset it and keep `require`. Render's internal network (API to database) uses
self-signed certificates, so the API uses `require`.

## 7. What a backup does not contain

- `SAAS_JWT_SECRET`, `SAAS_TOTP_KEY`, `SAAS_FIELD_KEY`: they live in Render's API environment. Without
  the same `SAAS_FIELD_KEY` and `SAAS_TOTP_KEY`, a restored database's encrypted fields and
  authenticator secrets cannot be read ([PROVIDER-SWITCH.md](PROVIDER-SWITCH.md)).
- Database logins and their passwords: the restore recreates the roles (`scripts/review-roles.sql`);
  you set the backup password again (section 4, step 8).
- Anything outside the three MedBridge schemas.
