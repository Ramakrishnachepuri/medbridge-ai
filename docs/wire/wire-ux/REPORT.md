# saas-wire-ux: report

Branch `saas-wire-ux`, worktree `/workspace/work/mb-wire-ux`, built on `saas-int` (merged up to `f8dcd83` when this was written; later `saas-int` merges are in the branch history). Eight Partial requirements from the gap audit: 1.5, 2.13, 5.7, 6.9, 8.1, 8.6, 10.16, 11.14. Per-requirement detail: TRACEABILITY.md. Rollback: ROLLBACK.md. $0, synthetic data only, no production change, `frontend/src/app` identical to `2559d13`, new words in EN, TE and HI, no em or en dashes.

## 1. What was built

| Req | Result | Commits |
|---|---|---|
| 1.5 | Move up and Move down for each page of a multi-page record before it is joined | `580cbeb` |
| 2.13 | Doctor workspace lists and opens the files patients shared with them (live consent only, audited) | `f535aea`, `0131d1c` |
| 5.7 | Which Doctor card on each saved report, values out of range prefilled, checklist still required, `analysis_id` sent | `c1c6b72`, `a1892ef` |
| 6.9 | e2e for the doctor's view of the consented voice summary | `0131d1c` |
| 8.1 | e2e: all ten patient modules in the owner's order, EN/TE/HI | `f702eda` |
| 8.6 | One next-step line under every tab of all five workspaces, flag `SAAS_FLAG_NEXT_STEPS` (off) | `c165f8e`, `7af93ac`, `b2ea51a` |
| 10.16 | review-jobs: owner-held anchor key, signed anchor kept 90 days, entry-point tests, owner setup guide | `3b943e7` |
| 11.14 | axe on every menu and group page of the five workspaces in EN/TE/HI, Chromium desktop and Pixel 7 | `4c725ae` |

## 2. 11.14 accessibility suite

Spec `frontend/e2e-saas/saas-wire-ux-axe.spec.ts`, helper `frontend/e2e-saas/axe.ts` (the axe run P5.T used, now shared; `saas-p5t-a11y-language.spec.ts` imports it unchanged in behaviour). Navigation through `e2e-saas/nav.ts` `openTab`, group pages by their switch button or their row, as in M10 Phase 4.

