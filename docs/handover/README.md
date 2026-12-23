# MedBridge: technical handover

> **Please read first.** MedBridge is an **educational portfolio project** by RSPRS AI. It was built and tested only with **synthetic (made-up) data**. It is **not clinically validated**, it is not a medical device, and nothing it shows is **medical advice**. MedBridge makes **no claim** of HIPAA, DPDP, ABDM or any clinical or legal compliance. Real patient onboarding is **off** and stays off until clinical, legal, privacy and security approvals exist. Please keep using only made-up names and values while you develop and test.

Namaste, and welcome. This folder is written for the owner of the project and for any developer who takes it over: someone on Windows (or macOS or Linux) with VS Code who wants to understand, change, run and redeploy the whole system without needing anyone else. Each page stands on its own, so you can jump straight to what you need.

## 1. What MedBridge is

MedBridge has two products in one repository.

1. **MedBridge v1.1.1**: a single-person explainer for lab reports and medicines, now at https://medbridge.rsprsai.com/records/ (before the cutover of 2026-12-22 it was the site root, served by GitHub Pages, which still serves it as the full rollback target). Personal data stays in the browser (IndexedDB). A small hosted API (`/api/v1`, `render.yaml`) answers general questions with retrieval from MedlinePlus. Production runs `main` = tag `v1.1.1` (commit `8dfa2d1`); rollback target tag `v1.1.0`.
2. **MedBridge platform (SaaS, M1 to M12, in production since 2026-12-22)**: a multi-tenant clinic platform with its own API (`/api/v2`, `backend/medbridge/saas`, FastAPI on PostgreSQL 16 with row level security) and five workspaces, at https://medbridge.rsprsai.com (cutover 2026-12-22 08:45 CST, [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md)). Production runs branch `saas-production` = `daed64f` (M12, live since 2026-12-22 21:46 CST; previous production `ca2f48f`) from `render.production.yaml`. The invite-only **review** environment (`render.review.yaml`, branch `saas-review`, synthetic accounts `@example.test`) is kept for testing. Real patient onboarding and every self-service switch are off on production.

### The five workspaces of the SaaS

| Workspace | Page | Who | Guide |
|---|---|---|---|
| Patient | `patient.html` | A person and the people they manage (their own records, reports, medicines, visits, Ask MedBridge, consents, data rights) | [PATIENT-FAMILY-WORKSPACE.md](PATIENT-FAMILY-WORKSPACE.md) |
| Family | `family.html` | A caregiver the patient invited, seeing only what the patient shared | [PATIENT-FAMILY-WORKSPACE.md](PATIENT-FAMILY-WORKSPACE.md) |
| Doctor | `doctor.html` | A verified doctor: today, schedule, visit steps with the AI Medical Scribe, notes, prescriptions | [DOCTOR-WORKSPACE.md](DOCTOR-WORKSPACE.md) |
| Clinic admin | `admin.html` (`#clinic`) | Clinic admin, front desk, doctor's assistant, billing admin, clinic auditor | [CLINIC-ADMIN-WORKSPACE.md](CLINIC-ADMIN-WORKSPACE.md) |
| Platform admin | `admin.html` (`#platform`) | The MedBridge platform team: organisations, doctor checks, emergency access, platform settings, activity log | [PLATFORM-ADMIN-WORKSPACE.md](PLATFORM-ADMIN-WORKSPACE.md) |

One account can hold several roles (for example a doctor who is also a patient); the role chip in the header switches between the workspaces the server lists for that account (`frontend/src/saas/shell/workspaces.ts`). The internals of the two admin workspaces (data model, permission matrix, adapters) are in [ADMIN-WORKSPACE.md](ADMIN-WORKSPACE.md).

## 2. How to read these docs

If you are the owner and not an engineer, start with [FOUNDER-GUIDE.md](FOUNDER-GUIDE.md) (plain English: what runs where, costs, the weekly routine, what to do if the site is down).

If you are new, read in this order:

1. This page, then [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md) (accounts, ownership, where secrets live, first-week checks).
2. [ARCHITECTURE.md](ARCHITECTURE.md): the v1.1.1 design (sections 1 to 12) and the SaaS design (section 13, with a component diagram).
3. [SETUP-VSCODE.md](SETUP-VSCODE.md): get everything running and tested on your machine. Windows specifics are in [SETUP-WINDOWS.md](SETUP-WINDOWS.md).
4. The workspace guide for the part you will change.
5. [MAINTENANCE.md](MAINTENANCE.md) and [BACKUP-AND-RESTORE.md](BACKUP-AND-RESTORE.md) before you touch a deployed environment.

## 3. Index

### Start and understand

| If you want to... | Read |
|---|---|
| Owner's plain-English guide: what MedBridge is, what runs where, costs, weekly routine, outages, rollback, self-service, glossary | [FOUNDER-GUIDE.md](FOUNDER-GUIDE.md) |
| Take over the project: accounts, ownership, secrets, first week | [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md) |
| Understand how everything fits together (v1.1.1 and SaaS, diagrams, data flow) | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Know every library and service, its version, why it is used, and its free-tier limits | [TECH-STACK.md](TECH-STACK.md) |
| Find out what a particular file does (v1.1.1 and the SaaS, including migrations, scripts and CI jobs) | [FILES.md](FILES.md) |
| See what the M10 batch build contains (features, flags, migrations, CI jobs, known gaps) | [RELEASE-NOTES-M10.md](RELEASE-NOTES-M10.md) |
| Understand the database: every migration 0001 to 0052, tables by area, row level security, roles, safe inspection | [DATABASE.md](DATABASE.md) |
| Plan what comes next: open owner items, phases, $0-first choices, when paid tiers become necessary | [ROADMAP.md](ROADMAP.md) |
| Take full ownership of the source: repository, branches, tags, clone, build, test, deploy | [SOURCE-HANDOVER.md](SOURCE-HANDOVER.md) |

### Run and change

| If you want to... | Read |
|---|---|
| Set up VS Code, Python, Node and PostgreSQL; run the API, the web app and every test suite | [SETUP-VSCODE.md](SETUP-VSCODE.md) |
| Windows-only details (PowerShell, line endings, long paths) | [SETUP-WINDOWS.md](SETUP-WINDOWS.md) |
| Call or change the API (`/api/v1` and every `/api/v2` route) | [API.md](API.md) |
| Configure the SaaS API: every environment variable and flag, default, scope and who sets it | [SAAS-ENV.md](SAAS-ENV.md) |
| Switch a provider adapter (email, notices, calendar, PDF, health info, FHIR, video, maps, seal, AI chain) | [PROVIDERS.md](PROVIDERS.md) |
| Patient and Family workspace | [PATIENT-FAMILY-WORKSPACE.md](PATIENT-FAMILY-WORKSPACE.md) |
| Doctor workspace | [DOCTOR-WORKSPACE.md](DOCTOR-WORKSPACE.md) |
| Clinic admin workspace | [CLINIC-ADMIN-WORKSPACE.md](CLINIC-ADMIN-WORKSPACE.md) |
| Platform admin workspace | [PLATFORM-ADMIN-WORKSPACE.md](PLATFORM-ADMIN-WORKSPACE.md) |
| Admin internals (data model 0013, permission matrix, adapters, tests) | [ADMIN-WORKSPACE.md](ADMIN-WORKSPACE.md) |

### Operate

