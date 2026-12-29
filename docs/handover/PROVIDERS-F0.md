# Provider registry v2 (F0): the twelve services, activation and rollback sheets

Updated 2026-12-28 (F0, branch `saas-f0`). Owner approval 2026-12-28 19:37 CST (F0 and P5 development, D21 to D37 as recommended), frozen baseline v1.0 rows 2.16, 6.7, 7.16, 9.1 to 9.4, 10.20, 11.8.

Strict $0: nothing here signed up for anything, holds a key, or calls a paid service. Every new variable defaults to the provider in use today, so F0 needs **no production environment change and no migration**.

Code: `backend/medbridge/saas/providers/` (registry `__init__.py`, gateway `gateway.py`, one module per interface). Tests: `backend/tests_saas/test_f0_registry.py`, `test_f0_contracts.py`, `test_f0_gateway.py` (no database, no network, in the CI safeguards step) and `test_f0_db.py` (PostgreSQL 16). Status: `GET /api/v2/integrations`, field `providers` (names, statuses and capabilities only, never a secret or a URL). The M6 kinds (notify, messaging, calendar, pdf, health information, FHIR, video, maps, document seal) are unchanged: see [PROVIDERS.md](PROVIDERS.md).

## 1. Statuses

| Status | Meaning | Can it be selected? |
|---|---|---|
| **working** | runs today at $0 with no sign-up | yes, in the environments listed for it |
| **mock** | fake for tests and demo; says so in its output | dev, test, demo, review; never prod |
| **needs paid activation (config)** | same code path as a working adapter; only a plan change or a setting is needed (for example a Neon or Render plan) | yes, once the owner has paid for the plan and set the variable |
| **needs paid activation (code)** | disabled stub: every call raises `NotActivated` and no network client exists | no: start-up refuses it in every environment until a code change passes its contract tests (and, for medical services, the P5 evaluation) |

An interface or a mock existing never means a capability is complete (owner section 15).

## 2. Rules that hold for every slot

| Rule | Where |
|---|---|
| Unknown adapter name, a code stub, a mock in prod, an adapter outside its environments: refused at start-up and at use | `providers.check`, `validate_startup` (called by `integrations_api.register` beside the AI start-up check) |
| In prod an unset variable must resolve to today's provider (`PROD_BASELINE`); a changed default in code refuses start-up | `validate_startup` |
| Variables shared with an earlier setting (`SAAS_AI_PRIMARY`, `SAAS_EMAIL_SENDER`, `SAAS_EMAIL_ADAPTER`, `SAAS_PAYMENT_ADAPTER`) keep their own validation; F0 adds only the stub refusal at start-up, so start-up behaviour is otherwise unchanged | slots marked `legacy` |
| Personal data reaches an external adapter only if it is in the approved-for-personal-data register | gateway; register = `PHI_REGISTER_DEFAULT` (Resend, Turnstile, Google: already in production use) plus `SAAS_PROVIDER_PHI_REGISTER` plus the AI `SAAS_AI_PHI_ALLOWED_PROVIDERS`; start-up refuses an entry whose adapter may not be approved (for example Groq free) |
| A paid external adapter cannot spend: its budget is 0 calls a day until the owner sets `SAAS_PROVIDER_BUDGET_<SLOT>_<ADAPTER>=<daily>/<monthly>` | gateway budgets, counted in `mb_auth.attempts` (no new table) |
| Each call: consent for the purpose, minimisation of e-mail, phone and ABHA numbers before an external adapter, timeout, one more try only for an idempotent transient failure, circuit breaker (3 failures open it for 60 seconds), fallback chain, one audit row with no content | `gateway.Gateway.call` |
| Secrets only in the host's secret store; never in status, logs or errors | contract tests check logs and status text |

## 3. The twelve services (current free provider, limits, alternatives, cost, activation, migration, security, testing, rollback)

Limits and prices are from the vendor pages listed in COMMERCIAL-READINESS-ARCHITECTURE.md Sources (read 2026-12-28). Monthly cost is the Tier A estimate (1,000 active users, before GST and payment fees). Re-read prices before any activation.

### 3.1 AI and multimodal models (slot `ai_models`, interface `ModelProvider.complete_json`)

