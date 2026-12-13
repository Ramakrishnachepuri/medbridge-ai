-- MedBridge AI SaaS | M2 migration 0006: audit hash chain v2.
-- Finding (M2 review): the v1 row hash did not cover id, actor_roles, break_glass_id, request_id
-- or ip_hash, and joined fields with no separator, so those columns could be changed (by someone
-- able to bypass the append-only triggers) without breaking the chain. v2 hashes every column,
-- length-prefixed, including id and prev_hash. Old rows keep hash_version 1 and verify as v1.
SET search_path = mb, public;
ALTER TABLE audit_log ADD COLUMN hash_version SMALLINT NOT NULL DEFAULT 1;
ALTER TABLE audit_log ALTER COLUMN hash_version SET DEFAULT 2;

CREATE OR REPLACE FUNCTION audit_row_hash_v2(r audit_log) RETURNS BYTEA LANGUAGE sql IMMUTABLE AS $$
  SELECT digest(
    (SELECT string_agg(length(v)::text || ':' || v, '|' ORDER BY ord) FROM unnest(ARRAY[
      r.id::text, r.tenant_id::text, to_char(r.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
      coalesce(r.actor_user_id::text, ''), coalesce(r.actor_roles, ''), r.action, r.entity_type, coalesce(r.entity_id, ''),
      coalesce(r.patient_id::text, ''), coalesce(r.break_glass_id::text, ''), coalesce(r.request_id, ''),
      coalesce(encode(r.ip_hash, 'hex'), ''), r.outcome, r.details::text, coalesce(encode(r.prev_hash, 'hex'), ''), '2'
    ]) WITH ORDINALITY AS t(v, ord)), 'sha256') $$;

CREATE OR REPLACE FUNCTION audit_chain() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE last BYTEA;
BEGIN
  PERFORM pg_advisory_xact_lock(727274);
  SELECT row_hash INTO last FROM audit_log ORDER BY id DESC LIMIT 1;
  NEW.prev_hash := last;
  NEW.hash_version := 2;
  NEW.row_hash := audit_row_hash_v2(NEW);
  RETURN NEW;
END $$;
