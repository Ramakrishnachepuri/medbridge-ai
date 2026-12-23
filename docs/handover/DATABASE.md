# MedBridge database: migrations, tables, row level security, roles and safe inspection

Written 2026-12-22 from the files in `db/migrations` at commit `daed64f` (production 2026-12-22; current production `2559d13` has the same migrations, head `0052`),
`backend/medbridge/saas/db.py`, `backend/medbridge/saas/migrate.py`, `backend/medbridge/saas/prod_guard.py`,
`scripts/prod/*.sql` and `scripts/review-backup-role.sql`. If this page and the SQL disagree, the SQL is right;
please update the page. Per-file notes for the same migrations are also in [FILES.md](FILES.md) (section `db/`).

Production database: Neon project `medbridge-prod-pg16` (PostgreSQL 16, Free plan, Singapore), database
`medbridge`. Review database: Render free PostgreSQL 16 ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md)). Synthetic data
only in every test environment.

## 1. How migrations run

* The API applies migrations itself when it starts (`python -m medbridge.saas.migrate`; `migrate --seed` on
  review, plain `migrate` on production). Each file runs once, in number order, in its own transaction.
* `migrate.py` keeps a ledger in `mb_meta.schema_migrations` (version, sha256 checksum, applied time). A file
  that was already applied and has since changed is **refused** (checksum drift). Migrations are forward only:
  fix a mistake with a new file, never by editing an applied one.
* Unused numbers: 0025, 0026, 0032 to 0034, 0036 to 0039, 0042, 0046, 0047, 0049 and 0050 (ranges reserved by
  parallel tracks that ended up not needing a file). The highest number at `daed64f` is **0052**.
* After any migration that adds a table, rerun `scripts/review-backup-role.sql` as the database owner so the
  read-only backup login covers it (the backup export refuses to run and names the table otherwise).
* How to add one: [MAINTENANCE.md](MAINTENANCE.md) section 15.

## 2. Every migration, one line each