| If you want to... | Read |
|---|---|
| Routine tasks, dependency updates, keys, migrations, strings, flags, incidents | [MAINTENANCE.md](MAINTENANCE.md) |
| Back up and restore any database (review and production, one page with links) | [BACKUP-AND-RESTORE.md](BACKUP-AND-RESTORE.md) |
| Deploy v1.1.1 (GitHub Pages + Render hosted API), rotate v1 keys, Upstash | [DEPLOYMENT.md](DEPLOYMENT.md) |
| Deploy the invite-only SaaS review site on Render | [REVIEW-DEPLOY.md](REVIEW-DEPLOY.md) |
| Back up, restore and renew the review database (detail) | [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) |
| Maintain the review stack (components, tests, upgrades, calendar, gotchas) | [REVIEW-MAINTENANCE.md](REVIEW-MAINTENANCE.md) |
| SaaS production: free-tier limits and what they mean | [PRODUCTION-LIMITS.md](PRODUCTION-LIMITS.md) |
| SaaS production: cutover to https://medbridge.rsprsai.com, v1.1.1 device records, rollback | [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) |
| SaaS production: encrypted backups, verification, restore drill, retention (detail) | [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) |
| SaaS production: pre-cutover data protection checklist | [PRODUCTION-DATA-PROTECTION.md](PRODUCTION-DATA-PROTECTION.md) |
| SaaS production: decision D5, the read-only MedBridge Verification Clinic (off unless approved) | [PRODUCTION-VERIFICATION-ACCOUNTS.md](PRODUCTION-VERIFICATION-ACCOUNTS.md) |
| Move the review stack to another host (Docker, plain PostgreSQL) | [PROVIDER-SWITCH.md](PROVIDER-SWITCH.md) |
| Plan growth beyond the review (what changes at each step) | [SCALING.md](SCALING.md) |
| Turn on self-service sign-up, Continue with Google, doctor and clinic applications (M12 switches and checklists) | [SELF-SERVICE-READINESS.md](SELF-SERVICE-READINESS.md) |
| Every SaaS environment variable and flag | [SAAS-ENV.md](SAAS-ENV.md) |

## 3a. Infrastructure ownership

Every account is the owner's own, on a free plan with no card on file (project rule: $0 extra spend). Secrets
are in Render Environment and the owner's password manager only ([HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md) section 2).

| What | Where | Owner | Plan and cost |
|---|---|---|---|
| Source code, CI, v1.1.1 Pages | GitHub repository `Ramakrishnachepuri/medbridge-ai` (public); branches `main` (v1.1.1 = `8dfa2d1`), `saas-production` (`2559d13`, live since 2026-12-23; previous `daed64f`); tags `v1.0.0`, `v1.0.1`, `v1.1.0`, `v1.1.1` | GitHub account `Ramakrishnachepuri` | Free, $0 |
| MedBridge web site | Render workspace "MedBridge Production", static site `medbridge-web` (`medbridge-web-aqjr.onrender.com`) | the owner's Render login | Hobby workspace, free static site, $0 (5 GB bandwidth and 500 build minutes a month per workspace) |
| MedBridge API | Same workspace, free web service `medbridge-saas-api` | the owner's Render login | Free, $0 (sleeps after 15 minutes, 750 instance hours a month) |
| Database | Neon project `medbridge-prod-pg16` (PostgreSQL 16, Singapore), database `medbridge`, roles `mb_owner` and `mb_backup` ([DATABASE.md](DATABASE.md)) | the owner's Neon login | Free, $0 (100 compute hours, 1 GB storage, 5 GB transfer a month) |
| Domain and DNS | Namecheap, `rsprsai.com`, record `medbridge` CNAME to `medbridge-web-aqjr.onrender.com.` | the owner's Namecheap login | DNS free with the domain; the domain renews yearly at Namecheap's price |
| v1.1.1 at `/records/` and its assistant API | Served by `medbridge-web`; API Render service `medbridge-api` (`medbridge-api-f8n7.onrender.com`, `render.yaml`) with Gemini, Groq and Upstash free keys | the owner's logins | Free, $0 |
| Google sign-in (on since 2026-12-23, existing accounts only) | Google Cloud project `medbridge-ai`, OAuth client "MedBridge production" (Testing); ID and secret only in the owner's Bitwarden ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) section 8.2) | the owner | No billing account, $0 |
| Email (off, test mode) | Resend: not set up on production yet ([SELF-SERVICE-READINESS.md](SELF-SERVICE-READINESS.md)) | the owner, when set up | Free tier, $0 |
| Backups | Encrypted `pg_dump` files made by the owner (`scripts/prod/backup.sh`), one copy off the computer ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md)) | the owner | $0 |

A consolidated handover PDF (the founder guide first, then the technical pages) is built from these files and
kept outside the repository. Branches, tags and clone steps: [SOURCE-HANDOVER.md](SOURCE-HANDOVER.md).

