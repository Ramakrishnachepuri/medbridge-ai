-- MedBridge SaaS | 0051 (UAT fix batch, track C: D5 verification writes). Forward-only, idempotent.
--
-- D5 extension (owner approved 2026-12-19): while PROD_VERIFICATION_WRITES is on, the verification patient
-- may book the verification doctor on production. pt_listed gains ONE new environment name,
-- 'prod_verification', which the API passes only for a verification session with writes on
-- (verification.booking_env). It lists exactly one doctor: the synthetic doctor of the synthetic
-- "MedBridge Verification Clinic" (fixed ids, verification.py), never a real doctor, so the verification
-- patient can book nobody else. Every other environment name answers exactly as in 0035 ('prod': real
-- doctors only, so real people never find, list or book the verification doctor). pt_directory still
-- refuses the new name (its own environment list), so the public directory never shows it.
--
-- Rollback: code-only rollback to 1a35c3e is safe. Old code never passes 'prod_verification'; for every
-- name it passes, the function answers as before. No table, column or grant changes.
--
-- Functions replaced here (later migrations that replace the same ones must keep these lines):
--   pt_listed (0014, 0035: clinic-level doctor pause; kept unchanged for every existing environment name).
SET search_path = mb, public;
SET LOCAL ROLE mb_definer;

CREATE OR REPLACE FUNCTION pt_listed(p_doctor UUID, p_env TEXT) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT EXISTS (SELECT 1 FROM doctors d JOIN tenants t ON t.id = d.tenant_id
    WHERE d.id = p_doctor AND d.status = 'verified' AND t.status = 'active' AND t.kind <> 'platform' AND d.paused_at IS NULL
      AND CASE WHEN p_env = 'prod' THEN NOT d.is_synthetic AND NOT t.is_synthetic AND NOT t.is_demo
               WHEN p_env = 'prod_verification' THEN d.id = '0000004f-0000-4000-8000-0000000000c1'::uuid
                    AND t.id = '0000000f-0000-4000-8000-0000000000c1'::uuid AND d.is_synthetic AND t.is_synthetic AND NOT t.is_demo
               ELSE d.is_synthetic AND t.is_synthetic END) $$;

RESET ROLE;
