# MedBridge architecture

MedBridge is a multi-tenant healthcare SaaS (patients and families, doctors, clinics, and the platform team) built and tested with synthetic data. It is not a medical device, it does not diagnose or prescribe, and nothing on this page is a statement of HIPAA, DPDP or clinical compliance. This page is the short map; `docs/handover/ARCHITECTURE.md` has the long version (sections 12 and 13 for the SaaS), and [database.md](database.md), [api.md](api.md) and the RC reference of variables and flags go deeper.

Checked against branch `saas-rc-cleanup` on 2026-12-29.

## 1. Services

```mermaid
flowchart LR
  subgraph Browser["Browser (phone or computer), one site"]
    Landing["Site root: landing page<br/>+ public prescription check (#v=code)"]
    WS["Workspace pages<br/>patient.html, family.html,<br/>doctor.html, admin.html, signin.html"]
    V111["Frozen v1.1.1 explainer at /records/<br/>(IndexedDB on the device)"]
    SW["App-shell service worker<br/>(no API data cached)"]
  end
  subgraph Render["Render (free plan)"]
    Web["Static site medbridge-web<br/>CSP + security headers<br/>/api/* rewrite"]
    API["SaaS API medbridge-saas-api<br/>FastAPI, one uvicorn worker<br/>backend/medbridge/saas"]
  end
  subgraph Neon["Neon Free, PostgreSQL 16"]
    DB[("schemas mb, mb_auth,<br/>mb_gate, mb_meta")]
  end
  Google["Google<br/>OpenID Connect sign-in<br/>(Calendar, Meet: flags off)"]
  Resend["Resend<br/>email codes, notices"]
  Turnstile["Cloudflare Turnstile<br/>(open pilot sign-up)"]
  NIH["NIH / openFDA<br/>medicine information"]
  Owner["Owner terminal<br/>bootstrap, backups, restore"]

  Landing --> Web
  WS --> Web
  WS -->|"fetch /api/v2 (same site)"| Web
  Web -->|rewrite| API
  API -->|"TLS verify-full<br/>SET LOCAL ROLE + app.* context"| DB
  API --> Google
  API --> Resend
  API --> Turnstile
  API --> NIH
  Owner -->|"mb_owner URL"| DB
```

| Part | Code | Runs on |
|---|---|---|
| Web pages | `frontend/` (React 19, TypeScript, Vite; workspaces in `frontend/src/saas`, the frozen v1.1.1 app in `frontend/src/app`) | Render static site (`render.production.yaml` service `medbridge-web`) |
| SaaS API | `backend/medbridge/saas` (FastAPI, psycopg 3, pydantic) | Render web service `medbridge-saas-api`, start command runs `python -m medbridge.saas.migrate` (no seed) then uvicorn |
| Database | `db/migrations` (56 files), `db/seed` (synthetic, never in production) | Neon Free PostgreSQL 16 in production; Render free PostgreSQL on the review site |
| v1.1.1 hosted API | `backend/medbridge/hosted` (`render.yaml`) | Separate Render service; untouched by the SaaS |
| Owner tools | `backend/medbridge/saas/bootstrap.py`, `scripts/prod/*` | The owner's own computer only |

The review site (`render.review.yaml`) is the same shape with synthetic `@example.test` accounts.

