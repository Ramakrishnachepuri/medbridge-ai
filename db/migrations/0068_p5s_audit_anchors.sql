-- MedBridge SaaS | 0068 (P5.S security hardening, Track B; number provisional until merge).
-- Owner approval 2026-12-28 19:37 CST section 12; frozen baseline v1.0 rows 10.11 (protected audit logs), 10.12
-- (monitoring and alerts); EXECUTION-PLAN section 9 (0068 audit_anchors, 109 tables after merge).
--
-- audit_anchors: a record of each audit-chain anchor taken (the head row id, its hash and the row count at that
-- moment). The record in the database is a convenience; the protection comes from the copy kept OUTSIDE the
-- database: the job (python -m medbridge.saas.security_jobs anchor) writes each anchor, signed with a key the
-- database never sees, to a file the owner keeps elsewhere, and audit_verify --anchors FILE checks every one of them.
-- Deleting or rewriting the newest audit rows, which the chain alone cannot show (test_audit_immutability
-- test_tail_truncation_is_invisible_without_an_external_anchor), then fails verification.
--
-- Rules:
-- * platform-tenant rows under forced RLS; the API roles have no privilege on the table;
-- * written and read only by SECURITY DEFINER functions granted to mb_job (the job role): audit_anchor_take(),
--   audit_anchors_list(); append-only (no UPDATE, DELETE or TRUNCATE, like audit_log);
-- * each anchor also writes an audit row 'audit.anchor' with the head id and hash, so the chain itself records it;
-- * sec_signal_counts(hours): counts only (no person, no content) for the security check: refused actions by
--   action name, quarantined uploads, platform storage, sign-in limiter rows, the age of the last anchor.
-- Down path: db/rollback/0068_p5s_audit_anchors.down.sql (hand-run, ROLLBACK-P5S.md).
SET search_path = mb, public;

CREATE TABLE audit_anchors (
  id           BIGSERIAL PRIMARY KEY,
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  taken_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  head_id      BIGINT NOT NULL CHECK (head_id > 0),
  head_hash    BYTEA NOT NULL CHECK (length(head_hash) = 32),
  row_count    BIGINT NOT NULL CHECK (row_count > 0),
  external_ref TEXT CHECK (external_ref ~ '^[A-Za-z0-9._:/-]{1,120}$')
);
CREATE INDEX audit_anchors_taken_idx ON audit_anchors (taken_at DESC);
ALTER TABLE audit_anchors ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_anchors FORCE ROW LEVEL SECURITY;
REVOKE ALL ON audit_anchors FROM PUBLIC;
REVOKE ALL ON SEQUENCE audit_anchors_id_seq FROM PUBLIC;

CREATE OR REPLACE FUNCTION audit_anchor_no_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'refused: audit anchors are append-only';
END $$;
REVOKE ALL ON FUNCTION audit_anchor_no_change() FROM PUBLIC;
CREATE TRIGGER audit_anchors_no_update BEFORE UPDATE OR DELETE ON audit_anchors FOR EACH ROW EXECUTE FUNCTION audit_anchor_no_change();
CREATE TRIGGER audit_anchors_no_truncate BEFORE TRUNCATE ON audit_anchors FOR EACH STATEMENT EXECUTE FUNCTION audit_anchor_no_change();

-- Takes an anchor of the chain head as it is now. p_ref: where the external copy goes (a file name, not a path with
-- secrets). Serialised with the audit chain's own insert order by locking the newest row.
CREATE OR REPLACE FUNCTION audit_anchor_take(p_ref TEXT DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE h RECORD; n BIGINT; a audit_anchors; t UUID := platform_tenant();
BEGIN
  IF t IS NULL THEN RAISE EXCEPTION 'refused: no platform tenant yet'; END IF;
  IF p_ref IS NOT NULL AND p_ref !~ '^[A-Za-z0-9._:/-]{1,120}$' THEN RAISE EXCEPTION 'invalid: external reference'; END IF;
  SELECT id, row_hash INTO h FROM audit_log ORDER BY id DESC LIMIT 1;
  IF h.id IS NULL THEN RAISE EXCEPTION 'refused: the audit log is empty'; END IF;
  SELECT count(*) INTO n FROM audit_log WHERE id <= h.id;
  INSERT INTO audit_anchors (tenant_id, head_id, head_hash, row_count, external_ref) VALUES (t, h.id, h.row_hash, n, p_ref) RETURNING * INTO a;
  PERFORM adm_audit(t, 'audit.anchor', 'audit_anchor', a.id::text, jsonb_build_object('head_id', a.head_id, 'head_hash', encode(a.head_hash, 'hex'), 'rows', a.row_count), NULL);
  RETURN jsonb_build_object('id', a.id, 'taken_at', to_char(a.taken_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'head_id', a.head_id,
                            'head_hash', encode(a.head_hash, 'hex'), 'rows', a.row_count, 'external_ref', a.external_ref);
END $$;

CREATE OR REPLACE FUNCTION audit_anchors_list(p_limit INTEGER DEFAULT 30) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT coalesce(jsonb_agg(x ORDER BY (x->>'id')::bigint DESC), '[]'::jsonb) FROM (
    SELECT jsonb_build_object('id', id, 'taken_at', to_char(taken_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'head_id', head_id,
                              'head_hash', encode(head_hash, 'hex'), 'rows', row_count, 'external_ref', external_ref) AS x
      FROM audit_anchors ORDER BY id DESC LIMIT greatest(1, least(coalesce(p_limit, 30), 1000))) s $$;

-- Counts only, for the security check (security_check.py); no person, no content, no row ids.
CREATE OR REPLACE FUNCTION sec_signal_counts(p_hours INTEGER DEFAULT 24) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE hrs INTEGER := greatest(1, least(coalesce(p_hours, 24), 720)); since TIMESTAMPTZ; denied JSONB; q BIGINT; qa BIGINT; st BIGINT; att BIGINT; last TIMESTAMPTZ; total BIGINT;
BEGIN
  since := now() - make_interval(hours => hrs);
  SELECT coalesce(jsonb_object_agg(action, n), '{}'::jsonb), coalesce(sum(n), 0) INTO denied, total
    FROM (SELECT action, count(*) AS n FROM audit_log WHERE occurred_at > since AND outcome = 'denied' GROUP BY action) d;
  SELECT count(*) INTO q FROM documents WHERE scan_status = 'quarantine' AND created_at > since;
  SELECT count(*) INTO qa FROM documents WHERE scan_status = 'quarantine' AND storage_backend IS NOT NULL AND purged_at IS NULL;
  SELECT coalesce(sum(bytes), 0) INTO st FROM documents WHERE storage_backend IS NOT NULL AND purged_at IS NULL;
  SELECT count(*) INTO att FROM mb_auth.attempts WHERE created_at > since;
  SELECT max(taken_at) INTO last FROM audit_anchors;
  RETURN jsonb_build_object('hours', hrs, 'denied_total', total, 'denied_by_action', denied, 'quarantined_new', q, 'quarantined_held', qa,
                            'storage_bytes', st, 'signin_limiter_rows', att,
                            'last_anchor_age_hours', CASE WHEN last IS NULL THEN NULL ELSE round(extract(epoch FROM now() - last) / 3600.0, 2) END);
END $$;

REVOKE ALL ON FUNCTION audit_anchor_take(TEXT), audit_anchors_list(INTEGER), sec_signal_counts(INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION audit_anchor_take(TEXT), audit_anchors_list(INTEGER), sec_signal_counts(INTEGER) TO mb_job;
SELECT mb_meta.apply_definer_exemptions();