- Scope: 5 workspaces x 3 languages = 15 tests, on the `chromium` (1280x900) and `mobile` (Pixel 7) projects = 30 tests. Firefox, WebKit, iPhone and iPad are left out through the config's ignore list (they keep the M10 Phase 4 and P5.T checks).
- Environment: demo environment build `dist-demoenv` (PGlite with the real migrations and RLS, synthetic seed), built with `BUILD_ENV=1 fe.sh` under the shared lock.
- Rule set: axe-core WCAG 2.0 and 2.1 A and AA tags, every impact (minor and moderate included, stricter than P5.T's serious or critical). No rule turned off, no element excluded.
- Each test: chooses the language with the workspace's own picker first, then presses every menu item and every page of every menu group, waits until the page stops growing, checks that `html lang` is the chosen language, runs axe on the whole document, and fails on any violation, any page error, or any group page it cannot reach.
- Checks per language (a group's menu item and its first page are the same screen, checked under both names): patient 8 (home, bookings, ask, records, profile, profile > account, sharing, privacy), family 4 (people, visits, updates, profile; no groups), doctor 11 (today, schedule and its appointments, consultations, scribe, charts and its patients, follow-ups, documents, notes, prescriptions), clinic admin 11 (home, appointments, team and its doctors, members, schedules, settings and its clinics, billing, analytics, audit), platform admin 11 (home, directory and its accounts, applications, organisations, doctors, break-glass, settings and its flags, members, audit). This is every level-1 item and every group child in `src/saas/shell/navConfig.ts`. 45 checks x 3 languages x 2 screen types = 270 axe runs.
- Result: **0 violations found, so nothing to fix.** The earlier M10 final-UI and Phase 4 work had already fixed these screens. A negative control (a button and a text box with no name injected into the patient Home, local only, not committed) was reported by the same helper as `button-name` and `label`, so the check does detect problems.
- Commit `4c725ae`. Local runs (Chromium desktop and Pixel 7, one worker): section 4.

## 3. Findings for the owner

1. **Which Doctor card shows even when nothing is out of range (5.7).** By design the card is on every saved report. When no value is outside the range its wording says so: "No values on this report are outside the range. If you still feel unwell, you can check which kind of doctor to see." The box is then left empty for the patient to describe how they feel. Owner may prefer to hide the card in that case.
2. **The audit anchor job errors on an empty audit log, by design (10.16).** `mb.audit_anchor_take` refuses "the audit log is empty" and the job exits 1 on a fresh review database; it succeeds once any audited action has happened. Documented in `docs/handover/REVIEW-JOBS-SETUP.md`.
3. **Telugu and Hindi need native review.** Every new string (page reorder, doctor's shared files, Which Doctor card, 38 next-step lines) is machine-quality TE and HI. The next-step line stays flag-off in production until that review; the others are behind their existing feature flags.
4. axe checks what a machine can check. Screen reader listening, reading order by ear and native-speaker comprehension are not covered by 11.14.

5. **Product bug found and fixed: in Firefox a drag onto a disabled Move button was lost (1.5, page reorder).** Firefox sends no drag events (dragover, drop) to a disabled button and does not pass them on to its row, so dropping a page with the pointer over page 1's Move up or the last page's Move down did nothing: the page stayed where it was. Real Firefox users could fail to reorder by drag (the Move buttons always worked). Found in CI #483 (desktop Firefox: order unchanged after the drag; the drop point was on row 3's disabled "Move page 3 down"). Fix in `frontend/src/saas/records/Library.tsx`: the Move buttons are not hit-tested while disabled (`disabled:pointer-events-none`), so the drop reaches the row. Regression test in `saas-p5l-records-http.spec.ts` drops onto the disabled-button area of the last and the first row; it fails on Firefox without the fix and passes on Chromium and Firefox with it. Chromium and keyboard behaviour unchanged.

## 4. Local evidence (focused only)

| What | Result |
|---|---|
| Earlier steps (1.5 to 10.16) | as recorded in each commit message (vitest, pytest superuser and non-superuser owner, Chromium desktop and mobile e2e) |
| `saas-wire-ux-axe.spec.ts`, chromium + mobile, first run on `3b943e7` + spec | 30 passed (9.5 min) |
| Same, chromium, JSON reporter for the pages-checked list, plus negative control | 16 passed |
| Final spec (group first page counted, every group page required) + `saas-p5t-a11y-language.spec.ts` (shared helper), chromium + mobile | 38 passed (10.0 min), committed as `4c725ae` |
| `tsc -b --noEmit` and eslint on the changed files | both clean |
| Firefox drop fix: regression test with the fix reverted (dist-demo built from `36628ee`'s Library.tsx), chromium + firefox | chromium passed, firefox failed (order unchanged) |
| Firefox drop fix `df2024b`: `saas-p5l-records-http.spec.ts`, firefox, default dragTo (no extra steps) | 5/5 runs, 7 passed each |
| Same spec on `df2024b`, chromium + firefox, 5 separate runs | 5/5, 14 passed each (30-38 s) |
| `tsc -b` and eslint (Library.tsx, the spec) on `df2024b` | both clean |

## 5. CI

28 jobs per run; three consecutive green runs on the final SHA are required. The final SHA comes after this file (the next `saas-int` merge), so the runs and counts are recorded in `/workspace/work/mbsaas/int/CLOSED-saas-wire-ux.md` and in the working copy of this report, not in the repository copy.

## 6. Remaining

- TE and HI native review (all new strings); then the owner may switch on `SAAS_FLAG_NEXT_STEPS`.
- Clinical sign-off for the Which Doctor wording (5.7) before `which_doctor` is switched on.
- 10.16: the owner adds `REVIEW_JOB_DATABASE_URL` and `REVIEW_AUDIT_ANCHOR_KEY` and sets `REVIEW_JOB_SCHEDULER=on`; the review database needs external access for the runner.
- 11.14 covers Chromium desktop and Pixel 7 as asked; Firefox, WebKit, iPhone and iPad have the M10 Phase 4 and P5.T checks, not this full-page axe sweep.