| Item | Value |
|---|---|
| Variable | `SAAS_AI_PRIMARY` (alias `SAAS_NOTE_PROVIDER`), `SAAS_AI_FALLBACK`; the clinical note chain in `clinical_ai.draft_note` is unchanged |
| Adapters | `local` working (self-hosted Ollama, licence guard); `groq` working for synthetic data in dev and demo only; `mock` mock (labelled simulation, demo and test); `openai` needs paid activation (flag): code complete, off until flag, key and budget, synthetic only ([AI-OPENAI.md](AI-OPENAI.md)); `groq_paid`, `azure_openai`, `bedrock`, `sarvam` needs paid activation (code) |
| Free limits | Groq free: 10 requests a minute and 100 a day per model; synthetic data only (budget 100 a day, 3,000 a month in the gateway) |
| Commercial alternatives | Azure OpenAI, AWS Bedrock, Sarvam, Groq paid, under signed data terms; chosen by the P5 evaluation (A7) |
| Est. monthly (1,000) | $5 to $81 text plus about $32 vision |
| Activation | owner approval; DPA and retention terms read; region (India preferred, A4); write the adapter against its API with recorded cassettes; P5 evaluation re-run on the 720 set; set `SAAS_AI_PRIMARY`; add `ai_models:<name>` to `SAAS_AI_PHI_ALLOWED_PROVIDERS` only after the five register conditions; set its budget |
| Migration | none (stateless); outputs store provider, model and version |
| Security and privacy | gateway PHI guard; AI stays off for real accounts until activation (`pilot.ai_blocked`); minimisation before external calls |
| Testing | `test_model_contract_*`, gateway fallback to the simulation; evaluation harness (P5.0) |
| Rollback | set `SAAS_AI_PRIMARY` back; remove the register entry |

### 3.2 OCR and handwriting (slot `ocr`, interface `OcrEngine.read`)

| Item | Value |
|---|---|
| Variable | `SAAS_OCR_ADAPTER` (default `tesseract_device`) |
| Adapters | `tesseract_device` working on the phone (tesseract.js and pdf.js; the server answers with a directive); `pdf_text` working on the server (PDF text layer through pdfplumber; a page with no text layer is `needs_ocr`); `mock`; `azure_di`, `google_docai`, `sarvam_parse` needs paid activation (code) |
| Free limits | printed text works; handwriting does not work well (Tesseract FAQ); Telugu and Hindi language packs add download size |
| Commercial alternatives | Azure Document Intelligence (Central India), Google Document AI, Sarvam |
| Est. monthly (1,000) | $9 to $60 |
| Activation | owner approval, DPA, India region, no retention at the vendor; adapter with cassettes; per-category accuracy gate on the synthetic set; set `SAAS_OCR_ADAPTER`, register entry and budget |
| Migration | none |
| Security and privacy | gateway guard; uncertain words are returned in `uncertain` for the person to confirm; never a guessed medicine name or dose |
| Testing | `test_ocr_contract_*` |
| Rollback | `SAAS_OCR_ADAPTER=tesseract_device` (phone OCR) |

### 3.3 Speech to text and text to speech (slots `speech_to_text`, `text_to_speech`)

| Item | Value |
|---|---|
| Variables | `SAAS_STT_ADAPTER`, `SAAS_TTS_ADAPTER` (default `browser`) |
| Interface | streaming: `open_stream(lang)` then `push(chunk)` gives `partial`, `final`, `end_of_speech`; `cancel()` is barge-in; a language switch is a new stream; `speak(text, lang)` yields audio chunks or a device directive |
| Adapters | `browser` working on the device (Web Speech, device voices); `mock` (recorded EN, TE, HI transcripts); `sarvam`, `deepgram`, `google`, `azure` needs paid activation (code) |
| Free limits | quality varies by browser and device; Chrome sends audio to Google; Telugu and Hindi voices depend on the device |
| Commercial alternatives | Sarvam first for Telugu and Hindi, then Deepgram or Google (D31) |
| Est. monthly (1,000) | $15 to $45 |
| Activation | evaluate on the same recorded voice set; DPA; no audio stored; set the variables, register entry, budget |
| Migration | none |
| Security and privacy | no audio stored by MedBridge; vendor terms |
| Testing | `test_speech_contract_*` (partial results, end of speech, barge-in, language switch) |
| Rollback | set both variables back to `browser` |

