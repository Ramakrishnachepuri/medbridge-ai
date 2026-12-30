# Tech stack

> MedBridge AI is an educational portfolio project, tested with synthetic data only. It is not clinically validated and it is not medical advice.

Versions below are the exact versions resolved in `frontend/package-lock.json` (lockfile version 3) and the exact pins in `backend/requirements-hosted.txt`, `backend/requirements-hosted-dev.txt`, `requirements.txt` and `requirements-dev.txt`. Python has no lockfile: the hosted API pins every direct dependency with `==`, but transitive packages (for example `onnxruntime`, which `fastembed` pulls in) are chosen by pip at install time.

## Runtimes

| Runtime | Version | Where it is set | Why |
|---|---|---|---|
| Node.js | 22 | `.github/workflows/ci.yml` and `pages.yml` (`node-version: "22"`), `docker/frontend.Dockerfile` (`node:22-alpine`) | `.nvmrc` (`22`) at the repository root and `"engines": {"node": ">=22.13.0"}` in `frontend/package.json` (added 2026-12-09). Use Node 22.13 or newer: `pdfjs-dist` 6.5.438 declares `node >=22.13.0 || >=24`, `vitest` 5.1.2 declares `^22.12.0 || ^24.0.0 || >=26.0.0` and `vite` 8.4.1 declares `^20.19.0 || >=22.12.0` in the lockfile |
| npm | the one that ships with Node 22 | | `npm ci` installs exactly what the lockfile says |
| Python | 3.12 (Render pins 3.12.8) | `render.yaml` (`PYTHON_VERSION=3.12.8`), CI (`python-version: "3.12"`), `docker/api.Dockerfile` (`python:3.12-slim`) | `numpy==2.5.5` requires Python 3.12 or newer, so 3.11 will not work even though `backend/pyproject.toml` says `>=3.11` |

## Frontend libraries (`frontend/package.json`)

### Runtime dependencies

| Package | Locked version | Why it is used |
|---|---|---|
| `react`, `react-dom` | 19.3.1 | User interface |
| `idb` | 8.0.4 | Small promise wrapper over IndexedDB; used by `src/app/data/db.ts` |
| `pdfjs-dist` | 6.5.438 (range `^6.5.438`; upgraded from 5.7.284 on 2026-12-09 for GHSA-hq66-cqwq-w95j) | Reads the text layer of PDF reports in the browser and renders scanned pages for OCR. Since 6.x a document is closed with `loadingTask.destroy()` (`PDFDocumentProxy.destroy()` was removed) |
| `tesseract.js` | 7.0.0 | OCR for photos, screenshots and scanned PDFs, in the browser. Engine files are copied into `public/ocr` by `scripts/build-demo-data.mjs`, so no third party sees the image |
| `@fontsource-variable/inter` | 5.3.1 | Latin font, bundled |
| `@fontsource/noto-sans-telugu` | 5.3.1 | Telugu font, bundled so Telugu never shows as boxes |
| `@fontsource/noto-sans-devanagari` | 5.3.2 | Hindi font, bundled |

### Build and test tools (devDependencies)

| Package | Locked version | Why |
|---|---|---|
| `vite` | 8.4.1 | Dev server and production build |
| `@vitejs/plugin-react` | 6.3.1 | React support for Vite |
| `tailwindcss`, `@tailwindcss/vite` | 4.3.5 | Styling (utility classes, theme in `src/index.css`) |
| `typescript` | 5.9.3 (range `5.9`) | Type checking (`npm run typecheck` = `tsc -b --noEmit`) |
| `eslint`, `@eslint/js` | 9.39.5 | Lint (`npm run lint`) |
| `typescript-eslint` | 8.74.0 | TypeScript rules for ESLint |
| `eslint-plugin-react-hooks` | 7.1.1 | Hook rules |
| `eslint-plugin-react-refresh` | 0.5.8 | Fast-refresh rule (the 6 warnings you see are from this) |
| `globals` | 17.15.0 | Browser and Node globals for ESLint |
| `vitest` | 5.1.2 (range `^5.1.2`; upgraded from 3.2.7 on 2026-12-09: the 3.x line had critical `tinypool` and moderate `@vitest/mocker` advisories; 5.x no longer uses `tinypool`) | Unit tests in `src/**/*.test.ts` |
| `fake-indexeddb` | 6.2.9 | IndexedDB inside Node for the Vitest store tests (`src/app/test-setup.ts`) |
| `jsdom` | 25.0.1 | DOM for tests that need one |
| `cross-env` | 10.1.0 (exact) | Sets `VITE_DEMO` / `VITE_API_BASE` in npm scripts the same way on Windows, macOS and Linux (added 2026-12-09) |
| `jiti` | 2.7.0 | Runs the TypeScript scripts `scripts/unit.ts` and `scripts/parity.ts` without a build |
| `@playwright/test` | 1.65.2 (pulls `playwright` and `playwright-core` 1.65.2) | End-to-end tests on Chromium, Firefox, WebKit and phone/tablet emulation |
| `@tesseract.js-data/eng` | 1.0.0 | English OCR language data, copied into `public/ocr` |
| `@types/node` | 22.20.7 | Node types for scripts and configs |
| `@types/react` | 19.3.3 | React types |
| `@types/react-dom` | 19.3.0 | React DOM types |

