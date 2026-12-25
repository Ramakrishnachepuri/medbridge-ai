# Release notes: M10 batch build `1a35c3e` (for developers)

> MedBridge is an educational portfolio project, built and tested with synthetic data only. It makes no claim of HIPAA, DPDP, ABDM or clinical compliance. Real patient onboarding and public registration are off.

| | |
|---|---|
| Build | `1a35c3ec0b1da7da810cf501a6c5910a10c099dc` (short `1a35c3e`), branch `saas-m10-final` |
| Base | `897a5a9` (branch `saas-m10-docfix`) |
| Product code | Identical to `44f584c`. `1a35c3e` only splits two CI jobs (`.github/workflows/ci.yml` and the `test:e2e:review` script in `frontend/package.json`) |
| CI | Three green full runs on `1a35c3e`: CI #214, #215, #216. Each 25 of 25 jobs, 7538 tests, no failed, flaky or skipped tests |
| Deployed | Approved for the review site on 2026-12-19. Not in production. `main` stays v1.1.1 (`8dfa2d1`) |
| Frozen code | `git diff 6bd029c -- frontend/src/app` is empty. `frontend/index.html` is unchanged. `frontend/src/main.tsx` has one guarded branch for the public prescription check page |

This page is the short version. The full build report, with every defect, CI attempt and test count, is kept with the owner's review package, not in the repository. File by file: [FILES.md](FILES.md). Routes: [API.md](API.md). Settings: [SAAS-ENV.md](SAAS-ENV.md).

## 1. How the batch was built

Five parallel tracks, each on its own branch, then one integration branch (`saas-m10-final`) that merged them and took the fixes found by CI and by the owner's review:

| Track | Branch and last SHA | Area |
|---|---|---|
| UI | `saas-m10-final-ui` `1ee8ae3` | Terms and Privacy screens, restyled medicine screens, 14 px text floor, Telugu and Hindi activity words |
| Integrations | `saas-m10-final-integ` `2553d55` | Google sign-in by redirect, passkeys, Google Calendar and Meet, room link fallback |
| Gaps | `saas-m10-final-gaps` `d3eb7d5` | Clinic and doctor gaps 1 to 6, legacy-shapes audit |
| Prescriptions | `saas-m10-final-rx` `1d81782` | Prescription PDF check code, notice, email, public check, webhooks |
| Production readiness | `saas-m10-final-prod` `15ea5e7` | Production Blueprint, start checks, owner-run backups |
| Handover documents | `saas-m10-final-docs` `5e31627` | The docs in this folder |

## 2. Features, by area

**Prescriptions**
- Patient prescription PDF (view, download, print) with a printed check code and QR. The doctor's PDF comes from the same generator (`frontend/src/saas/clinical/rxPdf.ts`).
- Public check page at `/#v=<code>` on the site root (lazy chunk `verifyEntry`; on production the root is the landing page, which opens it).
- Owner decision D1 (2026-12-20): the production site root is the MedBridge landing page (Sign in to the five workspaces, no sign-up, noindex). The v1.1.1 app moved, unchanged, to the unlisted page `/records/` on the same origin (noindex), reached from the patient workspace's Records on this device screen; the device records stay readable there.
- In-app notice "A new prescription is ready" at signing (no medicine names); a status chip for the doctor.
- Neutral prescription email with a 72-hour sign-in link `patient.html#rx=<token>`, only with the patient's `email_updates` consent, with opt-out (`/api/v2/rx-email/optout`), bounce suppression and a daily cap.
- Resend delivery webhooks with a Svix signature check.
- Withdraw and Replace a signed prescription: a reason from a fixed list (no free text), a fresh step-up, labels "Withdrawn by the doctor" and "Replaced by a newer version" on Records, the PDF and the public check. The signing doctor can still withdraw after the care grant has ended.

**Clinic and doctor**
- Clinic Home shows no-show and open appointment counts.
- Cancel with one of five fixed reasons, audited and shown to the patient.
- A patient can refuse an emergency access request; the refusal also ends access already open; platform admins see it.
- Pause a doctor at one clinic (patients cannot book that doctor there).
- Platform Doctor checks split into Waiting and Done; the doctor's day adds "Done today (n)".
- Doctor "My hours" (weekly hours, days off, open times, read only).
- Legacy-shapes audit: three crashes on older-shaped rows fixed (`fieldcrypt.open_lenient`); a profile edit never silently overwrites a stored value it could not open.

**Look and words**
- Terms of Use and Privacy Notice in EN, TE and HI (`welcome.html#terms`, `#privacy`, also in Profile). Drafts in `docs/legal/` (not reviewed by a lawyer).
- 14 px minimum text across `src/saas` and `src/demo-env`; rows and buttons wrap instead of being cut; 44 px and 48 px tap targets kept.
- `frozenStrings.test.ts` proves no SaaS page reaches the frozen v1.1.1 strings.

