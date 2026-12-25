# Source handover: taking full ownership of the code

> MedBridge is an educational portfolio project, built and tested with synthetic data only. It makes no claim of HIPAA, DPDP, ABDM or clinical compliance.

This page is for the owner, or a developer the owner hands MedBridge to. It says what the source is, which branches and tags matter, how to clone, build, test and deploy it, where the documentation lives, and which helper scripts exist. Accounts, secrets and the first week are in [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md).

**Short version:** everything needed to build, test and deploy MedBridge is in the GitHub repository. Nothing depends on Hark. No script, service or account of Hark's is needed.

## 1. The repository

| | |
|---|---|
| Repository | `https://github.com/Ramakrishnachepuri/medbridge-ai` (public) |
| Owner account | GitHub `Ramakrishnachepuri` |
| Licence | MIT (`LICENSE`, copyright 2026 Ramakrishna Chepuri) |
| Commit author used for this work | `Ramakrishnachepuri <112721538+Ramakrishnachepuri@users.noreply.github.com>` |
| CI | GitHub Actions, free (`.github/workflows/ci.yml`). It needs no secret |
| What lives outside the repository | Only secrets and account settings: Render, Neon, Resend, Google Cloud and Namecheap settings, keys and passwords. They belong in the owner's password manager ([HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md) section 2) |

To be the sole owner in practice: two-factor on the GitHub account, check Settings > Collaborators (remove anyone who should not have write access), and protect `main` (Settings > Branches: require a pull request and the CI checks). Render deploys only from the branches named in the Blueprints, so whoever can push to those branches can change a deployed site.

## 2. Branches

State on 2026-12-19. Do not delete anything listed under "keep".

**Keep**

| Branch | What it is | Who moves it |
|---|---|---|
| `main` | v1.1.1, live on https://medbridge.rsprsai.com (GitHub Pages through `pages.yml`, hosted API `medbridge-api` through `render.yaml`). At `8dfa2d1`, the same commit as tag `v1.1.1` | Owner only. A push to `main` deploys the live v1 site |
| `saas-review` | What the Render review site deploys (`render.review.yaml`, manual deploys). At `1a35c3e` since 2026-12-19 | Owner, or Hark after the owner's yes |
| `saas-m10-final` | The M10 batch build: the source of truth for the SaaS. At `1a35c3e` | Developers, through reviewed commits |
| `saas-m10-docs-final` | Documentation follow-up on top of `1a35c3e` (docs and root README only). To be merged into `saas-m10-final` and then carried to `saas-review` with the next approved review deploy | Developers |
| `release-v1.1.0`, `release-v1.0.1`, `release-2026-12-09`, `release-2026-12-10`, `fix/v1.1.1-privacy` | v1 release history | Nobody (history) |

**Production branches (created at the production cutover)**

| Branch | What it is |
|---|---|
| `saas-production` | What the production Blueprint (`render.production.yaml`) deploys. Hark creates it from the approved SHA (the review commit the owner approves for production in writing) and pushes it only after the owner's yes ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) step R2). Created at the cutover (2026-12-20); on 2026-12-23 it is `2559d13` (M12 nav fix). M13 (`saas-m13`, candidate `14f479f`) moves it only after written approval |
| `rollback-v111-prod` | The v1.1.1 code prepared for the fast rollback path ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) section 6.1) |

**History (safe to keep; delete only if the owner wants a tidy list)**

The milestone and track branches (`saas-foundation`, `saas-hardening`, `saas-m2` to `saas-m9-*`, `saas-m10-p1`, `saas-m10-p2`, `saas-m10-auth`, `saas-m10-legacy`, `saas-m10-docfix`, `saas-m10-final-ui`, `-integ`, `-gaps`, `-rx`, `-prod`, `-docs`), the `*-pre-rebase-*` and `saas-review-pre-m8-f9be570` safety copies, `enhance-v2`, `v2.0-dev`, `backend-v2` and the `fix-*` branches. Everything in the M10 track branches is merged into `saas-m10-final`. Before deleting any of them, create the tags in section 3, so every released or reviewed state still has a name.

