# API

The MedBridge SaaS API is a FastAPI app (`backend/medbridge/saas/app.py`, `create_app()`), served under `/api/v2` on the same site as the web pages (the static site rewrites `/api/*` to the API service). OpenAPI title: "MedBridge AI SaaS API (M1, synthetic data only)", version `2.0.0-m1`.

- [openapi.json](openapi.json): every flag off (the default and the production Blueprint): 197 paths, 216 routes including docs and static helpers.
- [openapi-flags-on.json](openapi-flags-on.json): with the feature flags turned on: 264 paths, 297 routes. 81 routes exist only when their flag is on; with the flag off they answer 404.

Both files were generated on 2026-12-29 from `saas-rc-cleanup` with `rc/tools/routes_dump.py` (env `test`, no database, no secrets). The live API does not serve `/openapi.json` or `/api/v2/docs` on review or production (only in `dev` and `test`).

## 1. Conventions

- **Sign-in**: `Authorization: Bearer <access token>` (10-minute token kept in memory by the page). The refresh token is an httpOnly, SameSite=Strict cookie; `POST /api/v2/auth/refresh` rotates it and needs the CSRF value.
- **Tenant**: the platform tenant is the default. Clinic routes take the clinic from the signed-in membership; some M1 routes accept `X-MB-Tenant`.
- **Second step and step-up**: staff always need an authenticator (or passkey). Sensitive actions need a fresh identity check within 5 minutes (`stepup.py`): the API answers `403` with error `step_up_required` and the page asks for a code.
- **Idempotency**: booking and rebooking require an `Idempotency-Key` header; a replay with the same key and body returns the same result.
- **Errors**: JSON problem bodies with a stable `error` code (for example `forbidden`, `not_found`, `consent_required`, `refused`, `step_up_required`, `google_invalid`). Database refusals map to 403, 404 or 409.
- **Rate limits**: per account and per IP (the client IP comes only from trusted proxies, `SAAS_TRUSTED_PROXIES`).
- **Health**: `GET /api/v2/health` reports the service and the database state without signing in.

## 2. Routes

Columns: **Needs** lists the permission codes the handler checks with `need()` (empty means the workspace wall or a sign-in check inside the handler decides); **MFA / step-up** marks handlers that call `require_mfa` or a fresh-identity check; **Available** says `always` or the flag that mounts it.

### `(outside /api/v2)`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/docs/oauth2-redirect` |  |  |  | always |
| GET | `/openapi.json` |  |  |  | always |

### `account`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/account/close` | Permanently delete my account: all my personal data, then the sign-in itself (every session ends). |  |  | always |

