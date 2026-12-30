# Maintenance

> MedBridge AI is an educational portfolio project, tested with synthetic data only. It is not clinically validated and it is not medical advice.

How to keep MedBridge AI healthy, how to make the common changes safely, and what to do when something breaks. Commands are PowerShell unless they are clearly bash (CI logs).

Part 1 (sections 1 to 9) covers v1.1.1. **Part 2 (sections 10 to 17) covers the SaaS**: routine tasks, dependency updates, key handling, adding a language string, adding a flag, the migrations workflow, the incident playbook and the free-tier limits.

## 1. Routine checks

### Every week (5 minutes)

1. **Health**: open `https://<your-service>.onrender.com/api/v1/health` (the first open may take about a minute if the free service was asleep). Look at:
   - `status` `"ok"` and `rag_ready` `true`.
   - `llm_available` `true`. If `false`, every provider is out of budget or has no key.
   - Each `budgets[]` row: `cooling_down`, `cooldown_reason`, `last_error_class`, `last_ok_at`. A Gemini row with `msg=location_not_supported` means the region problem is back (DEPLOYMENT.md section 5). `API_KEY_INVALID`, 401 or 403 means a key needs rotating (DEPLOYMENT.md section 4).
   - `counters`: with Upstash you want `store` `"upstash"`, `durable` `true`, `degraded` `false`; and `conservative_limits` `false`. `ip_hash_secret` should be `"env"`.
2. **CI**: GitHub > Actions. The latest **CI** and **Pages** runs on `main` should be green.
3. **The site**: open https://medbridge.rsprsai.com/, Try the demo, ask one question, open one report.

### Every month

- **Render**: dashboard > the service > Metrics (memory should stay well under 512 MB) and the workspace's free instance hours (750 per month, shared by all free services).
- **Upstash**: console > the database > Usage. Demo traffic should be a few hundred to a few thousand commands a day; the API caps itself at 15,000 a day.
- **Gemini and Groq consoles**: usage looks normal, no unknown keys, billing still off for Gemini.
- **Dependencies**: section 2.

### Quota monitoring through health

`budgets[]` shows what is left for today and this minute per model:

| Field | Read it as |
|---|---|
| `requests_per_day_left` | Requests left today (Pacific day, see `day`). Without Upstash this is half the configured budget and resets on restart |
| `tokens_per_minute_left` | Tokens left this minute. Groq's 7,000 budget is the one that runs out first under bursts |
| `provider_reported` (Groq) | What Groq itself said on the last response: `remaining_requests_day`, `remaining_tokens_minute`, reset times. The API raises its own counters to match (never lowers them) |
| `cooling_down` + `cooldown_until` | The model is skipped until that UTC time. Normal after a 429; a long cooldown after a 4xx means a config or key problem |

When every provider is out of budget, answers still arrive (HTTP 200) with the "AI is resting" notice. Budgets are set below the free limits in `backend/medbridge/hosted/settings.py` (Gemini 12 RPM, 450 RPD, 200,000 TPM per model; Groq 25 RPM, 900 RPD, 7,000 TPM, 180,000 TPD) and can be changed with environment variables in Render (DEPLOYMENT.md section 3) without a code change.

## 2. Updating dependencies

General rule: one area at a time, run the full checks, commit the lockfile, watch CI.

### Frontend (npm)

```powershell
cd frontend
npm outdated                    # see what is behind
npm update                      # stays inside the ^ ranges in package.json
# or bump one package deliberately, for example:
npm install vite@latest --save-dev
```

Then run, in order: `npm run lint`, `npm run typecheck`, `npm run parity`, `npm run test:unit`, `npm run build:demo`, and the Playwright suites (SETUP-WINDOWS.md section 7). Commit both `package.json` and `package-lock.json`.

Packages that need extra care:

| Package | Why |
|---|---|
| `@playwright/test` | After a bump run `npx playwright install chromium firefox webkit` locally. CI installs browsers itself |
| `tesseract.js`, `tesseract.js-core`, `@tesseract.js-data/eng` | `scripts/build-demo-data.mjs` copies files by exact path: `tesseract.js/dist/worker.min.js`, every `*-lstm.wasm.js`, `*-lstm.js`, `*-lstm.wasm` in `tesseract.js-core`, and `@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz`. If a new version moves them, the build or OCR breaks. A missing core file once made OCR hang (bug B11), so test photo and scanned-PDF reading (`e2e-v2/reports.spec.ts`) |
| `pdfjs-dist` | Also needs Node 22.13 or newer. On a major bump check the API used in `src/demo/pdf.ts` and `src/app/lib/extract.ts` (6.x removed `PDFDocumentProxy.destroy()`; the code destroys the loading task), the worker import `pdfjs-dist/build/pdf.worker.min.mjs?url`, and `scripts/parity.ts` (`pdfjs-dist/legacy/build/pdf.mjs`); then run `npm run parity` and `e2e-v2/reports.spec.ts` + `csp.spec.ts` |
| `typescript` | Pinned to the `5.9` line on purpose; a major bump may need code changes |
| `react`, `react-dom` | Keep both and `@types/react*` on the same line |