### 3.4 Database (slot `database`, `DatabaseProfile`)

| Item | Value |
|---|---|
| Variable | `SAAS_DATABASE_PROFILE` (prod default `neon_free`, elsewhere `local_postgres`); the connection stays `SAAS_DATABASE_URL` |
| Adapters | `neon_free`, `local_postgres` working; `neon_launch`, `neon_scale`, `render_postgres`, `rds_mumbai`, `cloudsql_mumbai` needs paid activation (config) |
| Free limits | Neon Free: 1 GB storage, 100 CU-hours a month, 5 GB egress, 6 hours of restore, 1 snapshot |
| Est. monthly (1,000) | about $20 (Neon Launch) |
| Activation | plan change in the same Neon project (no data move), or dump and restore for another host; set `SAAS_DATABASE_PROFILE` for the status page |
| Migration | none for a plan change; otherwise `scripts/prod/backup.sh` and `restore.sh`, verified with the table-count check |
| Security and privacy | TLS verify-full, forced RLS, sealed fields; production role guard unchanged |
| Testing | restore drill; `backup-roundtrip` CI job |
| Rollback | keep the previous plan or database until the new one is verified |

### 3.5 Medical document storage (slot `document_storage`, interface `BlobStore`)

| Item | Value |
|---|---|
| Variable | `SAAS_BLOB_ADAPTER` (default `postgres_sealed` outside prod; `device_only` in prod until P5.L ships its table and switches it) |
| Interface | `put`, `get`, `head`, `delete`, `list`, `usage`; `migrate(src, dst, ref, owner)` |
| Adapters | `postgres_sealed` working (D21; table `document_blobs` arrives with P5.L, DDL proposed in `blob_store.DOCUMENT_BLOBS_DDL`); `device_only` working (nothing leaves the phone); `memory` mock; `s3` (AWS S3 Mumbai), `r2` (Cloudflare R2), `neon_object`, `azure_blob` needs paid activation (code; object key and metadata shape ready in `ObjectStoreBlobStore`) |
| Caps (configurable) | `SAAS_BLOB_MAX_FILE_MB` 5, `SAAS_BLOB_MAX_PERSON_MB` 25, `SAAS_BLOB_PLATFORM_CAP_MB` 400, `SAAS_BLOB_ALERT_MB` 300; checked under an advisory lock |
| Encryption | envelope: a fresh AES-256-GCM data key per file, owner and blob id bound into the associated data, the data key wrapped by `KeyManager` (`env_key`: HKDF from `SAAS_FIELD_KEY`, no new secret); SHA-256 checked on every read; wrong owner refused; the store sees ciphertext only |
| Commercial alternatives | S3 Mumbai at commercial launch; R2 once a card on file is acceptable; Neon object storage |
| Est. monthly (1,000) | $1 to $3 |
| Activation | owner approval; bucket in Mumbai with versioning; keys in the host secret store; finish the signed client with cassettes; migration rehearsal; set `SAAS_BLOB_ADAPTER` |
| Migration | `migrate()` copies each blob, verifies SHA-256, the caller switches the row's ref; keep the old copy 7 days |
| Security and privacy | region recorded; files scanned (`MalwareScanner`) before storage or analysis |
| Testing | `blob_contract` on memory and Postgres, caps (including concurrent uploads), tamper and swap tests, migration test |
| Rollback | switch rows back to the old refs (old copies kept 7 days); set the variable back |

### 3.6 Email and OTP (slots `email_otp`, `staff_email`, interface `MessageSender`)