## Hosted API libraries (`backend/requirements-hosted.txt`)

This is exactly what Render installs. The file header says it: no PyTorch, no OCR, no Chroma, no LangGraph, so it fits in 512 MB.

| Package | Pinned version | Why |
|---|---|---|
| `fastapi` | 0.165.2 | HTTP API, request validation, OpenAPI docs at `/api/v1/docs` |
| `uvicorn` | 0.41.0 | ASGI server (Render start command) |
| `pydantic` | 2.14.4 | Request/response schemas (`hosted/schemas.py`) |
| `pydantic-settings` | 2.16.4 | Reads environment variables and `backend/.env` (`hosted/settings.py`) |
| `httpx` | 0.29.0 | Groq HTTP calls and the Upstash REST store |
| `numpy` | 2.5.5 | Vectors for retrieval |
| `faiss-cpu` | 1.16.1 | Vector index (`hosted/index/index.faiss`) |
| `fastembed` | 0.9.1 | ONNX all-MiniLM-L6-v2 query embeddings (384 dimensions), no PyTorch |
| `langchain-core` | 1.9.2 | `BaseRetriever` and `Document` interfaces for the retriever in `hosted/rag.py` |
| `google-genai` | 3.7.0 | Gemini SDK |

Dev additions in `backend/requirements-hosted-dev.txt`: `pytest==9.2.0`, `psutil==7.2.2` (memory test), `ruff==0.17.6` (lint and format).

Windows wheels: I checked PyPI for `faiss-cpu` 1.16.1, `numpy` 2.5.5 and `onnxruntime` (latest at the time, 1.32.0) and each publishes a `cp312-win_amd64` wheel, so `pip install` on 64-bit Windows does not need a compiler. `fastembed` is pure Python.

## Legacy local backend libraries (`requirements.txt`, `requirements-dev.txt`)

Used only by the older v1 API (`backend/medbridge/main.py`), its tests in `backend/tests/`, the Docker stack and the corpus/sample scripts. CI job "Backend" installs these.

| Package | Pinned version | Why |
|---|---|---|
| `fastapi` | 0.165.2 | v1 API |
| `uvicorn` | 0.41.0 | Same pin as the hosted and SaaS files since 2026-12-29 (was 0.55.0) |
| `python-multipart` | 0.0.34 | File uploads to `/api/reports/analyze` |
| `pydantic` / `pydantic-settings` | 2.14.4 / 2.16.4 | Models and settings |
| `httpx` | 0.29.0 | Medicine APIs, Ollama/OpenAI-compatible calls |
| `langgraph` | 1.2.25 | The v1 agent graph (`agent/graph.py`) |
| `chromadb` | 1.5.9 | v1 vector store (`knowledge/store.py`) |
| `numpy` | 2.5.5 | |
| `pdfplumber` | 0.11.11 | Server-side PDF text |
| `pypdfium2` | 5.15.2 | Renders scanned PDF pages for OCR |
| `pillow` | 13.0.0 | Images |
| `pytesseract` | 0.3.13 | Server-side OCR (needs the Tesseract program installed) |
| dev: `pytest`, `ruff` | 9.2.0, 0.17.6 | |
| dev: `beautifulsoup4`, `lxml`, `reportlab` | 4.15.0, unpinned, 5.1.3 | Only for regenerating the MedlinePlus corpus and the sample PDFs |

## Services

