# MedBridge review stack: maintenance handover

For developers taking over. Updated 13 December 2026 (M3, branch `saas-review`). Scope: the review
environment and its portable Docker stack. Synthetic data only, $0. Production
(`medbridge.rsprsai.com`, Render `medbridge-api-f8n7`, Netlify, DNS, root `render.yaml`) is out of
scope and must not be changed from here.

## 1. Components

| Component | What it is | Where defined |
|---|---|---|
| PostgreSQL 16 | data, RLS, audit chain | Render free DB, or `db` in `docker-compose.saas.yml` |
| Migrations + seed | `db/migrations/*.sql` (0010 non-superuser owner, 0011 review env, 0012 notices), `db/seed/*.sql`, runner `medbridge.saas.migrate` | repo |
| SaaS API | FastAPI `medbridge.saas.app:create_app`, uvicorn, 1 worker, health `/api/v2/health` | `render.review.yaml`, `docker/saas-api.Dockerfile` |
| Review accounts | `medbridge.saas.review`: invite list, one-time enrolment (`/review/enrol`), sign-in `POST /api/v2/auth/review/login` (email + password + TOTP) | repo |
| Static workspaces | `npm run build:review` to `frontend/dist-review` (`VITE_REVIEW_ENV=1`: REVIEW banner, review sign-in, MedBridge burgundy brand; patient health tools in local-only mode) | Render static site, or nginx in `docker/saas-web.Dockerfile` |
| nginx (Docker only) | static files, `/api` proxy, headers | `docker/nginx-saas.conf` |
| Export / restore | `scripts/review-export.sh`, `review-restore.sh`, `review-verify-export.sh`, `review-roles.sql`, `review-backup-role.sql` (read-only `mb_backup` login), `review-table-counts.sh`, TLS guard `review-dburl.sh`; run by the owner from their own computer | [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) |
| Smoke test | `scripts/review-smoke.py` (stdlib only) | repo |
| Local API for tests | `scripts/review-local-api.sh` (same start sequence as Render) | repo |
| GitHub workflows | `review-health` (schedule / manual only); `review-export` and `review-restore` are not used (database closed to the internet) | `.github/workflows/` |
| CI jobs | `render-yaml`, `backup-roundtrip`, `docker`, `e2e-review` (plus all earlier jobs) | `.github/workflows/ci.yml` |

Every API variable is listed in [SAAS-ENV.md](SAAS-ENV.md); the review values are in
[REVIEW-DEPLOY.md](REVIEW-DEPLOY.md), section 3.

## 2. Install

| Target | Steps | Time |
|---|---|---|
| Render | [REVIEW-DEPLOY.md](REVIEW-DEPLOY.md) sections 1 to 7 | about 1 hour the first time |
| Any machine with Docker | `cp .env.saas.example .env.saas`, fill it, `docker compose -f docker-compose.saas.yml --env-file .env.saas up --build`, open http://localhost:8080, enrol at http://localhost:8080/review/enrol | 15 min |
| Developer laptop without Docker | local PostgreSQL 16, then `SAAS_DATABASE_URL=... REVIEW_BOOTSTRAP_TOKEN=... scripts/review-local-api.sh` and `VITE_API_BASE=http://127.0.0.1:8766 npm run build:review && npx vite preview --outDir dist-review --port 4180` | 20 min |

## 3. Tests

| What | Command | Where it runs |
|---|---|---|
| Blueprint and workflow guards | `cd backend && python -m pytest tests_render -v` (needs `pyyaml`, `pytest`) | CI job `render-yaml` |
| Review site e2e (six browsers, one worker) | `VITE_API_BASE=http://127.0.0.1:8766 npm run build:review`, then `SAAS_DATABASE_URL=<empty PG16 db> PW_BROWSERS=chromium,mobile,firefox,webkit,iphone,tablet npm run test:e2e:review` (`REVIEW_E2E_RESET=1` for local reruns) | CI job `e2e-review` |
| Prescription notices e2e (M10 track RX) | email off: runs inside `test:e2e:review` (`REVIEW_E2E_RX=1`, Chromium, Pixel 7, Firefox; public check on, in-app notice on, email off). Email on: `npm run test:e2e:review:rx-email` after a same-origin build (`VITE_API_BASE=/ npm run build:review`); it needs the https same-origin layout (`REVIEW_E2E_SAME_ORIGIN=1`) for the links in the email and starts the local fake Resend (`scripts/fake-resend.mjs`, loopback only, never a real host). Not in CI yet: CI's `e2e-review` job is the cross-origin http layout | local; email-off part in CI job `e2e-review` |
| Backup round trip | see the job steps; uses the real scripts | CI job `backup-roundtrip` |
| Docker stack | `docker compose -f docker-compose.saas.yml -f docker/compose.ci.yml up -d` + smoke | CI job `docker` |
| Bundle guard | `node scripts/check-bundle.mjs dist-review review` (runs inside `build:review`); production builds fail if review code leaks in | every build |

