# Review environment: switching hosts (no lock-in)

Updated 13 December 2026 (M3). Render-specific settings live **only** in `render.review.yaml`.
Everything else is plain and runs on any host: the Dockerfiles, `docker-compose.saas.yml`, the
scripts, the app. The CI job `docker` builds both images and runs the whole stack with a health check
on every push of `saas-review`; the job `backup-roundtrip` proves a dump moves between two separate
PostgreSQL servers.

## 1. The portable pieces

| Piece | File | Notes |
|---|---|---|
| API image | `docker/saas-api.Dockerfile` | Python 3.12 slim, `requirements-saas.txt`; start = migrations + seed + review bootstrap + uvicorn (same as Render); container health check on `/api/v2/health`; retriever `keyword` by default (no model download) |
| Web image | `docker/saas-web.Dockerfile` + `docker/nginx-saas.conf` | `npm run build:review`, served by nginx with the same headers and rewrites as `render.review.yaml`; proxies `/api/` and `/review/enrol` to the API so the browser sees **one origin** (no CORS) |
| Database | any PostgreSQL **16+** | the app expects a normal owner role with `CREATEROLE` (no superuser, no BYPASSRLS), what managed services give; `docker/pg-init/01-owner.sh` creates exactly that |
| Whole stack | `docker-compose.saas.yml`, `.env.saas.example` | `docker compose -f docker-compose.saas.yml --env-file .env.saas up --build`, then http://localhost:8080 |
| Data | `scripts/review-export.sh`, `scripts/review-restore.sh` | plain `pg_dump` / `pg_restore`, see [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) |

(`docker/api.Dockerfile`, `docker/frontend.Dockerfile` and `docker-compose.yml` are the older v1.1
single-user app; they have no `/api/v2` and are not part of the review stack.)

## 2. API environment on any host

| Variable | Value |
|---|---|
| `SAAS_ENV` | `review` |
| `AUTH_PROVIDER` | `local` |
| `SAAS_DATABASE_URL` | owner URL of the new database |
| `SAAS_JWT_SECRET` | any new 32+ character secret (everyone simply signs in again) or Render's value |
| `SAAS_TOTP_KEY` | **copy from Render** (else restored authenticator secrets cannot be read; everyone re-enrols) |
| `SAAS_FIELD_KEY` | **copy from Render** (else restored names, notes and other encrypted fields are unreadable; there is no recovery) |
| `SAAS_ALLOWED_ORIGINS` | the web origin when web and API are on different origins; may stay as is behind the nginx proxy |
| `SAAS_COOKIE_SAMESITE` | `strict` behind one origin (the nginx layout); `none` when web and API are on different sites |
| `SAAS_ROBOTS` | `noindex` |
| `SAAS_TRANSCRIBER`, `SAAS_NOTE_PROVIDER`, `SAAS_NOTE_FALLBACK`, `SAAS_ASSISTANT_RETRIEVER` | `mock`, `mock`, `none`, `faiss` (needs `python -m medbridge.hosted.build_index --fetch-model` at build) or `keyword` |
| `REVIEW_BOOTSTRAP_TOKEN` | only while enrolling; empty afterwards |

Static build: `VITE_API_BASE` (empty behind the nginx proxy, else the API URL) and `VITE_REVIEW_ENV=1`
(the `build:review` script sets it).

## 3. Steps to move (about 30 minutes)

1. Export from Render ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md)).
2. Create an empty PostgreSQL 16+ database on the new host, owned by a `CREATEROLE` login role.
3. Restore into it with `scripts/review-restore.sh`.
4. Read `SAAS_TOTP_KEY` and `SAAS_FIELD_KEY` from Render (API > Environment > reveal) and set them,
   with the rest of section 2, on the new host. Keep them out of Git and chat.
5. Start the containers (or any process manager running the same start command).
6. Check: `BASE=https://<new web> API_BASE=https://<new api> python3 scripts/review-smoke.py`
   (read-only). Sign in with one review account.
7. Only when everything works: suspend, then delete, the Render resources.

## 4. Swapping one part only

| From / to | Change |
|---|---|
| Render API to any container host or VM | deploy `docker/saas-api.Dockerfile` with section 2 and point it at the database |
| Render static to any static host | `npm run build:review` with `VITE_API_BASE`, copy headers and rewrites from `render.review.yaml` |
| Render PostgreSQL to any PostgreSQL 16+ | export, restore, change `SAAS_DATABASE_URL` |
| Two origins to one origin | use the nginx proxy layout; set `SAAS_COOKIE_SAMESITE=strict` |

## 5. Paid providers (F0)

Switching a service to a paid provider (database plan, document storage bucket, AI, OCR, speech, email, monitoring,
backup, payments) follows the activation checklist and the per-service rollback in
[PROVIDERS-F0.md](PROVIDERS-F0.md) section 4. Every F0 variable defaults to today's provider, so moving hosts needs
none of them.