## 3. Tags

**Existing** (never move or delete them):

| Tag | Commit | What |
|---|---|---|
| `v1.0.0` | `e317102` | v1.0.0 (2026-12-10) |
| `v1.0.1` | `1185f96` | v1.0.1 (2026-12-10) |
| `v1.1.0` | `a8278cf` | v1.1.0 (2026-12-11) |
| `v1.1.1` | `8dfa2d1` | v1.1.1, live on 2026-12-19 (`main`) |

**To create later** (owner action, or Hark after the owner's yes; suggested names, the owner may pick others):

| When | Tag | On |
|---|---|---|
| Any time, optional | `saas-review-2026-12-19` | `1a35c3e`, the build approved for the review site |
| When the owner approves production | `v2.0.0` | The approved SHA, the same commit `saas-production` is made from |
| After every later production deploy | `v2.0.1`, `v2.1.0`, ... | The deployed commit |

Commands (annotated tags, so they carry a date and a message):

```bash
git tag -a v2.0.0 <approved SHA> -m "MedBridge SaaS production release"
git push origin v2.0.0
```

A tag is also the simplest rollback target: Render can deploy any earlier commit, and `git checkout v1.1.1` always gives the v1 code.

## 4. Clone, build, test

Full steps for every operating system: [SETUP-VSCODE.md](SETUP-VSCODE.md) (Windows details in [SETUP-WINDOWS.md](SETUP-WINDOWS.md)). Versions: Node 22 (at least 22.13.0), Python 3.12, PostgreSQL 16.

```bash
git clone https://github.com/Ramakrishnachepuri/medbridge-ai.git
cd medbridge-ai
git checkout saas-m10-final           # the SaaS; `main` is v1.1.1

# Python (from the repository root)
python3.12 -m venv .venv && source .venv/bin/activate
pip install -r requirements-saas-dev.txt
(cd backend && python -m medbridge.hosted.build_index --fetch-model)   # small ONNX model, once

# Frontend
(cd frontend && npm ci)
```

Checks, as CI runs them:

| What | Command | CI job |
|---|---|---|
| Python lint | `cd backend && ruff check . && ruff format --check .` | `backend`, `saas-backend` |
| SaaS API tests (needs PostgreSQL 16) | `cd backend && SAAS_TEST_ADMIN_URL=postgresql://postgres:<password>@127.0.0.1:55432/postgres python -m pytest tests_saas -p no:cacheprovider` | `saas-backend` (and again as a non-superuser owner in `saas-backend-nonsuperuser`) |
| Blueprint and script guards | `cd backend && python -m pytest tests_render -p no:cacheprovider` | `render-yaml` |
| Frontend lint, types, unit | `cd frontend && npm run lint && npm run typecheck && npm run test:unit` | `frontend` |
| Builds | `npm run build` (production patient build, with the bundle guard), `npm run build:review`, `npm run build:demo` | `frontend`, the e2e jobs |
| Browser tests | `npm run test:e2e:saas`, `npm run test:e2e:review`, `npm run test:e2e:review:m10final` (each needs its build first) | `e2e-saas*`, `e2e-review*` |

Run the API locally: [SETUP-VSCODE.md](SETUP-VSCODE.md) section 7. The full CI job list: [FILES.md](FILES.md#ci-jobs-githubworkflowsciyml). Rules the tests keep: no skips, no retries, no timeout increases, synthetic data only.

## 5. Deploy

Every SaaS deploy is manual and free (`autoDeployTrigger: off` in both SaaS Blueprints). Only v1 deploys on a push: a push to `main` publishes GitHub Pages and redeploys Render `medbridge-api` (`autoDeployTrigger: commit` in `render.yaml`).

| Site | How it deploys | Runbook |
|---|---|---|
| v1.1.1 (live) | Push to `main`: `pages.yml` builds and publishes GitHub Pages; Render redeploys `medbridge-api` from `render.yaml` | [DEPLOYMENT.md](DEPLOYMENT.md) |
| SaaS review | Render Blueprint `render.review.yaml` on branch `saas-review`; Manual Deploy of the API, then the web site. The API applies migrations at start | [REVIEW-DEPLOY.md](REVIEW-DEPLOY.md), [REVIEW-MAINTENANCE.md](REVIEW-MAINTENANCE.md), [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) |
| SaaS production (not created) | Render Blueprint `render.production.yaml` on branch `saas-production`, Neon database, owner-run cutover | [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md), [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md), [PRODUCTION-DATA-PROTECTION.md](PRODUCTION-DATA-PROTECTION.md), [PRODUCTION-LIMITS.md](PRODUCTION-LIMITS.md) |
| Any other host | `docker-compose.saas.yml` (PostgreSQL 16, API, web) | [PROVIDER-SWITCH.md](PROVIDER-SWITCH.md) |

Before any deploy that carries a migration, take a backup ([BACKUP-AND-RESTORE.md](BACKUP-AND-RESTORE.md)).

## 6. Where the documentation lives

| Where | What |
|---|---|
| `README.md` (root) | Public project page, local run commands, link to the handover |
| `docs/handover/` | This handover set. Start at [README.md](README.md) (the index). What changed in the last build: [RELEASE-NOTES-M10.md](RELEASE-NOTES-M10.md). Every file: [FILES.md](FILES.md) |
| `docs/legal/` | Terms of Use and Privacy Notice drafts (not reviewed by a lawyer), generated from `frontend/src/saas/legal/legalText.ts` by `frontend/scripts/legal-drafts.ts` |
| `docs/security/` | Security notes (client IP, dependency audit, Safari same-site, session persistence) |
| `CHANGELOG.md` | Release history |
| Code comments | Every SaaS module, migration and script starts with a header saying what it does and why |

## 7. Helper scripts, and what Hark used

**In the repository** (all plain bash, Python, SQL or Node; none needs Hark):

- `scripts/review-*` and `scripts/fake-resend.mjs`: review database export, check, restore, ledger and replay, the backup login, table counts, the local review API, the review smoke test, and the review e2e harness ([FILES.md](FILES.md) Part 2, `scripts/`).
- `scripts/prod/*`: owner-run production backup, check, restore, retention, Neon owner setup, data protection check and post-production checks.
- `scripts/rollback/*` and `frontend/scripts/rollback-rehearsal.mjs`: the local rollback rehearsal and `sw-retire.js`.
- `scripts/review-enrol-farah-value.py`: makes the one-time value for the sixth review account; review only.
- `frontend/scripts/*`: build helpers and guards (`check-bundle.mjs`, `pglite-assets.mjs`, `legal-drafts.ts`, and the v1 ones).

A few of these name Hark in a comment (for example "Hark never runs this against production"). That is a statement of who runs it, not a dependency: each runs on the owner's own computer with the owner's own logins.

**Outside the repository:** while building M10, Hark used its own local helpers in its own workspace: wrappers that start PostgreSQL and the test suites on fixed local ports, the automated UAT specs, and the scripts that produce the owner's PDF review package. None of them is in the repository and **none is required**. Everything they did can be done with the commands in section 4 and in [SETUP-VSCODE.md](SETUP-VSCODE.md). The review package documents themselves (build report, UAT tracker, owner session) are reports for the owner, not source.

## 8. Checklist for the handover day

- [ ] GitHub: two-factor on, collaborators checked, `main` protected.
- [ ] Clone works on a fresh machine; `npm run test:unit` and `pytest tests_saas` pass locally ([SETUP-VSCODE.md](SETUP-VSCODE.md)).
- [ ] The newest CI run on `saas-m10-final` is green (Actions > CI).
- [ ] Tags in section 3 exist; optional tag on the review build created.
- [ ] `saas-m10-docs-final` merged into `saas-m10-final` (or a decision to keep it separate).
- [ ] Secrets and accounts checked with [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md).
