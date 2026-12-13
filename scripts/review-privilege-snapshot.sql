-- MedBridge SaaS | one md5 over every security setting EXCEPT those of the backup login mb_backup:
-- all RLS policies (but zz_backup_read), every table/sequence/view grant (but to mb_backup), the
-- attributes and memberships of every mb_* role and of the owner (but mb_backup, and the owner's
-- PostgreSQL 16 creator membership in mb_backup: ADMIN only, no SET, no INHERIT), and ENABLE/FORCE RLS of every table.
-- CI runs it before and after scripts/review-backup-role.sql: the two values must be equal, which
-- proves the backup role gives no new privilege to the API roles or the owner and weakens no RLS.
-- Read-only. Usage: psql "<owner url>" -tAf scripts/review-privilege-snapshot.sql
SELECT md5(string_agg(x, E'\n' ORDER BY x))
FROM (
  SELECT format('policy %s.%s %s %s %s %s', schemaname, tablename, policyname, permissive, roles::text, cmd)
         || ' using ' || coalesce(qual, '-') || ' check ' || coalesce(with_check, '-') AS x
  FROM pg_policies
  WHERE schemaname IN ('mb', 'mb_auth', 'mb_meta') AND policyname <> 'zz_backup_read'
  UNION ALL
  SELECT format('acl %s.%s %s %s %s', n.nspname, c.relname,
                CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END, a.privilege_type, a.is_grantable)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(c.relacl) a
  WHERE n.nspname IN ('mb', 'mb_auth', 'mb_meta')
    AND a.grantee NOT IN (SELECT oid FROM pg_roles WHERE rolname = 'mb_backup')
  UNION ALL
  SELECT format('schema %s %s %s', n.nspname, CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END, a.privilege_type)
  FROM pg_namespace n, aclexplode(n.nspacl) a
  WHERE n.nspname IN ('mb', 'mb_auth', 'mb_meta', 'public')
    AND a.grantee NOT IN (SELECT oid FROM pg_roles WHERE rolname = 'mb_backup')
  UNION ALL
  SELECT format('role %s super=%s bypassrls=%s createrole=%s login=%s inherit=%s member_of=%s', r.rolname, r.rolsuper, r.rolbypassrls,
                r.rolcreaterole, r.rolcanlogin, r.rolinherit,
                coalesce((SELECT string_agg(m.roleid::regrole::text, ',' ORDER BY m.roleid::regrole::text)
                          FROM pg_auth_members m WHERE m.member = r.oid
                            AND m.roleid NOT IN (SELECT oid FROM pg_roles WHERE rolname = 'mb_backup')), '-'))
  FROM pg_roles r
  WHERE (r.rolname LIKE 'mb\_%' AND r.rolname <> 'mb_backup') OR r.rolname = current_user
  UNION ALL
  SELECT format('rls %s.%s enabled=%s forced=%s', n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity)
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname IN ('mb', 'mb_auth', 'mb_meta') AND c.relkind IN ('r', 'p')
) s;
