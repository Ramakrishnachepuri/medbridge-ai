# Setting up on Windows (VS Code + PowerShell)

> MedBridge AI is an educational portfolio project, tested with synthetic data only. It is not clinically validated and it is not medical advice. Please use only made-up names and values while developing.

This guide takes a fresh Windows 10 or 11 machine to a running backend, a running frontend and passing tests. Sections 1 to 9 cover v1.1.1 (the live explainer and its hosted API). Section 10 covers the SaaS API and its tests on Windows; the full, operating-system-neutral SaaS setup (PostgreSQL, environment variables, every test suite, VS Code launch configurations) is [SETUP-VSCODE.md](SETUP-VSCODE.md). Commands are for **PowerShell** (the default terminal in VS Code). CI runs on Ubuntu, so where Windows behaves differently it is called out.

## 1. Install the tools

| Tool | Version to use | Why this version |
|---|---|---|
| Git for Windows | latest | Git, plus Git Bash if you prefer a Linux-style shell |
| Node.js | **22** (22.13 or newer) | CI and the Pages build use Node 22. The repository has `.nvmrc` (`22`) and `frontend/package.json` has `"engines": {"node": ">=22.13.0"}`; `pdfjs-dist` in the lockfile needs `>=22.13.0` |
| Python | **3.12** (64-bit) | Render runs 3.12.8 and CI runs 3.12. `numpy==2.5.5` needs 3.12 or newer |
| VS Code | latest | |
| PostgreSQL | **16** (SaaS only) | CI runs the `postgres:16` image; production uses Neon on Postgres 16. Install from https://www.postgresql.org/download/windows/ (tick the command line tools so `psql` is on PATH), or run it in Docker Desktop |
| Git Bash | comes with Git for Windows (SaaS only) | the review e2e suite starts `bash ../scripts/review-local-api.sh`, and several `scripts/*.sh` are bash |

With winget (built into Windows 11 and recent Windows 10):

```powershell
winget install --id Git.Git -e
winget install --id Python.Python.3.12 -e
winget install --id Microsoft.VisualStudioCode -e
```

For Node 22, either download the **v22 LTS** Windows installer from https://nodejs.org/en/download (pick version 22 in the version list), or use nvm-windows (https://github.com/coreybutler/nvm-windows) and run `nvm install 22` then `nvm use 22`. Close and reopen PowerShell afterwards, then check:

```powershell
git --version
node -v        # should print v22.x
npm -v
py -3.12 --version
```

### VS Code extensions

Open the repository folder in VS Code. It will offer the recommended extensions from `.vscode/extensions.json`; click **Install All**. They are: Python, Python Debugger, Ruff, ESLint, Tailwind CSS IntelliSense, Playwright Test, YAML (validates `render.yaml`), GitHub Actions, and Markdown Mermaid (so the diagrams in these docs render in the preview).

## 2. One-time Git settings (do this before cloning)

```powershell
# Keep the repository's LF line endings as they are (shell scripts and some tests care)
git config --global core.autocrlf false
# node_modules has deep paths; this avoids "Filename too long" errors
git config --global core.longpaths true
```

Optional but helpful: enable long paths in Windows itself (PowerShell as Administrator):

```powershell
New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem" -Name "LongPathsEnabled" -Value 1 -PropertyType DWORD -Force
```

Allow the virtual environment's activate script to run (once, for your user):

```powershell
Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned
```

## 3. Clone

```powershell
cd $HOME\Documents        # or wherever you keep code
git clone https://github.com/Ramakrishnachepuri/medbridge-ai.git
cd medbridge-ai
code .
```

## 4. Backend (hosted API) on your machine

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements-hosted-dev.txt

# Downloads the small ONNX query model (about 90 MB) into backend\.fastembed_cache, once
python -m medbridge.hosted.build_index --fetch-model

