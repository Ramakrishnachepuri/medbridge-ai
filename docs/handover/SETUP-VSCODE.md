# Setting up MedBridge in VS Code (any operating system)

> Synthetic data only. Never put a real person's name, health detail, password or key into a local database, a test or a screenshot.

This page takes a fresh machine to a running SaaS API, a running web app and passing test suites, the same way CI runs them (`.github/workflows/ci.yml`). Commands are shown for **bash** (macOS, Linux, Git Bash on Windows). Where PowerShell differs, the PowerShell form follows. Windows-only problems (line endings, long paths, execution policy) are in [SETUP-WINDOWS.md](SETUP-WINDOWS.md); do its section 2 before you clone on Windows.

## 1. Prerequisites (versions come from the repository)

| Tool | Version | Where the version comes from |
|---|---|---|
| Git | any recent | |
| Node.js | **22**, at least 22.13.0 | `.nvmrc` (`22`), `frontend/package.json` `"engines": {"node": ">=22.13.0"}`, CI `node-version: "22"`, Render `NODE_VERSION` `22` |
| Python | **3.12** (64-bit) | CI `python-version: "3.12"`, Render `PYTHON_VERSION` `3.12.8` (`render.review.yaml`, `render.production.yaml`). `backend/pyproject.toml` says `>=3.11`, but the pinned `numpy==2.5.5` needs 3.12 |
| PostgreSQL | **16** (server and `psql` client) | CI service image `postgres:16`, `docker-compose.saas.yml` `postgres:16-alpine`, Neon project for production on Postgres 16 |
| VS Code | latest | |
| Docker (optional) | any recent | Only for the Docker stack (`docker-compose.saas.yml`) or as an easy way to run PostgreSQL 16 |

Pinned libraries: Python in `requirements-saas.txt` (API runtime), `requirements-saas-dev.txt` (tests, includes `requirements-dev.txt`), `backend/requirements-hosted.txt` (v1 hosted API); JavaScript in `frontend/package-lock.json` (Playwright `@playwright/test` `^1.65.2`, TypeScript `5.9`, Vite `^8.4.1`, vitest, eslint 9).

## 2. Clone

```bash
git clone https://github.com/Ramakrishnachepuri/medbridge-ai.git
cd medbridge-ai
code .
```

SaaS work happens on the SaaS branches (for example `saas-m10-final`). `main` is v1.1.1 production; do not push to it, and do not push to `saas-review` (the branch Render deploys for review) without the owner's approval.

## 3. Python virtual environment (SaaS API and its tests)

From the repository root:

```bash
python3.12 -m venv .venv
source .venv/bin/activate            # PowerShell: .\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements-saas-dev.txt
cd backend
# The doctor assistant's FAISS retriever needs the small ONNX query model (about 90 MB), once:
python -m medbridge.hosted.build_index --fetch-model
```

The model lands in `backend/.fastembed_cache/` (git-ignored; never commit it). If you only work on the v1 hosted API, follow [SETUP-WINDOWS.md](SETUP-WINDOWS.md) section 4 instead (`backend/requirements-hosted-dev.txt`).

## 4. Node and the frontend dependencies

```bash
cd frontend
npm ci
```

`npm ci` installs exactly what `package-lock.json` says. Never commit `node_modules`, `frontend/.pw-*.config.ts` or `frontend/.smoke-*/`.

## 5. Local PostgreSQL 16

The code defaults expect a server on **port 55432**: `SAAS_DATABASE_URL` defaults to `postgresql://postgres@127.0.0.1:55432/medbridge_saas` (`backend/medbridge/saas/settings.py`) and the tests default to `SAAS_TEST_ADMIN_URL=postgresql://postgres@127.0.0.1:55432/postgres` (`backend/tests_saas/conftest.py`). Either:

**Docker** (easiest):

```bash
docker run --name mb-pg16 -e POSTGRES_PASSWORD=<choose a local password> -p 55432:5432 -d postgres:16
```