## 4. v1.1.1 in one minute (now at `/records/`)

- **Web app**: React 19 + TypeScript + Vite, served at https://medbridge.rsprsai.com/records/ by the SaaS web site, and still published to GitHub Pages from `main` as the full rollback target. All personal data stays in the browser (IndexedDB). Reports are read on the device with pdf.js and tesseract.js.
- **Hosted API**: Python 3.12 + FastAPI on Render's free plan (`render.yaml`). Two endpoints: `GET /api/v1/health` and `POST /api/v1/chat`. It runs a safety pre-screen, scrubs identifiers, retrieves from 52 MedlinePlus pages (376 passages, FAISS + fastembed), asks Gemini (general questions) or Groq only (anything with report values, only after consent), checks every sentence against its sources, and falls back to a MedlinePlus answer when no model is available.
- **Which commit is deployed**: `/api/v1/health` returns `commit` (the first 12 characters of Render's `RENDER_GIT_COMMIT`, or `"unknown"` off Render).
- Model order, Upstash and region notes: [DEPLOYMENT.md](DEPLOYMENT.md) sections 5 and 6.

## 5. The SaaS in one minute

- **API**: `backend/medbridge/saas` (FastAPI, `uvicorn medbridge.saas.app:create_app --factory`), PostgreSQL 16, migrations in `db/migrations` (`python -m medbridge.saas.migrate`), synthetic seed in `db/seed`.
- **Web**: the same Vite project (`frontend/`) builds the SaaS pages (`patient.html`, `family.html`, `doctor.html`, `admin.html`, `welcome.html`, the common sign-in at the site root). `npm run build:review` makes the review site.
- **Sign-in**: MedBridge's own first-party sign-in (email and password with an authenticator code; on review an invite-only email + password + authenticator page). Passkeys, Google Calendar and Meet, prescription email and the public prescription check are built and **off by default** behind flags; Continue with Google is on in production since 2026-12-23 for existing accounts ([SAAS-ENV.md](SAAS-ENV.md)).
- **Cost**: $0 on free tiers (Render, Neon for production, Resend Free, Google Cloud without billing). Limits: [PRODUCTION-LIMITS.md](PRODUCTION-LIMITS.md).

## 6. Ground rules

- Keys and secrets never go into Git. They live in the Render dashboard (review, production) and in the owner's own offline password manager. Never paste one into chat, an issue or a commit.
- Synthetic data only. Outside production the API accepts only `@example.test` addresses and synthetic tenants; production refuses synthetic tenants.
- Every integration flag is off by default. Turning one on is an owner decision, environment by environment.
- `frontend/src/app/**` (the v1.1.1 app) is frozen until v1.1.1 retires; SaaS work goes in `frontend/src/saas`, `backend`, `db`, `scripts`, `docs` and tests.
- UI text: brand "MedBridge" only, English + Telugu + Hindi for every new string, no em or en dashes, absolute ISO dates (YYYY-MM-DD).

## 7. Other documentation in the repository

- [`../../README.md`](../../README.md): the public project page.
- [`../backend.md`](../backend.md): deep notes on the v1 hosted backend.
- [`../frontend-v2.md`](../frontend-v2.md): v1 frontend layout and privacy model.
- [`../security/`](../security/): security notes, including the session persistence design.
- [`../legal/`](../legal/): Terms of Use and Privacy Notice **drafts** (not reviewed by a lawyer).

These pages were last brought in line with the code at commit `e9c6b0e` (the M10 integrated batch build, branch `saas-m10-final`) on 2026-12-19; FOUNDER-GUIDE.md, DATABASE.md, ROADMAP.md, this index and the M12 part of API.md were brought in line with `daed64f` (production) on 2026-12-22, and the production state pages (FOUNDER-GUIDE.md, PRODUCTION-CUTOVER.md section 8, HANDOVER-CHECKLIST.md, ROADMAP.md) with `2559d13` and Google on, on 2026-12-23. If something here disagrees with the code, the code is right; please update the page.
