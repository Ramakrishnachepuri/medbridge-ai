# wire-docs report (branch saas-wire-docs)

Synthetic data only. $0. No production change. frontend/src/app identical to 2559d13 (git diff empty).
Every route behind SAAS_FLAG_DOCUMENT_ANALYSIS / SAAS_FLAG_MEDICINE_READS (off by default, pinned off in
render.production.yaml). Requirement by requirement: TRACEABILITY.md. Rollback: ROLLBACK.md.

## Commits on saas-wire-docs (after base 7e61937)
- fd03bb1 SAAS_FLAG_DOCUMENT_ANALYSIS (off, pinned off) + per-feature hourly limits (10.8 settings)
- c1391fc backend doc_intel.py routes (1.11, 1.13, 1.14, 1.19, 1.20, 3.3, 3.4, 3.8, 3.9, 4.3, 4.6, 7.3, 10.8, 11.2),
  test_wire_docs.py 11 tests, both owner modes
- 01a72a7 screens: frontend/src/saas/docintel/* (api, EN/TE/HI text, logic, device PDF read, DocReads panel, parts),
  lazyPart.tsx (byte-identical to saas-qa 4d4a07f, checked with cmp), records Library entry point
- da14cbd strings test: the English review note is empty on purpose (TE/HI only). vitest 12/12, tsc -b 0, eslint 0
- 7810596 merge origin/saas-int f8dcd83 (F4 Turnstile wait in two e2e specs; no conflict)
- d8e6e54 e2e-saas/saas-wire-docs.spec.ts (flags off; report read on the device; handwritten prescription; axe)
- a026270 short forms list is a valid definition list (axe definition-list, serious; see E2E)
- docs/wire/ (this report, TRACEABILITY.md, ROLLBACK.md); the CI results are kept outside the repo so the tested SHA
  does not change: /workspace/work/mbsaas/int/CLOSED-saas-wire-docs.md

## Tests (local, focused)
- Backend (previous agent, logs /workspace/work/mbsaas/wire/logs/py-wd2-*.log): non-superuser set (test_wire_docs +
  P5.4/P5.1/P5.V/P5.C/M10 flags/P5.L) EXIT 0; superuser regression set EXIT 0; tests_render EXIT 0.
- Frontend: vitest docintel + records + medRead + frozenStrings + i18nParity (vt-1: 46/47, the 1 failure was the
  strings test asserting an English langNote that is empty by design; fixed in da14cbd, vt-2 docintel 12/12);
  tsc -b EXIT 0 (tsc-2.log); eslint on changed files EXIT 0 (lint-2.log).
- build:demo EXIT 0, check-bundle production OK (build-1.log).
- Playwright saas-wire-docs.spec.ts, Chromium desktop + Pixel 7: see "E2E" below.

## E2E
- First run (pw-5): flags off and handwritten prescription passed on both projects; "a report is read on the device"
  failed on both at the axe check: `serious definition-list: ["dl"]`. Root cause (product, not test): the short forms
  list in DocReads.tsx wrapped each pair in a div holding `<dt>WBC</dt>: <dd>...</dd>`; the loose ": " text node
  inside the dt/dd group makes the dl invalid (a group may hold only dt and dd), so screen readers can lose the
  term/meaning pairing. Fix a026270: the colon sits inside the dt, no loose text. No test change, no retry, no
  timeout change.
- After the fix (dist-demo rebuilt, build-2 EXIT 0, check-bundle OK; pw-6): 6/6 passed (3 tests x desktop Chromium
  and Pixel 7), axe clean. eslint 0, tsc -b 0 (inside build:demo).

## Owner-confirm items
1. "Advanced voice" is charged per finished voice session (POST /voice/finish, one credit per Idempotency-Key);
   voice turns are free; hourly turn limit still answers an emergency (test_advanced_voice_finish...).
2. Real (non-synthetic) accounts see values, sources, unclear parts, comparison and urgency, but the 14 answers are
   held: answers null, answers_note "awaiting_clinician_review" until a clinician signs off the drafts.
3. Scanned PDFs (no text layer) are read on the device, up to 3 pages (deviceRead.ts MAX_OCR_PAGES = 3, tesseract.js
   self-hosted). Server-side OCR needs a paid adapter (stays a disabled stub; the server answers read_on_device).
4. Telugu and Hindi strings are AI-written and need native medical review (the screen says so in TE/HI).

## Reader bugs (synthetic dev only)
- "Random Blood Glucose 540 mg/dL" rated routine: present on the wire-docs base (7e61937: test_id None, urgency
  routine). FIXED by saas-acc-r6 round 7 (1e84511, in 24f4e67): read as glucose_random, critical_glucose, urgency
  emergency. Pinned by a regression test on saas-reader-fix.
- "Total WBC Count" recognised as rbc: still present on saas-acc-r6 24f4e67 (close spelling match "total wbc count"
  -> "total rbc count", ratio above the 0.88 cutoff), so a white cell count of 2100 was shown as a LOW red cell count.
  FIXED on new branch saas-reader-fix (from origin/saas-acc-r6 24f4e67), commit 4b761d3:
  - catalog.match_test: a close spelling match is refused when it swaps a letter inside a short word of the same
    length (<= 4 characters: WBC/RBC, HDL/LDL, ALT/AST, T3/T4); dropped/added letters ("Platelet Cont") and long words
    ("Haemoglobn") keep their tolerance; an unmatched name is asked about, never guessed.
  - data/lab_catalog.json: "total wbc count", "total wbc" added as WBC names.
  - tests: backend/tests/test_reader_fix_wire.py (17). Reader regression sets test_catalog_aliases, test_parse,
    test_reports, test_acc_r5/r6/r7, test_acc_units, test_acc_redflags, test_acc_report, test_p51_extraction,
    test_p55_accuracy: all pass; ruff clean.
  - A/B on synthetic dev sets (dev7 A-D, dev8 A/B/S, dev10, dev10b; 1036 docs; script and outputs
    /workspace/work/mbsaas/wire/wire-docs/readerfix/): measurements (name, test id, value, status), urgency and unclear
    counts identical in all 1036 docs (no dev doc prints "Total WBC Count"). Held-out sets not touched.
  - Browser reader frontend/src/demo/parse.ts (not under frozen src/app): the same bug was present (no short-word
    guard). On saas-reader-fix with the new catalog names it read "Total RBC" as the white cell count (close to
    "total wbc") and "HDL Cholesterol Calculated" as the LDL; before the new names it read "Total WBC Count" as
    the RBC. Fixed on saas-reader-fix on top of saas-browser-sexrange 5b2e4b3 (merged in first): parse.ts
    shortTokenChanged (same rule as the backend), vitest parseCloseMatch.test.ts (21; 5 behaviour tests fail
    without the fix), parity pages data/samples/close-match.json (parity 183 -> 186 checks, 0 differ; 2 differ
    without the fix).
- Known 1 wrong comparison change (4.6): not attempted.

## Firefox axe crash: test harness workaround (436d0a4)
- Symptom: CI #476, desktop Firefox: saas-wire-docs.spec.ts:249 and :299 failed with "page.evaluate: Page crashed"
  at the axe scan. Reproduced locally (the Firefox content process exits on signal 11).
- Cause, upstream (not a MedBridge defect): Firefox before 163 crashes when one element's reflected ARIA element
  property (ariaLabelledByElements, ariaDescribedByElements, ariaOwnsElements, ariaControlsElements,
  ariaFlowToElements, ariaDetailsElements, ariaErrorMessageElements) is read from two JS worlds: a null pointer write in
  Element::GetAttrAssociatedElementsForBindings. Playwright 1.65 ships Firefox 159 (build 1572) and reads the property
  in its utility world while it resolves roles and names; axe-core 4.14 reads it in the page world. The record sheet and
  the reading section use aria-labelledby, so the second read crashed the page.
  - Mozilla bug 2090055 (fixed in Firefox 163, patch D340360): https://bugzilla.mozilla.org/show_bug.cgi?id=2090055
  - Playwright issue (closed; "fixed in the next FF roll"): https://github.com/microsoft/playwright/issues/43967
- Workaround (test only, frontend/e2e-saas/saas-wire-docs.spec.ts axeSerious): on Firefox the reflected properties
  are deleted from the page world's Element.prototype before axe runs, so axe reads the same references from the
  aria-* attributes (its fallback). Same rules, same tags, same assertion; no rule turned off; Chromium and WebKit
  unchanged. The product sets aria-* attributes only and never reads or writes these properties.
- Remove the workaround when the pinned Playwright ships Firefox 163 or later.
- Same commit: saas-p5c-credits.spec.ts compares tap heights on Firefox's layout grid (rounded to 1/60 px): Firefox's
  boundingBox returned 43.999969482421875 (44 - 2^-15) for a 44 px button; a box one layout unit short still fails.

## Docker review stack: data/medical in the API image
- CI #493 (436d0a4), job "Docker review stack": the API container exited at start with FileNotFoundError
  /app/data/medical/medicine_lexicon.json. create_app imports doc_intel (this branch), whose medical modules read
  data/medical/*.json at import; docker/saas-api.Dockerfile copied only data/synthetic and data/corpus.
- Fix: the image also copies data/medical/ (392 KB, synthetic and project reference data only).
  backend/tests_render/test_saas_api_image_data.py checks the Dockerfile copies it (fails without the fix).
  Reproduced and verified locally by importing doc_intel from a copy laid out like the image, without and with it.
  Render (render.production.yaml) deploys the whole repo and was not affected.

## CI
Three consecutive green runs of ci.yml (28/28 jobs) are needed on the final saas-wire-docs SHA, which is the commit
that adds this file. Recording the runs here would change that SHA, so they are recorded outside the repo in
/workspace/work/mbsaas/int/CLOSED-saas-wire-docs.md (run ids, numbers, SHA, job and passed counts) and in the
workspace copy of this report.