| Item | Value |
|---|---|
| Variables | `SAAS_EMAIL_SENDER` (account email: `none`, `resend`, `capture`; unchanged); `SAAS_EMAIL_ADAPTER` (staff invitations: `mock`, `outbox`, `smtp`; unchanged) |
| F0 change | the Resend HTTP call and the capture store moved behind `MessageSender` (`providers/email_sender.py`) with identical behaviour: same URL, headers, timeouts, keep-alive client, error codes (`email_busy` on 429, `email_failed` with `timeout` or `status_N`), log lines, budgets, staff reserve, refund of a failed send and its audit row |
| Adapters | `resend` working; `capture` mock (dev and test); `ses`, `msg91_sms` needs paid activation (code). Resend Pro is the same `resend` sender on a paid plan |
| Free limits | Resend Free: 100 a day, 3,000 a month (budgets in `mb_auth.email_quota`, unchanged) |
| Est. monthly (1,000) | $1 to $20 |
| Activation | Resend Pro: plan change, then raise `SAAS_EMAIL_DAILY_BUDGET` and `SAAS_EMAIL_MONTHLY_GUARD`; SES or SMS: adapter with cassettes, domain records, register entry |
| Migration | none |
| Security and privacy | templates carry only a code or a link; no OTP, address or key in logs |
| Testing | `test_message_sender_contract_resend_recorded`, the existing Resend, budget and latency suites (unchanged and green) |
| Rollback | set `SAAS_EMAIL_SENDER` back; redeploy the previous SHA |

### 3.7 Authentication (slots `identity_provider`, `human_check`, `key_manager`)

| Item | Value |
|---|---|
| Variables | `SAAS_IDP_ADAPTER` (`google`), `SAAS_HUMAN_CHECK_ADAPTER` (`turnstile`), `SAAS_KEY_MANAGER` (`env_key`) |
| F0 change | Cloudflare Turnstile moved unchanged into `providers/human_check.py` as `TurnstileHumanCheck`; `open_pilot.Turnstile` is that class, so it is still used only when `SAAS_TURNSTILE_SECRET` is set, on the same steps, failing closed |
| Adapters | `google` working (existing OIDC with PKCE, state and nonce; described, not rewired); `microsoft`, `apple`, `saml` needs activation (code); `turnstile` working, `mock`, `hcaptcha`, `recaptcha_enterprise` (code); `env_key` working, `aws_kms`, `gcp_kms` (code) |
| Free limits | Google: 100 new users until the app is verified |
| Est. monthly (1,000) | $0 (own core kept, A5) |
| Activation | Google app verification (owner); KMS: key in India region, adapter with cassettes |
| Migration | KMS: re-wrap data keys (blob bodies unchanged) |
| Security and privacy | MFA, step-up, RBAC unchanged |
| Testing | `test_human_check_contract_turnstile_recorded_and_fails_closed`, existing Turnstile and pilot suites, key manager contract |
| Rollback | set the variable back |

### 3.8 Cloud hosting (slot `hosting`, `HostingProfile`)

| Item | Value |
|---|---|
| Variable | `SAAS_HOSTING_PROFILE` (prod `render_free`, elsewhere `local_docker`) |
| Adapters | `render_free`, `local_docker` working; `render_paid`, `cloud_run_mumbai`, `aws_mumbai` needs paid activation (config) |
| Free limits | Render Free: sleeps after 15 minutes idle, 512 MB, 750 instance hours a month |
| Est. monthly (1,000) | about $25 |
| Activation | plan change on Render, or deploy the same image with the environment contract (PROVIDER-SWITCH.md) |
| Migration | none (container plus environment contract) |
| Testing and rollback | smoke tests; plan downgrade or redeploy |

### 3.9 Caching and rate limiting (slot `cache_rate_limit`, interface `RateLimiter`)

| Item | Value |
|---|---|
| Variable | `SAAS_RATE_LIMIT_ADAPTER` (`postgres`) |
| Adapters | `postgres` working (same table and counting as the sign-in limits, which keep their own code path); `memory` mock; `redis` needs paid activation (code) |
| Est. monthly (1,000) | $0 now; Upstash Redis about $3 when needed |
| Testing | `rate_limit_contract` on memory and Postgres (shared across processes) |
| Rollback | set the variable back |

### 3.10 Security monitoring and audit logs (slot `monitoring`, interface `ErrorReporter`)

