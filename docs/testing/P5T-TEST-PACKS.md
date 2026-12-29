# P5.T test packs (owner approval section 15)

Source of truth: `data/p5t/test_packs.json` (checked by `backend/tests/test_p5t_test_packs.py`). This page is a readable copy; when the two differ, the JSON wins.

Rules for every pack: synthetic data only, no personal data to any model, no skipped, weakened or retried tests, no timeout increases. A pack counts as complete only when its suites pass on CI three times on the same commit with 0 failed, 0 flaky and 0 skipped. An interface, a mock or a plan alone never counts.

Where a pack runs:

- **this branch**: the suites are on saas-p5-t and run in the 27 CI jobs of `.github/workflows/ci.yml`.
- **saas-int**: the code under test lives on another track branch (named in the table); the pack runs in the integration phase after the merge. It is not claimed as done here.
- **human gate**: independent work that no CI can do (clinicians, pharmacist, translators, volunteers).

## Categories

| Category | Packs on this branch | Packs on saas-int | Human gate |
|---|---|---|---|
| functional | T-FUNC | none | none |
| integration | T-INTEG-API | T-INTEG-FULL | none |
| regression | T-REGR | none | none |
| security_privacy | T-SEC-P5 | T-SEC-INT | none |
| performance | T-PERF | none | none |
| accessibility | T-A11Y | none | none |
| multilingual | T-LANG | none | none |
| cross_browser_device | T-XBROWSER | none | none |
| provider_failure_fallback | T-PROV | T-PROV-F0 | none |
| backup_restore | T-BACKUP-P5 | T-BACKUP-BLOBS | none |
| credits_subscriptions_refunds | none | T-CREDITS | none |
| messaging | none | T-MESSAGING | none |
| appointments | T-APPT | T-APPT-THREAD | none |
| synthetic_dataset_evaluation | T-EVAL | T-EVAL-MED | none |
| clinician_reference | T-CLIN-KIT | none | T-CLIN-REVIEW |
| traceability | T-TRACE | none | none |
| commercial_activation | T-COST | none | none |

## Packs

### T-FUNC (functional, this branch (CI on saas-p5-t))

Requirements: 4.6, 4.7, 5.7, 6.9, 8.1.
Suites: `backend/tests/test_p51_pipeline.py`, `backend/tests/test_p5q_answers.py`, `backend/tests/test_p52_which_doctor.py`, `backend/tests/test_p5v_dialogue.py`, `frontend/e2e-saas/saas-p52-which-doctor.spec.ts`, `frontend/e2e-saas/saas-p5v-voice.spec.ts`, `frontend/e2e-saas/saas-p53-dashboard.spec.ts`.
CI jobs: Backend (ruff + pytest + offline evals); Playwright SaaS parts 1 to 7.

### T-INTEG-API (integration, this branch (CI on saas-p5-t))

Requirements: 5.7, 6.9.
Suites: `backend/tests_saas/test_p51_document_analyses.py`, `backend/tests_saas/test_p52_guidance.py`, `backend/tests_saas/test_p5v_voice.py`, `backend/tests_saas/test_p5q_history.py`.
CI jobs: SaaS M1-M7 (PostgreSQL 16); SaaS tests_saas as a non-superuser owner.

### T-REGR (regression, this branch (CI on saas-p5-t))

Requirements: 11.10.
Suites: `backend/tests_saas`, `backend/tests`, `frontend/e2e-saas`, `frontend/e2e-v2`.
CI jobs: all 27 jobs of .github/workflows/ci.yml.

### T-SEC-P5 (security_privacy, this branch (CI on saas-p5-t))

Requirements: 10.20, 10.22.
Suites: `backend/tests_saas/test_ai_safeguards.py`, `backend/tests_saas/test_security.py`, `backend/tests/test_p5t_provider_failure.py`.
CI jobs: SaaS M1-M7 (PostgreSQL 16); Backend (ruff + pytest + offline evals).

### T-PERF (performance, this branch (CI on saas-p5-t))

Requirements: 11.12.
Suites: `backend/tests/test_p5t_performance.py`.
CI jobs: Backend (ruff + pytest + offline evals).

### T-A11Y (accessibility, this branch (CI on saas-p5-t))

Requirements: 11.14, 8.4.
Suites: `frontend/e2e-saas/saas-p5t-a11y-language.spec.ts`, `frontend/e2e-saas/saas-p53-dashboard.spec.ts`, `frontend/e2e-saas/saas-m10-p4-a11y.spec.ts`.
CI jobs: Playwright SaaS parts 1 to 7.

### T-LANG (multilingual, this branch (CI on saas-p5-t))

