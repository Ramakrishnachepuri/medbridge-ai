# MedBridge backward compatibility: RC on top of production 4a35085

Prepared 2026-12-29 and 2026-12-30 CST. Sources: repository at 4a35085, saas-int 431a522 (static scan; 7e61937 has identical migrations and down scripts) and RC 7e61937 (rehearsal); statement scan scripts/deploy/migscan.py; local rehearsal scripts/deploy/rehearsal/ (results in section 5, REHEARSAL-RESULTS.md and docs/deploy/evidence/).

## 1. Verdict

Compatible, with the conditions in section 7. Existing accounts, records, sessions and pilot functionality are unaffected by the schema change and the new code, as far as static analysis and the local rehearsal on a production-shaped synthetic copy can show. The rehearsal cannot reproduce the real production rows; the strongest further evidence is the restore drill of the real backup followed by the RC migrations (BACKUP-RECOVERY.md section 4 step 4, owner decision D-6).

## 2. Migration-by-migration analysis (0057 to 0070)

All 14 migrations are additive. None drops or renames a table or column that exists at 0056, none rewrites existing rows (the only top-level data statements are INSERTs of new reference rows), and no migration 0001 to 0056 changed (no checksum drift). Each runs in its own transaction. Locks and durations measured per migration are in section 5.3 (they supersede the lock column below).

| # | Migration | New tables | Existing tables touched | Defaults and backfill | Lock on existing tables | Risk for existing data or 4a35085 |
|---|---|---|---|---|---|---|
| 0057 | P4.1 platform admin lists | none | none; INSERT of feature flag registration.open_pilot (default true, ON CONFLICT DO NOTHING) | the switch defaults to open, the server flag still closes sign-ups | none beyond the insert | none: the switch keeps the pilot as it is |
| 0058 | P4.2 admin lifecycle | admin_record_state | index on audit_log; triggers on memberships and users (platform admin lock, protected user guard) | triggers act only once protect-platform-admins arms the lock (none protected after the migration) | index build and trigger creation take a short SHARE / SHARE ROW EXCLUSIVE lock | low: until F4 nothing is refused; after F4 changes to the two protected accounts are refused for every code version, by design |
| 0059 | P4.3 test data deletion | admin_account_deletions | none | none | none | none (flag SAAS_FLAG_ADMIN_DELETION off) |
| 0060 | P5.L records library | record_folders, document_blobs | documents (6 nullable library columns, 3 partial indexes, shred trigger on wrapped_dek), access_grants (scopes check replaced, nullable document_ids, GIN index) | new columns NULL on every existing row; the new access_grants check admits every existing row (re-validated in the migration) | ACCESS EXCLUSIVE on access_grants and documents for the constraint swap and column adds, held for the migration's duration | low: existing documents stay outside the library (storage_backend NULL); 4a35085 does not read the new columns |
| 0061 | P5.1 document analyses | document_analyses | none | none | none | none |
| 0062 | Message a Doctor | message_threads, messages | doctors (accepts_messages NOT NULL DEFAULT false), family_links (scopes check gains 'messaging') | every existing doctor gets false (no messages), constant default, no table rewrite in PostgreSQL 11 and later | ACCESS EXCLUSIVE on doctors, family_links (short) | none |
| 0063 | P5.2 guidance sessions | guidance_sessions | none | none | none | none |
| 0064 | P5.C credits ledger | credit_accounts, credit_entries, credit_journal, credit_lots | trigger AFTER INSERT on tenants (platform tenant only) | creates the platform credit account | short SHARE ROW EXCLUSIVE on tenants | none (fires only for a new platform tenant) |
| 0065 | P5.C plans, pricing, promos | pricing_versions, promo_codes, promo_redemptions, user_subscriptions | family_links (nullable monthly_credit_limit); INSERTs into plans, plan_features, permissions, role_permissions | new reference rows; existing rows untouched | ACCESS EXCLUSIVE on family_links (short) | low: new permission rows are only checked by new routes |
| 0066 | P5.C payments purpose | none | payments (purpose NOT NULL DEFAULT 'appointment', nullable credits, provider check replaced), webhook_events (source check replaced), trigger on users AFTER UPDATE OF status | every existing payment is an appointment payment, as today | ACCESS EXCLUSIVE on payments, webhook_events; SHARE ROW EXCLUSIVE on users (trigger) | low: the users trigger closes credit subscriptions when an account is closed; with credits off there are none |
| 0067 | P5.4 medicine photo | none | patient_medications (nullable document_id FK, index, source check replaced); pt_med_json replaced (adds the new field) | NULL for existing rows | ACCESS EXCLUSIVE on patient_medications (short) | low: the JSON has one extra key; old web ignores unknown keys |
| 0068 | P5.S audit anchors | audit_anchors | none | none | none | none |
| 0069 | P5.V voice summary | none (functions only) | none | none | none | none |
| 0070 | GAPS owner lock, deletion jobs | none | google_oidc_states (nullable journey), triggers on mb_auth passwords, totp_factors, webauthn_credentials, google_identities (protected sign-in guard) | guards act only for protected accounts (none until F4) | short locks on the four sign-in tables | low: same as 0058 after F4 |