# Optional: local settings. Keys are optional; without them answers come from MedlinePlus retrieval
Copy-Item .env.example .env
```

Open `backend\.env` in VS Code and set at least `IP_HASH_SECRET` to any long random string. This makes a good one:

```powershell
$b = New-Object byte[] 32; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString("x2") })
```

If you want real AI answers locally, paste your own free `GEMINI_API_KEY` and/or `GROQ_API_KEY` into `backend\.env`. That file is ignored by Git (`.gitignore` has `.env` and `.env.*` except `.env.example`). **Never commit it and never paste keys into any other file.** Leave `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` empty locally, so local runs and tests never touch the production counters.

Start the API:

```powershell
uvicorn medbridge.hosted.app:app --port 8000
```

Check it at http://127.0.0.1:8000/api/v1/health (expect `"status": "ok"`, `"rag_ready": true`, `"passages": 376`) and try requests in Swagger at http://127.0.0.1:8000/api/v1/docs.

Handy local variations (set in `.env` or in the terminal before starting):

| Setting | Effect |
|---|---|
| no keys | `llm_provider` is `none`; every answer is a retrieval answer (`mode: "fallback"`) |
| `EMBEDDER=keyword` | Skips the ONNX model completely (keyword ranking only). Fast for quick UI work, but retrieval differs from production |
| `WARMUP_ON_START=false` | Does not load the embedder in the background at start |

In PowerShell a temporary variable looks like `$env:EMBEDDER="keyword"`; remove it with `Remove-Item Env:EMBEDDER`.

To debug instead, use the VS Code launch configuration **Backend: hosted API (uvicorn on 127.0.0.1:8000)** (Run and Debug panel, or F5). It runs from `backend\` so `backend\.env` is picked up. `.vscode\settings.json` points VS Code at `backend\.venv\Scripts\python.exe`; if VS Code asks, choose that interpreter.

## 5. Frontend on your machine

Open a second terminal:

```powershell
cd frontend
npm ci
# Copies demo files and the OCR engine into frontend\public (needed for "Try the demo" and photo reading)
node scripts/build-demo-data.mjs
npm run dev
```

Open http://localhost:5173/. Three ways to run it:

| Mode | How | What you get |
|---|---|---|
| **Local-only** (no server) | `npm run dev` with `VITE_API_BASE` not set | The assistant answers on the device from saved MedlinePlus summaries, labelled "Offline answer". Nothing leaves the browser except medicine-name lookups |
| **With your local API** | `$env:VITE_API_BASE="http://127.0.0.1:8000"; npm run dev` | The Ask page calls your uvicorn. CORS already allows any `http://localhost:<port>` and `http://127.0.0.1:<port>` |
| **With the live API** | `$env:VITE_API_BASE="https://<your-service>.onrender.com"; npm run dev` | Uses the real Render service (the API always allows `http://localhost:<port>` origins). It uses your free quota and per-IP allowance |

`VITE_API_BASE` is read when Vite starts (and baked in at build time), so restart `npm run dev` after changing it, and clear it afterwards with `Remove-Item Env:VITE_API_BASE`.

**Demo mode** is not a build setting: press **Try the demo** on the welcome screen. The fictional Rao family lives in its own IndexedDB database (`medbridge-demo`) and never mixes with `medbridge-personal`.

**Offline check**: with the local API mode running, stop uvicorn (Ctrl+C) and ask a question. You should get the on-device answer with the translated "offline" note, never an error page.

The launch configurations **Frontend: Vite dev server (local-only mode)**, **Frontend: Vite dev server using the local API** and the compound **Full stack: API + Vite (using local API) + Edge** do the same from VS Code. They run `node scripts/build-demo-data.mjs; npm run dev` in a PowerShell terminal.

To reset the browser side, open DevTools (F12) > Application > Storage > Clear site data, or use **Delete all my data** in the app.

## 6. npm scripts on Windows