**Native install**: install PostgreSQL 16 from https://www.postgresql.org/download/ and either run it on port 55432 or set the URLs below to your port.

Create the development database once:

```bash
psql "postgresql://postgres:<password>@127.0.0.1:55432/postgres" -c "CREATE DATABASE medbridge_saas"
```

This server is for synthetic data only. The tests create and drop their own throwaway databases on it.

## 6. Environment variables for local work

Every variable is listed with its default in [SAAS-ENV.md](SAAS-ENV.md). For local work you need very few, because `SAAS_ENV=dev` (the default) and `SAAS_ENV=test` use fixed, clearly labelled development keys (refused in every other environment):

| Variable | Local value | Why |
|---|---|---|
| `SAAS_ENV` | `dev` (default) or `review` for the review layout | `dev` mounts the development mailbox (`GET /api/v2/dev/mailbox`) for email sign-in codes |
| `SAAS_DATABASE_URL` | `postgresql://postgres:<password>@127.0.0.1:55432/medbridge_saas` | the migration owner |
| `SAAS_TEST_ADMIN_URL` | `postgresql://postgres:<password>@127.0.0.1:55432/postgres` | tests only: an admin login on a throwaway server |

Keep local values in your shell or in a git-ignored file (`.gitignore` ignores `.env` and `.env.*` except the two `.example` files). In PowerShell set one with `$env:SAAS_ENV="dev"` and clear it with `Remove-Item Env:SAAS_ENV`. Leave every `SAAS_FLAG_*` unset unless you are working on that feature: all of them are off by default.

## 7. Run the SaaS API

From `backend/` with the virtual environment active:

```bash
export SAAS_DATABASE_URL="postgresql://postgres:<password>@127.0.0.1:55432/medbridge_saas"
python -m medbridge.saas.migrate --seed          # migrations 0001 onwards, then the synthetic seed
uvicorn medbridge.saas.app:create_app --factory --host 127.0.0.1 --port 8766
```

Check http://127.0.0.1:8766/api/v2/health: it answers `{"status", "env", "database"}` with 200, or 503 when the database cannot be read. To start again from empty (dev and test only): `python -m medbridge.saas.migrate --reset --seed`. A migration file that changed after it was applied is refused (checksum drift); see [MAINTENANCE.md](MAINTENANCE.md) section 15.

## 8. Run the web app against your API

There are three useful layouts. The second is the one the review e2e suite tests, so prefer it when you change sign-in or anything the review site shows.

**8.1 UI only, no API (demo environment).** The SaaS pages run against an in-browser PostgreSQL (PGlite) with the synthetic seed:

```bash
cd frontend
npm run build:demo-env
npx vite preview --outDir dist-demoenv --base / --host 127.0.0.1 --port 4179
```

Open http://127.0.0.1:4179/patient.html (or `family.html`, `doctor.html`, `admin.html`). Nothing leaves the browser.

**8.2 Review layout (real API in review mode, invite-only sign-in).** This is exactly what `npm run test:e2e:review` starts (`frontend/playwright.review.config.ts`, `scripts/review-local-api.sh`). It needs bash (Git Bash on Windows).

```bash
# 1. an EMPTY throwaway database (the script migrates, seeds and bootstraps it)
psql "postgresql://postgres:<password>@127.0.0.1:55432/postgres" -c "CREATE DATABASE review_local"
# 2. the API in review mode on port 8766 (keys are generated for this run if you set none)
export SAAS_DATABASE_URL="postgresql://postgres:<password>@127.0.0.1:55432/review_local"
export REVIEW_BOOTSTRAP_TOKEN="<40 or more random characters, local only>"
bash scripts/review-local-api.sh 8766
# 3. in a second terminal: the review build pointed at that API, served on 4180
cd frontend
VITE_API_BASE=http://127.0.0.1:8766 npm run build:review
npx vite preview --outDir dist-review --base / --host 127.0.0.1 --port 4180
```