### Python (hosted API)

Pins are in `backend/requirements-hosted.txt` (what Render installs) and `backend/requirements-hosted-dev.txt`.

```powershell
cd backend
# edit the pin(s), then test in a fresh environment so nothing old hides a problem
py -3.12 -m venv .venv-new
.\.venv-new\Scripts\Activate.ps1
pip install -r requirements-hosted-dev.txt
python -m medbridge.hosted.build_index --fetch-model
python -m pytest tests_hosted -v
ruff check medbridge/hosted tests_hosted scripts
ruff format --check medbridge/hosted tests_hosted scripts
```

Watch out for:

- **Memory**: `tests_hosted/test_memory.py` fails above 450 MB. Never add PyTorch, Chroma, LangGraph or OCR packages to the hosted file; Render free has 512 MB.
- **`fastembed`**: a new version may change the model download or the vectors. If query vectors change, rebuild the index (section 3) so passages and queries use the same model version.
- **`faiss-cpu`, `numpy`**: check a 64-bit Windows wheel exists for Python 3.12 before bumping, or you will be compiling.
- **`google-genai`**: the error parsing in `quota.py` and `providers.py` reads specific error details; run `test_quota_handling.py`.
- **`ruff`**: a new version can change formatting; run `ruff format medbridge/hosted tests_hosted scripts` once and commit the result separately.
- `uvicorn` is pinned to 0.41.0 in every requirements file (`requirements-saas.txt`, `backend/requirements-hosted.txt` and, since the RC cleanup of 2026-12-29, the legacy `requirements.txt`), the version both deployed Render services install. Bump all three together.
- Delete `.venv-new` (or rename it to `.venv`) afterwards. Only `.venv/` and `venv/` are ignored by Git.

After pushing, Render rebuilds with the new pins automatically. Watch the deploy log and then health.

### Legacy backend

`requirements.txt` and `requirements-dev.txt` are only for the old stack and CI job "Backend". Update them the same way and run `python -m pytest` and `python -m evals.run_evals --provider offline --min-pass` from `backend/`.

## 3. Rebuilding the RAG index

The FAISS index is committed in `backend/medbridge/hosted/index/` (`index.faiss`, `passages.json`, `meta.json`) and built from `data/corpus/medlineplus.jsonl`. Rebuild it **only** when the corpus changes or when the embedding model changes.

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
python -m medbridge.hosted.build_index --fetch-model   # once, if the model is not downloaded yet
python -m medbridge.hosted.build_index                 # writes index/index.faiss, passages.json, meta.json
python -m pytest tests_hosted/test_rag_multilingual.py -v
```

`meta.json` records the model, dimensions (384), passage and page counts and a `corpus_sha1`. `test_index_is_up_to_date_with_corpus` fails if the corpus changed without a rebuild. `test_index_matches_corpus` also checks the exact numbers 376 and 52; if you add pages, update those numbers in the test in the same commit (section 4). Commit the three index files together with the corpus.

## 4. Adding a MedlinePlus topic

The knowledge base is fixed at 52 pages, and several checks count them. Adding a page touches several files; do it in one branch and one pull request.

1. **Pick a public-domain page.** Only MedlinePlus medical test pages (`https://medlineplus.gov/lab-tests/<slug>/`) and the summary of health topic pages (`https://medlineplus.gov/<slug>.html`) are allowed. A.D.A.M. encyclopedia and ASHP drug pages are copyrighted and must not be cached (see the docstring of `scripts/fetch_medlineplus.py`).
2. **Add the slug** to `LAB_TESTS` or `HEALTH_TOPICS` in `scripts/fetch_medlineplus.py`.
3. **Fetch the corpus** (needs `beautifulsoup4` and `lxml` from `requirements-dev.txt`):
   ```powershell
   cd <repo root>
   python scripts/fetch_medlineplus.py
   git diff --stat data/corpus/medlineplus.jsonl
   ```
   The script downloads **all** pages again, so existing pages may also change if MedlinePlus edited them. Read the diff; if old passages changed, the tests that check summaries against page words may need attention.
