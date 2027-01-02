# Database

MedBridge SaaS runs on PostgreSQL 16 (Neon Free in production, a Render free database on the review site, a local server or the CI `postgres:16` service elsewhere). This page is generated from the catalog of a fresh database with every migration applied and the synthetic seed loaded (saas-rc-cleanup, 2026-12-29), so the counts are measured, not estimated. Synthetic data only; nothing here is a statement of HIPAA, DPDP or clinical compliance.

## 1. Schemas

| Schema | Tables | Functions | What it holds |
|---|---|---|---|
| `mb` | 80 | 402 | Tenant data: accounts, clinics, patients, clinical records, scheduling, audit. Every table has row level security, forced. |
| `mb_auth` | 28 | 2 | Sign-in secrets: sessions, refresh tokens, authenticator factors, passkeys, email tokens, Google state, prescription links. No RLS; only the `mb_auth` role (and the definer) is granted it, `mb_app` has no access. |
| `mb_gate` | 1 | 0 | The restore seal (`restore_seal`): a database restored from a backup stays sealed until deletions and revocations since the backup are replayed. |
| `mb_meta` | 1 | 1 | `schema_migrations` (one row per applied migration or seed file, with its SHA-256) and the definer helper. |

Totals: 110 tables (80 in `mb`, 28 in `mb_auth`, 1 in `mb_gate`, 1 in `mb_meta`), 72 with row level security (all forced: 72), 283 foreign keys, 4 views (`mb.v_appointments_admin`, `mb.v_doctor_directory`, `mb.v_exportable_notes`, `mb.v_exportable_prescriptions`).

## 2. Tables by module (schema `mb`)

Columns: number of columns; Policies: RLS policies; Created by: the first migration that creates the table.

### Tenancy, accounts and roles

| Table | Columns | RLS | Policies | Created by |
|---|---|---|---|---|
| `tenants` | 11 | forced | 6 | `0001_core_schema.sql` |
| `users` | 11 | forced | 5 | `0001_core_schema.sql` |
| `memberships` | 9 | forced | 6 | `0001_core_schema.sql` |
| `roles` | 4 | off (reference data) | 0 | `0001_core_schema.sql` |
| `permissions` | 2 | off (reference data) | 0 | `0001_core_schema.sql` |
| `role_permissions` | 3 | off (reference data) | 0 | `0001_core_schema.sql` |
| `member_invitations` | 13 | forced | 2 | `0013_clinic_admin_workspace.sql` |
| `user_devices` | 11 | forced | 3 | `0001_core_schema.sql` |
| `tenant_subscriptions` | 10 | forced | 3 | `0001_core_schema.sql` |
| `plans` | 6 | off (reference data) | 0 | `0001_core_schema.sql` |
| `plan_features` | 4 | off (reference data) | 0 | `0001_core_schema.sql` |
| `feature_flags` | 3 | off (reference data) | 0 | `0001_core_schema.sql` |
| `flag_overrides` | 7 | forced | 3 | `0001_core_schema.sql` |
| `admin_record_state` | 9 | forced | 1 | `0058_p4_2_admin_lifecycle.sql` |

### Clinics, doctors and verification

| Table | Columns | RLS | Policies | Created by |
|---|---|---|---|---|
| `clinics` | 10 | forced | 2 | `0001_core_schema.sql` |
| `clinic_doctors` | 4 | forced | 2 | `0001_core_schema.sql` |
| `clinic_settings` | 10 | forced | 2 | `0013_clinic_admin_workspace.sql` |
| `doctors` | 19 | forced | 4 | `0001_core_schema.sql` |
| `doctor_verifications` | 12 | forced | 3 | `0001_core_schema.sql` |
| `onboarding_applications` | 13 | forced | 4 | `0052_m12_onboarding_applications.sql` |
| `onboarding_application_approvals` | 4 | forced | 1 | `0056_m15_pilot_and_two_admin_clinic.sql` |
| `onboarding_documents` | 11 | forced | 1 | `0055_m13_onboarding_documents.sql` |
| `onboarding_drafts` | 5 | forced | 1 | `0054_m13_professional_onboarding.sql` |