| File | Milestone | What it does |
|---|---|---|
| `0001_core_schema.sql` | M1 | Core schema in `mb` (40 tables): organisations (`tenants`), users, roles and permissions, memberships, plans and flags, patients, consents, family links, access grants, emergency access, clinics, doctors, schedules, slots, appointments, visits (`encounters`), AI runs, notes, prescriptions, documents, reports, payments, webhooks, deletion requests, audit log; NOLOGIN API roles `mb_app`, `mb_ai`, `mb_job`; RLS enabled and forced |
| `0002_auth.sql` | M1 | Sign-in store in schema `mb_auth` (one-time codes, sessions, refresh tokens, authenticator factors, attempts); roles `mb_auth` and `mb_api`; `mb_auth` is never granted to `mb_app` |
| `0003_rbac_consent_guards.sql` | M1 | Permission matrix rows, consent notices table, database guards for consent and family links |
| `0004_clinical.sql` | M2 | Clinical workspace: visit guard, per-visit recording consent, scribe transcripts (no raw audio), note versions, prescriptions with Telemedicine Practice Guidelines 2020 list gating, allergy and interaction checks, care plans, step-up enforced in the database |
| `0005_totp_secret_encryption.sql` | M2 | Authenticator secrets encrypted at rest (AES-256-GCM in the API, key `SAAS_TOTP_KEY`) |
| `0006_audit_chain_v2.sql` | M2 | Audit hash chain v2: every column of an audit row is covered by its hash |
| `0007_problems_vitals_documents.sql` | M2 | Problem list, vitals, documents attached to a visit, the "issued" step of a signed prescription (only its hash stored) |
| `0008_simulation_flags.sql` | M2 | Simulated AI output is labelled and can never be signed unedited; Gemini refused as a SaaS AI provider |
| `0009_synthetic_tenant_boundary.sql` | M2 | Synthetic and real organisations kept strictly apart (`is_synthetic` defaults to true) |
| `0010_nonsuperuser_owner.sql` | M3 | Works when the migration user is not a superuser: NOLOGIN `mb_definer` owns every SECURITY DEFINER function, with one "see all" policy per table scoped to it alone |
| `0011_review_env.sql` | M3 | Review environment: invite list (`mb_auth.review_accounts`) and password plus authenticator sign-in |
| `0012_consent_notices_te_hi_review_marker.sql` | hardening | Telugu and Hindi consent notices (version 2026-12-r1), marked as needing human review |
| `0013_clinic_admin_workspace.sql` | M4 | Clinic and admin workspace: one SECURITY DEFINER function per admin action (`adm_*`); invitations, clinic settings, schedule exceptions, check-ins, refunds |
| `0014_patient_family_workspace.sql` | M5 | Patient and family workspace: `pt_*` and `fam_*` functions, booking, directory |
| `0015_integration_outbox.sql` | M6 | Notification outbox (`notification_outbox`) for the provider adapters, written only through `ntf_*` functions |
| `0016_feature_change_requests.sql` | M7 | A clinic asks the MedBridge team for a feature change; only a platform admin changes a setting (no new table) |
| `0017_patient_report_review.sql` | M9 | Reports read on the person's own device, reviewed, saved and corrected (who corrected a value and when) |
| `0018_membership_in_read_policies.sql` | M9 | Read policies that trusted the organisation context alone now also need an active membership |
| `0019_patient_medicines.sql` | M9 | The v1.1.1 medicine list in the patient and family workspaces |
| `0020_patient_profiles.sql` | M9 | Create and edit a person's profile; family profiles a guardian makes for people without an account |
| `0021_data_rights.sql` | M9 | "Your data" controls: deletions with tombstones, clinic record retention, keep marks |
| `0022_booking_key_one_request_at_a_time.sql` | M9 | A booking key is handled by one request at a time (no duplicate bookings) |
| `0023_single_delete_tombstones.sql` | M9 | Single deletes outside "Your data" also write a deletion tombstone |
| `0024_revocation_records_restore_gate.sql` | M9 | Revocations survive a restore; schema `mb_gate` seal keeps a restored database closed until every deletion and revocation is replayed |
| `0027_timezone_clinic_day.sql` | M9 | One clock: every moment is a UTC instant; a calendar day exists only in a named zone (clinic zone) |
| `0028_directory_person_key.sql` | M10 | One directory card per doctor even when they work for two organisations |
| `0029_m10_accounts_google_passkeys.sql` | M10 | Accounts with email verification and recovery, risk-based sign-in, Continue with Google, passkeys, Google Calendar connections (13 `mb_auth` tables, all behind flags that are off by default) |
| `0030_m10_scheduling_video.sql` | M10 | Join consultation data on appointments; optional Google Calendar and Meet sync (`mb_auth.gcal_events`) |
| `0031_rx_notify.sql` | M10 | Signed prescription notice, public check code, secure email link, email settings and delivery status (five `mb_auth` tables) |
| `0035_m10_clinic_doctor_gaps.sql` | M10 | Six API gaps for the redesigned screens (clinic home counts, doctor pause, doctor check stages and more) |
| `0040_m10_google_oidc.sql` | M10 | Continue with Google by redirect (OpenID Connect code flow with PKCE, state and nonce) |
| `0041_m10_video_fallback.sql` | M10 | The doctor's own video room link as a $0 fallback when Meet is off |
| `0043_m10_rx_withdraw_replace.sql` | M10 | Withdraw and replace a signed prescription |
| `0044_m10_access_fixes.sql` | M10 | Google Calendar "needs reconnect" marker; prescription withdraw after the care grant ended |
| `0045_uatfix_care_plan_once.sql` | UAT fix | A follow-up is added once; a doctor can remove one before the note is signed |
| `0048_uatfix_schedule_open_times.sql` | UAT fix | Weekly hours and bookable open times become one step (`adm_schedule_open_times`, `adm_schedule_remove`) |
| `0051_verification_writes.sql` | UAT fix | Decision D5: while verification writes are on, the verification patient may book the verification doctor on production |
| `0052_m12_onboarding_applications.sql` | M12 | "Work with Us" and "Partner with Us" applications (`mb.onboarding_applications`), `application_approve` (creates the practice or clinic and the membership or invitation), approved doctor marked verified |

