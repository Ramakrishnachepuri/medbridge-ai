# Setting up on Windows (VS Code + PowerShell)

> MedBridge AI is an educational portfolio project, tested with synthetic data only. It is not clinically validated and it is not medical advice. Please use only made-up names and values while developing.

This guide takes a fresh Windows 10 or 11 machine to a running backend, a running frontend and passing tests. Commands are for **PowerShell** (the default terminal in VS Code). CI runs on Ubuntu, so where Windows behaves differently it is called out.

## 1. Install the tools

| Tool | Version to use | Why this version |
|---|---|---|
| Git for Windows | latest | Also gives you Git Bash, which section 6 uses |
| Node.js | **22** (22.13 or newer) | CI and the Pages build use Node 22. There is no `.nvmrc` or `engines` field; `pdfjs-dist` in the lockfile needs `>=22.13.0` |
| Python | **3.12** (64-bit) | Render runs 3.12.8 and CI runs 3.12. `numpy==2.5.5` needs 3.12 or newer |
| VS Code | latest | |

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

## 6. The bash-style npm scripts (important on Windows)

Three scripts in `frontend/package.json` set environment variables the Linux way, which `cmd.exe` (what npm uses on Windows) does not understand:

- `dev:demo`: `VITE_DEMO=1 vite`
- `build:demo`: `... && VITE_DEMO=1 vite build --outDir dist-demo && node scripts/pages-fallback.mjs`
- `build:remote-test`: `... VITE_DEMO=1 VITE_API_BASE=https://api.medbridge.test vite build --outDir dist-remote`

On Windows they fail with an error like "'VITE_DEMO' is not recognized". Pick one fix:

**Option A (simplest): let npm run scripts with Git Bash.**

```powershell
npm config set script-shell "C:\Program Files\Git\bin\bash.exe"
```

After this, `npm run build:demo` and `npm run build:remote-test` work exactly as in CI. To undo: `npm config delete script-shell`. (Adjust the path if Git is installed elsewhere.)

**Option B: run the same steps in PowerShell by hand.**

```powershell
# Same as: npm run build:demo   (output in frontend\dist-demo)
node scripts/build-demo-data.mjs; npx tsc -b; $env:VITE_DEMO="1"; npx vite build --outDir dist-demo; node scripts/pages-fallback.mjs; Remove-Item Env:VITE_DEMO

# Same as: npm run build:remote-test   (output in frontend\dist-remote)
node scripts/build-demo-data.mjs; $env:VITE_DEMO="1"; $env:VITE_API_BASE="https://api.medbridge.test"; npx vite build --outDir dist-remote; Remove-Item Env:VITE_DEMO; Remove-Item Env:VITE_API_BASE
```

The other scripts (`dev`, `build`, `lint`, `typecheck`, `parity`, `test:unit`, `test:e2e:*`) work in PowerShell as they are.

To preview the Pages build like GitHub serves it:

```powershell
npx vite preview --outDir dist-demo --base /medbridge-ai/
# open http://localhost:4173/medbridge-ai/
```

## 7. Running the checks (same as CI)

From `frontend\`:

```powershell
npm run lint
npm run typecheck
npm run parity        # TypeScript port vs Python reference
npm run test:unit     # 731 Node checks + Vitest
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
$env:LIVE_URL="https://ramakrishnachepuri.github.io/medbridge-ai/"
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
| `'VITE_DEMO' is not recognized as an internal or external command` | Section 6 (Git Bash script-shell, or the PowerShell steps) |
| `Filename too long` during clone or `npm ci` | `git config --global core.longpaths true` and the LongPathsEnabled registry setting; keep the repo near the drive root (for example `C:\code\medbridge-ai`) |
| Every file shows as changed, or `scripts/e2e-server.sh` fails with `\r` errors | Line endings were converted. Set `git config --global core.autocrlf false`, then `git rm --cached -r . ; git reset --hard` (this discards uncommitted work, so commit or stash first). `.vscode\settings.json` keeps new files LF |
| `py -3.12` not found | Reinstall Python 3.12 with "Add python.exe to PATH" ticked, or use the full path to `python.exe` |
| `pip install` tries to compile something | You are probably on 32-bit Python or not on 3.12. The pinned packages publish 64-bit `cp312-win_amd64` wheels |
| `npx playwright install --with-deps` fails | Drop `--with-deps` on Windows |
| Port 8000 or 5173 already in use | `Get-NetTCPConnection -LocalPort 8000 | Select-Object OwningProcess` then stop that process, or start on another port (`--port 8001`, `npm run dev -- --port 5174`) |
| The Ask page in "local API" mode says offline | Check uvicorn is running, that you restarted `npm run dev` after setting `$env:VITE_API_BASE`, and that the value has no trailing path |
| Antivirus slows `npm ci` a lot | Exclude the repo folder from real-time scanning if your organisation allows it |

Nothing in these steps changes application code. If something here no longer matches the repository, trust the repository (`frontend/package.json`, `.github/workflows/ci.yml`) and update this page.
