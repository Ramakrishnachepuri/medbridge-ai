# MedBridge AI: technical handover

> **Please read first.** MedBridge AI is an **educational portfolio project**. It was built and tested only with **synthetic (made-up) data**. It is **not clinically validated**, it is not a medical device, and nothing it shows is **medical advice**. Please keep using only made-up names and values while you develop and test.

Namaste, and welcome. This folder is written for the owner of the project: a developer on Windows with VS Code who wants to understand, change, run and redeploy the whole app without needing anyone else. Each page stands on its own, so you can jump straight to what you need.

## Start here

| If you want to... | Read |
|---|---|
| Understand how everything fits together (diagrams, data flow, what leaves the device) | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Know every library and service, its version, why it is used, and its free-tier limits | [TECH-STACK.md](TECH-STACK.md) |
| Call or change the API (endpoints, schemas, examples, errors, CORS, rate limits, health) | [API.md](API.md) |
| Run or change the SaaS Clinic and Admin workspace (members, doctor verification, schedules, front desk, refunds, analytics, audit, flags) | [ADMIN-WORKSPACE.md](ADMIN-WORKSPACE.md) |
| Run or change the SaaS Patient and Family workspace (records, reports, consents, access history, doctor directory, booking and rebooking, Ask MedBridge, family and caregiver sharing) | [PATIENT-FAMILY-WORKSPACE.md](PATIENT-FAMILY-WORKSPACE.md) |
| Find out what a particular file does | [FILES.md](FILES.md) |
| Set up your Windows machine, run the app and the tests | [SETUP-WINDOWS.md](SETUP-WINDOWS.md) |
| Deploy, change environment variables, rotate keys, move Render to Oregon, set up Upstash | [DEPLOYMENT.md](DEPLOYMENT.md) |
| Keep it healthy: routine checks, updates, index rebuilds, new topics, new strings, new tests, CI failures, rollback, limitations | [MAINTENANCE.md](MAINTENANCE.md) |
| Configure the SaaS API (v2): environment variables, keys, refresh cookie, review environment | [SAAS-ENV.md](SAAS-ENV.md) |
| Switch a provider adapter (email, notices, calendar, PDF, health info, FHIR, video, maps, seal, AI chain): env vars, limits, what is mock | [PROVIDERS.md](PROVIDERS.md) |
| Deploy the invite-only SaaS review site on Render (Blueprint `render.review.yaml`, branch `saas-review`) | [REVIEW-DEPLOY.md](REVIEW-DEPLOY.md) |
| Back up, restore and renew the review database | [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) |
| SaaS production (prepared, not deployed): free-tier limits and what they mean | [PRODUCTION-LIMITS.md](PRODUCTION-LIMITS.md) |
| SaaS production: cutover to https://medbridge.rsprsai.com, v1.1.1 device records, rollback | [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) |
| SaaS production: encrypted backups, verification, restore drill, retention | [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) |
| SaaS production: pre-cutover data protection checklist | [PRODUCTION-DATA-PROTECTION.md](PRODUCTION-DATA-PROTECTION.md) |
| SaaS production: decision D5, the read-only MedBridge Verification Clinic (off unless approved) | [PRODUCTION-VERIFICATION-ACCOUNTS.md](PRODUCTION-VERIFICATION-ACCOUNTS.md) |
| Maintain the review stack (components, tests, upgrades, calendar, gotchas) | [REVIEW-MAINTENANCE.md](REVIEW-MAINTENANCE.md) |
| Move the review stack to another host (Docker, plain PostgreSQL) | [PROVIDER-SWITCH.md](PROVIDER-SWITCH.md) |
| Plan growth beyond the review (what changes at each step) | [SCALING.md](SCALING.md) |

## The project in one minute

- **Web app**: React 19 + TypeScript + Vite, published to GitHub Pages at https://medbridge.rsprsai.com/ (custom domain). All personal data stays in the browser (IndexedDB). Reports are read on the device with pdf.js and tesseract.js.
- **Hosted API**: Python 3.12 + FastAPI on Render's free plan (`render.yaml`). Two endpoints: `GET /api/v1/health` and `POST /api/v1/chat`. It runs a safety pre-screen, scrubs identifiers, retrieves from 52 MedlinePlus pages (376 passages, FAISS + fastembed), asks Gemini (general questions: `gemini-3.1-flash-lite` first, `gemini-3.5-flash-lite` as fallback, then Groq) or Groq only (anything with report values, only after consent), checks every sentence against its sources, and falls back to a MedlinePlus answer when no model is available.
- **Cost**: $0 a month on free tiers (GitHub Pages and Actions, Render, Gemini, Groq, Upstash).
- **Repository**: https://github.com/Ramakrishnachepuri/medbridge-ai, branch `main`.

## Production state (December 2026)

- **Gemini answers general questions** from the Singapore Render service. The live model order (Render Environment) is `GEMINI_MODEL=gemini-3.1-flash-lite` with `GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite`; `render.yaml` lists the same order. (On 2026-12-07 Gemini refused this region with `location_not_supported`; it has answered since, so the Oregon move in [DEPLOYMENT.md, section 5](DEPLOYMENT.md#5-moving-the-render-service-to-oregon-fixes-gemini-location_not_supported) is only needed if that error comes back. Watch the health `budgets[]` rows.)
- **Groq** (`openai/gpt-oss-120b`) is the last fallback for general questions and the only provider for anything with personal data (report values, after consent). Profile and report data never go to Gemini.
- **Upstash is live** (free plan): health shows `counters.store` `"upstash"`, `durable` `true`, so rate limits survive restarts and are not halved. Setup notes: [DEPLOYMENT.md, section 6](DEPLOYMENT.md#6-upstash-redis-durable-counters-free-no-card).
- **Which commit is deployed**: `/api/v1/health` returns `commit` (the first 12 characters of Render's `RENDER_GIT_COMMIT`, or `"unknown"` off Render). Compare it with `git rev-parse --short=12 origin/main` after a push.

## Ground rules

- Keys never go into Git. They live only in the Render dashboard. A test scans the repository for key-shaped strings.
- Profile names are never sent anywhere. Report values leave the device only after the person agrees, and then go only to Groq, never to Gemini.
- Every push to `main` runs CI, redeploys GitHub Pages and redeploys Render.

## Other documentation in the repository

- [`../../README.md`](../../README.md): the public project page (features, screenshots, test results, cost, limitations).
- [`../backend.md`](../backend.md): deep notes on the hosted backend (pipeline, quota handling, Upstash keys and TTLs, memory measurements, live evaluation).
- [`../frontend-v2.md`](../frontend-v2.md): frontend layout and privacy model.

These handover pages were first written from the code at commit `baace67` and updated for the releases of 2026-12-09 and 2026-12-10 (see the commit that last changed this line). If something here disagrees with the code, the code is right; please update the page.