4. **Write the topic summary** in `data/topics.json`: one new entry with `id`, `url`, `title`, `kind` (`lab-test` or `health-topic`), `section`, `urgent_topic`, `name` (en, te, hi), `aliases` (en, te, hi; include common Tenglish/Hinglish spellings), and `summary` (en, te, hi). Rules enforced by `backend/tests/test_topics.py` and `frontend/scripts/unit.ts`: every summary contains `[1]`; no em dash or en dash; English words must come from that page (at most 15 % not on the page); Telugu and Hindi must be mostly in their own script; the URL must be on `https://medlineplus.gov/`. Keep medical terms in English letters inside Telugu/Hindi text, as the other entries do. Mark it as AI-assisted and not reviewed by a medical translator, like the rest.
5. **Optional, for lab tests**: add the test to `data/lab_catalog.json` (names, aliases, units, plausible range, `about` text, source link) so report parsing and explanations recognise it.
6. **Rebuild the hosted index** (section 3).
7. **Update the counts** that assume 52 pages / 376 passages: `backend/tests/test_topics.py` (`len(TOPICS) == 52`), `frontend/scripts/unit.ts` (`topics.length === 52`), `backend/tests_hosted/test_rag_multilingual.py` (`ntotal == 376 and pages == 52`), and the text in `README.md`, `docs/backend.md`, `frontend/src/demo/topics.ts`, `frontend/src/demo/backend.ts` and these handover docs.
8. **Regenerate the parity reference** if report parsing changed: `python scripts/parity_reference.py` (CI job "Backend" fails if `frontend/scripts/parity-reference.json` is stale).
9. **Run everything**: `python -m pytest tests_hosted`, the legacy `python -m pytest` (from the legacy environment), `npm run test:unit`, `npm run parity`, and the Playwright app suite.

## 5. Adding a translation string

Interface text lives in `frontend/src/app/i18n/strings.ts`, in the object `S`. Each key has `en`, `te` and `hi`.

1. Add a key near related keys:
   ```ts
   my_new_hint: { en: "Your saved copy is from {date}.", te: "...Telugu text with {date}...", hi: "...Hindi text with {date}..." },
   ```
2. Use it in a component through the app state: `const { t } = useApp();` then `t("my_new_hint", { date })`. Outside React, `tr("my_new_hint", lang, { date })`.
3. Rules checked by `strings.test.ts` (part of `npm run test:unit`): all three languages present, the same `{placeholders}` in each, no em dash anywhere, and keys starting with `tl_`, `prev_`, `ex_` or `q_` must not say improved, better or worse.
4. Keep Telugu and Hindi conversational, with medical words in English letters. They are AI-assisted and not reviewed by a medical translator; the app already says so on non-English screens.
5. `npm run typecheck` catches a misspelt key, because `Key` is `keyof typeof S`.

Other places with translated text:

| Text | File |
|---|---|
| Server notices ("AI is resting", "written by an AI model", and so on) | `NOTICES` in `backend/medbridge/hosted/lang.py` |
| Safety and refusal texts, answer strings used by Python and the browser engine | `data/i18n.json` |
| Older labels used by `ui/MedicineInfo.tsx` | `frontend/src/components/ui-strings.ts` |
| Suggested questions | `frontend/src/lib/suggestions.ts` |
| Topic names, aliases, summaries | `data/topics.json` |

### Medical terms (glossary)

`data/medical_glossary.json` lists the key terms (cholesterol, LDL, HDL, fat, blood sugar, HbA1c, haemoglobin, thyroid, kidney, liver, blood pressure, dose, side effect) in English, Telugu and Hindi. The Telugu and Hindi entries go into the AI prompt (`glossary.py` `prompt_line()`), so answers use the same words as the app.

- A wrong word seen in an answer: add it to that term's `avoid` list (and `fix` if it should be replaced in AI answers; Hindi matches whole words, Telugu matches the start of a word). Only add words that are wrong in every context, never a word with another valid meaning.
- `backend/tests_hosted/test_terminology.py` and `frontend/src/app/i18n/terminology.test.ts` then fail if any summary, fixed answer, notice, lab explanation or UI string contains it.
- The glossary is AI-assisted like the rest of the Telugu and Hindi text; keep the "not yet reviewed by a medical translator" label.

The Playwright remote suite compares outage messages word for word in three languages, so changing those strings means the tests read the new text through `tr()`; run `npm run test:e2e:remote` after such a change.

## 6. Adding a test

| What you changed | Where the test goes | Run with |
|---|---|---|
| A pure frontend helper (`src/app/lib`, `data`, `services`) | Next to it as `<name>.test.ts` (Vitest). IndexedDB works through `fake-indexeddb` | `npx vitest run src/app/lib/labs.test.ts` or `npm run test:unit` |
| Topic matching, Telugu/Hindi data, the device emergency check | `frontend/scripts/unit.ts` (`ok(condition, "label")`) | `npm run test:unit` |
| A page or flow in local mode | `frontend/e2e-v2/<area>.spec.ts`, using helpers from `e2e-v2/helpers.ts` (`startPersonal`, `addPerson`, `manualReport`, `watchConsole`, `mockMedicineApis`) | `npm run build:demo` then `npm run test:e2e:v2` |
| Anything the Ask page sends to or gets from the server | `frontend/e2e-remote/*.spec.ts` with `page.route` mocks of `https://api.medbridge.test/api/v1/chat` | `npm run build:remote-test` then `npm run test:e2e:remote` |
| The hosted API | `backend/tests_hosted/test_<area>.py`, using `helpers.client()`, `FakeProvider`, and `fake_upstash.py` for counter tests | `python -m pytest tests_hosted/test_<area>.py -v` |
| Legacy backend or shared Python (`safety.py`, `reports/`, `agent/verify.py`) | `backend/tests/` | `python -m pytest` in the legacy environment |
| A new safety phrase | Add it to `backend/evals/cases.json` too, so parity and the eval harness both check it | `python -m evals.run_evals --provider offline --min-pass`, `npm run parity` |