**Sign-in and integrations**
- Continue with Google by redirect: OpenID Connect code flow with PKCE (S256), single-use state bound to an httpOnly cookie, nonce, full ID token checks, scopes `openid email profile` only. Google returns to `/patient.html`, never the site root; a person who is not a patient then opens their own page.
- "Sign-in and calendar" dialog in each workspace header: passkeys, Google Calendar connect and disconnect, the doctor's own room link. Drawn only when the server offers something.
- Google Calendar: booked appointments synced with neutral text; revoke on disconnect, account close and "Delete all my personal data"; a refused refresh token shows "Reconnect Google Calendar".
- $0 video fallback: the doctor's own room link (`SAAS_VIDEO_FALLBACK=doctor_link`), shown only in the join window; public Jitsi refused.
- Production sign-in with registration off: existing accounts sign in with password and authenticator; the first platform admin is made once with `python -m medbridge.saas.bootstrap create-owner`; `new-setup-link` replaces a setup link that expired unused.
- Every account email link opens a SaaS workspace page (`links.py`), never the site root, which on production is the landing page. A doctor who accepts a staff invitation lands on `doctor.html`.

**Production readiness**
- `render.production.yaml`: new services `medbridge-saas-api` and `medbridge-web`, free plans, auto deploy off, no health check path, `SAAS_ENV=prod`, `SAAS_DB_SSLMODE=verify-full`, every integration flag pinned off. Branch `saas-production` is a placeholder that Hark creates from the approved SHA at cutover ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md)).
- `prod_guard.py` start checks C1 to C9 fail closed.
- Owner-run encrypted backup, verify, restore and retention scripts in `scripts/prod/`; `neon-owner.sql` makes an owner without BYPASSRLS; `rls-check.sql`; `post-production-checks.sh`.
- D5, built and off: a read-only MedBridge Verification Clinic for the post-production checks.

## 3. Flags (all off by default)

Every flag is read by `backend/medbridge/saas/flags.py`. All are off by default, off on review unless the owner sets them, and pinned off in `render.production.yaml`. Turning one on is the owner's decision. Full table: [SAAS-ENV.md](SAAS-ENV.md).

| Flag | What it turns on |
|---|---|
| `SAAS_FLAG_PUBLIC_REGISTRATION` | Creating accounts: `off`, `invite` or `public` |
| `SAAS_FLAG_REAL_PATIENT_ONBOARDING` | Any patient or family account creation on production (staff invitations work while it is off) |
| `SAAS_FLAG_GOOGLE_SIGNIN` | Continue with Google (redirect mode with `SAAS_GOOGLE_SIGNIN_REDIRECT_URI`) |
| `SAAS_FLAG_PASSKEYS` | Passkeys |
| `SAAS_FLAG_GOOGLE_CALENDAR` | Google Calendar sync for doctors |
| `SAAS_FLAG_GOOGLE_MEET` | Meet links for video visits (needs the Calendar flag) |
| `SAAS_FLAG_RX_PATIENT_NOTIFY` | In-app prescription notice |
| `SAAS_FLAG_EMAIL_NOTIFICATIONS` | Prescription email (also needs an email sender and consent) |
| `SAAS_FLAG_RX_PUBLIC_VERIFY` | Public prescription check (the API answers 404 while off) |
| `SAAS_FLAG_RESEND_WEBHOOKS` | Resend delivery webhooks |

Related settings, also off or none by default: `SAAS_VIDEO_FALLBACK` (`none` or `doctor_link`), `SAAS_EMAIL_SENDER` (`none` on production), `PROD_VERIFICATION_ACCOUNTS` (D5). Email caps: `SAAS_EMAIL_DAILY_CAP` 100, monthly 3000, `SAAS_RX_EMAIL_DAILY_CAP` 30.

## 4. Migrations 0031 to 0044

The API applies them at start (`migrate --seed` on review, `migrate` on production). Every file is forward only and idempotent; no existing migration was edited; no existing row is changed. Numbers 0032 to 0034, 0036 to 0039 and 0042 are unused (track ranges). After 0044 the database has **87 tables** in `mb`, `mb_auth` and `mb_meta`, so run `scripts/review-backup-role.sql` again after deploying ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 2 step 4).

| File | What it adds | Tables after it |
|---|---|---|
| `0031_rx_notify.sql` | Five `mb_auth` tables (`rx_verifications`, `rx_notifications`, `rx_links`, `rx_email_settings`, `rx_webhook_events`), `rx_*` functions, consent notice rows for `email_updates` (version 2026-12-rx1); `ntf_notify_patient` replaced as `mb_definer` | 85 |
| `0035_m10_clinic_doctor_gaps.sql` | Columns `appointments.cancel_reason`, `break_glass_sessions.refused_at` and `refused_by_user_id`, `doctors.paused_at` and `paused_by_user_id`; `adm_*`, `pt_*`, `bg_*`, `dr_my_hours` functions | 85 |
| `0040_m10_google_oidc.sql` | Table `mb_auth.google_oidc_states` (hashes and sealed values only, 10-minute life) | 86 |
| `0041_m10_video_fallback.sql` | Table `mb_auth.doctor_video_links`; `doctor_link` allowed as a video provider | 87 |
| `0043_m10_rx_withdraw_replace.sql` | Columns `prescriptions.withdraw_reason`, `withdrawn_by_user_id`, `replaced_by_id`; `rx_withdraw`, `rx_replace`, a trigger on signing; consent notice version 2026-12-rx2 | 87 |
| `0044_m10_access_fixes.sql` | Column `mb_auth.gcal_connections.needs_reconnect_at`; `rx_withdraw` becomes SECURITY DEFINER with its own checks | 87 |

