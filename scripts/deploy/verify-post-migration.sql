-- MedBridge: read-only verification after migrations 0057 to 0070 (deploy step D2; also run before the deploy
-- as a baseline, where the 0057+ sections simply report "absent").
-- Run with the READ-ONLY backup login (mb_backup) AFTER scripts/review-backup-role.sql was re-run (step D1):
--   psql "$BACKUP_URL" -X -q -v ON_ERROR_STOP=0 -f deploy/sql/verify-post-migration.sql
-- Prints counts and names only: no row content, no address, no secret. Writes nothing (mb_backup cannot write).
\pset footer off
\echo '== 1. migration ledger (expect 56 rows, last migrations/0070_gaps_owner_lock_deletion_jobs.sql)'
SELECT count(*) AS migrations, max(version) AS last FROM mb_meta.schema_migrations WHERE version LIKE 'migrations/%';
SELECT version, applied_at FROM mb_meta.schema_migrations WHERE version >= 'migrations/0057' ORDER BY version;
\echo '== 2. tables in mb and mb_auth (expect 108; 91 before the deploy)'
SELECT count(*) AS tables FROM pg_tables WHERE schemaname IN ('mb', 'mb_auth');
\echo '== 3. the 17 tables new since 0056 (expect all present, rows 0 except plans/pricing seeded by 0065)'
SELECT t.tablename,
       (xpath('/row/n/text()', query_to_xml(format('SELECT count(*) AS n FROM %I.%I', t.schemaname, t.tablename), false, true, '')))[1]::text::int AS rows
  FROM pg_tables t
 WHERE t.schemaname = 'mb' AND t.tablename IN ('admin_record_state', 'admin_account_deletions', 'record_folders', 'document_blobs',
       'document_analyses', 'message_threads', 'messages', 'guidance_sessions', 'credit_accounts', 'credit_entries', 'credit_journal',
       'credit_lots', 'pricing_versions', 'promo_codes', 'promo_redemptions', 'user_subscriptions', 'audit_anchors')
 ORDER BY 1;
\echo '== 4. existing data unchanged: row counts of the tables existing accounts and records live in'
\echo '   (compare with the .counts file of the pre-deploy backup; only normal use may add rows in the minutes between)'
SELECT 'mb.users' AS t, count(*) FROM mb.users UNION ALL SELECT 'mb.memberships', count(*) FROM mb.memberships
UNION ALL SELECT 'mb.tenants', count(*) FROM mb.tenants UNION ALL SELECT 'mb.patients', count(*) FROM mb.patients
UNION ALL SELECT 'mb.documents', count(*) FROM mb.documents UNION ALL SELECT 'mb.access_grants', count(*) FROM mb.access_grants
UNION ALL SELECT 'mb.family_links', count(*) FROM mb.family_links UNION ALL SELECT 'mb.payments', count(*) FROM mb.payments
UNION ALL SELECT 'mb.patient_medications', count(*) FROM mb.patient_medications UNION ALL SELECT 'mb.doctors', count(*) FROM mb.doctors
UNION ALL SELECT 'mb.audit_log', count(*) FROM mb.audit_log UNION ALL SELECT 'mb_auth.sessions (active)', count(*) FROM mb_auth.sessions WHERE revoked_at IS NULL
UNION ALL SELECT 'mb_auth.pilot_accounts', count(*) FROM mb_auth.pilot_accounts;
\echo '== 5. defaults on existing rows (expect 0 in each: new columns did not change existing records)'
SELECT 'doctors accepting messages' AS what, count(*) FROM mb.doctors WHERE accepts_messages
UNION ALL SELECT 'documents moved into the records library', count(*) FROM mb.documents WHERE storage_backend IS NOT NULL
UNION ALL SELECT 'payments not for an appointment', count(*) FROM mb.payments WHERE purpose <> 'appointment'
UNION ALL SELECT 'grants with document lists', count(*) FROM mb.access_grants WHERE document_ids IS NOT NULL;
\echo '== 6. platform admins (expect 2 active) and the protected lock (expect 0 protected until step F4, then 2)'
SELECT count(*) AS active_platform_admins FROM mb.memberships WHERE role_code = 'platform_admin' AND status = 'active';
SELECT count(*) FILTER (WHERE protected) AS protected_accounts FROM mb.admin_record_state WHERE entity_kind = 'account';
\echo '== 7. in-app registration switch (expect default true; the server flag can still close sign-ups)'
SELECT key, default_value FROM mb.feature_flags WHERE key = 'registration.open_pilot';
\echo '== 8. API roles unchanged (expect the same list as before the deploy; no new role is created by 0057 to 0070)'
SELECT rolname, rolsuper, rolbypassrls, rolcanlogin FROM pg_roles WHERE rolname LIKE 'mb\_%' ORDER BY 1;
\echo '== 9. row level security still forced on every mb and mb_auth table (expect 0)'
SELECT count(*) AS tables_without_forced_rls FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname IN ('mb', 'mb_auth') AND c.relkind = 'r' AND NOT (c.relrowsecurity AND c.relforcerowsecurity);