| Service | Used for | Plan | Free-tier limits that matter here |
|---|---|---|---|
| GitHub Pages | Hosts the built web app at https://medbridge.rsprsai.com/ (custom domain; DNS at Namecheap) | Free for public repositories | Published by `.github/workflows/pages.yml` on every push to `main` |
| GitHub Actions | CI (`ci.yml`) and Pages build (`pages.yml`) | Free for public repositories | |
| Render | Hosts the API (`render.yaml`, service `medbridge-api`) | Free web service, no payment method | 0.1 CPU, 512 MB RAM. **Spins down after 15 minutes without traffic** and takes about a minute to wake. 750 free instance hours per workspace per calendar month, shared by every free service in the workspace. Ephemeral disk (lost on restart, redeploy and spin-down). Source: https://render.com/docs/free |
| Google Gemini API | General questions (no personal data) | Free tier, billing off | For `gemini-3.5-flash-lite`, the limits recorded for this project in `docs/backend.md` are 15 RPM, 250,000 TPM, 500 RPD ("as given for this project", not independently checked). The free tier may use prompts to improve Google products, which is why report data never goes to Gemini. Service region matters: from Render Singapore every call failed with `location_not_supported` (see DEPLOYMENT.md) |
| Groq API | Questions with report values (after consent), and the fallback for general questions | Free plan | For `openai/gpt-oss-120b`: 30 RPM, 1,000 RPD, 8,000 TPM, 200,000 TPD (from https://console.groq.com/docs/rate-limits, as recorded in `docs/backend.md`) |
| Upstash Redis | Optional durable rate-limit counters | Free plan, **no card** | $0, 500K commands per month, 250 MB data, 10 GB bandwidth per month, 1 free database (checked 7 Dec 2026, see `docs/backend.md`). **Adding a payment method moves every free resource on the account to the paid plan, so do not add a card.** The API caps itself at 15,000 commands per Pacific day (`UPSTASH_DAILY_COMMAND_BUDGET`) |
| RxNav (RxNorm), openFDA drug labels, MedlinePlus Connect, DailyMed links | Medicine information, called from the browser | Public, no key | Only the medicine name is sent. If they do not answer, a saved copy from `data/cache/medicines/` is shown with its date |
| MedlinePlus (U.S. National Library of Medicine) | The knowledge base: 52 pages, 376 passages in `data/corpus/medlineplus.jsonl` | Public domain content | Fetched once by `scripts/fetch_medlineplus.py`; nothing is fetched at runtime |

### The budgets the API uses (below the free limits)

From `backend/medbridge/hosted/settings.py` (defaults) and `render.yaml`:

| Budget | Gemini (per model) | Groq |
|---|---|---|
| Requests per minute | 12 | 25 |
| Requests per day | 450 | 900 |
| Tokens per minute | 200,000 | 7,000 |
| Tokens per day | 0 (no limit applied) | 180,000 |
| Overall daily LLM cap, all providers together | `GLOBAL_DAILY_LLM_CAP=250` per Pacific day (125 while counters are not durable) | |

`GLOBAL_DAILY_LLM_CAP` (enforced since 2026-12-09, `GlobalLLMCap` in `hosted/limits.py`): every call sent to any provider counts, including the Telugu/Hindi rewrite and calls that failed over to the next provider. It is checked before each call; when reached, no provider is called until Pacific midnight and answers come from MedlinePlus retrieval with citations, the same as when the per-model budgets run out. It lives in the same counter store as the budgets (`quota:all:llm:d:<day>:req`) and is shown as `global_llm_cap` on `/api/v1/health`.

While counters are not durable, daily budgets and per-IP limits are halved (`MEMORY_BUDGET_FACTOR=0.5`). One English question uses one LLM request; a Telugu or Hindi question uses two (rewrite plus answer).

## Why these choices, in one line each

- **Static frontend on Pages**: free, fast, no server to look after, and personal data can stay in the browser.
- **IndexedDB, not a server database**: no account and no medical data on any server.
- **OCR in the browser**: the report image never leaves the device.
- **FastAPI on Render free**: small Python service, free, simple Blueprint deploy.
- **FAISS + fastembed instead of Chroma + PyTorch**: fits in 512 MB (measured peak about 296 MB, see `docs/backend.md`).
- **Two LLM providers**: Gemini for general questions, Groq for anything with personal values, and a retrieval answer when both are unavailable, so the app always answers.
- **Upstash REST**: free, needs no card, works over HTTPS from Render without a driver, and keeps limits across restarts.