PowerShell for step 3: `$env:VITE_API_BASE="http://127.0.0.1:8766"; npm run build:review`. Then open http://127.0.0.1:8766/review/enrol, paste your bootstrap token, and scan each synthetic account's authenticator QR code with any authenticator app. Sign in at http://127.0.0.1:4180/. The script allows the origin `http://127.0.0.1:4180` by default (`SAAS_ALLOWED_ORIGINS`). Because the script generates new keys each run unless you export `SAAS_JWT_SECRET`, `SAAS_TOTP_KEY` and `SAAS_FIELD_KEY`, a restart with new keys makes earlier enrolments unreadable; start again with a fresh database.

**8.3 Vite dev server (hot reload).** `npm run dev` serves on http://localhost:5173 (`frontend/vite.config.ts`). `VITE_API_BASE` is read when Vite starts and is baked into builds, so restart after changing it. The dev server has no Content-Security-Policy meta tag (hot reload injects inline scripts), so check CSP-sensitive changes with a build (8.1 or 8.2).

## 9. Run each test suite

### 9.1 Backend

From `backend/` with the venv active.

| Suite | Command | Needs | CI job |
|---|---|---|---|
| Lint and format | `ruff check . && ruff format --check .` | | `backend`, `saas-backend` |
| SaaS, as a superuser | `SAAS_TEST_ADMIN_URL=postgresql://postgres:<password>@127.0.0.1:55432/postgres python -m pytest tests_saas -p no:cacheprovider` | PostgreSQL 16, the ONNX model (section 3) | `saas-backend` |
| SaaS, as a non-superuser owner (like Render and Neon) | create the role once (below), then `SAAS_TEST_ADMIN_URL=postgresql://owner_t:<its password>@127.0.0.1:55432/postgres python -m pytest tests_saas -p no:cacheprovider` | same | `saas-backend-nonsuperuser` |
| Blueprints and scripts guards | `python -m pytest tests_render -v -p no:cacheprovider` | `pyyaml`, `pytest` | `render-yaml` |
| v1 hosted API | `python -m pytest tests_hosted -v` | `backend/requirements-hosted-dev.txt` | `backend-hosted` |
| v1 legacy backend | `python -m pytest -v` (testpaths `tests`) and `python -m evals.run_evals --provider offline --min-pass` | `requirements-dev.txt` at the root | `backend` |

Non-superuser role (once, as the superuser; same statement as CI):

```sql
CREATE ROLE owner_t LOGIN CREATEROLE CREATEDB NOSUPERUSER NOBYPASSRLS PASSWORD '<a local-only password>';
```

Run both SaaS variants before you push a migration: row level security behaves differently for a superuser. One file: `python -m pytest tests_saas/test_m10_rx_notify.py -v`. The tests build one template database per run from `db/migrations` and `db/seed` and give every test a fresh copy, so two runs on one server do not clash.

### 9.2 Frontend unit tests

From `frontend/`:

```bash
npm run lint          # eslint: expect 0 errors; react-refresh/only-export-components warnings are expected
npm run typecheck     # tsc -b --noEmit
npm run parity        # TypeScript port vs the Python reference
npm run test:unit     # Node checks (scripts/unit.ts) then vitest run (src/**/*.test.ts)
npx vitest run src/saas/clinical/rxNotify.test.ts     # one file
```

### 9.3 Playwright

Install the browsers once:

```bash
npx playwright install chromium firefox webkit      # Linux CI machines: add --with-deps
```

Each suite has its own config, build and browser project names (`PW_BROWSERS`, comma-separated; default `chromium`):