Requirements: 11.14, 11.3.
Suites: `frontend/src/saas/i18nParity.test.ts`, `frontend/src/saas/p5tScript.test.ts`, `backend/tests/test_p5t_language_pack.py`, `frontend/e2e-saas/saas-p5t-a11y-language.spec.ts`.
CI jobs: Frontend (lint + typecheck + build + parity with Python); Backend (ruff + pytest + offline evals); Playwright SaaS parts 1 to 7.

### T-XBROWSER (cross_browser_device, this branch (CI on saas-p5-t))

Requirements: 11.10, 11.14.
Suites: `frontend/playwright.saas.config.ts`, `frontend/e2e-saas/saas-p5t-a11y-language.spec.ts`.
CI jobs: Playwright SaaS part 1 desktop Chromium; part 2 desktop WebKit; part 3 iPad; part 4 iPhone 13; part 5 desktop Firefox; part 6 tablets; part 7 Pixel 7.

### T-PROV (provider_failure_fallback, this branch (CI on saas-p5-t))

Requirements: 11.8.
Suites: `backend/tests/test_p5t_provider_failure.py`, `backend/tests_saas/test_providers.py`.
CI jobs: Backend (ruff + pytest + offline evals); SaaS M1-M7 (PostgreSQL 16).

### T-PROV-F0 (provider_failure_fallback, saas-int (after the merge))

Requirements: 9.4, 11.8.
Code on: saas-f0.
Why not here: the F0 registry, gateway and the twelve service adapters (timeouts, budgets, fallback chain, storage outage never losing an acknowledged upload) are on saas-f0 and P5.L, not on this branch; their contract tests run after the merge.

### T-BACKUP-P5 (backup_restore, this branch (CI on saas-p5-t))

Requirements: 11.9.
Suites: `backend/tests_saas/test_p5t_backup.py`, `backend/tests_saas/test_backup_coverage.py`.
CI jobs: SaaS M1-M7 (PostgreSQL 16); SaaS tests_saas as a non-superuser owner; backup round trip.

### T-BACKUP-BLOBS (backup_restore, saas-int (after the merge))

Requirements: 11.9.
Code on: saas-p5-l, saas-p5-c, saas-mad, saas-p5-s.
Why not here: restore drill with document blobs (P5.L), the credit ledger (P5.C), messages (Message a Doctor) and the audit anchor (P5.S), counts equal, needs those tables together.

### T-CREDITS (credits_subscriptions_refunds, saas-int (after the merge))

Requirements: 11.7.
Code on: saas-p5-c.
Why not here: 1,000 parallel same-key charges, zero-sum journals, automatic refunds, never-blocked routes and test-mode webhooks are P5.C suites; they run again on saas-int with P5.L and Message a Doctor present.

### T-MESSAGING (messaging, saas-int (after the merge))

Requirements: 11.13, 14.1, 14.11.
Code on: saas-mad.
Why not here: Message a Doctor suites (consent, scope, unread, notifications, rate limit, cross-tenant) run on saas-int with P5.L sharing and P5.C credits present.

### T-APPT (appointments, this branch (CI on saas-p5-t))

Requirements: 5.4, 5.7.
Suites: `backend/tests_saas/test_m9_booking_no_duplicates.py`, `frontend/e2e-saas/saas-p52-which-doctor.spec.ts`, `frontend/e2e-saas/saas-p53-dashboard.spec.ts`.
CI jobs: SaaS M1-M7 (PostgreSQL 16); Playwright SaaS parts 1 to 7.

### T-APPT-THREAD (appointments, saas-int (after the merge))

Requirements: 14.7, 5.8.
Code on: saas-mad.
Why not here: booking from a conversation thread and reschedule notifications sit on saas-mad.

### T-EVAL (synthetic_dataset_evaluation, this branch (CI on saas-p5-t))

Requirements: 11.1, 11.3, 11.5, 11.12, 11.11.
Suites: `backend/tests/test_p5t_scorecard.py`, `backend/tests/test_p50_harness.py`, `backend/tests/test_p50_generator.py`.
CI jobs: Backend (ruff + pytest + offline evals).

### T-EVAL-MED (synthetic_dataset_evaluation, saas-int (after the merge))

Requirements: 11.2, 11.3.
Code on: saas-p5-4, saas-p5-5.
Why not here: medicine photos, packaging, loose tablets (P5.4) and connected history (P5.5) evaluation sets join the scorecard after the merge.

### T-CLIN-KIT (clinician_reference, this branch (CI on saas-p5-t))

Requirements: 11.1, 11.12.
Suites: `backend/tests/test_p5t_clinician_reference.py`.
CI jobs: Backend (ruff + pytest + offline evals).