The review e2e signs in for real, so it respects the server's limits: one use per authenticator
code (the helper waits for a fresh 30-second step), 5 tries per account per 5 minutes and 30 per IP
per 15 minutes. Do not add sign-in attempts to `e2e-review/review.spec.ts` without recounting them.

## 4. Upgrade

| What | How | How often | Time |
|---|---|---|---|
| App code | push to `saas-review`, wait for green CI, then Render **Manual Deploy** (auto-deploy is off) or `docker compose build && up -d` | per release | 5 to 10 min |
| Schema | add `db/migrations/NNNN_name.sql`; never edit an applied file (the runner refuses checksum drift); end with `SELECT mb_meta.apply_definer_exemptions();` if it adds RLS tables, definer functions or owner-run views; migrations run at API start | per change | 10 min + review |
| Python packages | bump pins in `requirements-saas.txt`, run `tests_saas` and the review jobs | monthly security check | 30 min |
| Node packages | `npm outdated`, bump, `npm run build:review`, unit + e2e | monthly check | 30 to 60 min |
| Base images | `python:3.12-slim`, `node:22-alpine`, `nginx:1.27-alpine`, `postgres:16-alpine`: rebuild for patches | monthly | 10 min |
| PostgreSQL major | new DB with the new `postgresMajorVersion`, export and restore; test with the CI jobs first | yearly at most | 1 hour |

## 5. Routine maintenance calendar

| Task | How often | Time | How |
|---|---|---|---|
| Manual encrypted export + verify (open your `/32`, export, close) | weekly | 10 min | [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md), section 3 |
| Database size under 800 MB | monthly | 1 min | Render > database > Metrics (disk usage) |
| Renew the free DB (expires 30 days after creation) | every 4 weeks (calendar reminder at day 25) | 25 to 35 min | [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md), section 4 |
| Check Networking has no allowed address left open | after every backup or restore | 1 min | Render > database > Networking |
| Render usage: instance hours (750), bandwidth (5 GB), pipeline minutes (500); **no card linked** | monthly | 5 min | Render Billing > Monthly Included Usage |
| Dependency and base image updates | monthly check | 30 to 60 min | developer |
| Rotate the dump passphrase and the `mb_backup` password | every 6 months or when someone leaves | 10 min | new passphrase in the password manager (keep the old one while old exports exist); `\password mb_backup` as owner |
| Rotate `SAAS_JWT_SECRET` | when someone leaves, or every 6 months | 5 min | change it in Render, restart; everyone signs in again |
| Re-issue a lost password or authenticator | as needed | 5 min | add `REVIEW_BOOTSTRAP_TOKEN`, Re-issue that email, remove the token |
| Audit chain check | monthly | 5 min | `python -m medbridge.saas.audit_verify` against the DB |
| Remove a tester's access | as needed | 5 min | re-issue the account so the old password and authenticator stop working |

## 6. Known limits and gotchas

- The free API sleeps after 15 minutes; the first request takes about a minute.
- No shell on Render free: everything runs from the start command or GitHub Actions.
- FORCE RLS means the owner sees nothing with plain `psql`; use `SET ROLE mb_definer;` for admin reads.
- Roles are cluster-wide: test restores on a separate server, not just a new database (CI does).
- A non-superuser owner (Render, and the CI job that imitates it) cannot run `DROP DATABASE ... WITH
  (FORCE)` while an **autovacuum worker** is on that database: the worker has no role
  (`pg_stat_activity.usesysid` is NULL), so PostgreSQL refuses "permission denied to terminate
  process". The test teardown (`tests_saas/conftest.py`, `_drop_database`) therefore waits, bounded,
  for `pg_stat_activity` to clear before dropping, with a short retry as backup. Do not "fix" this
  by granting `pg_signal_backend` or superuser to the owner.
- The database's external access is open (password protected) so GitHub can run the export. If you
  stop using the export, set `ipAllowList: []`.
- Web and API are on two `onrender.com` sites (`onrender.com` is on the Public Suffix List, so each
  subdomain is its own site), so the refresh cookie is `SameSite=None; Secure; Partitioned` and the API
  answers the CSRF bootstrap (`/api/v2/auth/session`) only for the origin in `SAAS_ALLOWED_ORIGINS`.
  Partitioned (CHIPS) cookies are kept by Chrome and Edge even when third-party cookies are blocked,
  and Firefox keeps them in its per-site partition. Browsers that block every third-party cookie,
  partitioned or not (Safari by default, and any browser set to "block all cookies"), refuse it: there
  a reload shows the sign-in again and a session lasts the 10-minute access token, exactly as before
  DEC-7 (nothing breaks, nothing is stored instead). Putting web and API on one site (a custom domain
  for both, or a same-origin `/api` proxy) fixes this; see
  [../security/session-persistence.md](../security/session-persistence.md).
- On review the scripted AI (scribe draft, prescription suggestions) answers "AI unavailable" by
  design (simulation runs only in `demo` and `test`). The doctor assistant uses the local FAISS index.
- The one-time enrolment page shows secrets once. Treat its screen as sensitive.
- GitHub runs scheduled and manual workflows only from the default branch (`main`); see
  [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md), section 2.
