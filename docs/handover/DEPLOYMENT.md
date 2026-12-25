# Deployment

> **Scope (2026-12-25):** this page covers only the older v1.1.1 app (now at `/records/`) and its v1 API on `medbridge-api-f8n7.onrender.com`. The SaaS in production (M16, `86c4b9e`) does not use that host; it is reached at `https://medbridge.rsprsai.com/api/v2`. For SaaS deploys read [FOUNDER-GUIDE.md](FOUNDER-GUIDE.md) and [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md).

> MedBridge AI is an educational portfolio project, tested with synthetic data only. It is not clinically validated and it is not medical advice.

Two things are deployed, both on free plans:

| What | Where | Deployed by | Trigger |
|---|---|---|---|
| Web app | GitHub Pages, custom domain: https://medbridge.rsprsai.com/ (DNS: CNAME `medbridge.rsprsai.com` -> `ramakrishnachepuri.github.io` at Namecheap; Settings > Pages > Custom domain, Enforce HTTPS) | `.github/workflows/pages.yml` | Every push to `main`, or by hand (Actions > Pages > Run workflow) |
| Hosted API | Render web service `medbridge-api`, currently https://medbridge-api-f8n7.onrender.com | `render.yaml` Blueprint, `autoDeployTrigger: commit` | Every commit to `main` (including docs-only commits) |

**Production state on 2026-12-10:** region `singapore`, Gemini models in the order `gemini-3.1-flash-lite` then `gemini-3.5-flash-lite` (set in the Render Environment and in `render.yaml`), Upstash Redis configured (free plan, Singapore; added 2026-12-09, health at 15:19 UTC shows `counters.store` `"upstash"`, `durable` `true`, `degraded` `false`, `conservative_limits` `false`, `global_llm_cap.cap_today` 250), Gemini answering (it refused this region with `location_not_supported` on 2026-12-07, so watch the health `budgets[]` rows), Groq configured as fallback. The service sleeps after 15 minutes idle (cold start up to about a minute).

**Golden rule: keys never go into Git.** Gemini, Groq, Upstash and the IP hash secret live only in the Render dashboard (Environment tab). The frontend only knows the public API address. `backend/tests_hosted/test_privacy_secrets.py` scans every tracked file for key-shaped strings and fails CI if it finds one.

## 1. GitHub Pages (frontend)

How `pages.yml` works:

1. Checks out the repo, sets up Node 22 with the npm cache, runs `npm ci` in `frontend/`.
2. Runs `npm run build:demo` with two environment variables (lines 37 to 43 of `pages.yml`, step "Build for / (medbridge.rsprsai.com)"):
   - `DEMO_BASE_PATH: /`
   - `VITE_API_BASE: https://medbridge-api-f8n7.onrender.com`
3. Uploads `frontend/dist-demo` and deploys it with `actions/deploy-pages@v4`.

One-time repository setting: GitHub > Settings > Pages > Source = **GitHub Actions**.

`VITE_API_BASE` is a public address, not a secret. Setting it to an empty string would build the app in local-only mode (assistant answers on the device). There is no other place in the repository that sets the production API address: `frontend/src/app/services/config.ts` only reads the variable, and CI's own builds deliberately use either no server or the fake `https://api.medbridge.test`.

To check a deploy: Actions > Pages > the latest run should be green, then open the site and press **Try the demo**, then Ask a question. The Ask page calls `/api/v1/health` when it opens to wake the server.

## 2. Render (hosted API) from the Blueprint

`render.yaml` describes one free Python web service:

| Field | Value |
|---|---|
| `name` | `medbridge-api` |
| `plan` | `free` |
| `region` | `singapore` (Gemini refused it with `location_not_supported` on 2026-12-07 and has answered since; section 5 is the fix if that comes back) |
| `branch` | `main` |
| `buildCommand` | `pip install --no-cache-dir -r backend/requirements-hosted.txt && cd backend && python -m medbridge.hosted.build_index --fetch-model` |
| `startCommand` | `uvicorn --app-dir backend medbridge.hosted.app:app --host 0.0.0.0 --port $PORT --workers 1 --proxy-headers --forwarded-allow-ips "*" --no-access-log --no-server-header` |
| `healthCheckPath` | `/api/v1/health` |
| `autoDeployTrigger` | `commit` |