`dev:demo`, `build:demo` and `build:remote-test` set `VITE_DEMO` / `VITE_API_BASE` through [`cross-env`](https://www.npmjs.com/package/cross-env) (a free devDependency, pinned at 10.1.0), so they work the same in PowerShell, `cmd.exe`, Git Bash, macOS and Linux:

```powershell
npm run build:demo          # output in frontend\dist-demo
npm run build:remote-test   # output in frontend\dist-remote
```

(Before release commit 2026-12-09 these scripts used the Linux `VAR=1 cmd` form and failed on Windows with "'VITE_DEMO' is not recognized". If you are on an older checkout, run `npm config set script-shell "C:\Program Files\Git\bin\bash.exe"` or update.)

What still uses Linux syntax: the CI workflow lines such as `PW_BROWSERS=chromium,... npm run test:e2e:v2` in `.github/workflows/ci.yml`. They run on Ubuntu only. In PowerShell set the variable first, as shown in section 7: `$env:PW_BROWSERS="chromium"; npm run test:e2e:v2`.

To preview the Pages build like GitHub serves it:

```powershell
npx vite preview --outDir dist-demo --base /
# open http://localhost:4173/
```

## 7. Running the checks (same as CI)

From `frontend\`:

```powershell
npm run lint
npm run typecheck
npm run parity        # TypeScript port vs Python reference
npm run test:unit     # Node checks (scripts/unit.ts) + Vitest
```

Expect 0 lint errors. A few `react-refresh/only-export-components` warnings are expected (the rule is set to warn in `eslint.config.js`).

### Playwright

Install the browsers once (on Windows there is no `--with-deps`; that flag is for Linux):

```powershell
npx playwright install chromium firefox webkit
```

App suite (needs the Pages build first; see section 6):

```powershell
npm run build:demo
$env:PW_BROWSERS="chromium"
npm run test:e2e:v2
```

Remote contract suite (mocked server):

```powershell
npm run build:remote-test
$env:PW_BROWSERS="chromium"
npm run test:e2e:remote
```

All six projects like CI: `$env:PW_BROWSERS="chromium,mobile,firefox,webkit,iphone,tablet"`. Project names come from `playwright.v2.config.ts`. Clear it with `Remove-Item Env:PW_BROWSERS`.

Live smoke test of the published site (after a release; uses the real API only if you add `LIVE_CHAT=1`):

```powershell
$env:LIVE_URL="https://medbridge.rsprsai.com/"
npm run test:e2e:live
```

The **Playwright Test** extension also shows these tests in the Testing panel. Pick the config file you want (`playwright.v2.config.ts` or `playwright.remote.config.ts`) and remember the build step must have run first. If a test fails, traces are in `frontend\test-results\`; open one with `npx playwright show-trace <path-to-trace.zip>`.

### Python tests

From `backend\` with the venv active:

```powershell
python -m pytest tests_hosted -v
ruff check medbridge/hosted tests_hosted scripts
ruff format --check medbridge/hosted tests_hosted scripts
```

No keys are needed; providers are mocked and `tests_hosted/conftest.py` blanks `GEMINI_API_KEY` and `GROQ_API_KEY`. `test_memory.py` starts a real uvicorn on a free port; if Windows Firewall asks, allow Python on private networks.

The VS Code Testing panel also finds these tests (`.vscode\settings.json` sets pytest to `tests_hosted` with `backend\` as the working folder). The launch configuration **Backend: hosted tests (pytest tests_hosted)** runs them under the debugger.

### Legacy backend tests (optional)

CI job "Backend" also runs the older suite. It needs a separate environment from the repository root and the Tesseract OCR program:

```powershell
cd ..                       # repository root
py -3.12 -m venv .venv-legacy
.\.venv-legacy\Scripts\Activate.ps1
pip install -r requirements-dev.txt
cd backend
$env:LLM_PROVIDER="offline"; $env:LIVE_MEDICINE_APIS="false"
python -m pytest -m "not ocr"            # skips the two OCR tests if Tesseract is not installed
python -m evals.run_evals --provider offline --min-pass
```

`.venv-legacy` is not in `.gitignore` (only `.venv/` and `venv/` are), so either delete it when done or keep it outside the repository folder. To run the OCR tests too, install Tesseract for Windows and make sure `tesseract` is on PATH.

## 8. `.env.example` files, in short

| File | Used by | Copy to |
|---|---|---|
| `backend/.env.example` | Hosted API (the deployed one) | `backend/.env` |
| `.env.example` (repo root) | Legacy backend and `docker compose` | `.env` at the root |

Both contain placeholders only. Real production values live only in the Render dashboard (see DEPLOYMENT.md).

## 9. Common Windows problems

| Problem | Fix |
|---|---|
| `.\.venv\Scripts\Activate.ps1 cannot be loaded because running scripts is disabled` | `Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`, then open a new terminal |
| `'VITE_DEMO' is not recognized as an internal or external command` | You are on a checkout older than 2026-12-09; update (the scripts now use `cross-env`) or see section 6 |
| `'PW_BROWSERS' is not recognized` | That line is from the Linux CI workflow; in PowerShell use `$env:PW_BROWSERS="chromium"; npm run test:e2e:v2` |
| `Filename too long` during clone or `npm ci` | `git config --global core.longpaths true` and the LongPathsEnabled registry setting; keep the repo near the drive root (for example `C:\code\medbridge-ai`) |
| Every file shows as changed, or `scripts/e2e-server.sh` fails with `\r` errors | Line endings were converted. Set `git config --global core.autocrlf false`, then `git rm --cached -r . ; git reset --hard` (this discards uncommitted work, so commit or stash first). `.vscode\settings.json` keeps new files LF |
| `py -3.12` not found | Reinstall Python 3.12 with "Add python.exe to PATH" ticked, or use the full path to `python.exe` |
| `pip install` tries to compile something | You are probably on 32-bit Python or not on 3.12. The pinned packages publish 64-bit `cp312-win_amd64` wheels |
| `npx playwright install --with-deps` fails | Drop `--with-deps` on Windows |
| Port 8000 or 5173 already in use | `Get-NetTCPConnection -LocalPort 8000 | Select-Object OwningProcess` then stop that process, or start on another port (`--port 8001`, `npm run dev -- --port 5174`) |
| The Ask page in "local API" mode says offline | Check uvicorn is running, that you restarted `npm run dev` after setting `$env:VITE_API_BASE`, and that the value has no trailing path |
| Antivirus slows `npm ci` a lot | Exclude the repo folder from real-time scanning if your organisation allows it |

## 10. The SaaS API and its tests on Windows

Follow [SETUP-VSCODE.md](SETUP-VSCODE.md) for the full steps; the Windows forms are:

```powershell
# From the repository root: one virtual environment for the SaaS
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements-saas-dev.txt
cd backend
python -m medbridge.hosted.build_index --fetch-model

# Local PostgreSQL 16 on port 55432 (the port the code defaults to), for example with Docker Desktop:
docker run --name mb-pg16 -e POSTGRES_PASSWORD=<local password> -p 55432:5432 -d postgres:16
psql "postgresql://postgres:<local password>@127.0.0.1:55432/postgres" -c "CREATE DATABASE medbridge_saas"

# Migrate, seed and start the API (SAAS_ENV defaults to dev)
$env:SAAS_DATABASE_URL="postgresql://postgres:<local password>@127.0.0.1:55432/medbridge_saas"
python -m medbridge.saas.migrate --seed
uvicorn medbridge.saas.app:create_app --factory --host 127.0.0.1 --port 8766

# SaaS tests (superuser); see SETUP-VSCODE.md section 9.1 for the non-superuser run
$env:SAAS_TEST_ADMIN_URL="postgresql://postgres:<local password>@127.0.0.1:55432/postgres"
python -m pytest tests_saas -p no:cacheprovider
```

Windows notes for the SaaS:

| Problem | Fix |
|---|---|
| `bash` is not recognised when Playwright starts the review API | Add Git's `bin` folder (for example `C:\Program Files\Git\bin`) to PATH, or run the review suite from Git Bash |
| `scripts/*.sh` fail with `\r` errors | Line endings were converted; see section 9 (`core.autocrlf false`) |
| Port 55432 already in use | Pick another port and change both `SAAS_DATABASE_URL` and `SAAS_TEST_ADMIN_URL` |
| `psql` not found | Re-run the PostgreSQL installer with the command line tools, or use `docker exec -it mb-pg16 psql -U postgres` |
| The root `.venv` is not the interpreter VS Code picks | `.vscode/settings.json` points at `backend\.venv` (the v1 hosted API); choose the root `.venv` with **Python: Select Interpreter** for SaaS work |

Nothing in these steps changes application code. If something here no longer matches the repository, trust the repository (`frontend/package.json`, `.github/workflows/ci.yml`) and update this page.
