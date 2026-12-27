# MedBridge: developer index and technical handover

> **Please read first.** MedBridge is an invite-only pilot with **sample (made-up) information only**. It is not a medical device, is not clinically validated, gives no medical advice and makes **no claim** of HIPAA, DPDP, ABDM or any clinical or legal compliance. Real patient onboarding is **off**. Please use only made-up names and values while you develop and test.

This folder is the **developer index**: deep pages for the owner and for any developer who takes MedBridge over, on Windows, macOS or Linux with VS Code. What MedBridge is, its five workspaces, what is live and the roadmap are on the [project README](../../README.md); this page does not repeat them. Current release: [../RELEASE-STATUS.md](../RELEASE-STATUS.md).

## 1. Two apps in one repository

| App | Where the code is | Where it runs | Deep pages |
|---|---|---|---|
| MedBridge SaaS (the platform) | `frontend/src/saas`, `backend/medbridge/saas` (`/api/v2`), `db/migrations` | Branch `saas-production` (M17, `fc95271`) on Render (`render.production.yaml`, services `medbridge-saas-api` and `medbridge-web`) with Neon PostgreSQL. Invite-only review stack: `render.review.yaml`, branch `saas-review`, `@example.test` accounts | [ARCHITECTURE.md](ARCHITECTURE.md) section 13, [API.md](API.md), [SAAS-ENV.md](SAAS-ENV.md) |
| MedBridge v1.1.1 (the original explainer) | `frontend/src/app` (frozen), `backend/medbridge/hosted` (`/api/v1`, `render.yaml`) | Branch `main` and tag `v1.1.1`, served privately at `/records/` | [ARCHITECTURE.md](ARCHITECTURE.md) sections 1 to 12, [DEPLOYMENT.md](DEPLOYMENT.md) |

Workspace guides for developers: [PATIENT-FAMILY-WORKSPACE.md](PATIENT-FAMILY-WORKSPACE.md), [DOCTOR-WORKSPACE.md](DOCTOR-WORKSPACE.md), [CLINIC-ADMIN-WORKSPACE.md](CLINIC-ADMIN-WORKSPACE.md), [PLATFORM-ADMIN-WORKSPACE.md](PLATFORM-ADMIN-WORKSPACE.md), and admin internals in [ADMIN-WORKSPACE.md](ADMIN-WORKSPACE.md). One account can hold several roles; the server lists its workspaces (`frontend/src/saas/shell/workspaces.ts`).

## 2. How to read these docs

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
| Plain-words guide for the owner: hosting, costs, deploy, rollback, backups, handover | [FOUNDER-GUIDE.md](FOUNDER-GUIDE.md) |
| Take over the project: accounts, ownership, secrets, first week | [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md) |
| Understand how everything fits together (v1.1.1 and SaaS, diagrams, data flow) | [ARCHITECTURE.md](ARCHITECTURE.md) |
| Know every library and service, its version, why it is used, and its free-tier limits | [TECH-STACK.md](TECH-STACK.md) |
| Find out what a particular file does (v1.1.1 and the SaaS, including migrations, scripts and CI jobs) | [FILES.md](FILES.md) |
| See what the M10 batch build contains (features, flags, migrations, CI jobs, known gaps) | [RELEASE-NOTES-M10.md](RELEASE-NOTES-M10.md) |
| Take full ownership of the source: repository, branches, tags, clone, build, test, deploy | [SOURCE-HANDOVER.md](SOURCE-HANDOVER.md) |
| Try every patient, doctor and clinic journey yourself on your own computer (one command, made-up people) | [TRY-IT-LOCALLY.md](TRY-IT-LOCALLY.md) |
| Forgot password and account recovery for every role, and the platform admin break-glass | [RECOVERY.md](RECOVERY.md) |
| What release M14 changes, how to deploy it and how to roll it back | [M14-RELEASE.md](M14-RELEASE.md) |
| What release M17 (live since 2026-12-27: authenticator code popup for Revoke and team invitations, Back from a workspace signs out, sign-in link on the apply pages, read-only Email sending status; no migration) changes, how it was deployed and how to roll back to M16 | [M17-RELEASE.md](M17-RELEASE.md) |
| What release M15 (invite-only pilot, Resend staff invitations, two-admin clinic approval, migration 0056) changes, how to deploy and roll back | [M15-RELEASE.md](M15-RELEASE.md) |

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

## 4. Ground rules

- Keys and secrets never go into Git. They live in the Render dashboard (review, production) and in the owner's own offline password manager. Never paste one into chat, an issue or a commit.
- Synthetic data only. Outside production the API accepts only `@example.test` addresses and synthetic tenants; production refuses synthetic tenants.
- Every integration flag is off by default. Turning one on is an owner decision, environment by environment.
- `frontend/src/app/**` (the v1.1.1 app) is frozen until v1.1.1 retires; SaaS work goes in `frontend/src/saas`, `backend`, `db`, `scripts`, `docs` and tests.
- UI text: brand "MedBridge" only, English + Telugu + Hindi for every new string, no em or en dashes, absolute ISO dates (YYYY-MM-DD).

## 5. Other documentation in the repository

- [`../../README.md`](../../README.md): the project page (vision, workspaces, status, roadmap).
- [`../v1/backend.md`](../v1/backend.md): deep notes on the v1 hosted backend.
- [`../v1/frontend-v2.md`](../v1/frontend-v2.md): v1 frontend layout and privacy model.
- [`../security/`](../security/): security notes, including the session persistence design.
- [`../legal/`](../legal/): Terms of Use and Privacy Notice **drafts** (not reviewed by a lawyer).

These pages were last brought in line with the code at commit `e9c6b0e` (the M10 integrated batch build) on 2026-12-19. Production references were updated on 2026-12-27 for release M17 (`fc95271`); its release page is [M17-RELEASE.md](M17-RELEASE.md). Plain-words guides for M17: [FOUNDER-GUIDE.md](FOUNDER-GUIDE.md), [../product/USER-GUIDE.md](../product/USER-GUIDE.md), [../technical/TECHNICAL-GUIDE.md](../technical/TECHNICAL-GUIDE.md). If something here disagrees with the code, the code is right; please update the page.