Checked on a fresh database (0001 to 0044 plus seeds), on a database at 0030 with older-shaped rows then upgraded, and with a non-superuser owner. A code-only rollback to `46b04e2` on a database at 0044 works locally: the old code starts, signs in and reads normally; the new tables and columns stay, unused.

## 5. CI jobs

`ci.yml` has 21 jobs; with the two matrices a full run shows 25. The full list with what each runs is in [FILES.md](FILES.md#ci-jobs-githubworkflowsciyml).

New or changed in this batch:

| Job | Why |
|---|---|
| `e2e-review-m10final` | New in `1a35c3e`: the M10 final review specs (`integ.spec.ts`, `legacy-audit.spec.ts`, `rx-notify.spec.ts`) moved out of `e2e-review` (script `npm run test:e2e:review:m10final`) |
| `e2e-saas-tablets` | New in `1a35c3e`: the `tablet-chromium` and `android-tablet` projects moved out of `e2e-saas` |
| `e2e-review`, `e2e-saas` | Smaller after the split; same tests in total, no timeout change. CI #213 on `44f584c` had stopped these two at their 25 and 30 minute limits with every test that ran passing |
| `saas-backend-nonsuperuser` | Caught the 0031 ownership defect in CI #211 (fixed with `SET LOCAL ROLE mb_definer`) |
| `render-yaml` | Now also guards `render.production.yaml` and the `scripts/prod` scripts |

Not in CI: the prescription email mode (`npm run test:e2e:review:rx-email`, needs the same-origin https layout). WebKit, iPhone and iPad run only in CI (WebKit cannot start in Hark's sandbox).

## 6. Known gaps

| # | Gap | Who | When |
|---|---|---|---|
| 1 | Real Google, Resend, passkey hardware, Calendar and Meet are tested with fakes only | owner (accounts), Hark (verify) | Owner session, review first |
| 2 | Telugu and Hindi texts are AI-written and need a human review | owner | Before real patients |
| 3 | Legal drafts in `docs/legal/` are not reviewed by a lawyer | owner, counsel | Before real patients or a public launch |
| 4 | Prescription email mode is not in CI | Hark | Could join `e2e-review-samesite` later |
| 5 | No Playwright run of the email link pages (vitest covers them with a real BroadcastChannel) | Hark, owner UAT | First production-like UAT |
| 6 | An email confirm or reset link opened in another browser asks you to open it where you asked or type the code | none (by design) | |
| 7 | A doctor's own staff account has no close route, and closes done in the database only or with the Calendar switch off delete the Google token but cannot call Google | Hark | When the staff close flow is built |
| 8 | A room link change applies to visits booked afterwards; re-sync of upcoming visits is a follow-up | Hark | Later |
| 9 | A person who is both patient and doctor and starts Google on `doctor.html` lands on `patient.html` | owner decision | |
| 10 | Prescription email goes to the patient only, never to family | owner to confirm | |
| 11 | `SAAS_FIELD_KEY` and `SAAS_TOTP_KEY` have no key id or re-encryption tool | Hark | Before real patients |
| 12 | A full GitHub Pages rollback leaves the SaaS service worker unless gate G8 (`scripts/rollback/sw-retire.js`) is approved | owner | Before cutover (recommended) |
| 13 | The script mode of Google sign-in would need a CSP change; the redirect mode needs none | none while redirect mode is kept | |
| 14 | No Playwright spec for SetupAccount, AccountInvites, CalendarReconnectNotice (vitest covers them) | Hark | Later |
| 15 | Not testable locally: Render's real edge and TLS, Neon's proxy and `sslrootcert=system`, DNS propagation | owner, Hark | Production part of the owner session |
| 16 | `SAAS_AI_DEID_ALLOWED_PROVIDERS` is read only for banned names; the retention and registration-invites APIs have no screen | Hark | M11 |
| 17 | Outside production MedBridge accepts only `@example.test` addresses (`accounts.py`, `mailer.py`), so on review a real Google test account cannot create or link an account and no real inbox gets MedBridge email | owner, Hark | Shown fully only on production |
| 18 | The rehearsal audit summary line is empty (the owner login cannot read the audit log; database tests prove the rows) | none | |

The documentation gaps listed for M11 (FILES.md, backup table counts, ADMIN-WORKSPACE section 8, the `saas-production` branch note) are closed on branch `saas-m10-docs-final`.