| Suite | Build first | Run | Projects |
|---|---|---|---|
| v1 app | the four CI builds: `npm run build:demo`, `build:remote-test`, `build:preview`, `build:demo-env` | `npm run test:e2e:v2` | chromium, mobile, firefox, webkit, iphone, tablet |
| v1 remote contract (mocked server) | the same four builds | `npm run test:e2e:remote` | same six |
| Sandbox | the same four builds | `npm run test:e2e:sandbox` | same six |
| SaaS workspaces (mocked API and PGlite demo environment) | `npm run build:demo` and `npm run build:demo-env` | `npm run test:e2e:saas` | chromium, mobile, firefox, firefox-formfill, webkit, iphone, tablet, tablet-chromium, android-tablet, tz, tz-mobile |
| Review site against a real local API | `VITE_API_BASE=http://127.0.0.1:8766 npm run build:review` | `npm run test:e2e:review` | chromium, mobile, firefox, webkit, iphone, tablet |
| Prescription email (same-origin https) | `VITE_API_BASE=/ npm run build:review` | `npm run test:e2e:review:rx-email` | as above |

The review suite needs, like CI job `e2e-review`: `pip install -r requirements-saas.txt` in the active venv, an empty database owned by a **non-superuser** role, `SAAS_DATABASE_URL` pointing at it, and `REVIEW_E2E_ADMIN_URL` (a login that can create and drop databases on the same throwaway server; the harness snapshots and restores the database before every test). The CI setup is:

```sql
CREATE ROLE review_owner LOGIN CREATEROLE NOSUPERUSER NOBYPASSRLS PASSWORD '<local-only>';
CREATE DATABASE review_e2e OWNER review_owner;
```

Rules the suites follow (keep them): one worker for the review suite (shared accounts, one IP, single-use authenticator codes), no retries, no skips, no timeout increases. A failed test keeps a trace in `frontend/test-results/`; open it with `npx playwright show-trace <trace.zip>`.

## 10. VS Code

### 10.1 Extensions

The repository recommends these in `.vscode/extensions.json` (VS Code offers **Install All** when the folder opens): Python (`ms-python.python`), Python Debugger (`ms-python.debugpy`), Ruff (`charliermarsh.ruff`), ESLint (`dbaeumer.vscode-eslint`), Tailwind CSS IntelliSense (`bradlc.vscode-tailwindcss`), Playwright Test (`ms-playwright.playwright`), YAML (`redhat.vscode-yaml`, validates the Render Blueprints), GitHub Actions (`github.vscode-github-actions`) and Markdown Mermaid (`bierner.markdown-mermaid`, renders the diagrams in these docs).

Optional for SaaS work (not in the repository list): Vitest (`vitest.explorer`) to run vitest files from the Testing panel, and a PostgreSQL client of your choice to look at the local synthetic database.

### 10.2 Launch and debug configurations

The repository's `.vscode/launch.json` covers the v1 hosted API and the Vite dev server only. For the SaaS, add these entries to your own `.vscode/launch.json` (the file is in the repository, so keep SaaS additions local unless you mean to commit them). Replace `<password>` locally; never commit a real value.

```jsonc
{
  "name": "SaaS: API (uvicorn on 127.0.0.1:8766, SAAS_ENV=dev)",
  "type": "debugpy",
  "request": "launch",
  "module": "uvicorn",
  "args": ["medbridge.saas.app:create_app", "--factory", "--host", "127.0.0.1", "--port", "8766"],
  "cwd": "${workspaceFolder}/backend",
  "env": { "SAAS_ENV": "dev", "SAAS_DATABASE_URL": "postgresql://postgres:<password>@127.0.0.1:55432/medbridge_saas" },
  "justMyCode": true
},
{
  "name": "SaaS: migrate + seed (dev database)",
  "type": "debugpy",
  "request": "launch",
  "module": "medbridge.saas.migrate",
  "args": ["--seed"],
  "cwd": "${workspaceFolder}/backend",
  "env": { "SAAS_ENV": "dev", "SAAS_DATABASE_URL": "postgresql://postgres:<password>@127.0.0.1:55432/medbridge_saas" }
},
{
  "name": "SaaS: pytest current file (superuser)",
  "type": "debugpy",
  "request": "launch",
  "module": "pytest",
  "args": ["${file}", "-v", "-p", "no:cacheprovider"],
  "cwd": "${workspaceFolder}/backend",
  "env": { "SAAS_TEST_ADMIN_URL": "postgresql://postgres:<password>@127.0.0.1:55432/postgres" }
},
{
  "name": "Frontend: vitest current file",
  "type": "node",
  "request": "launch",
  "cwd": "${workspaceFolder}/frontend",
  "runtimeExecutable": "npx",
  "runtimeArgs": ["vitest", "run", "${relativeFile}"],
  "console": "integratedTerminal"
},
{
  "name": "Frontend: review build preview on 127.0.0.1:4180",
  "type": "node-terminal",
  "request": "launch",
  "cwd": "${workspaceFolder}/frontend",
  "command": "npx vite preview --outDir dist-review --base / --host 127.0.0.1 --port 4180"
}
```