New roles: none (grants go to the existing mb_app, mb_auth, mb_ai, mb_job, mb_definer). Production role guard (prod_guard): migrations run as mb_owner (non-superuser, no BYPASSRLS, owner of medbridge), as rehearsed.

## 3. API compatibility for existing clients

- No route of 4a35085 was removed or changed in its request or response shape for existing fields (the RC adds fields and routes; the old web bundle keeps working against the new API until E1 replaces it, and the new web works against the old API only in the R2 direction, which is not needed).
- New routes are either flag-gated (404 while off) or require platform admin rights (401/403 otherwise).
- auth/options gains fields (open pilot window, Turnstile, feature booleans); existing fields unchanged.
- CORS methods unchanged in 431a522 and 7e61937 (GET, POST, PUT, DELETE). The PATCH routes the RC adds are behind off flags. D6 (PATCH in CORS, saas-qa) is an open item for the final RC (POST-DEPLOY.md section 3, row X3).
- No dependency change (requirements-saas.txt, package.json, package-lock.json identical), so no runtime library behaviour change.

## 4. Sessions, cookies and accounts

- Session code unchanged: backend/medbridge/saas/auth.py, tokens.py, cookies.py and stepup.py are byte-identical between 4a35085 and 431a522; accounts.py changes add registration resend, the Google application journey and masked email hints, not session handling.
- Same SAAS_JWT_SECRET on Render across the deploy, so access tokens and refresh cookies issued by 4a35085 stay valid on the RC and back (rehearsed both ways, section 5.2).
- Accounts: users, memberships, passwords, authenticators, passkeys, Google links and pilot records are not modified by any migration (row checksums identical, section 5.1).
- Protected admins: both platform admins keep working; the lock is off until the owner runs F4.

## 5. Rehearsal (local, synthetic, production-shaped)

Run 2026-12-30 01:00:26 to 01:01:19 CST on RC 7e61937 (origin saas-int head; no migration change against 431a522). Full results, evidence paths and the per-table integrity file: REHEARSAL-RESULTS.md.