### Patients, family and consent

| Table | Columns | RLS | Policies | Created by |
|---|---|---|---|---|
| `patients` | 18 | forced | 4 | `0001_core_schema.sql` |
| `family_links` | 15 | forced | 5 | `0001_core_schema.sql` |
| `consents` | 13 | forced | 7 | `0001_core_schema.sql` |
| `consent_notices` | 8 | off (reference data) | 0 | `0003_rbac_consent_guards.sql` |
| `access_grants` | 16 | forced | 5 | `0001_core_schema.sql` |
| `recording_consents` | 9 | forced | 4 | `0004_clinical.sql` |
| `break_glass_sessions` | 13 | forced | 4 | `0001_core_schema.sql` |

### Scheduling

| Table | Columns | RLS | Policies | Created by |
|---|---|---|---|---|
| `schedules` | 14 | forced | 2 | `0001_core_schema.sql` |
| `schedule_exceptions` | 8 | forced | 2 | `0013_clinic_admin_workspace.sql` |
| `slots` | 12 | forced | 4 | `0001_core_schema.sql` |
| `appointments` | 21 | forced | 5 | `0001_core_schema.sql` |
| `appointment_checkins` | 9 | forced | 2 | `0013_clinic_admin_workspace.sql` |
| `reminders` | 14 | forced | 5 | `0001_core_schema.sql` |

### Clinical records

| Table | Columns | RLS | Policies | Created by |
|---|---|---|---|---|
| `encounters` | 15 | forced | 4 | `0001_core_schema.sql` |
| `encounter_attachments` | 9 | forced | 3 | `0007_problems_vitals_documents.sql` |
| `clinical_notes` | 22 | forced | 7 | `0001_core_schema.sql` |
| `scribe_transcripts` | 14 | forced | 4 | `0004_clinical.sql` |
| `prescriptions` | 29 | forced | 7 | `0001_core_schema.sql` |
| `prescription_items` | 16 | forced | 5 | `0001_core_schema.sql` |
| `patient_medications` | 18 | forced | 4 | `0001_core_schema.sql` |
| `patient_allergies` | 7 | forced | 4 | `0004_clinical.sql` |
| `patient_problems` | 13 | forced | 4 | `0007_problems_vitals_documents.sql` |
| `patient_vitals` | 10 | forced | 4 | `0007_problems_vitals_documents.sql` |
| `care_plan_items` | 13 | forced | 6 | `0004_clinical.sql` |
| `medicine_catalog` | 14 | off (reference data) | 0 | `0001_core_schema.sql` |
| `medicine_interactions` | 5 | off (reference data) | 0 | `0004_clinical.sql` |

### Reports, documents and AI

| Table | Columns | RLS | Policies | Created by |
|---|---|---|---|---|
| `reports` | 12 | forced | 4 | `0001_core_schema.sql` |
| `report_values` | 19 | forced | 3 | `0001_core_schema.sql` |
| `documents` | 31 | forced | 5 | `0001_core_schema.sql` |
| `document_blobs` | 10 | forced | 2 | `0060_p5l_records_library.sql` |
| `document_analyses` | 27 | forced | 2 | `0061_p51_document_analyses.sql` |
| `ocr_results` | 12 | forced | 3 | `0001_core_schema.sql` |
| `record_folders` | 10 | forced | 1 | `0060_p5l_records_library.sql` |
| `ai_runs` | 19 | forced | 4 | `0001_core_schema.sql` |
| `guidance_sessions` | 24 | forced | 2 | `0063_p52_guidance_sessions.sql` |

### Messaging and notifications