## 2. Data flow of one request

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Static site (/api/* rewrite)
  participant A as SaaS API
  participant D as PostgreSQL
  B->>W: POST /api/v2/... + Bearer access token
  W->>A: same request (first-party, so the refresh cookie stays SameSite=Strict)
  A->>A: client IP from trusted proxies only, rate limits, token check, workspace wall
  A->>D: BEGIN; SET LOCAL ROLE mb_app; set_config(app.user_id, app.tenant_id, app.roles, app.aal, ...)
  A->>D: SECURITY DEFINER function or query (RLS forced on every mb table)
  D-->>A: rows the policies allow, or a refusal prefix (forbidden:, not_found:, consent_required:)
  A->>D: audit row (append-only, hash chain); COMMIT
  A-->>B: JSON; encrypted fields opened with SAAS_FIELD_KEY only where RLS allowed the row
```

- Personal fields (`*_enc` columns) are AES-256-GCM encrypted in the API (`fieldcrypt.py`) with associated data bound to the column and the patient. The database sees ciphertext only.
- AI never receives personal health information: the patient Ask runs emergency and dose checks first, then a privacy guard, then retrieval over a local MedlinePlus library. External models are behind flags that are off (see section 4).
- Every connection uses one pooled database connection per HTTP request (`db.py`); each block is still its own transaction with its own `SET LOCAL` context.

## 3. Sign-in and sessions

```mermaid
flowchart TD
  Start([Sign-in page]) --> Pw["Email + password<br/>(invite or approved registration)"]
  Start --> G["Continue with Google<br/>OIDC code + PKCE + state + nonce<br/>(SAAS_FLAG_GOOGLE_SIGNIN)"]
  Start --> Code["Emailed code<br/>(SAAS_FLAG_EMAIL_CODE_SIGNIN, pilot)"]
  Start --> PK["Passkey (WebAuthn)<br/>(SAAS_FLAG_PASSKEYS, off)"]
  Pw --> Second{"Staff or MFA required?"}
  G --> Second
  Code --> Second
  Second -->|yes| TOTP["Authenticator code or passkey<br/>(or emailed code in the pilot)"]
  Second -->|no| Session
  TOTP --> Session["Session: 10-minute access token in memory,<br/>rotating refresh token in an httpOnly cookie,<br/>30-minute idle, 12-hour absolute"]
  Session --> Step["Sensitive action: fresh step-up within 5 minutes"]
```

- `AUTH_PROVIDER=local` is MedBridge's own sign-in. In production the API starts only when the safeguards C1 to C9 in `prod_guard.py` hold (cookies, host, keys, limits, password policy, step-up window, no dev paths, no seed, registration off unless approved).
- Roles never come from Google. An existing address links to Google only after that account's own sign-in. Every Google refusal answers the same neutral `google_invalid`.
- Platform admins always need a second step. The owner's two platform admin accounts can be protected by user id (`bootstrap protect-platform-admins`, migration 0058); the database then refuses a third platform admin and any web change to the protected accounts.

## 4. Providers: 12 services, 18 slots

The F0 provider registry (`backend/medbridge/saas/providers/__init__.py`) names every outside service the product could use. Each slot has one environment variable, a default, a production baseline, and adapters with a status: `working` (free), `mock`, or `needs_paid_activation` (refused at start-up until the owner activates it with a budget). Personal health data may go only to adapters on `SAAS_PROVIDER_PHI_REGISTER`, which is empty.

```mermaid
flowchart LR
  REG["Provider registry<br/>providers/__init__.py<br/>start-up validation + gateway budgets"]
  REG --> S1["1 AI models<br/>SAAS_AI_PRIMARY: mock"]
  REG --> S2["2 OCR<br/>SAAS_OCR_ADAPTER: tesseract_device"]
  REG --> S3a["3 Speech to text<br/>SAAS_STT_ADAPTER: browser"]
  REG --> S3b["3 Text to speech<br/>SAAS_TTS_ADAPTER: browser"]
  REG --> S4["4 Database<br/>SAAS_DATABASE_PROFILE: neon_free"]
  REG --> S5["5 Document storage<br/>SAAS_BLOB_ADAPTER: device_only (prod)"]
  REG --> S6a["6 Email and OTP<br/>SAAS_EMAIL_SENDER: owner-set"]
  REG --> S6b["6 Staff email<br/>SAAS_EMAIL_ADAPTER"]
  REG --> S7a["7 Identity provider<br/>SAAS_IDP_ADAPTER: google"]
  REG --> S7b["7 Human check<br/>SAAS_HUMAN_CHECK_ADAPTER: turnstile"]
  REG --> S7c["7 Key manager<br/>SAAS_KEY_MANAGER: env_key"]
  REG --> S8["8 Hosting<br/>SAAS_HOSTING_PROFILE: render_free"]
  REG --> S9["9 Cache and rate limit<br/>SAAS_RATE_LIMIT_ADAPTER: postgres"]
  REG --> S10["10 Monitoring<br/>SAAS_MONITORING_ADAPTER: noop"]
  REG --> S11["11 Backup<br/>SAAS_BACKUP_TARGET: owner_local"]
  REG --> S12["12 Payments<br/>SAAS_PAYMENT_ADAPTER: none in prod"]
  REG --> X1["Medicines information<br/>SAAS_DRUG_KNOWLEDGE_ADAPTER: openfda_rxnorm"]
  REG --> X2["Upload safety scan<br/>SAAS_SCAN_ADAPTER: static"]
```

The values shown are the production defaults. The full table (every adapter and its status) is in the RC reference of variables and flags and in `docs/handover/PROVIDERS.md`.

## 5. Tenancy and row level security

```mermaid
flowchart TB
  subgraph T1["Tenant: platform (patients, families, platform team)"]
    P["patients, family_links,<br/>consents, access_grants"]
  end
  subgraph T2["Tenant: a clinic"]
    C["clinics, doctors, schedules,<br/>appointments, encounters, notes,<br/>prescriptions"]
  end
  Ctx["Request context<br/>app.user_id, app.tenant_id,<br/>app.roles, app.aal, app.step_up,<br/>app.break_glass"] --> Pol["RLS policies<br/>(forced on all 80 mb tables)"]
  Pol --> T1
  Pol --> T2
  Grant["access_grants: a booking or share<br/>lets one doctor read one patient<br/>for a limited time"] --> Pol
  BG["Break glass: time-limited,<br/>second platform admin + fresh code,<br/>patient can refuse"] --> Pol
```

- Requests switch to a NOLOGIN role per transaction (`mb_app`, `mb_auth`, `mb_ai`, `mb_job`). `mb_app` cannot read `mb_auth` (sign-in secrets).
- Workspace actions are `SECURITY DEFINER` functions owned by `mb_definer`, so the migration owner can be a non-superuser (`mb_owner` on Neon, without BYPASSRLS).
- Outside production only synthetic tenants and `@example.test` accounts exist; production refuses a database that holds the synthetic seed.
- The audit log is append-only with a hash chain; optional signed anchors (`SAAS_AUDIT_ANCHOR_KEY`, held by the owner) let `audit_verify` detect a rewritten tail.

## 6. Flags

Every feature that is not core is behind an environment flag that is off by default and pinned off in `render.production.yaml`; a wrong or incomplete value stops the API at start-up. Platform settings in the database (`feature_flags`) are a second, admin-controlled layer. Features that depend on clinician review (Which Doctor, the Voice Health Assistant, medicine reads) and anything that costs money (real payments, referrals, paid adapters, the OpenAI adapter) stay off until the named approval exists.