Setup: PostgreSQL 16, database medbridge owned by mb_owner (LOGIN CREATEROLE CREATEDB, not superuser, no BYPASSRLS, like Neon's mb_owner); 4a35085 migrations 0001 to 0056 plus the repository's synthetic seed; APIs from each checkout in SAAS_ENV=test with one JWT secret for both versions and SAAS_ALLOWED_ORIGINS set to the local web origin.

### 5.1 Data

Migrations 0057 to 0070 left every row of all 91 existing tables unchanged (0 rows lost or altered, row-level md5 over the 0056 columns); they added 10 reference rows (feature_flags 1, permissions 1, plan_features 6, plans 1, role_permissions 1). FK orphans 0 of 283; 0 constraints not validated; RLS flags, ACLs and policies of existing tables unchanged; 17 new tables all with forced RLS and policies; platform admins 2 before and after.

### 5.2 Sessions and accounts

Access tokens and refresh cookies issued by 4a35085 work on the RC for a patient, a family member, a doctor, a clinic admin and a platform admin (/me 200, /auth/session returns the matching CSRF value, /auth/refresh 200), and the RC's sessions work on 4a35085 after a code rollback and after the down scripts: 15 of 15 cross-version refreshes passed. The 403 of the earlier run came from the rehearsal API started without SAAS_ALLOWED_ORIGINS (the Origin check refuses a foreign Origin by design); not a code defect (REHEARSAL-RESULTS.md section 3).

### 5.3 Measured lock modes and durations

Strongest lock each migration holds on a table that already exists at 0056, read from pg_locks just before its commit (held only until that commit):

| Migration | Local seconds | AccessExclusive (blocks reads and writes) | ShareRowExclusive or Share (blocks writes only) |
|---|---|---|---|
| 0057 | 0.012 | none | none (RowExclusive on feature_flags for one INSERT) |
| 0058 | 0.012 | none | memberships, tenants, users; Share on audit_log (index build) |
| 0059 | 0.012 | none | tenants, users |
| 0060 | 0.021 | access_grants, documents | patients, tenants, users |
| 0061 | 0.012 | none | documents, patients, tenants, users |
| 0062 | 0.016 | doctors, family_links | access_grants, patients, tenants, users |
| 0063 | 0.010 | none | patients, tenants, users |
| 0064 | 0.018 | none | patients, tenants, users |
| 0065 | 0.025 | family_links | plans, tenants, users |
| 0066 | 0.011 | payments, webhook_events | users |
| 0067 | 0.009 | patient_medications | documents |
| 0068 | 0.010 | none | tenants |
| 0069 | 0.006 | none | none |
| 0070 | 0.010 | google_oidc_states | google_identities, passwords, totp_factors, webauthn_credentials |

All 14 together: 0.20 s locally. Correction to the static estimate in section 2: 0058, 0059, 0061 and 0063 to 0064 also take a short ShareRowExclusive lock on users, tenants or patients (foreign keys from new tables and trigger creation), and 0070 takes AccessExclusive on google_oidc_states (new column). Each is held for milliseconds at pilot size.

### 5.4 Failure, idempotency, rollback and restore

Re-running the RC start command on the upgraded database applies nothing. A failure injected into 0064 leaves 0057 to 0063 applied and 0064 fully rolled back; 4a35085 serves on that partial schema; the unmodified RC start command then applies 0064 to 0070. Code rollback: 4a35085 starts on 0070 and passes its smoke. Down scripts: 12 in 0.40 s, schema back to the 0056 snapshot except the two enum values records_sharing and messaging. Encrypted dump: restore in 0.59 s with identical rows; the RC migrates a restored copy.

## 6. What the rehearsal cannot show

- Real production rows and their edge cases (pilot users' actual data): covered only by the restore drill plus migration on a copy (D-6).
- Neon network latency, compute wake-up and the Render build: timings come from past deploys instead.
- Production-only flags (SAAS_FLAG_OPEN_PILOT, SAAS_FLAG_EMAIL_CODE_SIGNIN, Google redirect) cannot be enabled in SAAS_ENV=test (flags.py refuses them outside prod); their code paths are covered by CI suites, and their live values are checked by post-production-checks.sh after the deploy.
- The web bundle in a real browser on real devices: POST-DEPLOY.md section 4.

## 7. Conditions and risks

| # | Risk | Likelihood | Effect | Mitigation |
|---|---|---|---|---|
| K1 | A migration fails on real data (for example an existing row violates a replaced check constraint) | low (constraints only widen; rehearsal and CI pass) | API start fails, Render keeps 4a35085 serving on a partly migrated schema | rehearsed: 4a35085 runs on the partial schema; fix and redeploy; D-6 drill removes most of this risk |
| K2 | Blueprint Sync pressed by mistake | low | flags reset, API may refuse start or pilot closes | never sync; ROLLBACK.md section 8 |
| K3 | Pilot end 2027-01-26 12:00 CST passes before the deploy | medium if the window slips | an API restart with OPEN_PILOT on and a passed end still starts (pilot simply closed); a new end more than 30 days away refuses start | gate G7 |
| K4 | F4 arms the lock and the owner later needs a password change | certain by design | only `recover-platform-admin` from the terminal | decision D-2 |
| K5 | D6 CORS PATCH not in the RC | certain for 431a522 and 7e61937 | none while messaging and records stay off | merge saas-qa D6 before those flags (OI-2) |
| K6 | Two enum values remain after a full schema rollback | certain if R3 is used | none for 4a35085 | documented in 0060 down script |
| K7 | Free API cold start during checks | high | first request up to about 30 to 60 s | scripts wait 70 s |
| K8 | New visible Platform Admin and patient Home changes surprise pilot users | medium | support questions | communication step 3 |