### T-CLIN-REVIEW (clinician_reference, human gate (no CI))

Requirements: 11.1, 11.11.
What it needs: 300 gold answers by two clinicians (third settles), pharmacist review, 30-volunteer comprehension study, 60-plus usability test, Telugu and Hindi medical translator review.

### T-TRACE (traceability, this branch (CI on saas-p5-t))

Requirements: 12.1.
Suites: `backend/tests/test_p5t_test_packs.py`.
CI jobs: Backend (ruff + pytest + offline evals).

### T-COST (commercial_activation, this branch (CI on saas-p5-t))

Requirements: 16.1, 16.2.
Suites: `backend/tests/test_p5t_cost_model.py`.
CI jobs: Backend (ruff + pytest + offline evals).

### T-SEC-INT (security_privacy, saas-int (after the merge))

Requirements: 10.19, 10.21, 10.23.
Code on: saas-p5-s.
Why not here: IDOR fuzz on every document route, upload attack corpus, log redaction, pip-audit, npm audit, CodeQL and the penetration test pack are P5.S; the full security pass runs on saas-int.

### T-INTEG-FULL (integration, saas-int (after the merge))

Requirements: 11.10.
Code on: all track branches.
Why not here: final integration, full regression, end-to-end and UAT pack across all merged phases (EXECUTION-PLAN M-RC).

## New P5.T suites on this branch

- `backend/tests/test_p5t_scorecard.py`: the scorecard across the P5 engines (300 synthetic documents, seed 20261228; 524 Which Doctor vignettes; 55 voice dialogues) and its technical hard gates.
- `backend/tests/test_p5t_clinician_reference.py`: blind clinician-reference kit, Wilson intervals, two-reviewer agreement and status (stays `awaiting clinician review` until real gold answers exist).
- `backend/tests/test_p5t_provider_failure.py`: a document reader that times out, drops the connection, returns nothing, garbage, fewer pages or unsure lines surfaces the failure and never invents a value or an ungrounded number; models are refused for anything but synthetic data; paid, unknown or mock speech adapters refuse to start in production and typing works the same way in English, Telugu and Hindi.
- `backend/tests/test_p5t_performance.py`: in-process p95 budgets for document analysis (per document and per page), Which Doctor and a voice turn.
- `backend/tests/test_p5t_language_pack.py` and `frontend/src/saas/p5tScript.test.ts`: every Telugu and Hindi template, knowledge-base line and voice line is filled, in its own script, not a copy of English, with matching placeholders and no em or en dash, and stays marked awaiting native review; the review sheet lists every triple with empty reviewer columns.
- `backend/tests/test_p5t_cost_model.py`: the cost model recomputes from `data/p5t/pricing-2026-12-29.json`, every line cites a price key, all figures are labelled estimates.
- `backend/tests/test_p5t_test_packs.py`: this catalogue covers every section 15 category with unique ids, every suite and CI job it names on this branch exists, integration-phase and human-gate packs say where and why and claim no suite, and every P5.T test file is in a pack.
- `backend/tests_saas/test_p5t_backup.py`: the read-only backup login reads every row and the same sealed bytes of `document_analyses` and `guidance_sessions` (Which Doctor and voice), and cannot write, delete, truncate, call a P5 function or change role, on a superuser and a non-superuser owner (PostgreSQL 16). The full dump and restore with equal counts is the CI job "backup round trip".
- `frontend/e2e-saas/saas-p5t-a11y-language.spec.ts`: Which Doctor and Voice in English, Telugu and Hindi on every browser project (desktop Chromium, Firefox, WebKit, iPhone 13, Pixel 7, iPad): axe finds nothing serious or critical, `html lang` follows the language, the title and buttons are in the chosen script, main actions are at least 44 px, and the Which Doctor question can be answered with the keyboard alone. The keyboard test runs on every project with no skip: it uses the platform's next-control key (Alt+Tab on WebKit, which follows the Apple convention where plain Tab moves between text fields only; Tab on Chromium, Pixel 7 and Firefox).

## Defect found by the packs

- **D-P5T-1** (`backend/medbridge/medical/pipeline.py`): a table line the reader was unsure about, whose last cell was empty, was filled in and shown as clear. Fixed: the value stays marked unsure and is never invented. Covered by the scorecard gate `no_unreadable_value_invented`.

## Scorecard honesty

The scorecard is automated technical testing on synthetic data. Value exact match is **65.7%** against a proposed target of **98%** for printed documents: the target is not met and is reported as such. Every clinical metric (rubric scores, specialty and urgency agreement against clinician gold answers, Telugu and Hindi medical wording) is **awaiting clinician review**; 0 of 300 gold answers exist. No clinical validation has been performed.
