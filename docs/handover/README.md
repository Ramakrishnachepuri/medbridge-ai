# MedBridge AI: technical handover

> **Please read first.** MedBridge AI is an **educational portfolio project**. It was built and tested only with **synthetic (made-up) data**. It is **not clinically validated**, it is not a medical device, and nothing it shows is **medical advice**. Please keep using only made-up names and values while you develop and test.

Namaste, and welcome. This folder is written for the owner of the project: a developer on Windows with VS Code who wants to understand, change, run and redeploy the whole app without needing anyone else. Each page stands on its own, so you can jump straight to what you need.

## Start here

| If you want to... | Read |
|---|---|
| Understand how everything fits together (diagrams, data flow, what leaves the device) | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Know every library and service, its version, why it is used, and its free-tier limits | [TECH-STACK.md](TECH-STACK.md) |
| Call or change the API (endpoints, schemas, examples, errors, CORS, rate limits, health) | [API.md](API.md) |
| Find out what a particular file does | [FILES.md](FILES.md) |
| Set up your Windows machine, run the app and the tests | [SETUP-WINDOWS.md](SETUP-WINDOWS.md) |
| Deploy, change environment variables, rotate keys, move Render to Oregon, set up Upstash | [DEPLOYMENT.md](DEPLOYMENT.md) |
| Keep it healthy: routine checks, updates, index rebuilds, new topics, new strings, new tests, CI failures, rollback, limitations | [MAINTENANCE.md](MAINTENANCE.md) |

## The project in one minute

- **Web app**: React 19 + TypeScript + Vite, published to GitHub Pages at https://ramakrishnachepuri.github.io/medbridge-ai/. All personal data stays in the browser (IndexedDB). Reports are read on the device with pdf.js and tesseract.js.
- **Hosted API**: Python 3.12 + FastAPI on Render's free plan (`render.yaml`). Two endpoints: `GET /api/v1/health` and `POST /api/v1/chat`. It runs a safety pre-screen, scrubs identifiers, retrieves from 52 MedlinePlus pages (376 passages, FAISS + fastembed), asks Gemini (general questions) or Groq (anything with report values, only after consent), checks every sentence against its sources, and falls back to a MedlinePlus answer when no model is available.
- **Cost**: $0 a month on free tiers (GitHub Pages and Actions, Render, Gemini, Groq, optional Upstash).
- **Repository**: https://github.com/Ramakrishnachepuri/medbridge-ai, branch `main`.

## Two things to do soon

1. **Move the Render service to Oregon.** From the current Singapore service, every Gemini call fails with `location_not_supported`, so Groq answers everything. Steps: [DEPLOYMENT.md, section 5](DEPLOYMENT.md#5-moving-the-render-service-to-oregon-fixes-gemini-location_not_supported).
2. **Turn on Upstash** (free, no card) so rate limits survive restarts and are not halved. Steps: [DEPLOYMENT.md, section 6](DEPLOYMENT.md#6-upstash-redis-durable-counters-free-no-card).

## Ground rules

- Keys never go into Git. They live only in the Render dashboard. A test scans the repository for key-shaped strings.
- Profile names are never sent anywhere. Report values leave the device only after the person agrees, and then go only to Groq, never to Gemini.
- Every push to `main` runs CI, redeploys GitHub Pages and redeploys Render.

## Other documentation in the repository

- [`../../README.md`](../../README.md): the public project page (features, screenshots, test results, cost, limitations).
- [`../backend.md`](../backend.md): deep notes on the hosted backend (pipeline, quota handling, Upstash keys and TTLs, memory measurements, live evaluation).
- [`../frontend-v2.md`](../frontend-v2.md): frontend layout and privacy model.

These handover pages were first written from the code at commit `baace67` and updated for the release of 2026-12-09 (see the commit that last changed this line). If something here disagrees with the code, the code is right; please update the page.