Use synthetic names and values only (the existing tests use made-up people such as the Rao family). Every Playwright test runs on six browser projects in CI, so avoid timing assumptions; wait for visible text or a saved state, not a fixed sleep. Console errors fail a test unless they are the browser's own network line for the deliberately blocked medicine hosts (`isBlockedHostNoise` in `helpers.ts`).

## 7. Reading CI failures

GitHub > Actions > CI > the failed run > the red job > the red step.

| Job | Common causes | What to do |
|---|---|---|
| **Backend** (legacy) | ruff lint or format; a pytest failure; the offline eval missed an emergency or raised a false alarm; "Browser-port reference is up to date" failed | Run the same step locally. For the parity step: `python scripts/parity_reference.py`, review and commit `frontend/scripts/parity-reference.json` |
| **Hosted API** | ruff; `test_privacy_secrets.py` found something key-shaped in a tracked file; `test_rag_multilingual.py` index out of date; `test_memory.py` over 450 MB | Remove the secret (and rotate it, it is now public in the history); rebuild the index; check new dependencies |
| **Frontend** | ESLint error; TypeScript error; build error; parity difference; unit check failure (missing translation, em dash) | `npm run lint`, `npm run typecheck`, `npm run parity`, `npm run test:unit` locally |
| **Playwright v2 ...** | A test fails on one browser only (often Firefox or WebKit); a console error; a race | Download the **playwright-traces** artifact from the run (kept 7 days), unzip, `npx playwright show-trace <trace.zip>`. Reproduce with `$env:PW_BROWSERS="firefox"` (or the failing project) |

The remote contract step runs even if the app step failed (`if: success() || failure()`), so read both. CI cancels an older run on the same branch when you push again (`concurrency`).

The **Pages** workflow fails mostly on `npm ci` or the build. Fix it like the Frontend job.

## 8. Rolling back

Code and docs are rolled back with Git; both deployments follow `main`.

```powershell
git pull --rebase
git log --oneline -10                # find the bad commit
git revert <bad-commit-sha>          # creates a new commit that undoes it
git push
```

- CI and Pages run again and publish the reverted frontend.
- Render redeploys automatically (`autoDeployTrigger: commit`).
- For a faster API rollback while you work on a fix, Render also lets you roll back a service to an earlier successful deploy from the service's Events/Deploys list (https://render.com/docs/rollbacks). Note that the next commit to `main` deploys again.
- Environment variable mistakes are not in Git: fix them in Render > Environment and deploy.
- Never use `git push --force` on `main`.

If a release changed the IndexedDB schema (`DB_VERSION`), a revert does not downgrade browsers that already upgraded; IndexedDB refuses to open with a lower version. So schema changes must be forward-only and backwards compatible: add a new migration step, never edit or remove an old one.

## 9. Known limitations (from README.md)

- Educational only. Not clinically validated, not a medical device, not HIPAA compliant.
- The knowledge base is 52 MedlinePlus pages, so many questions correctly get "I could not find this".
- OCR of photos and scanned reports is imperfect; that is why every value must be reviewed before saving. Report parsing was measured only on the project's own synthetic layouts.
- Medicine sources are from the United States. Many Indian brand names are mapped by a small built-in list; others are not found and the app says so.
- Telugu and Hindi interface text and topic summaries were written with AI help and have not been reviewed by a medical translator. The app says this on every non-English screen.
- The safety rules are regular expressions. They catch common phrasings and lean towards false alarms; they are not clinical triage.
- The Render free server sleeps; the first answer after a quiet period can take up to a minute. When the AI is not available the answer comes from the device and is labelled.
- Data lives in one browser. Clearing the browser's site data deletes it; the export file is the backup.
- Reminders are calendar files, not background notifications.

Also worth knowing (from `docs/backend.md` and the code):