### `admin`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/admin/analytics` |  |  |  | always |
| GET | `/api/v2/admin/applications` |  |  |  | SAAS_FLAG_DOCTOR_APPLICATIONS / SAAS_FLAG_CLINIC_APPLICATIONS |
| POST | `/api/v2/admin/applications/{aid}/decision` |  |  |  | SAAS_FLAG_DOCTOR_APPLICATIONS / SAAS_FLAG_CLINIC_APPLICATIONS |
| GET | `/api/v2/admin/applications/{aid}/documents` |  |  |  | SAAS_FLAG_PROFESSIONAL_ONBOARDING |
| GET | `/api/v2/admin/applications/{aid}/documents/{doc_id}` |  |  |  | SAAS_FLAG_PROFESSIONAL_ONBOARDING |
| GET | `/api/v2/admin/appointments` |  | appointment.read | MFA | always |
| POST | `/api/v2/admin/appointments/{aid}/check-in` |  |  |  | always |
| POST | `/api/v2/admin/appointments/{aid}/status` |  |  |  | always |
| GET | `/api/v2/admin/audit` |  |  |  | always |
| GET | `/api/v2/admin/audit/export` |  |  |  | always |
| GET | `/api/v2/admin/audit/verify` |  |  | MFA | always |
| GET | `/api/v2/admin/billing/payments` |  |  |  | always |
| GET | `/api/v2/admin/break-glass` |  |  |  | always |
| POST | `/api/v2/admin/break-glass/{bid}/end` |  |  |  | always |
| POST | `/api/v2/admin/break-glass/{bid}/review` |  |  |  | always |
| GET | `/api/v2/admin/clinics` |  |  |  | always |
| POST | `/api/v2/admin/clinics` |  |  |  | always |
| PUT | `/api/v2/admin/clinics/{cid}` |  |  |  | always |
| POST | `/api/v2/admin/credits/adjust` |  |  |  | SAAS_FLAG_CREDITS |
| GET | `/api/v2/admin/doctors` |  |  |  | always |
| GET | `/api/v2/admin/doctors/{did}/checks` |  |  |  | always |
| POST | `/api/v2/admin/doctors/{did}/pause` |  |  |  | always |
| PUT | `/api/v2/admin/doctors/{did}/profile` |  |  |  | always |
| POST | `/api/v2/admin/doctors/{did}/status` |  |  |  | always |
| POST | `/api/v2/admin/doctors/{did}/submit` |  |  |  | always |
| POST | `/api/v2/admin/doctors/{did}/verification-checks` |  |  |  | always |
| POST | `/api/v2/admin/doctors/{did}/verify` |  |  |  | always |
| GET | `/api/v2/admin/feature-requests` |  |  |  | always |
| POST | `/api/v2/admin/feature-requests` |  |  |  | always |
| GET | `/api/v2/admin/flags` |  |  |  | always |
| DELETE | `/api/v2/admin/flags/{key}` |  |  |  | always |
| PUT | `/api/v2/admin/flags/{key}` |  |  |  | always |
| POST | `/api/v2/admin/invitations/{iid}/revoke` |  |  |  | always |
| GET | `/api/v2/admin/members` |  |  |  | always |
| POST | `/api/v2/admin/members/invite` |  |  |  | always |
| POST | `/api/v2/admin/members/self-doctor` | P3 (assessment section 6, decision 8, recommended option): "Add yourself as a doctor of this clinic". |  |  | always |
| POST | `/api/v2/admin/members/{mid}/status` |  |  |  | always |
| GET | `/api/v2/admin/overview` |  |  |  | always |
| POST | `/api/v2/admin/payments/{pid}/refund` |  |  |  | always |
| GET | `/api/v2/admin/pilot/accounts` |  |  |  | always |
| POST | `/api/v2/admin/pilot/accounts/{uid}/revoke` | Sign-in off for a pilot account (or an M14 test-window patient): status suspended, every session, |  |  | always |
| GET | `/api/v2/admin/plans` |  |  |  | SAAS_FLAG_CREDITS |
| POST | `/api/v2/admin/plans` |  |  |  | SAAS_FLAG_CREDITS |
| GET | `/api/v2/admin/platform/accounts/{uid}` |  |  |  | always |
| GET | `/api/v2/admin/platform/accounts/{uid}/activity` |  |  |  | always |
| GET | `/api/v2/admin/platform/accounts/{uid}/deletion` |  |  |  | always |
| POST | `/api/v2/admin/platform/accounts/{uid}/deletion` |  |  |  | always |
| POST | `/api/v2/admin/platform/deletions/{did}/cancel` |  |  |  | always |
| POST | `/api/v2/admin/platform/deletions/{did}/finish` |  |  |  | always |
| POST | `/api/v2/admin/platform/lifecycle/{kind}/bulk-archive` |  |  |  | always |
| POST | `/api/v2/admin/platform/lifecycle/{kind}/{rid}` |  |  |  | always |
| GET | `/api/v2/admin/platform/lists/{kind}` |  |  |  | always |
| GET | `/api/v2/admin/platform/providers` |  |  |  | always |
| GET | `/api/v2/admin/platform/registration` |  |  |  | always |
| PUT | `/api/v2/admin/platform/registration` |  |  |  | always |
| GET | `/api/v2/admin/platform/retention` |  |  |  | always |
| POST | `/api/v2/admin/platform/retention/sweep` |  |  |  | always |
| POST | `/api/v2/admin/platform/test-data/delete` |  |  |  | always |
| POST | `/api/v2/admin/platform/test-data/preview` |  |  |  | always |
| GET | `/api/v2/admin/pricing/versions` |  |  |  | SAAS_FLAG_CREDITS |
| POST | `/api/v2/admin/pricing/versions` |  |  |  | SAAS_FLAG_CREDITS |
| POST | `/api/v2/admin/pricing/versions/{vid}/approve` |  |  |  | SAAS_FLAG_CREDITS |
| GET | `/api/v2/admin/promos` |  |  |  | SAAS_FLAG_CREDITS |
| POST | `/api/v2/admin/promos` |  |  |  | SAAS_FLAG_CREDITS |
| GET | `/api/v2/admin/queue` |  |  |  | always |
| POST | `/api/v2/admin/refunds` |  |  |  | SAAS_FLAG_CREDITS |
| GET | `/api/v2/admin/schedules` |  |  |  | always |
| POST | `/api/v2/admin/schedules` |  |  |  | always |
| POST | `/api/v2/admin/schedules/exceptions` |  |  |  | always |
| DELETE | `/api/v2/admin/schedules/exceptions/{eid}` |  |  |  | always |
| POST | `/api/v2/admin/schedules/generate` |  |  |  | always |
| PUT | `/api/v2/admin/schedules/{sid}` |  |  |  | always |
| POST | `/api/v2/admin/schedules/{sid}/open-times` |  |  |  | always |
| POST | `/api/v2/admin/schedules/{sid}/remove` |  |  |  | always |
| POST | `/api/v2/admin/slots/{sid}/block` |  |  |  | always |
| GET | `/api/v2/admin/subscription` |  |  |  | always |
| GET | `/api/v2/admin/tenants` |  |  |  | always |
| POST | `/api/v2/admin/tenants` |  |  |  | always |
| POST | `/api/v2/admin/tenants/{tid}/status` |  |  |  | always |