| Item | Value |
|---|---|
| Variable | `SAAS_MONITORING_ADAPTER` (`noop`: nothing is sent, as before F0) |
| Adapters | `noop`, `log` working (one scrubbed line: error class and route only); `sentry` needs paid activation (code) |
| Free limits | audit hash chain in Postgres; host logs kept 7 days; no external anchor yet (P5.S) |
| Est. monthly (1,000) | $0 to $29 |
| Activation | Sentry Team, scrubbing kept in `ops.scrub`, test event |
| Security and privacy | only the error class and allow-listed tags leave; never a message, value or body |
| Testing and rollback | `test_error_reporter_scrubs_*`; set the variable back |

### 3.11 Backup and disaster recovery (slot `backup`, interface `BackupTarget`)

| Item | Value |
|---|---|
| Variable | `SAAS_BACKUP_TARGET` (`owner_local`) |
| Adapters | `owner_local` working (script level: push, list, fetch of already encrypted dumps with a SHA-256 manifest; plaintext refused); `s3_object_lock`, `r2` needs paid activation (code) |
| Est. monthly (1,000) | about $2 |
| Activation | bucket with object lock in Mumbai, adapter with cassettes, quarterly restore drill |
| Testing and rollback | `test_backup_owner_local_*`; `backup-roundtrip` CI job |

### 3.12 Payment gateways (slot `payments`, interface `PaymentGateway`)

| Item | Value |
|---|---|
| Variable | `SAAS_PAYMENT_ADAPTER` (default `mock` outside prod, none in prod, as before) |
| Interface | `create_order`, `verify_payment`, `verify_webhook`, `parse_webhook` (bad signature and replayed event refused), `fetch_payment`, `capture`, `refund` (idempotent), `reconcile` (amount mismatch refused) |
| Adapters | `mock` mock (test mode); `razorpay_test` needs paid activation (code: signature checks real, every network call disabled, no keys); `stripe_test` (code); `razorpay_live`, `stripe_live` never selectable |
| Free limits | no free gateway exists in India |
| Est. monthly (1,000) | fees only (Razorpay about 2% of volume plus GST) |
| Activation | owner approval (D32, D34); Razorpay test account and test keys in the host secret store; cassettes; webhook secret; `SAAS_FLAG_REAL_PAYMENTS` stays off; migration widening `payments.provider` for Stripe (P5.C) |
| Security and privacy | hosted checkout, no card data at MedBridge; webhook signatures and replay protection |
| Testing and rollback | `test_payment_contract_*`, `test_razorpay_test_adapter_*`; set the variable back |

### 3.13 Auxiliary interfaces of F0 v2

| Slot | Variable | Adapters | Notes |
|---|---|---|---|
| `malware_scan` (`MalwareScanner`, D30) | `SAAS_SCAN_ADAPTER` | `static` working; `mock`; `clamav`, `scan_api` needs paid activation (code) | allow-list by first bytes, size cap, EICAR, polyglots, pixel cap, EXIF-free re-encode, PDF scripts, launch, embedded files, encryption, page count, names hidden in compressed streams or `#xx` escapes; verdict clean, quarantine or reject; ClamAV needs about 3 GiB memory (not Render Free); $0 to $85 a month |
| `drug_knowledge` (`DrugKnowledge`, D29) | `SAAS_DRUG_KNOWLEDGE_ADAPTER` | `openfda_rxnorm` working (cached; a medicine name only); `india_curated` working (ships empty until a clinician and a pharmacist review entries, D36); `mock`; `nlem_janaushadhi` (needs written confirmation of reuse terms); `licensed_india` (paid, after a quote) | every answer names its source; unknown names answer "not found", never a guess |

## 4. Activation checklist (any paid adapter)

1. Owner's written approval for that service and its monthly budget.
2. Vendor terms read: data processing, retention off or acceptable, region (India preferred, A4), sub-processors.
3. Account and keys created by the owner; keys only in the host's secret store.
4. Adapter code finished; contract suite green including recorded cassettes; medical services pass the P5 evaluation gate.
5. `SAAS_PROVIDER_BUDGET_<SLOT>_<ADAPTER>` set; register entry added only after the five conditions (A3).
6. Variable set; `GET /api/v2/integrations` shows the adapter `available`.
7. Rollback rehearsed: variable back to the free default; data migrations reversible (blobs: old copies kept 7 days).