`--no-access-log` keeps client IP addresses out of the Render logs (uvicorn's access log takes the IP from `X-Forwarded-For`, which a caller can forge). The app also sets the `uvicorn.access` logger to WARNING, so the IPs stay out even if the start command is edited in the Dashboard. `--no-server-header` drops uvicorn's `server` header; it only takes effect if the Dashboard start command matches `render.yaml` (Render > medbridge-api > Settings > Start Command, or a Blueprint sync).

First-time deploy (from `docs/v1/backend.md`):

1. Sign in at https://dashboard.render.com with GitHub. Hobby workspace, **no payment method**.
2. **New > Blueprint**, give Render access to the `medbridge-ai` repository only, select it.
3. Render reads `render.yaml` and asks for every `sync: false` value: `GEMINI_API_KEY`, `GROQ_API_KEY`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`. Paste them there and nowhere else. An empty provider key simply turns that provider off.
4. `IP_HASH_SECRET` has `generateValue: true`, so Render creates a random value for it.
5. Deploy. The build downloads the ONNX query model into `backend/.fastembed_cache` as part of the build, so wake-ups do not download it again.
6. Open `https://<service>.onrender.com/api/v1/health` and check `"status": "ok"`, `"rag_ready": true`, `"llm_available": true`, and that `global_llm_cap.enforced` is `true` with `cap_today` 250 (125 without Upstash).
7. Put that URL into `VITE_API_BASE` in `.github/workflows/pages.yml` and push (section 1).
8. Watch Render > the service > **Metrics > Memory** while asking a few questions; it should stay far below 512 MB (measured locally: about 261 MB after warm-up, about 296 MB peak with the Gemini SDK loaded, per `docs/v1/backend.md`).

Important Render behaviour (from Render's own docs, https://render.com/docs/blueprint-spec and https://render.com/docs/infrastructure-as-code):

- `sync: false` values are asked for **only when the Blueprint first creates the service**. Later, add or change secrets by hand in the service's **Environment** tab.
- A service's `region` **cannot be changed after creation**.
- Deleting a Blueprint-managed service by hand does not remove it from the Blueprint: **the next Blueprint sync recreates it**.
- Free web services spin down after 15 minutes without traffic, take about a minute to wake, and share **750 free instance hours per workspace per month** (https://render.com/docs/free).

## 3. Environment variables

### Render (hosted API)

Secrets: set only in Render > service > Environment. Never in Git, `render.yaml`, the frontend or a screenshot.

| Variable | Secret? | Value in `render.yaml` | Code default (`hosted/settings.py`) | What it does |
|---|---|---|---|---|
| `GEMINI_API_KEY` | **Yes** | `sync: false` | empty | Turns on both Gemini models |
| `GROQ_API_KEY` | **Yes** | `sync: false` | empty | Turns on Groq |
| `UPSTASH_REDIS_REST_URL` | **Yes** (treat as secret) | `sync: false` | empty | Durable counters (must start with `https://`) |
| `UPSTASH_REDIS_REST_TOKEN` | **Yes** | `sync: false` | empty | Upstash **Standard** token |
| `IP_HASH_SECRET` | **Yes** | `generateValue: true` | empty | HMAC key for client IPs. Keep it fixed; changing it resets per-IP counters |
| `PYTHON_VERSION` | No | `3.12.8` | not read by the app | Render's Python version |
| `ALLOWED_ORIGINS` | No | `https://medbridge.rsprsai.com,https://ramakrishnachepuri.github.io` | same | Frontend origin(s), comma separated, no trailing slash |
| `GEMINI_MODEL` | No | `gemini-3.1-flash-lite` | `gemini-3.5-flash-lite` | Primary Gemini model. Production uses 3.1 first |
| `GEMINI_FALLBACK_MODEL` | No | `gemini-3.5-flash-lite` | `gemini-3.1-flash-lite` | Second Gemini model |
| `GROQ_MODEL` | No | `openai/gpt-oss-120b` | same | Groq model |
| `RATE_PER_MIN` / `RATE_PER_DAY` | No | `10` / `100` | same | Per-IP limits (halved while counters are not durable) |
| `CACHE_TTL_S` | No | `600` | same | Answer cache; 0 turns it off |
| `WARMUP_ON_START` | No | `true` | same | Load counters and the embedder in the background after start |
| `MEMORY_BUDGET_FACTOR` | No | `0.5` | same | Limit factor while counters are not durable |
| `GLOBAL_DAILY_LLM_CAP` | No | `250` | `250` | All LLM calls per Pacific day across Gemini and Groq; halved (125) while counters are not durable; 0 = no cap. When reached, answers come from MedlinePlus with citations until Pacific midnight. Shown as `global_llm_cap` on `/api/v1/health` |
| `GEMINI_THINKING_LEVEL` | No | not set | `minimal` | Sent to Gemini as `thinking_level` (set it to empty to send none). Models without `minimal` need `low` |
| `GROQ_REASONING_EFFORT` | No | not set | `low` | gpt-oss only |
| `GROQ_BASE_URL` | No | not set | `https://api.groq.com/openai/v1` | |
| `LLM_TIMEOUT_S` / `LLM_MAX_OUTPUT_TOKENS` | No | not set | `25` / `900` | |
| `GEMINI_TIMEOUT_S` | No | not set | `12` | Per-call timeout for Gemini; a slower call is cut off, that model cools down and the next provider gets the time |
| `CHAT_LLM_DEADLINE_S` | No | not set | `35` | All LLM work for one chat request (query rewrite and answer, across fallbacks) must finish within this; each call's timeout is shortened to what is left, then the answer comes from MedlinePlus retrieval only |
| `LLM_MIN_ATTEMPT_S` | No | not set | `3` | No new LLM call is started with less than this left of `CHAT_LLM_DEADLINE_S` |
| `PROVIDER_COOLDOWN_S` | No | not set | `90` | Skip time after 5xx, timeouts, connection errors |
| `GEMINI_RPM_BUDGET` / `_RPD_` / `_TPM_` / `_TPD_` | No | not set | `12` / `450` / `200000` / `0` | Per Gemini model. 0 means no limit |
| `GROQ_RPM_BUDGET` / `_RPD_` / `_TPM_` / `_TPD_` | No | not set | `25` / `900` / `7000` / `180000` | |
| `UPSTASH_TIMEOUT_S` / `UPSTASH_RETRY_S` | No | not set | `0.3` / `30` | Per-call timeout; memory-only period after a failure |
| `UPSTASH_DAILY_COMMAND_BUDGET` | No | not set | `15000` | Hard cap per Pacific day (keeps under 500K a month) |
| `UPSTASH_WRITE_BEHIND` | No | not set | `true` | Counter writes go to Upstash from a background thread in batches, so a chat request never waits on Upstash; the in-process counters stay authoritative. Reads after a restart are still synchronous. `false` writes on the request path |
| `EMBEDDER` | No | not set | `fastembed` | `keyword` disables vector search |
| `EMBED_MODEL` / `FASTEMBED_CACHE_PATH` / `RETRIEVAL_K` | No | not set | `sentence-transformers/all-MiniLM-L6-v2` / `backend/.fastembed_cache` / `4` | |
| `TRUST_PROXY_HEADERS` | No | not set | `true` | Read client IP from Render's edge headers |
| `CACHE_MAX_ENTRIES` / `MAX_QUESTION_CHARS` / `MAX_HISTORY_CHARS` | No | not set | `256` / `1000` / `1000` | |

**Blueprint sync and the Gemini order.** `render.yaml` lists `GEMINI_MODEL=gemini-3.1-flash-lite` and `GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite`, the order production runs. Before 2026-12-10 it listed 3.5 first, so a Blueprint sync from an older commit would put 3.5 back in front. The code defaults in `hosted/settings.py` are still 3.5 first (pinned by `tests_hosted/test_failover.py`); they apply only when the variables are not set.

### Frontend build (GitHub Actions or your machine)

| Variable | Where | Value | What it does |
|---|---|---|---|
| `VITE_API_BASE` | `pages.yml` line 43 | `https://medbridge-api-f8n7.onrender.com` | API address baked into the build. Empty = local-only |
| `DEMO_BASE_PATH` | `pages.yml` line 40 | `/` | Base path for GitHub Pages (site root of the custom domain) |
| `VITE_DEMO` | set inside the npm scripts | `1` | Selects the Pages base path in `vite.config.ts` |
| `VITE_DEMO_BASE` | optional, not set anywhere | | Overrides where demo files are fetched (`src/demo/data.ts`) |
| `API_URL` | optional, dev only | default `http://127.0.0.1:8000` | Target of the Vite dev `/api` proxy |

## 4. Rotating keys

Do this when a key may have leaked, when someone who had access leaves, or simply once in a while. Never paste a key into chat, an issue, a commit or a log.

### Gemini

1. Open https://aistudio.google.com/apikey, create a new key in the same Google Cloud project (keep billing off).
2. Render > `medbridge-api` > **Environment** > edit `GEMINI_API_KEY`, paste the new key, **Save and deploy** (or "Save, rebuild, and deploy").
3. When the deploy is live, ask one general question on the site, then open `/api/v1/health`. The Gemini rows should show a fresh `last_ok_at` and no `API_KEY_INVALID` in `last_error_class`.
4. Delete the old key in AI Studio. If the old key leaked, delete it first and accept a few minutes of Groq-only answers.

### Groq

1. Open https://console.groq.com/keys and create a new key (Free plan; keep Zero Data Retention on if you switched it on).
2. Render > Environment > edit `GROQ_API_KEY` > Save and deploy.
3. Check health: the Groq row shows a fresh `last_ok_at` after one question (and `provider_reported` reappears).
4. Delete the old key in the Groq console.

### Upstash token

Upstash console > your database > reset the token (REST API section), then update `UPSTASH_REDIS_REST_TOKEN` (and the URL if it changed) in Render and deploy. Check `counters.store` is `"upstash"` and `degraded` is `false`.

### IP_HASH_SECRET

Rotate only if it leaked. A new value resets every per-IP minute and day counter (old hashes no longer match). Use a long random string; see SETUP-WINDOWS.md section 4 for a PowerShell one-liner.

## 5. Moving the Render service to Oregon (fixes Gemini `location_not_supported`)

### Why

On 7 Dec 2026 both Gemini models failed on every call with `APIError 400 FAILED_PRECONDITION msg=location_not_supported` ("User location is not supported for the API use") from the Render service in `singapore`. So every general question went to Groq. Details are in `docs/v1/backend.md`, "Live status: why Gemini is not answering". The United States is on Google's available-regions list (https://aistudio.google.com/docs/available-regions); Singapore is on that list too, so Google is judging Render's outbound address rather than the region's name. Moving to Oregon is the expected fix, but confirm it with health after the move (step 9).

### Why a new service

Render cannot change the region of an existing service. You create a second service in Oregon, switch the frontend to it, check it, and then delete the old one. Do not keep both for long: free instance hours (750 per month) are shared by every free service in the workspace.

### Before you start

- Open the **old** service > Environment and note (in your password manager, not in a file in the repo) the current values of `IP_HASH_SECRET`, `GEMINI_API_KEY`, `GROQ_API_KEY` and, if set, the two Upstash values. Reusing the **same `IP_HASH_SECRET`** keeps per-IP counters meaningful if you keep the same Upstash database.
- If you already created an Upstash database in another region, see section 6 first: for Oregon you want the database in AWS `us-west-2`, because the API gives each Upstash call only 0.3 s.

### Option 1 (recommended): a new Blueprint with `region: oregon`

1. **Stop the old Blueprint from syncing.** Render > Blueprints > the existing MedBridge Blueprint > Settings > set **Auto Sync** to **No**. This stops it from trying (and failing) to apply the new region to the old service.
2. **Change the region in the repo.** In `render.yaml`, change
   `region: singapore # closest Render region to users in India; oregon/ohio/virginia suit US users`
   to `region: oregon`. Commit and push to `main`. (This is the only change, and you are the one making it; the old service will still redeploy the commit in Singapore, which is harmless.)
3. **Create the new Blueprint.** Render > **New > Blueprint** > select `medbridge-ai`. Render will notice that `medbridge-api` already exists and will add a suffix to the new service's name to avoid a clash (documented in "Replicating a Blueprint"). That is fine.
4. Render asks for the `sync: false` values. Paste `GEMINI_API_KEY`, `GROQ_API_KEY`, and the Upstash URL and token if you use Upstash. Click **Deploy Blueprint**.
5. **Use the same `IP_HASH_SECRET`.** Render generated a new random one for the new service. Open the new service > Environment > edit `IP_HASH_SECRET` and paste the old value > Save and deploy.
6. **Check the other values** in the new service's Environment match `render.yaml` (`ALLOWED_ORIGINS=https://medbridge.rsprsai.com,https://ramakrishnachepuri.github.io`, models, `RATE_PER_MIN=10`, `RATE_PER_DAY=100`, `CACHE_TTL_S=600`, `WARMUP_ON_START=true`, `MEMORY_BUDGET_FACTOR=0.5`, `PYTHON_VERSION=3.12.8`) and that the region shown on the service page is Oregon.
7. Copy the new service URL from its page (it will look like `https://medbridge-api-<something>.onrender.com`; the exact suffix is chosen by Render).

### Option 2: a plain Web Service (no Blueprint)

Render > **New > Web Service** > connect `medbridge-ai`, then:

| Field | Value |
|---|---|
| Name | for example `medbridge-api-oregon` |
| Region | **Oregon (US West)** |
| Branch | `main` |
| Runtime / Language | Python 3 |
| Root directory | leave empty |
| Build command | `pip install --no-cache-dir -r backend/requirements-hosted.txt && cd backend && python -m medbridge.hosted.build_index --fetch-model` |
| Start command | `uvicorn --app-dir backend medbridge.hosted.app:app --host 0.0.0.0 --port $PORT --workers 1 --proxy-headers --forwarded-allow-ips "*" --no-access-log --no-server-header` |
| Instance type | **Free** |
| Health check path (Advanced) | `/api/v1/health` |
| Auto-deploy | On commit |
| Environment | every key in the "Render" table above that has a value in `render.yaml`, plus the five secrets, with the **old** `IP_HASH_SECRET` value |

With this option `render.yaml` no longer describes the live service. Update its `region` (and `name`, if you used a different one) afterwards so the file stays truthful; if you later create a Blueprint from that file, Render applies it to the existing service with the same name.

### Then, for either option

8. **Health check of the new service.** Open `https://<new-service>.onrender.com/api/v1/health` and check: `"status": "ok"`, `"rag_ready": true`, `"llm_available": true`, `"passages": 376`, `"pages": 52`, `counters.ip_hash_secret` is `"env"`, and, with Upstash, `counters.store` `"upstash"`, `durable` `true`, `degraded` `false`, `conservative_limits` `false`.
9. **Prove Gemini now works.** Send one general question (no report context), for example from PowerShell:
   ```powershell
   $body = @{ question = "What is a TSH test?"; language = "en" } | ConvertTo-Json
   Invoke-RestMethod -Method Post -Uri https://<new-service>.onrender.com/api/v1/chat -ContentType "application/json" -Body $body | Select-Object mode, provider
   ```
   Expect `mode` `llm` and `provider` starting with `gemini:`. Then open health again: the Gemini rows should have `last_ok_at` set and no `msg=location_not_supported` in `last_error_class`. If it still says `location_not_supported`, try `region: virginia` the same way and tell Render support; do not keep retrying.
10. **Point the frontend at the new service.** Edit `.github/workflows/pages.yml`, line 43:
    ```yaml
          VITE_API_BASE: https://medbridge-api-f8n7.onrender.com
    ```
    becomes your new URL (no trailing slash, no `/api`). Commit and push to `main`. The Pages workflow rebuilds and publishes. This line is the only place in the repository that sets the production API address. You may also update the two example URLs in `docs/v1/backend.md` (lines 421 and 474) and `docs/eval/results-live.json` is historical, so leave it.
11. **ALLOWED_ORIGINS.** This is the address of the frontend, not of the API. The site is on `https://medbridge.rsprsai.com` (old origin `https://ramakrishnachepuri.github.io` kept), so the new service keeps exactly `ALLOWED_ORIGINS=https://medbridge.rsprsai.com,https://ramakrishnachepuri.github.io`. Change it only if the frontend moves to another domain (then add that origin, comma separated, no trailing slash).
12. **Test the live site.** Open https://medbridge.rsprsai.com/ (hard refresh with Ctrl+F5), press Try the demo, ask a general question, and check the answer badge says it is an AI answer. In DevTools > Network the request should go to the new host. Optionally run the live smoke test (SETUP-WINDOWS.md section 7).
13. **Delete the old Singapore service.** Do this soon, because both services draw from the same 750 free hours.
    - Option 1: first remove the old Blueprint itself (old Blueprint > Settings > delete or disconnect it), because Render recreates a deleted Blueprint-managed service on the next sync of its Blueprint. Then delete the old service from its Settings page if it is still there. Make sure you are deleting the **Singapore** one (check the region and the URL `medbridge-api-f8n7`).
    - Option 2: the old service still belongs to the old Blueprint. Delete that Blueprint first (as above), then the service.
14. Confirm the site still answers after the old service is gone.

## 6. Upstash Redis (durable counters, free, no card)

Without Upstash the API still works, but counters live in memory, reset on every restart and spin-down, and limits are halved (conservative mode). With Upstash, limits and provider cooldowns survive restarts.

1. Open https://console.upstash.com and sign up (GitHub or Google sign-in is fine). **Do not add a payment method.** Adding one moves every free resource on the account to the paid plan.
2. **Redis > Create Database.** Name: `medbridge-counters`. Plan: **Free**. Primary region: the AWS region closest to the Render service. For **Oregon** that is **`us-west-2`**. (Singapore would be `ap-southeast-1`; Virginia or Ohio `us-east-1`.) Leave read regions empty; extra regions count extra commands. Eviction can stay off: every key has a TTL. The free plan allows one database, so if one exists in the wrong region, delete it first.
3. Open the database > **Connect** (or the **REST API** section) > **REST** tab. Copy `UPSTASH_REDIS_REST_URL` (starts with `https://`) and the **Standard** `UPSTASH_REDIS_REST_TOKEN`, **not** the Read-Only token: the API writes counters.
4. Render > the service > **Environment** > **Add Environment Variable**:
   - `UPSTASH_REDIS_REST_URL` = the URL
   - `UPSTASH_REDIS_REST_TOKEN` = the token
   - `IP_HASH_SECRET` only if it is missing (keep the existing one otherwise)
   Then **Save and deploy**.
5. When live, open `/api/v1/health` and check:
   ```json
   "counters": {"store": "upstash", "durable": true, "degraded": false, "ip_hash_secret": "env", ...},
   "conservative_limits": false
   ```
6. Optional restart check: Render > Manual Deploy > Restart service, then health again. `requests_per_day_left` should keep the earlier count instead of jumping back to the full budget.
7. Upstash console > **Usage** shows commands per day. Expect a few hundred to a few thousand a day for demo traffic. The API stops using Upstash for the rest of the Pacific day at 15,000 commands (`UPSTASH_DAILY_COMMAND_BUDGET`), so the 500K monthly free allowance is not exceeded.

What is stored: integer counters and cooldown times only, every key with a TTL ending with its window, IPs only as HMAC hashes. Never questions, answers, report data or raw IPs (`hosted/store.py` enforces an allow-list).

If health shows `"degraded": true` with Upstash configured, read `counters.last_error_class`. A timeout usually means the database is far from the service (wrong region) or Upstash is having trouble; the API keeps answering from memory meanwhile.

## 7. Release checklist

1. CI green on the commit (Actions > CI).
2. Pages workflow green.
3. Render deploy live; `/api/v1/health` healthy as in section 5 step 8.
4. One general question and one consented report question on the live site (demo family only).
5. Optional: `LIVE_URL=... npm run test:e2e:live` (SETUP-WINDOWS.md) and `python scripts/eval_live.py --base <api-url>` from `backend/` (uses free quota; writes `docs/eval/results-live.json`).