| Table | Columns | RLS | Policies | Created by |
|---|---|---|---|---|
| `message_threads` | 18 | forced | 1 | `0062_mad_message_a_doctor.sql` |
| `messages` | 10 | forced | 1 | `0062_mad_message_a_doctor.sql` |
| `notification_outbox` | 13 | forced | 2 | `0015_integration_outbox.sql` |
| `webhook_events` | 11 | forced | 2 | `0001_core_schema.sql` |

### Payments and credits

| Table | Columns | RLS | Policies | Created by |
|---|---|---|---|---|
| `payments` | 16 | forced | 4 | `0001_core_schema.sql` |
| `payment_refunds` | 12 | forced | 2 | `0013_clinic_admin_workspace.sql` |
| `credit_accounts` | 7 | forced | 1 | `0064_p5c_credits_ledger.sql` |
| `credit_entries` | 7 | forced | 1 | `0064_p5c_credits_ledger.sql` |
| `credit_journal` | 10 | forced | 1 | `0064_p5c_credits_ledger.sql` |
| `credit_lots` | 9 | forced | 1 | `0064_p5c_credits_ledger.sql` |
| `pricing_versions` | 11 | forced | 1 | `0065_p5c_plans_pricing_promos.sql` |
| `promo_codes` | 12 | forced | 1 | `0065_p5c_plans_pricing_promos.sql` |
| `promo_redemptions` | 6 | forced | 1 | `0065_p5c_plans_pricing_promos.sql` |
| `user_subscriptions` | 12 | forced | 1 | `0065_p5c_plans_pricing_promos.sql` |

### Data rights, retention and audit

| Table | Columns | RLS | Policies | Created by |
|---|---|---|---|---|
| `audit_log` | 17 | forced | 4 | `0001_core_schema.sql` |
| `audit_anchors` | 7 | forced | 1 | `0068_p5s_audit_anchors.sql` |
| `deletion_requests` | 10 | forced | 3 | `0001_core_schema.sql` |
| `deletion_tombstones` | 9 | forced | 1 | `0021_data_rights.sql` |
| `revocation_records` | 8 | forced | 1 | `0024_revocation_records_restore_gate.sql` |
| `clinic_record_retention` | 4 | forced | 2 | `0021_data_rights.sql` |
| `record_keep_marks` | 8 | forced | 2 | `0021_data_rights.sql` |
| `admin_account_deletions` | 14 | forced | 1 | `0059_p4_3_test_data_deletion.sql` |

Reference tables without RLS (`roles`, `permissions`, `role_permissions`, `plans`, `plan_features`, `feature_flags`, `consent_notices`, `medicine_catalog`, `medicine_interactions`) hold no personal data.

## 3. Schema `mb_auth` (sign-in)

| Table | Created by |
|---|---|
| `attempts` | `0002_auth.sql` |
| `doctor_video_links` | `0041_m10_video_fallback.sql` |
| `email_quota` | `0029_m10_accounts_google_passkeys.sql` |
| `email_tokens` | `0029_m10_accounts_google_passkeys.sql` |
| `gcal_connections` | `0029_m10_accounts_google_passkeys.sql` |
| `gcal_events` | `0030_m10_scheduling_video.sql` |
| `gcal_states` | `0029_m10_accounts_google_passkeys.sql` |
| `google_identities` | `0029_m10_accounts_google_passkeys.sql` |
| `google_link_tickets` | `0029_m10_accounts_google_passkeys.sql` |
| `google_nonces` | `0029_m10_accounts_google_passkeys.sql` |
| `google_oidc_states` | `0040_m10_google_oidc.sql` |
| `known_devices` | `0029_m10_accounts_google_passkeys.sql` |
| `login_flows` | `0029_m10_accounts_google_passkeys.sql` |
| `otp_challenges` | `0002_auth.sql` |
| `passwords` | `0029_m10_accounts_google_passkeys.sql` |
| `pilot_accounts` | `0056_m15_pilot_and_two_admin_clinic.sql` |
| `recoveries` | `0029_m10_accounts_google_passkeys.sql` |
| `refresh_tokens` | `0002_auth.sql` |
| `review_accounts` | `0011_review_env.sql` |
| `rx_email_settings` | `0031_rx_notify.sql` |
| `rx_links` | `0031_rx_notify.sql` |
| `rx_notifications` | `0031_rx_notify.sql` |
| `rx_verifications` | `0031_rx_notify.sql` |
| `rx_webhook_events` | `0031_rx_notify.sql` |
| `sessions` | `0002_auth.sql` |
| `totp_factors` | `0002_auth.sql` |
| `webauthn_challenges` | `0029_m10_accounts_google_passkeys.sql` |
| `webauthn_credentials` | `0029_m10_accounts_google_passkeys.sql` |