### `applications`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/applications/clinic` |  |  |  | SAAS_FLAG_DOCTOR_APPLICATIONS / SAAS_FLAG_CLINIC_APPLICATIONS |
| POST | `/api/v2/applications/doctor` |  |  |  | SAAS_FLAG_DOCTOR_APPLICATIONS / SAAS_FLAG_CLINIC_APPLICATIONS |

### `appointments`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/appointments/{aid}/calendar.ics` |  |  | MFA | always |
| GET | `/api/v2/appointments/{aid}/join` |  |  | MFA | always |

### `assistant`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/assistant/ask` |  |  |  | always |

### `auth`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/auth/google/link` | Link Google to an existing account only after that account's own sign-in: password (+ its |  |  | SAAS_FLAG_GOOGLE_SIGNIN |
| POST | `/api/v2/auth/google/nonce` |  |  |  | SAAS_FLAG_GOOGLE_SIGNIN |
| POST | `/api/v2/auth/google/signin` |  |  |  | SAAS_FLAG_GOOGLE_SIGNIN |
| POST | `/api/v2/auth/login/email-code` |  |  |  | SAAS_FLAG_EMAIL_CODE_SIGNIN |
| POST | `/api/v2/auth/login/verify` |  |  |  | SAAS_FLAG_EMAIL_CODE_SIGNIN |
| POST | `/api/v2/auth/logout` | Ends the session server-side and clears both cookies. M9 DEC-7: works with the access token, |  |  | always |
| POST | `/api/v2/auth/mfa/enrol` |  |  | step-up | always |
| POST | `/api/v2/auth/mfa/remove` |  |  | step-up | SAAS_FLAG_EMAIL_CODE_SIGNIN |
| POST | `/api/v2/auth/mfa/verify` |  |  |  | always |
| GET | `/api/v2/auth/options` |  |  |  | always |
| POST | `/api/v2/auth/otp/start` |  |  |  | always |
| POST | `/api/v2/auth/otp/verify` |  |  |  | always |
| GET | `/api/v2/auth/passkeys` |  |  |  | SAAS_FLAG_PASSKEYS |
| POST | `/api/v2/auth/passkeys/login/options` |  |  |  | SAAS_FLAG_PASSKEYS |
| POST | `/api/v2/auth/passkeys/login/verify` |  |  |  | SAAS_FLAG_PASSKEYS |
| POST | `/api/v2/auth/passkeys/reauth/options` |  |  |  | SAAS_FLAG_PASSKEYS |
| POST | `/api/v2/auth/passkeys/reauth/verify` |  |  |  | SAAS_FLAG_PASSKEYS |
| POST | `/api/v2/auth/passkeys/register/options` |  |  |  | SAAS_FLAG_PASSKEYS |
| POST | `/api/v2/auth/passkeys/register/verify` |  |  |  | SAAS_FLAG_PASSKEYS |
| POST | `/api/v2/auth/passkeys/{kid}/remove` |  |  | step-up | SAAS_FLAG_PASSKEYS |
| POST | `/api/v2/auth/reauth/start` | Confirm it is you: an authenticator code if one is set up, else a new code to your own email. |  |  | always |
| POST | `/api/v2/auth/reauth/verify` |  |  |  | always |
| POST | `/api/v2/auth/refresh` | S7: refresh token only from the httpOnly cookie, and only with the CSRF header. |  |  | always |
| POST | `/api/v2/auth/resume` | Login latency (2026-12-27): /auth/session and /auth/refresh in one call after a page load, with the |  |  | always |
| POST | `/api/v2/auth/session` | M9 DEC-7: after a page reload the web app has no CSRF value (memory only). This returns the |  |  | always |
| POST | `/api/v2/auth/sessions/revoke-others` | M9 DEC-7: sign out everywhere else. Every other session of this person ends at once (their |  |  | always |

### `break-glass`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/break-glass` |  | break_glass.request |  | always |
| POST | `/api/v2/break-glass/{bid}/approve` |  | break_glass.request |  | always |

### `care-plan`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| DELETE | `/api/v2/care-plan/{cid}` | UAT fix (owner item 1): the doctor removes a care plan item while its note is still unsigned. Once | encounter.write |  | always |
| POST | `/api/v2/care-plan/{cid}/status` |  |  | MFA | always |

### `clinic`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/clinic/records/{kind}/{rid}/keep` |  |  |  | always |
| PUT | `/api/v2/clinic/retention` |  |  |  | always |

### `consent-notices`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/consent-notices` |  |  |  | always |

### `consents`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/consents` |  |  |  | always |
| POST | `/api/v2/consents` |  | consent.manage | step-up | always |
| POST | `/api/v2/consents/{cid}/withdraw` |  | consent.manage | step-up | always |

### `credits`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/credits/balance` |  |  |  | SAAS_FLAG_CREDITS |
| POST | `/api/v2/credits/topups` |  |  |  | SAAS_FLAG_CREDITS |
| GET | `/api/v2/credits/transactions` |  |  |  | SAAS_FLAG_CREDITS |

### `dev`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/dev/mailbox` |  |  |  | always |
| GET | `/api/v2/dev/outbox` |  |  |  | always |

### `devices`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/devices` |  |  |  | always |
| POST | `/api/v2/devices/{device_id}/revoke` |  |  |  | always |

### `directory`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/directory/doctors` |  |  |  | always |
| GET | `/api/v2/directory/doctors/{did}/slots` |  |  |  | always |

### `docs`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/docs` |  |  |  | always |

### `doctor`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/doctor/dashboard` |  | encounter.read |  | always |
| PATCH | `/api/v2/doctor/messaging-settings` |  |  |  | SAAS_FLAG_MESSAGING |
| GET | `/api/v2/doctor/my-hours` |  |  |  | always |
| GET | `/api/v2/doctor/patients` |  | profile.read |  | always |
| GET | `/api/v2/doctor/patients/{pid}/record` |  | encounter.read |  | always |
| GET | `/api/v2/doctor/patients/{pid}/voice-summaries` |  |  |  | SAAS_FLAG_VOICE_ASSISTANT |
| GET | `/api/v2/doctor/patients/{pid}/voice-summaries/{sid}` |  |  |  | SAAS_FLAG_VOICE_ASSISTANT |
| GET | `/api/v2/doctor/shared-documents` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| GET | `/api/v2/doctor/step-up` | UAT fix (owner item 1, Sign note): how long the doctor's last authenticator check stays fresh. The |  |  | always |

### `documents`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/documents/share` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| DELETE | `/api/v2/documents/{doc_id}` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| GET | `/api/v2/documents/{doc_id}` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| PATCH | `/api/v2/documents/{doc_id}` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| GET | `/api/v2/documents/{doc_id}/content` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| POST | `/api/v2/documents/{doc_id}/restore` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |

### `emergency`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/emergency/detect` | M16 UAT-02 (owner, 2026-12-24): a SUGGESTED country for the emergency numbers, from the edge's |  |  | always |
| GET | `/api/v2/emergency/service` | UAT 2026-12-19 (owner item 5): the configured service country and its emergency numbers, for the |  |  | always |

### `encounters`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/encounters` |  | encounter.write |  | always |
| GET | `/api/v2/encounters/{eid}/attachments` |  |  | MFA | always |
| POST | `/api/v2/encounters/{eid}/attachments` |  | reports.read |  | always |
| POST | `/api/v2/encounters/{eid}/care-plan` |  | encounter.write |  | always |
| POST | `/api/v2/encounters/{eid}/close` |  | encounter.write |  | always |
| POST | `/api/v2/encounters/{eid}/note-draft` |  | note.ai_draft.create |  | always |
| POST | `/api/v2/encounters/{eid}/notes` |  | encounter.write |  | always |
| POST | `/api/v2/encounters/{eid}/problems` |  | encounter.write |  | always |
| POST | `/api/v2/encounters/{eid}/recording-consent` |  | note.ai_draft.create |  | always |
| POST | `/api/v2/encounters/{eid}/recording-consent/withdraw` |  |  |  | always |
| POST | `/api/v2/encounters/{eid}/rx-draft` |  | rx.draft.create |  | always |
| POST | `/api/v2/encounters/{eid}/transcript` |  |  |  | always |
| POST | `/api/v2/encounters/{eid}/transcript-audio` | Real speech-to-text with self-hosted faster-whisper (MIT) when SCRIBE_TRANSCRIBER=whisper_self. |  |  | always |
| POST | `/api/v2/encounters/{eid}/vitals` |  | encounter.write |  | always |

### `family`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/family/links/{lid}/accept` |  |  |  | always |
| GET | `/api/v2/family/people` |  |  |  | always |

### `family-links`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/family-links` |  | family.link.manage | step-up | always |
| POST | `/api/v2/family-links/{lid}/accept` |  |  |  | always |
| POST | `/api/v2/family-links/{lid}/revoke` |  |  | step-up | always |
| POST | `/api/v2/family-links/{lid}/scopes` |  | family.link.manage | step-up | always |

### `fhir`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/fhir/import-check` |  |  | MFA | always |

### `grants`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/grants/{gid}/revoke` |  |  | step-up | always |

### `health`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/health` | Cheap liveness + database read for the host's health check. Writes nothing, no auth. |  |  | always |

### `health-info`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/health-info` |  |  |  | always |

### `integrations`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/integrations` |  |  | MFA | always |

### `me`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/me` |  |  |  | always |
| GET | `/api/v2/me/invitations` |  |  |  | always |
| POST | `/api/v2/me/invitations/{iid}/accept` |  |  |  | always |
| GET | `/api/v2/me/notifications` |  |  |  | always |
| POST | `/api/v2/me/notifications/{nid}/read` |  |  |  | always |
| GET | `/api/v2/me/pilot` |  |  |  | always |
| POST | `/api/v2/me/pilot/accept` |  |  |  | always |

### `medicine-catalog`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/medicine-catalog` |  |  |  | always |

### `medicine-info`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/medicine-info` | Uses, side effects and warnings for one medicine name (dose sentences hidden). Only the name goes |  |  | always |

### `messaging`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/messaging/doctors` |  |  |  | SAAS_FLAG_MESSAGING |

### `notes`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| PUT | `/api/v2/notes/{nid}` |  | encounter.write |  | always |
| POST | `/api/v2/notes/{nid}/amend` |  | encounter.write |  | always |
| POST | `/api/v2/notes/{nid}/approve` |  | note.approve |  | always |

### `onboarding`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/onboarding` |  |  |  | SAAS_FLAG_PROFESSIONAL_ONBOARDING |
| DELETE | `/api/v2/onboarding/documents/{doc_id}` |  |  |  | SAAS_FLAG_PROFESSIONAL_ONBOARDING |
| GET | `/api/v2/onboarding/documents/{doc_id}` |  |  |  | SAAS_FLAG_PROFESSIONAL_ONBOARDING |
| PUT | `/api/v2/onboarding/{kind}` |  |  |  | SAAS_FLAG_PROFESSIONAL_ONBOARDING |
| GET | `/api/v2/onboarding/{kind}/documents` |  |  |  | SAAS_FLAG_PROFESSIONAL_ONBOARDING |
| POST | `/api/v2/onboarding/{kind}/documents` |  |  |  | SAAS_FLAG_PROFESSIONAL_ONBOARDING |
| POST | `/api/v2/onboarding/{kind}/submit` |  |  |  | SAAS_FLAG_PROFESSIONAL_ONBOARDING |

### `patient`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/patient/appointments/{aid}/cancel` |  |  |  | always |
| POST | `/api/v2/patient/appointments/{aid}/rebook` |  |  |  | always |
| POST | `/api/v2/patient/appointments/{aid}/reschedule` | Message a Doctor milestone (0062): move a confirmed future visit to another open time of the same doctor. |  |  | always |
| POST | `/api/v2/patient/ask` |  |  |  | always |
| POST | `/api/v2/patient/consents/{cid}/withdraw` |  |  |  | always |
| GET | `/api/v2/patient/data-rights` | What a delete keeps for this person, shown before they decide. |  |  | always |
| GET | `/api/v2/patient/data-rights/exceptions` | O3: what a delete cannot remove at once, and why (static policy; the counts are in /data-rights). |  |  | always |
| GET | `/api/v2/patient/emergency` |  |  |  | always |
| POST | `/api/v2/patient/emergency-access/{bid}/refuse` |  |  |  | always |
| POST | `/api/v2/patient/erase-all` | Delete all my personal data: every person the caller owns or looks after. The sign-in stays. |  |  | always |
| POST | `/api/v2/patient/family/{lid}/revoke` |  |  |  | always |
| POST | `/api/v2/patient/family/{lid}/scopes` |  |  |  | always |
| POST | `/api/v2/patient/grants/{gid}/revoke` |  |  |  | always |
| DELETE | `/api/v2/patient/medicines/{mid}` |  |  |  | always |
| POST | `/api/v2/patient/medicines/{mid}/reminder` |  |  |  | always |
| GET | `/api/v2/patient/profiles` |  |  |  | always |
| POST | `/api/v2/patient/profiles` |  |  |  | always |
| POST | `/api/v2/patient/reports/{rid}/delete` |  |  |  | always |
| POST | `/api/v2/patient/values/{vid}/correct` |  |  |  | always |
| GET | `/api/v2/patient/voice/options` |  |  |  | SAAS_FLAG_VOICE_ASSISTANT |
| GET | `/api/v2/patient/which-doctor/options` |  |  |  | SAAS_FLAG_WHICH_DOCTOR |
| GET | `/api/v2/patient/{pid}/access-history` |  |  |  | always |
| GET | `/api/v2/patient/{pid}/appointments` |  |  |  | always |
| POST | `/api/v2/patient/{pid}/appointments` |  |  |  | always |
| GET | `/api/v2/patient/{pid}/consents` |  |  |  | always |
| POST | `/api/v2/patient/{pid}/consents` |  |  |  | always |
| GET | `/api/v2/patient/{pid}/documents` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| POST | `/api/v2/patient/{pid}/documents` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| POST | `/api/v2/patient/{pid}/erase` | Delete one person: the person themself or the guardian of a family profile (the database checks). |  |  | always |
| POST | `/api/v2/patient/{pid}/erase-items` | Delete parts of one person's records: reports, medicines, readings, chats. |  |  | always |
| GET | `/api/v2/patient/{pid}/family` |  |  |  | always |
| POST | `/api/v2/patient/{pid}/family/invite` |  |  |  | always |
| GET | `/api/v2/patient/{pid}/folders` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| POST | `/api/v2/patient/{pid}/folders` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| DELETE | `/api/v2/patient/{pid}/folders/{fid}` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| PATCH | `/api/v2/patient/{pid}/folders/{fid}` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| GET | `/api/v2/patient/{pid}/grants` |  |  |  | always |
| GET | `/api/v2/patient/{pid}/history` | P5.5 connected history, read only. pt_records checks the relation (a stranger gets not_found), the |  |  | SAAS_FLAG_CONNECTED_HISTORY |
| GET | `/api/v2/patient/{pid}/home` |  |  |  | always |
| POST | `/api/v2/patient/{pid}/import` | Add what the person ticked from a backup file the browser read. The file itself is never sent. |  | MFA | always |
| GET | `/api/v2/patient/{pid}/medicines` |  |  |  | always |
| POST | `/api/v2/patient/{pid}/medicines` |  |  |  | always |
| POST | `/api/v2/patient/{pid}/medicines/save` |  |  |  | always |
| GET | `/api/v2/patient/{pid}/profile` |  |  |  | always |
| PUT | `/api/v2/patient/{pid}/profile` |  |  |  | always |
| GET | `/api/v2/patient/{pid}/records` |  |  |  | always |
| POST | `/api/v2/patient/{pid}/reports` |  |  |  | always |
| GET | `/api/v2/patient/{pid}/rx-email` |  |  |  | always |
| PUT | `/api/v2/patient/{pid}/rx-email` |  |  |  | always |
| GET | `/api/v2/patient/{pid}/storage` |  |  |  | SAAS_FLAG_RECORDS_LIBRARY |
| POST | `/api/v2/patient/{pid}/symptoms` | Red flags first and the follow-up questions; nothing is stored (one audit row with codes). |  |  | SAAS_FLAG_WHICH_DOCTOR |
| POST | `/api/v2/patient/{pid}/voice/finish` |  |  |  | SAAS_FLAG_VOICE_ASSISTANT |
| POST | `/api/v2/patient/{pid}/voice/turn` |  |  |  | SAAS_FLAG_VOICE_ASSISTANT |
| POST | `/api/v2/patient/{pid}/voice/{sid}/outcome` |  |  |  | SAAS_FLAG_VOICE_ASSISTANT |
| DELETE | `/api/v2/patient/{pid}/voice/{sid}/summary` |  |  |  | SAAS_FLAG_VOICE_ASSISTANT |
| GET | `/api/v2/patient/{pid}/voice/{sid}/summary` |  |  |  | SAAS_FLAG_VOICE_ASSISTANT |
| POST | `/api/v2/patient/{pid}/voice/{sid}/summary` |  |  |  | SAAS_FLAG_VOICE_ASSISTANT |
| POST | `/api/v2/patient/{pid}/which-doctor` |  |  |  | SAAS_FLAG_WHICH_DOCTOR |
| POST | `/api/v2/patient/{pid}/which-doctor/{sid}/outcome` |  |  |  | SAAS_FLAG_WHICH_DOCTOR |

### `patients`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/patients/{pid}` |  | profile.read | MFA | always |
| GET | `/api/v2/patients/{pid}/access-history` |  |  |  | always |
| GET | `/api/v2/patients/{pid}/appointments` |  |  | MFA | always |
| GET | `/api/v2/patients/{pid}/clinical` |  | encounter.read | MFA | always |
| GET | `/api/v2/patients/{pid}/fhir` |  |  | MFA | always |
| GET | `/api/v2/patients/{pid}/medicines` |  |  | MFA | always |
| GET | `/api/v2/patients/{pid}/reports` |  |  | MFA | always |
| GET | `/api/v2/patients/{pid}/timeline` |  | encounter.read | MFA | always |
| POST | `/api/v2/patients/{pid}/vitals` |  |  |  | always |

### `prescriptions`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/prescriptions` |  | rx.draft.create |  | always |
| PUT | `/api/v2/prescriptions/{rid}` |  | rx.draft.create |  | always |
| POST | `/api/v2/prescriptions/{rid}/approve` |  | rx.approve |  | always |
| GET | `/api/v2/prescriptions/{rid}/checks` |  |  |  | always |
| POST | `/api/v2/prescriptions/{rid}/issue` |  | rx.approve |  | always |
| POST | `/api/v2/prescriptions/{rid}/items` |  | rx.draft.create |  | always |
| DELETE | `/api/v2/prescriptions/{rid}/items/{iid}` |  | rx.draft.create |  | always |
| POST | `/api/v2/prescriptions/{rid}/items/{iid}/review` |  | rx.draft.create |  | always |
| GET | `/api/v2/prescriptions/{rid}/notify-status` |  |  | MFA | always |
| GET | `/api/v2/prescriptions/{rid}/pdf` |  |  | MFA | always |
| POST | `/api/v2/prescriptions/{rid}/replace` |  | rx.draft.create |  | always |
| POST | `/api/v2/prescriptions/{rid}/review` |  | rx.draft.create |  | always |
| GET | `/api/v2/prescriptions/{rid}/verification` |  |  | MFA | always |
| POST | `/api/v2/prescriptions/{rid}/withdraw` |  | rx.approve |  | always |

### `problems`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| PUT | `/api/v2/problems/{rid}` |  |  |  | always |

### `promo`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/promo/redeem` |  |  |  | SAAS_FLAG_CREDITS |

### `referrals`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/referrals` |  |  |  | SAAS_FLAG_CREDITS |

### `rx-email`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/rx-email/optout` |  |  |  | always |
| POST | `/api/v2/rx-email/optout` |  |  |  | always |

### `rx-links`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/rx-links/redeem` |  |  | MFA, step-up | always |

### `subscriptions`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/subscriptions` |  |  |  | SAAS_FLAG_CREDITS |
| POST | `/api/v2/subscriptions` |  |  |  | SAAS_FLAG_CREDITS |

### `threads`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/threads` |  |  |  | SAAS_FLAG_MESSAGING |
| POST | `/api/v2/threads` |  |  |  | SAAS_FLAG_MESSAGING |
| GET | `/api/v2/threads/{tid}` |  |  |  | SAAS_FLAG_MESSAGING |
| POST | `/api/v2/threads/{tid}/messages` |  |  |  | SAAS_FLAG_MESSAGING |
| POST | `/api/v2/threads/{tid}/read` |  |  |  | SAAS_FLAG_MESSAGING |
| POST | `/api/v2/threads/{tid}/report` |  |  |  | SAAS_FLAG_MESSAGING |

### `verify`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/verify/prescription/{rid}` |  |  |  | always |
| GET | `/api/v2/verify/rx/{code}` |  |  |  | always |

### `webhooks`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| POST | `/api/v2/webhooks/razorpay` |  |  |  | SAAS_FLAG_CREDITS |
| POST | `/api/v2/webhooks/resend` |  |  |  | always |
| POST | `/api/v2/webhooks/stripe` |  |  |  | SAAS_FLAG_CREDITS |

### `workspaces`

| Method | Path | Summary | Needs | MFA / step-up | Available |
|---|---|---|---|---|---|
| GET | `/api/v2/workspaces/{ws}` |  |  | MFA | always |

Some routes are also limited by environment rather than a flag (for example `/api/v2/auth/review/*` exists only with `SAAS_ENV=review`, `/api/v2/auth/verification/login` only on production with `PROD_VERIFICATION_ACCOUNTS=on`, and the email code routes answer 404 on review and production unless the pilot email code flag is on). The route lists above come from env `test`; see `docs/handover/ARCHITECTURE.md` section 13.3 for the sign-in matrix.