- Render region is still `singapore` (`render.yaml`). On 2026-12-07 every Gemini call failed there with `location_not_supported`; on 2026-12-09 Gemini answered live from the same service. It may recur at any time; when it does, Groq answers (and MedlinePlus retrieval when Groq is also unavailable). The fix is moving the service (DEPLOYMENT.md section 5).
- **Upstash is configured** in production since 2026-12-09 (free plan, Singapore; health at 15:19 UTC: `counters.store` `"upstash"`, `durable` true, `degraded` false, `conservative_limits` false). Rate limits, budgets, cooldowns and the global LLM cap survive restarts and deploys, and the full limits apply. If Upstash fails or its 15,000-commands-a-day budget runs out, health shows `degraded` true and limits are halved from in-memory counters until it recovers. The two values live only in the Render dashboard (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`; DEPLOYMENT.md section 6).
- Render free plan: the service sleeps after 15 minutes without traffic; the first request afterwards takes up to about a minute (the app shows a "waking up" note).
- Telugu and Hindi model answers are checked for valid citations and numbers, not for meaning (the support check needs English). The number check (`hosted/numbers.py`) reads Devanagari and Telugu digits, ignores digits inside a name in any script (HbA1c, एचबीए1सी, B12), reads Hindi/Telugu number words before a unit ("छह महीने", "ఆరు నెలలు") and English number words in the passages ("two to three months"). A number may come from any retrieved passage of a cited MedlinePlus page, because citations are shown per page. "एक"/"ఒక" are not read as numbers (they also mean "a").
- Follow-ups: the frontend sends the last 6 messages (3 questions and answers). A vague follow-up ("is it serious?", "and for my mother?") borrows the topic from the newest user question in that window that names one; if none does (turn 5 onwards of a chain of vague follow-ups), from the newest answer sentence that names a topic (answers keep test names in English letters). A follow-up about another person with no new facts is searched as "who should get tested" plus the topic, the prompt gets `<follow_up_of>` and rule 9 (answer in general terms, never about that person's health), and a NOT_FOUND from the model gives the cited retrieval answer (English) or the topic's summary (Telugu/Hindi). If no message in the window names a topic at all, the follow-up is answered as a new question.
- Rate limiting is per IP; changing IP gives a new allowance. Provider budgets still protect the free quota.
- `GLOBAL_DAILY_LLM_CAP` (250, enforced since 2026-12-09) caps all LLM calls per Pacific day across Gemini and Groq. With Upstash healthy (production since 2026-12-09) the full 250 applies; while counters are not durable it is halved like the other daily limits (125); an English question uses one call, Telugu/Hindi two, and a call that fails over to the next provider counts too. Raise it in the Render dashboard if needed (stay under the providers' free limits). When reached, answers come from MedlinePlus with citations and the "AI is resting" notice until Pacific midnight; `/api/v1/health` shows `global_llm_cap.reached`.
- Dependency audit, 2026-12-09 (second pass): before, `npm audit --omit=dev` had 1 high (`pdfjs-dist` 5.7.284, [GHSA-hq66-cqwq-w95j](https://github.com/advisories/GHSA-hq66-cqwq-w95j)) and the full `npm audit` added 2 critical (`vitest` 3.2.7 / `tinypool` 1.1.1, GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr) and 1 moderate (`@vitest/mocker` 3.2.7, GHSA-82fw-gwwq-j7x9, GHSA-qxg6-89mg-rqv8). Fixed by `pdfjs-dist` 6.5.438 and `vitest` 5.1.2 (no longer uses `tinypool`); both audits now report 0. `pip-audit` of the hosted install (all 69 installed packages, not only the top-level pins): no known vulnerabilities, so no backend pin changed. The legacy, not-deployed `requirements.txt` has 4 `chromadb` 1.5.9 advisories with **no fixed version** (PYSEC-2026-311/GHSA-f4j7-r4q5-qw2c, PYSEC-2026-3813/GHSA-2wm9-hf6c-p5cr, PYSEC-2026-3814/GHSA-36p7-vc44-83pf, PYSEC-2026-3815/GHSA-xph7-9rjv-w5fr). They concern a Chroma **server** (HTTP API, auth/RBAC, model repository loading); the legacy backend only uses the embedded `chromadb.PersistentClient` on a local folder and never runs or exposes a Chroma server, and Render never installs it. Re-check with `pip-audit -r requirements.txt` and upgrade when a fixed version appears.
- Windows: since 2026-12-09 the npm build scripts use `cross-env`, so they run in PowerShell. Lines in `.github/workflows/*.yml` still use Linux syntax (they run on Ubuntu).


# Part 2: the SaaS (M10 and later)

Sections 1 to 9 above are about v1.1.1. Note for section 5: `frontend/src/app/**` (the v1.1.1 app, including `src/app/i18n/strings.ts`) is **frozen** until v1.1.1 retires (`git diff 6bd029c -- frontend/src/app` must stay empty), so new strings go in the SaaS tables described in section 13 below. The sections below cover the SaaS API (`backend/medbridge/saas`), the five workspaces (`frontend/src/saas`), the review environment and the prepared production. Review-only detail: [REVIEW-MAINTENANCE.md](REVIEW-MAINTENANCE.md).

## 10. Routine tasks

| When | Task | How |
|---|---|---|
| After every deploy | Health and the five workspaces answer | `GET /api/v2/health` (200, `database` ok); production: `scripts/prod/post-production-checks.sh` ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md)) |
| After enrolling review accounts | Close the enrolment page | Delete `REVIEW_BOOTSTRAP_TOKEN` (and `REVIEW_ENROL_FARAH`) in Render |
| Weekly | Encrypted backup | Review: [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 3. Production: [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) section 3. Overview: [BACKUP-AND-RESTORE.md](BACKUP-AND-RESTORE.md) |
| Weekly | Usage | Render workspace bandwidth (5 GB a month, shared) and pipeline minutes; Neon CU-hours and storage; Resend sends and bounces |
| Weekly | Logs | Render API logs for start-up errors, `unreadable stored field` warnings (`fieldcrypt.open_lenient`), `calendar sync failed`, `free/busy unavailable` |
| Weekly while Google Calendar is on in the review project | Reconnect | Google ends calendar authorisation after 7 days while the OAuth app is in "Testing"; each test doctor connects again |
| Every 30 days (review) | Renew the free Render database | [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 4. The current review database must be renewed by 2027-01-07 |
| Monthly (production) | Restore drill | [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) section 6 |
| Monthly | Dependency check | Section 11 |
| Monthly | Activity log chain | Platform admin > Settings > Activity log > check intact, or `python -m medbridge.saas.audit_verify` with an anchor you kept |

## 11. Dependency updates

Python (`requirements-saas.txt` is what Render installs; `requirements-saas-dev.txt` adds the test tools and includes `requirements-dev.txt`):

1. Change one pin at a time in **both** files where it appears (the runtime and dev files carry the same pins, and some also appear in `backend/requirements-hosted.txt`).
2. Fresh venv, `pip install -r requirements-saas-dev.txt`, then run: `ruff check . && ruff format --check .`, both SaaS pytest variants (superuser and non-superuser, [SETUP-VSCODE.md](SETUP-VSCODE.md) section 9.1), `python -m pytest tests_render`.
3. Run a vulnerability check (the last audit is recorded in [../security/dependency-audit.md](../security/dependency-audit.md)) and update that page.
4. Passkey libraries (`webauthn`, `cbor2`, `pyasn1`, `pyasn1-modules`, `pyOpenSSL`) are pinned together; upgrade them together and run `tests_saas/test_m10_google_passkeys.py`.
5. Never add Gemini or any Google model client to the SaaS (`GEMINI_API_KEY` set stops the API). Never ship `qwen2.5:3b`, Ministral 8B 2410 or `sarvam-1`.

JavaScript (`frontend/package.json`, `package-lock.json`):

1. `npm outdated`, then bump one package deliberately and `npm install`, commit both files.
2. `npm run lint`, `npm run typecheck`, `npm run test:unit`, then every build (`build`, `build:demo`, `build:demo-env`, `build:review`): each runs `scripts/check-bundle.mjs`, which fails a production build that carries review or demo-environment code.
3. Playwright upgrades change the browsers: run `npx playwright install` and the SaaS and review suites on all their projects.

Runtime versions: Render reads `PYTHON_VERSION` (3.12.8) and `NODE_VERSION` (22) from the Blueprints; CI pins Python 3.12 and Node 22. Change them together, in a reviewed commit.

## 12. Key and secret handling

- **Where they live**: generated keys (`SAAS_JWT_SECRET`, `SAAS_TOTP_KEY`, `SAAS_FIELD_KEY`) are created by Render once per environment; owner secrets (`RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `SAAS_GOOGLE_CLIENT_SECRET`, `SAAS_DATABASE_URL` for Neon, backup passphrases) are typed by the owner in Render or kept offline. The owner keeps an **offline copy** of each in their own password manager. Nothing is ever in the repository, a commit message, an issue, a chat or a log. [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md) section 2.
- **Never** read process environments or print secrets while debugging; the code reads secrets at use and never logs them (`mailer.py`, `oidc.py`, `gcal.py`).
- **Rotation**: `SAAS_JWT_SECRET` any time (everyone signs in again). `SAAS_TOTP_KEY` and `SAAS_FIELD_KEY` have no re-encryption tool yet (finding PROD-G2): do not rotate them on a database you keep. `SAAS_RX_VERIFY_KEY` (or `SAAS_FIELD_KEY` while it is unset) invalidates printed prescription codes. Provider secrets: create the new one at the provider, paste it in Render, deploy, check, then delete the old one at the provider.
- **Leak**: if a secret was exposed, rotate it at once at its provider, redeploy, and check the provider's own logs (Resend, Google Cloud, Neon). An exposed `SAAS_FIELD_KEY` cannot be rotated today: treat the data as exposed and decide with the owner.

## 13. Adding a language string (SaaS)

1. Find the text table of the screen: every SaaS screen keeps its words in a `*Text.ts`, `text.ts` or `i18n.ts` file next to it (for example `patient/ptText.ts`, `clinical/drText.ts`, `clinical/rxText.ts`, `admin/adText.ts`, `shell/i18n.ts`, `auth/authText.ts`, `legacy/legacyText.ts`).
2. Add the entry as a three-part tuple `[english, telugu, hindi]` (type `T3` in `shell/i18n.ts`) or the `{ en, te, hi }` record the file already uses. Keep the same `{placeholders}` in all three.
3. Plain warm Indian English; no em or en dash in any language; dates as YYYY-MM-DD; brand "MedBridge" only; never a compliance claim.
4. Run `npx vitest run src/saas/i18nParity.test.ts src/saas/brand.test.ts src/saas/frozenStrings.test.ts`: the parity test walks every exported text table and fails on a missing language, a placeholder mismatch or a dash.
5. Telugu and Hindi are AI-written until a human reviews them; do not add an "AI-written" notice to ordinary navigation (owner decision O10). Consent notices keep their own review marker (migration 0012).
6. Server-side words: emails are in `mailer.py` (fixed template parameters only, never a health detail), activity log action words in `frontend/src/saas/admin/actionWords.ts`, emergency texts in `data/emergency.json` (shared with v1.1.1, read only).

## 14. Adding a flag

**An environment flag** (a whole feature on or off):

1. `backend/medbridge/saas/flags.py`: add the dataclass field (default off), read it in `load()` with `_bool("SAAS_FLAG_...")` (accepts `on/true/1/yes` and `off/false/0/no/empty`), and raise `FlagError` for every missing dependency or unsafe value, so a wrong setting stops start-up.
2. If the sign-in page must know about it, add it to `public_view()` (no secrets, no addresses) and update the exact dictionary in `tests_saas/test_m10_flags.py`.
3. Mount the routes only when the flag is on (the pattern `when(...)` in `accounts.py`, `scheduling.py`), or answer `404 not_found` at the top of the handler (`rxnotify.py`).
4. Add the flag to `FLAGS_ON` in `tests_saas/m10_support.py` (and to the list of variables the helper clears) and test both off (nothing mounted, no outside call) and on.
5. Add a row to [SAAS-ENV.md](SAAS-ENV.md). If production must pin it off explicitly, add it to `render.production.yaml` and to `FLAGS_OFF` in `backend/tests_render/test_render_production_yaml.py` together, and to section S of [PRODUCTION-DATA-PROTECTION.md](PRODUCTION-DATA-PROTECTION.md).
6. Default off on every environment. Turning it on is the owner's decision.

**A database feature flag** (Platform settings): add the key with a new migration (`INSERT INTO feature_flags ...`), read it in SQL or Python where needed, and test both values. Platform admins change it in the workspace with a fresh code (`PUT /api/v2/admin/flags/{key}`).

## 15. Migrations workflow

1. **Number**: the next free four-digit number in `db/migrations` (on 2026-12-19 the highest is `0044`; 0025, 0026, 0032 to 0034, 0036 to 0039 and 0042 are unused gaps from parallel tracks). When several people work in parallel, agree number ranges first.
2. **Never edit an applied migration**: `migrate.py` refuses a changed file (checksum drift). Fix forward with a new file. Seeds in `db/seed` follow the same rule.
3. **Write it for a non-superuser owner**: functions that need elevated rights are SECURITY DEFINER owned by `mb_definer` (`SET LOCAL ROLE`, as in 0023 and 0041), and the file ends with `SELECT mb_meta.apply_definer_exemptions();` when it adds such functions. New tables get row level security policies (FORCE RLS) and grants to the right role only; anything in `mb_auth` stays closed to `mb_app`.
4. **Encrypted columns** end in `_enc` and are written through `fieldcrypt.py` from Python, never in plain text from SQL.
5. **Test**: `python -m medbridge.saas.migrate --reset --seed` on a local database, both SaaS pytest variants, `tests_saas/test_schema_rls.py`, `test_nonsuperuser_owner.py`, `test_backup_coverage.py` (every table is in the backup), and the review e2e suite (it migrates a fresh database as a non-superuser owner).
6. **Deploy**: review applies migrations in its start command (`migrate --seed`); production applies them in its start command without `--seed`. Take a backup before any deploy that carries a migration ([BACKUP-AND-RESTORE.md](BACKUP-AND-RESTORE.md)). A migration that adds a table also changes the backup table count (87 at 0044): run `scripts/review-backup-role.sql` again after deploying it ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 2 step 4).

## 16. Incident playbook

| Symptom | First checks | What to do |
|---|---|---|
| **API down, or the first request after a quiet spell is slow** | Free Render services sleep after 15 minutes and take about a minute to wake; the `/api/*` rewrite may return Render's waiting page (HTML) or a 502 meanwhile. The workspaces show plain words for this instead of an error page | Wait a minute and reload. If it stays down: Render > service > Events and Logs (start-up errors name the variable, for example a `FlagError`); `GET /api/v2/health` (503 means the database cannot be read). Roll back with Render's rollback to the last good deploy. No keep-warm pinger: Render's Acceptable Use Policy rules it out ([PRODUCTION-LIMITS.md](PRODUCTION-LIMITS.md)) |
| **API refuses to start on production** | The log lists the missing `prod_guard.py` safeguards (C1 to C9) or a `synthetic_problem` | Fix the named setting; never relax the check |
| **Everything answers as closed after a restore** | The restore gate (migration 0024) is closed until the restore is verified | Follow the restore steps to the end ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 4, [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) section 7) |
| **Database full** | Neon > Storage (Free: 1 GB; over it, writes fail and reads still work); Render free PostgreSQL limits per https://render.com/docs/free | Take a backup first. Look for the largest tables (the audit log grows with use). The owner decides on archiving; never delete audit rows by hand (the chain would break). Neon CU-hours used up means the database is suspended until the month resets |
| **Email bounces or complaints** | Resend dashboard (Emails, Logs); the doctor's chip shows `bounced`; `mb_auth.rx_email_settings.suppressed_at` is set by the webhook for `bounced` and `complained` | MedBridge stops emailing that patient (status `suppressed`). The patient fixes their address and turns the prescription email setting on again, which clears the suppression. Many bounces: check the sending domain's SPF and DKIM in Resend and at Namecheap |
| **Emails stop for the day** | Status `email_busy`; daily or monthly caps (`SAAS_EMAIL_DAILY_CAP` 100, `SAAS_EMAIL_MONTHLY_CAP` 3000, UTC day) | Expected on Resend Free; sign-in mail keeps `SAAS_EMAIL_AUTH_RESERVE` sends a day. Wait for the reset (05:30 IST) |
| **Google sign-in fails for everyone** | Every refusal answers `google_invalid`; the audit row has the reason. Check the client id and secret, and that the redirect URI in Google Cloud exactly matches `SAAS_GOOGLE_SIGNIN_REDIRECT_URI` (`https://<web host>/patient.html`, character for character) | Fix the setting in Render or Google Cloud. Password and authenticator sign-in keep working |
| **Google Calendar token expired or revoked** | Logs show `calendar sync failed: token_refresh_failed`; bookings still succeed (MedBridge is the system of record) | The doctor disconnects and connects again (Sign-in and calendar). On the review project this happens every 7 days (Testing status). The status call still says connected after a failed refresh; see the known gaps in the M11 docs report |
| **Webhook events not arriving** | `SAAS_FLAG_RESEND_WEBHOOKS` on, `RESEND_WEBHOOK_SECRET` is that endpoint's secret, endpoint URL `/api/v2/webhooks/resend` on the right host | A wrong secret is refused (signature check); copy the secret again from Resend |
| **"could not be opened" on a row** | Logs `unreadable stored field <column> on <kind> <row> (<error class>)` | Usually a row written with another key or by an older build. The rest of the screen works. Do not change `SAAS_FIELD_KEY`; restore the right key if it changed by mistake |
| **Bandwidth or pipeline minutes used up** | Render workspace > Usage | Free services are suspended for the rest of the month. Production can fall back to the v1.1.1 rollback ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) section 6) |

## 17. Free-tier limits in short

All $0: Render free web services sleep after 15 minutes (about a minute to wake) and share 750 instance hours and **5 GB of bandwidth a month** per workspace; Render free PostgreSQL (review) expires after 30 days; Neon Free (production) gives 100 CU-hours a month, 1 GB storage and 5 GB egress, with a 6-hour restore window and no scheduled backups; Resend Free sends 100 emails a day and 3,000 a month; an unverified Google OAuth app with sensitive scopes is capped at 100 users. The verified table with sources, what each limit means for MedBridge and the decided mitigations is [PRODUCTION-LIMITS.md](PRODUCTION-LIMITS.md).

## 18. Keeping the docs current

The product docs in the top-level `docs/` folder were generated or checked against the code at the release candidate (2026-12-29). Update them in the same pull request as the change that makes them wrong:

| You changed | Update |
|---|---|
| A route (added, removed, renamed, new request or response field) | Regenerate [openapi.json](../openapi.json) and [openapi-flags-on.json](../openapi-flags-on.json) as in [SETUP-VSCODE.md](SETUP-VSCODE.md) section 12 (from `backend/`, `SAAS_ENV=test`, `app.openapi()` with the flags off, then on; no database needed), then the route tables in [api.md](../api.md) |
| A migration (new table, column, policy, role or grant) | [database.md](../database.md): the schema and table counts, the module tables, relations, roles and grants and the migration chain. Count from a fresh database with every migration applied (`python -m medbridge.saas.migrate --reset --seed`), never by hand. A new table also changes the backup table count (section 15 step 6) |
| An environment variable or flag | [SAAS-ENV.md](SAAS-ENV.md) (a row with default, environments and what it does) and section 14 above; a production pin also goes in `render.production.yaml` and its test |
| A provider service or slot | [architecture.md](../architecture.md) (services and slots) and [PROVIDERS.md](PROVIDERS.md) |
| A screen or journey a person can see | The matching guide: [user-guide.md](../user-guide.md), [doctor-guide.md](../doctor-guide.md), [clinic-admin-guide.md](../clinic-admin-guide.md) or [admin-guide.md](../admin-guide.md), and [troubleshooting.md](../troubleshooting.md) when the change adds an error a person can meet |
| A dependency pin | Section 11 above and [TECH-STACK.md](TECH-STACK.md) |

Rules: state measured numbers with the date and commit they were measured on; mark anything planned as intended, not live; keep the docs free of secrets, real patient data and production addresses; and check relative links after moving or renaming a file. Docs-only commits to `main` carry `[skip ci] [skip render]`, because a push to `main` redeploys the v1 site and API.