## 4. Key relations

Most referenced tables (incoming foreign keys): `mb.users` (84), `mb.tenants` (70), `mb.patients` (33), `mb.doctors` (10), `mb.encounters` (9), `mb.appointments` (8), `mb.consents` (7), `mb.documents` (6), `mb.prescriptions` (6), `mb.clinics` (5).

```mermaid
erDiagram
  tenants ||--o{ memberships : has
  users ||--o{ memberships : has
  tenants ||--o{ clinics : has
  clinics ||--o{ clinic_doctors : has
  doctors ||--o{ clinic_doctors : has
  users ||--o{ patients : has
  patients ||--o{ family_links : has
  patients ||--o{ consents : has
  patients ||--o{ access_grants : has
  doctors ||--o{ schedules : has
  schedules ||--o{ slots : has
  slots ||--o{ appointments : has
  patients ||--o{ appointments : has
  appointments ||--o{ encounters : has
  encounters ||--o{ clinical_notes : has
  encounters ||--o{ prescriptions : has
  prescriptions ||--o{ prescription_items : has
  patients ||--o{ reports : has
  reports ||--o{ report_values : has
  patients ||--o{ documents : has
  message_threads ||--o{ messages : has
  credit_accounts ||--o{ credit_entries : has
```

Only relations present as foreign keys in the catalog are drawn. RLS policies decide row access from the request context (section 5), not from the API alone.

## 5. Roles and grants

All database roles below are NOLOGIN. The API logs in as the migration owner's login (on production `mb_owner`, without BYPASSRLS) and, per transaction, switches with `SET LOCAL ROLE` to one of `mb_app`, `mb_auth`, `mb_ai`, `mb_job` (`backend/medbridge/saas/db.py` `APP_ROLES`), then sets the request context with `set_config(..., true)`: `app.user_id`, `app.tenant_id`, `app.roles`, `app.aal`, `app.break_glass`, `app.signup`, `app.step_up`. RLS policies read that context.

| Role | Purpose | Table grants (schema: tables) |
|---|---|---|
| `mb_ai` | AI work (0001), with the table grants shown. | mb: 23 |
| `mb_api` | Login role from 0002 (NOINHERIT, member of `mb_app`); LOGIN and password are set out of band per environment. | none directly |
| `mb_app` | Normal API requests (migration 0001). Calls the `SECURITY DEFINER` workspace functions; reads and writes `mb` tables under RLS. | mb: 65 |
| `mb_auth` | Sign-in work (0002): the only request role granted `mb_auth` tables. | mb: 7, mb_auth: 28 |
| `mb_definer` | Owns the SECURITY DEFINER functions (0010) so the migration owner can be a non-superuser. | mb: 84, mb_auth: 28, mb_gate: 1, mb_meta: 1 |
| `mb_job` | Scheduled jobs (0001): retention and deletion jobs. | mb: 17 |

Application roles (rows in `mb.roles`, checked by `mb.role_permissions` and the API):

