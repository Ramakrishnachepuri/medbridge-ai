# Review scheduled jobs: setup, first run, turning off

For the owner. Added 30 December 2026 (wire-ux 10.16, branch `saas-wire-ux`). Scope: the **review**
database only. Synthetic data only, $0 (GitHub-hosted runner minutes, about 2 minutes a run).
Production is out of scope and must not be changed from here: the job entry point refuses `SAAS_ENV=prod`
(exit 2), and nothing below names a production URL or key.

## 1. What runs

`.github/workflows/review-jobs.yml` runs every day at 22:15 UTC (16:15 CST) and by hand
(Actions, review-jobs, Run workflow). It calls `python -m medbridge.saas.jobs run-due` as the role
`mb_job`, which runs each registered job and writes one `job.run` audit row per job:

| Job | Source | What it does |
|---|---|---|
| `retention_sweep` | P4.3 / gaps | the retention sweep the P4.3 admin button runs (`mb.job_retention_sweep()`) |
| `account_deletion_due` | gaps | never runs on review (reported unavailable, by design) |
| `rec_purge_due` | P5.L | empties the records library bin of what is due (`mb.rec_purge_due(limit)`) |
| `audit_anchor` | P5.S | records the audit chain head and appends one signed line to the anchor file |

Each run's anchor file is uploaded as the artifact `audit-anchor-<run id>` and kept **90 days**
(step "Keep the signed audit anchor", which runs even when an earlier step failed and warns, without
failing, when there is no file). Download it from the run page and keep it with your own records: it is
the copy outside the database that shows a cut or edited audit log.

The workflow does nothing unless the repository variable `REVIEW_JOB_SCHEDULER` is `on`.

## 2. One-time setup

### 2.1 A job login on the review database

Run as the review database **owner** (Render's default user), from your own computer:

```sql
CREATE ROLE mb_job_runner LOGIN NOINHERIT;
GRANT mb_job TO mb_job_runner;
```

Then set its password yourself with psql's `\password mb_job_runner`, so the password is hashed on your
machine. `mb_job_runner` can only `SET ROLE mb_job`; it is not the owner and not the API login
(`mb_api` is not a member of `mb_job`).

### 2.2 Secrets and the variable (GitHub, Settings, Secrets and variables, Actions)

| Name | Kind | Value |
|---|---|---|
| `REVIEW_JOB_DATABASE_URL` | secret | `postgresql://mb_job_runner:<password>@<review external host>/<db>?sslmode=require`. Never the owner URL, never production. |
| `REVIEW_AUDIT_ANCHOR_KEY` | secret | a random key of at least 32 characters that only you hold (for example `openssl rand -base64 48`). Never the production key. Keep a copy offline: you need it to check the anchor files later. Without it, `audit_anchor` is reported unavailable (audit outcome `denied`), not failed. |
| `REVIEW_JOB_SCHEDULER` | variable | `on` to run, anything else (or unset) to stay off |

### 2.3 The review database is closed to the outside

`render.review.yaml` sets `ipAllowList: []` on `medbridge-review-db`, so a GitHub runner cannot reach it
today and the run fails at the database connection. To use this workflow you would have to open external
access on the review database (Render dashboard, the database, Access Control). That is a decision for
you; the review stack does not open it. If you keep it closed, run the same command from a machine that
can reach the database instead:

```sh
cd backend
SAAS_ENV=review SAAS_FLAG_JOB_SCHEDULER=on SAAS_DATABASE_URL='<REVIEW_JOB_DATABASE_URL>' \
SAAS_AUDIT_ANCHOR_KEY='<key>' SAAS_AUDIT_ANCHOR_FILE=./review-audit-anchors.jsonl \
python -m medbridge.saas.jobs run-due
```

## 3. First-run checks

1. Run the workflow by hand. The run summary lists one JSON line per job.
2. `retention_sweep` and `rec_purge_due` say `"result": "ran"`; `account_deletion_due` says
   `unavailable` (review).
3. `audit_anchor` says `ran` and its `counts` carry `head_hash`. **On an empty database it fails by
   design** (`mb.audit_anchor_take` refuses "the audit log is empty", result `error`, exit 1). The review
   database has audit rows after its first sign-in, so this shows only on a brand-new database.
4. The run page has the artifact `audit-anchor-<run id>`. Check it with your key:
   ```sh
   cd backend
   SAAS_AUDIT_ANCHOR_KEY='<key>' python -c "import os; from medbridge.saas import audit_anchor as a; g, p = a.load('review-audit-anchors.jsonl', os.environ['SAAS_AUDIT_ANCHOR_KEY'].encode()); print(len(g), 'good', p)"
   ```
   One good line and no problems. A different key reports the line as a problem.
5. In the database, `SELECT entity_id, outcome FROM mb.audit_log WHERE action = 'job.run' ORDER BY id DESC LIMIT 4;`
   shows one row per job.

## 4. Turning it off

Set the variable `REVIEW_JOB_SCHEDULER` to `off` (or delete it). Scheduled runs then skip the job. To
remove access as well, delete the two secrets and, as the owner, `DROP ROLE mb_job_runner;`. Anchor
artifacts already uploaded stay until their 90 days end; anchor rows in the database are append-only and
stay.

## 5. Tests

* `backend/tests_render/test_review_workflows.py`: the workflow passes the key and file, uploads the anchor
  with `if: always()`, 90 days, a SHA-pinned `actions/upload-artifact`.
* `backend/tests_saas/test_wire_ux_jobs.py`: through `jobs.main` with `--only`, `rec_purge_due` runs;
  `audit_anchor` writes a signed line that holds with the key and fails with another, a second run appends,
  an empty audit log fails by design, no key is reported unavailable, and production is refused.