`${relativeFile}` is relative to the workspace root; if vitest cannot find it, open the `frontend` folder as its own VS Code workspace or pass the path relative to `frontend/`. For Playwright, use the Playwright Test extension and pick the config (`playwright.saas.config.ts`, `playwright.review.config.ts`, ...); remember to build first (section 9.3).

### 10.3 Settings

`.vscode/settings.json` points VS Code at the Windows path `backend/.venv/Scripts/python.exe` and pytest at `tests_hosted` (the v1 suite), with `backend` as the test folder. If you use the root `.venv` from section 3 for SaaS work, choose that interpreter with **Python: Select Interpreter**, and point the Testing panel at `backend/tests_saas` in your user settings.

## 11. Before you push

- `ruff check . && ruff format --check .` in `backend/`; `npm run lint`, `npm run typecheck`, `npm run test:unit` in `frontend/`.
- pytest for the areas you touched, both superuser and non-superuser if you touched SQL.
- The Playwright suite of any flow a person can see.
- `git diff 2559d13 -- frontend/src/app` must stay empty (the v1.1.1 app is frozen; `frontend/src/app` at 2559d13 is the reference).
- Commit with explicit paths (`git add <path> ...`), never `git add -A`.

## 12. Release candidate notes (2026-12-29)

- **Product docs**: the top-level `docs/` folder now has [architecture.md](../architecture.md), [api.md](../api.md) with [openapi.json](../openapi.json) (flags off) and [openapi-flags-on.json](../openapi-flags-on.json), [database.md](../database.md), the guides ([user-guide.md](../user-guide.md), [doctor-guide.md](../doctor-guide.md), [clinic-admin-guide.md](../clinic-admin-guide.md), [admin-guide.md](../admin-guide.md)) and [troubleshooting.md](../troubleshooting.md).
- **Regenerate the OpenAPI files** after a route change: from `backend/`, build the app in `SAAS_ENV=test` and write `app.openapi()` to `docs/openapi.json`; repeat with the feature flags set to `on` for `docs/openapi-flags-on.json`. No database is needed.
- **Local script paths**: `scripts/demo/capture.sh`, `scripts/prod/rehearse-local.sh` and `scripts/rollback/rehearse-local.sh` read `MB_TOOLS_DIR` (a folder with `pg/bin`, `venv`, `pw` and `libs`) and `MB_LOCK_FILE` (a lock file so heavy local jobs run one at a time); `scripts/model_eval/build_sets.py` reads `MB_EVAL_HELDOUT4`, `MB_EVAL_VOICE`, `MB_EVAL_P50_DOCS` and `MB_EVAL_TERMS`; `scripts/model_eval/bench.py` reads `MB_LOCK_FILE`. The defaults are the paths the original sandbox used, so set them to your own folders. CI does not run these scripts.
- **Provider keys in your shell**: unset `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY` and `SAAS_OPENAI_API_KEY` before running `tests_saas`; the API refuses some of them by design and the tests then fail at start-up.
- **Non-superuser tests**: database roles are cluster-wide, so run the non-superuser owner mode on a fresh PostgreSQL cluster (or a cluster where the superuser mode never ran), as CI does.
- **uvicorn**: every requirements file pins 0.41.0.
- The v1.1.1 app under `frontend/src/app` is unchanged since `2559d13`; check with `git diff 2559d13 -- frontend/src/app`.