## 3. Main tables by area

Schemas: `mb` (application data, RLS forced), `mb_auth` (sign-in data, closed by grants: only the `mb_auth` role
reads it), `mb_meta` (migration ledger), `mb_gate` (restore seal, never inside a backup). Counted from the
`CREATE TABLE` statements: **88 tables in `mb`, `mb_auth` and `mb_meta` after 0052** (87 before it, which is the
count the production backups of 2026-12-21 and 2026-12-23 03:18 UTC reported), plus `mb_gate.restore_seal`.

| Area | Tables (schema `mb` unless named) |
|---|---|
| Organisations, plans and switches | `tenants`, `plans`, `plan_features`, `tenant_subscriptions`, `feature_flags`, `flag_overrides`, `clinic_settings` |
| People, roles and access | `users`, `user_devices`, `roles`, `permissions`, `role_permissions`, `memberships`, `member_invitations`, `onboarding_applications` |
| Consent and sharing | `consent_notices`, `consents`, `family_links`, `access_grants`, `break_glass_sessions` (emergency access), `recording_consents` |
| Clinics, doctors and scheduling | `clinics`, `doctors`, `doctor_verifications`, `clinic_doctors`, `schedules`, `schedule_exceptions`, `slots`, `appointments`, `appointment_checkins` |
| Clinical | `patients`, `encounters`, `ai_runs`, `scribe_transcripts`, `clinical_notes`, `care_plan_items`, `patient_problems`, `patient_vitals`, `patient_allergies`, `encounter_attachments` |
| Medicines and prescriptions | `medicine_catalog`, `medicine_interactions`, `prescriptions`, `prescription_items`, `patient_medications`, `reminders` |
| Reports and documents | `documents`, `reports`, `report_values`, `ocr_results` |
| Payments and integrations | `payments`, `payment_refunds`, `webhook_events`, `notification_outbox` |
| Data rights and restore safety | `deletion_requests`, `deletion_tombstones`, `revocation_records`, `clinic_record_retention`, `record_keep_marks`, `mb_gate.restore_seal` |
| Audit | `audit_log` (append only, hash chain v2) |
| Sign-in (`mb_auth`) | `otp_challenges`, `sessions`, `refresh_tokens`, `totp_factors`, `attempts`, `review_accounts`, `passwords`, `email_tokens`, `login_flows`, `known_devices`, `recoveries`, `email_quota`, `google_identities`, `google_nonces`, `google_link_tickets`, `google_oidc_states`, `webauthn_credentials`, `webauthn_challenges` |
| Calendar, video and prescription email (`mb_auth`) | `gcal_connections`, `gcal_states`, `gcal_events`, `doctor_video_links`, `rx_verifications`, `rx_notifications`, `rx_links`, `rx_email_settings`, `rx_webhook_events` |
| Ledger (`mb_meta`) | `schema_migrations` |

## 4. Row level security model

* **Context per transaction.** Every API request opens a short transaction (`db.py` `tx`) that runs
  `SET LOCAL ROLE <api role>`, `SET LOCAL search_path = mb, public`, and `set_config(..., true)` for
  `app.user_id`, `app.tenant_id`, `app.roles`, `app.aal`, `app.break_glass`, `app.signup` and `app.step_up`.
  The values end with the transaction, so a connection pooler in transaction mode stays safe.
* **Policies read the context.** Helper functions (`ctx_user()`, `ctx_tenant()`, `ctx_aal()`, `has_role()`,
  `is_platform_admin()`, `consent_live()` and others in 0001) decide every policy. Staff writes that need a
  second factor check `ctx_aal() = 'aal2'`; sensitive ones need `app.step_up`.
* **Forced everywhere.** Every table in `mb` has RLS **enabled and forced** (so even the table owner obeys it),
  except the nine shared reference tables `roles`, `permissions`, `role_permissions`, `plans`, `plan_features`,
  `feature_flags`, `medicine_catalog`, `consent_notices`, `medicine_interactions`. Every tenant table carries
  `tenant_id` (except `users` and `tenants`). Enforced by `backend/tests_saas/test_schema_rls.py` and on
  production by `scripts/prod/rls-check.sql`.