| Code | Description | Clinical | Needs MFA |
|---|---|---|---|
| `auditor` | Reads audit log only | no | yes |
| `billing_admin` | Plans, invoices and payment references | no | yes |
| `doctor` | Registered medical practitioner, verified | yes | yes |
| `doctor_assistant` | Scheduling and intake; no notes or prescriptions | no | yes |
| `family_member` | Relative or caregiver with consented scopes | no | no |
| `front_desk` | Bookings, check-in, payment references | no | yes |
| `patient` | Person receiving care; owns their record | no | no |
| `platform_admin` | RSPRS AI operations; no clinical read except break-glass | no | yes |
| `platform_support` | Support tickets; no clinical read | no | yes |
| `tenant_admin` | Clinic or organisation administration; no clinical read | no | yes |

`mb.role_permissions` holds 92 role to permission rows. `scripts/prod/rls-check.sql` and `backend/tests_saas/test_schema_rls.py` check that `mb_app` cannot read `mb_auth` and that RLS is forced.

## 6. Migration chain

`db/migrations/` holds **58 files**, numbered 0001 to 0072, applied in file-name order by `python -m medbridge.saas.migrate` (each in its own transaction, recorded in `mb_meta.schema_migrations` with its SHA-256; a file changed after it was applied stops the run). Unused numbers (14): 0025, 0026, 0032, 0033, 0034, 0036, 0037, 0038, 0039, 0042, 0046, 0047, 0049, 0050. Gaps change nothing. `--seed` also applies the 6 synthetic seed files in `db/seed/` (refused in production), so a seeded database has 64 rows in `schema_migrations` and a production database 58.

| Range | Down script | Rollback |
|---|---|---|
| 0001 to 0056 | none | Restore from backup (section 7). |
| 0057 to 0072 | `0057_p4_1_platform_admin_lists.down.sql`, `0058_p4_2_admin_lifecycle.down.sql`, `0059_p4_3_test_data_deletion.down.sql`, `0060_p5l_records_library.down.sql`, `0061_p51_document_analyses.down.sql`, `0062_mad_message_a_doctor.down.sql`, `0064_0066_p5c_credits.down.sql`, `0067_p54_medicine_photo.down.sql`, `0068_p5s_audit_anchors.down.sql`, `0070_gaps_owner_lock_deletion_jobs.down.sql`, `0063_p52_guidance_sessions.down.sql`, `0069_p5v_voice_summary.down.sql`, `0071_named_testers.down.sql`, `0072_msg_person_age_india_day.down.sql` | Run the down script by hand, newest first, as the migration owner, only with the owner's written approval (never production without a separate approved plan). |

Two folders hold down scripts (`db/rollback/` and `db/down/`) because milestones chose differently; the chain checker and `backend/tests_saas/later_migrations.py` look in both. P5.C uses one down script for 0064 to 0066. Some down scripts refuse while their tables hold data unless a `SET LOCAL` discard setting is given (0064 to 0066, 0068, 0070, 0071).

## 7. Rollback approach

1. **Code only** (no migration in the release): redeploy the previous commit on Render (Manual Deploy of the earlier SHA). The database is unchanged.
2. **A migration from 0057 on**: stop writes, take a fresh backup, run that migration's down script (newest first), redeploy the code that matches, then run the post-deploy checks.
3. **Anything else, or data damage**: restore the newest verified backup into a new database (`scripts/prod/restore.sh`; it refuses a non-empty target), replay deletions and revocations since that backup (`scripts/review-replay.sh`) so the restore seal opens, point `SAAS_DATABASE_URL` at it, redeploy. Neon snapshots taken before each production deploy are a second copy. See `docs/handover/BACKUP-AND-RESTORE.md`, `docs/handover/RECOVERY.md` and `docs/handover/PRODUCTION-BACKUPS.md`.

Backups are encrypted dumps (`scripts/prod/backup.sh`, owner passphrase, SHA-256, row counts, HMAC tag) checked by `scripts/prod/verify-backup.sh`. The backup login `mb_backup` (`scripts/review-backup-role.sql`) reads every table; `backend/tests_saas/test_backup_coverage.py` fails when a new table is not covered.

