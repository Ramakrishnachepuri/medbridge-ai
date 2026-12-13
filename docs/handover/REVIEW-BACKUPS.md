# Review database: backups, restore and the monthly renewal

Updated 13 December 2026 (M3, branch `saas-review`). Scope: the review database
`medbridge-review-db` (Render free PostgreSQL 16, synthetic data only). Render keeps **no backups**
of free databases and deletes them 30 days after creation (plus a 14-day grace period), so the
review keeps its own encrypted exports. Production is not involved.

## 1. What exists

| Piece | File | What it does |
|---|---|---|
| Export script | `scripts/review-export.sh` | `pg_dump` custom format of schemas `mb`, `mb_auth`, `mb_meta`, run **as `mb_definer` with row security on** (FORCE RLS hides rows from the owner); encrypts with `openssl enc -aes-256-cbc -pbkdf2 -iter 600000`; writes `*.dump.enc` and `*.dump.enc.sha256`; deletes the plain dump |
| Restore script | `scripts/review-restore.sh` | checks the sha256, **refuses (exit 2) any database that already has a MedBridge schema**, decrypts, creates the extensions and roles (`scripts/review-roles.sql`), `pg_restore --no-owner --single-transaction`, re-applies the definer ownership (`mb_meta.apply_definer_exemptions()`), prints the user count |
| Row counts | `scripts/review-table-counts.sh` | exact rows of every MedBridge table, used to compare source and target |
| Smoke | `scripts/review-smoke.py` | read-only checks of a live site; `--enrol` / `--signin` only on throwaway copies |
| Export workflow | `.github/workflows/review-export.yml` | **schedule (daily 21:30 UTC) and manual only, never on push.** Expiry check, size check, export, upload as artifact `review-db-export`, **kept 7 days** |
| Restore workflow | `.github/workflows/review-restore.yml` | **manual only.** First step fails unless you type `RESTORE`; downloads the latest (or a chosen) export and runs the restore script |
| CI proof | job `backup-roundtrip` in `.github/workflows/ci.yml` | on every push of `saas-review`: two separate PostgreSQL 16 servers with Render-like owners, seed + enrol on one, export, wrong passphrase refused, restore into the other, **identical row counts for every table**, a second restore refused, and all five accounts sign in again on the restored copy |

Expiry warnings (repository variable `REVIEW_DB_CREATED`, the date the current DB was created):
**9 days before expiry** the export run shows a warning; **3 days before** it shows an error and the
run fails, so GitHub emails you.

## 2. One-time setup in GitHub (10 minutes)

Repository **Settings > Secrets and variables > Actions**:

| Type | Name | Value |
|---|---|---|
| Secret | `REVIEW_DATABASE_URL` | Render > medbridge-review-db > Info > **External Database URL** |
| Secret | `REVIEW_DUMP_PASSPHRASE` | a new passphrase of 20+ characters. Keep a copy in your password manager: without it the backups cannot be opened |
| Variable | `REVIEW_DB_CREATED` | the database's creation date, `YYYY-MM-DD` |
| Variable (optional) | `REVIEW_WEB_URL`, `REVIEW_API_URL` | the two public URLs, for the twice-daily `review-health` check |

**Default-branch rule (important).** GitHub runs scheduled workflows, and lists manual
(`workflow_dispatch`) workflows in the Actions tab, only when the workflow file is on the
repository's **default branch** (`main`). The three review workflows live on `saas-review` today, so
they start working only after you merge them into `main` (a pull request with just
`.github/workflows/review-*.yml` and `scripts/review-*` is enough; it does not change production).
Hark does not touch `main`. Until then use section 4 from your own machine.

The external database access is open (password protected) because GitHub runner IP addresses change.

## 3. Monthly renewal of the free database

About 20 to 30 minutes, every 4 weeks (the export run warns you 9 days ahead).

1. **Fresh backup.** Actions > **review-export** > Run workflow (or section 4). Wait for green.
2. **Suspend the API** (Render > medbridge-review-api > Settings > Suspend). This matters: a running
   API seeds any new, empty database on start, and the restore then refuses it as "not empty".
3. Render: delete the old `medbridge-review-db` (one free database per workspace), then
   **Blueprints > your Blueprint > Manual Sync**. Render creates a new empty `medbridge-review-db` and
   points `SAAS_DATABASE_URL` at it.
4. Copy the new **External Database URL** into the GitHub secret `REVIEW_DATABASE_URL`, and set the
   variable `REVIEW_DB_CREATED` to today.
5. Actions > **review-restore** > Run workflow, type `RESTORE` (leave run id blank for the latest
   export). The run summary shows the restored user count and the total rows.
6. **Resume the API.** Sign in with any review account. Your password manager and authenticator
   entries keep working: the password hashes and encrypted authenticator secrets come back with the
   data, and `SAAS_TOTP_KEY` / `SAAS_FIELD_KEY` did not change (they belong to the API service, not
   to the database).

Clean start instead of a restore: skip step 5 and resume the API; it seeds fresh synthetic data.
Then repeat the enrolment ([REVIEW-DEPLOY.md](REVIEW-DEPLOY.md), section 6); old authenticator
entries stop working.

## 4. Running the scripts from your own machine

Needs PostgreSQL 16 client tools (`psql`, `pg_dump`, `pg_restore`), `openssl` and bash (Linux, macOS,
or WSL on Windows).

```bash
# export (prints the path of the encrypted file)
DATABASE_URL='<External Database URL>' DUMP_PASSPHRASE='<passphrase>' bash scripts/review-export.sh export
# restore into a NEW, EMPTY database only
DATABASE_URL='<new External Database URL>' DUMP_PASSPHRASE='<passphrase>' bash scripts/review-restore.sh export/medbridge-review-<stamp>.dump.enc
# compare
bash scripts/review-table-counts.sh '<url>'
```

Keep `.dump.enc` files in a private place; delete them when they are no longer needed.

## 5. What a backup does not contain

- `SAAS_JWT_SECRET`, `SAAS_TOTP_KEY`, `SAAS_FIELD_KEY`: they live in Render's API environment. Without
  the same `SAAS_FIELD_KEY` and `SAAS_TOTP_KEY`, a restored database's encrypted fields and
  authenticator secrets cannot be read ([PROVIDER-SWITCH.md](PROVIDER-SWITCH.md)).
- Cluster-wide roles: the restore script recreates them (`scripts/review-roles.sql`).
- Anything outside the three MedBridge schemas.