* **Actions through definer functions.** Admin, patient, family and notification writes go through one
  SECURITY DEFINER function per action (`adm_*`, `pt_*`, `fam_*`, `ntf_*`, `application_approve`), owned by
  `mb_definer`, which checks the caller's role and tenant from the context before it writes and audits.
* **Fail closed.** A session on the owner login that forgot `SET ROLE` sees no patient or user rows (FORCE RLS on
  the owner). Synthetic and real organisations never mix (0009). After a restore, the `mb_gate` seal keeps the
  API closed until replay finishes (0024).

## 5. Roles

| Role | Login? | Purpose |
|---|---|---|
| `mb_owner` | yes (production) | Owner of the production database `medbridge`, created by `scripts/prod/neon-owner.sql`; **not** a superuser, **no** BYPASSRLS, not a member of `neon_superuser`. The API's `SAAS_DATABASE_URL` uses it; `prod_guard.py` check C10 refuses to start production on any other kind of role. Runs migrations |
| `neondb_owner` | yes | Neon's project role: member of `neon_superuser` with BYPASSRLS. **Never** used by the API or for routine inspection (the 2026-12-20 incident: migrations landed in the wrong database while it was used; cleaned up with `scripts/prod/neondb-cleanup.sql`) |
| `mb_app` | no | Main API role for workspace requests (`db.py` `APP_ROLES`) |
| `mb_auth` | no | Sign-in role; the only role that reads `mb_auth` tables |
| `mb_ai` | no | AI draft writes (notes, prescriptions as `ai_draft`) and the reads they need |
| `mb_job` | no | Background jobs (grants, reminders, deletion, slots); reserved for a future worker |
| `mb_api` | no | Group role holding `mb_app` and `mb_auth` (0002) |
| `mb_definer` | no | Owns SECURITY DEFINER functions and owner views; one "see all" policy per table scoped to it alone (0010) |
| `mb_backup` | yes | Read-only login for encrypted backups: one `zz_backup_read` SELECT policy per RLS table scoped to it alone, no writes, no BYPASSRLS (`scripts/review-backup-role.sql`, used on production too). Its password is in the owner's password manager |

Real login names and passwords are never in the repository or in these documents.

## 6. How to inspect the database safely

1. **Prefer the read-only login.** Use the `mb_backup` connection string from your password manager. Load it with
   `read -rs DB_URL` so it never reaches shell history; connect with TLS verification
   (`sslmode=verify-full`, `sslrootcert=system` on libpq 16 or newer).
2. **Open read-only transactions.** Start with `BEGIN READ ONLY;` and finish with `ROLLBACK;`.
3. **Run the built-in checks instead of hand queries.** `scripts/prod/rls-check.sql` as `mb_owner` (it changes
   nothing: one transaction that is rolled back; exits 3 on any failure). `scripts/prod/verify-production.py` and
   `scripts/prod/post-production-checks.sh` for the running service.
4. **Useful harmless queries:**
   * applied migrations: `SELECT version, applied_at FROM mb_meta.schema_migrations ORDER BY version;`
   * table count: `SELECT count(*) FROM pg_tables WHERE schemaname IN ('mb','mb_auth','mb_meta');`
   * RLS status: `SELECT relname, relrowsecurity, relforcerowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'mb' AND c.relkind = 'r';`
   * size: `SELECT pg_size_pretty(pg_database_size(current_database()));`
5. **Never:** connect the API or a tool as `neondb_owner`; edit or delete `audit_log` rows (the hash chain breaks);
   change `SAAS_FIELD_KEY` or `SAAS_TOTP_KEY` (encrypted columns become unreadable); copy production rows into
   chat, issues, screenshots or another database; run a migration by hand on production outside a planned deploy.
6. Check which role a console or tool connects as before running anything (`SELECT current_user;`): a console
   may connect as Neon's project role `neondb_owner`, which bypasses RLS. Take a Neon snapshot and an encrypted backup
   before any planned change ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md)).
