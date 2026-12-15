-- MedBridge SaaS | 0024: revocations survive a backup restore, and a restored database stays closed to
-- the API until every deletion and revocation since that backup has been replayed (M9 revoke).
--
-- Owner requirements (15 Dec 2026, m9/REVOCATION-BACKUP-REPORT.md):
--   1. A doctor's access, a family link, a consent or a staff invitation that was revoked can never come
--      back from an older backup. 0021/0023 made deletes durable (deletion_tombstones); revocations were
--      status changes with no durable record (pt_grant_revoke, pt_family_revoke, pt_consent_withdraw,
--      adm_invite_revoke, and the API's own routes that do the same). A clinic admin suspending a staff
--      member (adm_member_set_status, membership) is the same kind of loss of access and is covered too.
--      Now every revocation, by any path
--      (functions, API routes, the consent cascade, cancelling a visit, erasing a person), writes an
--      append-only revocation_records row from a trigger on the table itself, so no path can forget it.
--   2. A restored database is SEALED (mb_gate.restore_seal has a row; scripts/review-restore.sh writes it
--      BEFORE pg_restore, so there is no moment when the restored data is open). The API checks
--      restore_gate_open() at start-up, on /api/v2/health and before every request, and refuses while
--      sealed. restore_replay(ledger) replays the deletion tombstones and the revocation records of the
--      newest database or export, checks that every one of them is in force, ends every session that came
--      back with the backup (so an approval needs a fresh sign-in, two-step check and step-up), and only
--      then removes the seal, all in one transaction: if anything fails nothing changes and the seal stays.
--   3. Replay is idempotent (each record has its id) and never undoes a later, legitimate re-grant: a
--      revocation is applied only to a row that existed at the revocation time (created / invited / given
--      / signed at or before revoked_at). A record is applied only to a row of its own organisation and
--      person, so a record can never touch another organisation's data.
--   4. Prescriptions: a signed or issued prescription that is later revoked (voided) gets a record, so the
--      void is replayed too; drafts restored from a backup stay drafts (nothing here approves anything).
--      A doctor removing an item from a draft (rx_item_delete) writes a deletion tombstone (record kind
--      rx_item), replayed like the other single deletes.
--
-- Tables and ownership. revocation_records belongs to mb_definer (append-only: a trigger refuses UPDATE,
-- DELETE and TRUNCATE for everyone, its owner included). Forced RLS; the only policy is mb_definer's
-- (and the read-only backup login's, scripts/review-backup-role.sql). No API role has any grant on it.
-- mb_gate (schema + table) belongs to the migration owner and lives OUTSIDE the dumped schemas, so a seal
-- never travels inside a backup and a backup of an open database never carries "open" into a restore.
-- Forward-only and idempotent; runs on a superuser, on a non-superuser owner (0010) and in PGlite.
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- 1. The restore gate (migration owner; scripts/review-restore-seal.sql creates the same before a restore)
-- ---------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS mb_gate;
CREATE TABLE IF NOT EXISTS mb_gate.restore_seal (
  id        INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  sealed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  note      TEXT NOT NULL DEFAULT 'restored from a backup: run scripts/review-replay.sh with the newest ledger'
);
GRANT USAGE ON SCHEMA mb_gate TO mb_definer;
GRANT SELECT, DELETE ON mb_gate.restore_seal TO mb_definer;  -- the replay removes the seal; only the owner seals

-- deletion tombstones: a draft prescription item is a record kind too (0023 shape, one more kind)
ALTER TABLE deletion_tombstones DROP CONSTRAINT IF EXISTS deletion_tombstones_record_shape;
ALTER TABLE deletion_tombstones ADD CONSTRAINT deletion_tombstones_record_shape CHECK (
  (scope = 'record') = (record_id IS NOT NULL)
  AND (scope <> 'record' OR (patient_id IS NOT NULL AND cardinality(kinds) = 1 AND kinds[1] IN ('report','medicine','rx_item'))));

-- 0010 apply_definer_exemptions, plus: tables that must belong to mb_definer get it back after a
-- pg_restore --no-owner (scripts/review-restore.sh), which hands every table to the restoring login.
CREATE OR REPLACE FUNCTION mb_meta.apply_definer_exemptions() RETURNS void LANGUAGE plpgsql AS $$
DECLARE t RECORD; f RECORD; v RECORD; o RECORD;
BEGIN
  FOR o IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'mb' AND c.relkind = 'r' AND c.relname IN ('revocation_records')
             AND c.relowner <> 'mb_definer'::regrole AND pg_has_role(current_user, c.relowner, 'USAGE') LOOP
    EXECUTE format('ALTER TABLE %I.%I OWNER TO mb_definer', o.nspname, o.relname);
  END LOOP;
  -- Grants only on objects the caller owns (views already handed to mb_definer are skipped).
  FOR o IN SELECT n.nspname, c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname IN ('mb','mb_auth','mb_meta') AND c.relkind IN ('r','p','S','v')
             AND pg_has_role(current_user, c.relowner, 'USAGE') AND c.relowner <> 'mb_definer'::regrole LOOP
    IF o.nspname = 'mb_meta' THEN
      -- read-only on bookkeeping, so a portable pg_dump can run as mb_definer (scripts/review-export.sh)
      IF o.relkind IN ('r','p') THEN EXECUTE format('GRANT SELECT ON %I.%I TO mb_definer', o.nspname, o.relname); END IF;
    ELSIF o.relkind = 'S' THEN
      EXECUTE format('GRANT ALL ON SEQUENCE %I.%I TO mb_definer', o.nspname, o.relname);
    ELSE
      EXECUTE format('GRANT ALL ON TABLE %I.%I TO mb_definer', o.nspname, o.relname);
    END IF;
  END LOOP;
  FOR t IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind IN ('r','p') AND c.relrowsecurity AND n.nspname IN ('mb','mb_auth') LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_policies p WHERE p.schemaname = t.nspname AND p.tablename = t.relname
                   AND p.policyname = 'zz_definer_all') THEN
      EXECUTE format('CREATE POLICY zz_definer_all ON %I.%I FOR ALL TO mb_definer USING (true) WITH CHECK (true)',
                     t.nspname, t.relname);
    END IF;
  END LOOP;
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE p.prosecdef AND n.nspname IN ('mb','mb_auth') AND p.proowner <> 'mb_definer'::regrole LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO mb_definer', f.sig);
  END LOOP;
  -- Views that are not security_invoker run their RLS checks as the view owner.
  FOR v IN SELECT n.nspname, c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE c.relkind = 'v' AND n.nspname IN ('mb','mb_auth')
             AND NOT coalesce(c.reloptions @> ARRAY['security_invoker=true'], false)
             AND c.relowner <> 'mb_definer'::regrole LOOP
    EXECUTE format('ALTER VIEW %I.%I OWNER TO mb_definer', v.nspname, v.relname);
  END LOOP;
END $$;

SET LOCAL ROLE mb_definer;

-- ---------------------------------------------------------------------
-- 2. Revocation records (append-only, mb_definer's)
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS revocation_records (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL,              -- the organisation of the revoked row; no foreign key (it outlives rows)
  kind        TEXT NOT NULL CHECK (kind IN ('access_grant','family_link','consent','invitation','prescription','membership')),
  target_id   UUID NOT NULL,              -- the revoked row's id
  patient_id  UUID,                       -- the person it was about (NULL for a staff invitation)
  revoked_at  TIMESTAMPTZ NOT NULL,       -- the revocation time stamped on the row itself (a membership has none: the time of the change)
  revoked_by  UUID,                       -- who did it (NULL for a job or a restore replay)
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (kind, target_id, revoked_at)
);
ALTER TABLE revocation_records ENABLE ROW LEVEL SECURITY;
ALTER TABLE revocation_records FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'mb' AND tablename = 'revocation_records' AND policyname = 'zz_definer_all') THEN
    CREATE POLICY zz_definer_all ON revocation_records FOR ALL TO mb_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
REVOKE ALL ON revocation_records FROM PUBLIC;

CREATE OR REPLACE FUNCTION revocation_records_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'revocation records are append-only' USING ERRCODE = 'insufficient_privilege';
END $$;
DROP TRIGGER IF EXISTS revocation_records_append_only_trg ON revocation_records;
CREATE TRIGGER revocation_records_append_only_trg BEFORE UPDATE OR DELETE ON revocation_records FOR EACH ROW EXECUTE FUNCTION revocation_records_append_only();
DROP TRIGGER IF EXISTS revocation_records_no_truncate_trg ON revocation_records;
CREATE TRIGGER revocation_records_no_truncate_trg BEFORE TRUNCATE ON revocation_records FOR EACH STATEMENT EXECUTE FUNCTION revocation_records_append_only();

-- One record per revocation, from the row itself (every path that revokes runs through these triggers).
-- A replay re-applies a record with its own revoked_at, so the trigger then finds it and adds nothing.
CREATE OR REPLACE FUNCTION revocation_capture() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE n JSONB := to_jsonb(NEW); k TEXT := TG_ARGV[0]; at TIMESTAMPTZ;
BEGIN
  at := CASE WHEN k = 'consent' THEN (n->>'withdrawn_at')::timestamptz ELSE coalesce((n->>'revoked_at')::timestamptz, now()) END;
  INSERT INTO revocation_records (tenant_id, kind, target_id, patient_id, revoked_at, revoked_by)
    VALUES ((n->>'tenant_id')::uuid, k, (n->>'id')::uuid, nullif(n->>'patient_id', '')::uuid, at, ctx_user())
    ON CONFLICT (kind, target_id, revoked_at) DO NOTHING;
  RETURN NULL;
END $$;

RESET ROLE;  -- triggers on tables the migration owner owns are created by that owner
DROP TRIGGER IF EXISTS zz_revocation_record_trg ON access_grants;
CREATE TRIGGER zz_revocation_record_trg AFTER UPDATE OF status ON access_grants FOR EACH ROW
  WHEN (NEW.status = 'revoked' AND OLD.status IS DISTINCT FROM 'revoked') EXECUTE FUNCTION revocation_capture('access_grant');
DROP TRIGGER IF EXISTS zz_revocation_record_trg ON family_links;
CREATE TRIGGER zz_revocation_record_trg AFTER UPDATE OF status ON family_links FOR EACH ROW
  WHEN (NEW.status = 'revoked' AND OLD.status IS DISTINCT FROM 'revoked') EXECUTE FUNCTION revocation_capture('family_link');
DROP TRIGGER IF EXISTS zz_revocation_record_trg ON consents;
CREATE TRIGGER zz_revocation_record_trg AFTER UPDATE OF withdrawn_at ON consents FOR EACH ROW
  WHEN (OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL) EXECUTE FUNCTION revocation_capture('consent');
DROP TRIGGER IF EXISTS zz_revocation_record_trg ON member_invitations;
CREATE TRIGGER zz_revocation_record_trg AFTER UPDATE OF status ON member_invitations FOR EACH ROW
  WHEN (NEW.status = 'revoked' AND OLD.status IS DISTINCT FROM 'revoked') EXECUTE FUNCTION revocation_capture('invitation');
DROP TRIGGER IF EXISTS zz_revocation_record_trg ON memberships;
CREATE TRIGGER zz_revocation_record_trg AFTER UPDATE OF status ON memberships FOR EACH ROW
  WHEN (OLD.status = 'active' AND NEW.status <> 'active') EXECUTE FUNCTION revocation_capture('membership');
DROP TRIGGER IF EXISTS zz_revocation_record_trg ON prescriptions;
CREATE TRIGGER zz_revocation_record_trg AFTER UPDATE OF status ON prescriptions FOR EACH ROW
  WHEN (NEW.status = 'revoked' AND OLD.status IS DISTINCT FROM 'revoked') EXECUTE FUNCTION revocation_capture('prescription');
SET LOCAL ROLE mb_definer;

-- ---------------------------------------------------------------------
-- 3. Replay of revocation records into a restored copy
-- ---------------------------------------------------------------------
-- p: [{id, tenant_id, kind, target_id, patient_id, revoked_at, revoked_by}, ...] (scripts/review-ledger.sh).
-- In revoked_at order. A record already here is skipped (idempotent). A record whose row is in this copy
-- but belongs to another organisation or person is refused (counted, never applied, never stored). A row
-- not in this copy: the record is still stored, so every later backup carries it. A row created, invited,
-- given or signed AFTER the revocation is a later re-grant and is left alone ('newer').
CREATE OR REPLACE FUNCTION revocations_replay(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r JSONB; rid UUID; k TEXT; tg UUID; ten UUID; pid UUID; at TIMESTAMPTZ; who UUID; rt UUID; rp UUID; n INT;
        applied INT := 0; kept INT := 0; newer INT := 0; skipped INT := 0; refused INT := 0;
BEGIN
  IF jsonb_typeof(coalesce(p, '[]')) <> 'array' THEN RAISE EXCEPTION 'refused: the revocation list must be a list'; END IF;
  FOR r IN SELECT x FROM jsonb_array_elements(coalesce(p, '[]')) x ORDER BY (x->>'revoked_at')::timestamptz, x->>'id' LOOP
    rid := (r->>'id')::uuid; k := r->>'kind'; tg := (r->>'target_id')::uuid; ten := (r->>'tenant_id')::uuid;
    pid := nullif(r->>'patient_id', '')::uuid; at := (r->>'revoked_at')::timestamptz; who := nullif(r->>'revoked_by', '')::uuid;
    IF rid IS NULL OR tg IS NULL OR ten IS NULL OR at IS NULL OR k IS NULL
       OR k NOT IN ('access_grant','family_link','consent','invitation','prescription','membership') THEN
      RAISE EXCEPTION 'refused: a revocation record in the list is incomplete';
    END IF;
    IF EXISTS (SELECT 1 FROM revocation_records WHERE id = rid) THEN skipped := skipped + 1; CONTINUE; END IF;
    rt := NULL; rp := NULL;
    IF k = 'access_grant' THEN SELECT tenant_id, patient_id INTO rt, rp FROM access_grants WHERE id = tg;
    ELSIF k = 'family_link' THEN SELECT tenant_id, patient_id INTO rt, rp FROM family_links WHERE id = tg;
    ELSIF k = 'consent' THEN SELECT tenant_id, patient_id INTO rt, rp FROM consents WHERE id = tg;
    ELSIF k = 'invitation' THEN SELECT tenant_id INTO rt FROM member_invitations WHERE id = tg;
    ELSIF k = 'membership' THEN SELECT tenant_id INTO rt FROM memberships WHERE id = tg;
    ELSE SELECT tenant_id, patient_id INTO rt, rp FROM prescriptions WHERE id = tg;
    END IF;
    -- a record only ever acts on a row of its own organisation and person
    IF (rt IS NOT NULL AND (rt <> ten OR rp IS DISTINCT FROM pid)) OR NOT EXISTS (SELECT 1 FROM tenants WHERE id = ten) THEN
      refused := refused + 1; CONTINUE;
    END IF;
    INSERT INTO revocation_records (id, tenant_id, kind, target_id, patient_id, revoked_at, revoked_by)
      VALUES (rid, ten, k, tg, pid, at, who) ON CONFLICT (kind, target_id, revoked_at) DO NOTHING;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 0 THEN skipped := skipped + 1; CONTINUE; END IF;  -- the same revocation under another id
    IF rt IS NULL THEN kept := kept + 1; CONTINUE; END IF;   -- not in this copy
    IF k = 'access_grant' THEN
      UPDATE access_grants SET status = 'revoked', revoked_at = at WHERE id = tg AND status IN ('pending','active') AND created_at <= at;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n = 0 AND EXISTS (SELECT 1 FROM access_grants WHERE id = tg AND status IN ('pending','active') AND created_at > at) THEN newer := newer + 1; CONTINUE; END IF;
    ELSIF k = 'family_link' THEN
      UPDATE family_links SET status = 'revoked', revoked_at = at WHERE id = tg AND status IN ('invited','active') AND invited_at <= at;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n = 0 AND EXISTS (SELECT 1 FROM family_links WHERE id = tg AND status IN ('invited','active') AND invited_at > at) THEN newer := newer + 1; CONTINUE; END IF;
    ELSIF k = 'consent' THEN
      UPDATE consents SET withdrawn_at = at WHERE id = tg AND withdrawn_at IS NULL AND given_at <= at;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n = 0 AND EXISTS (SELECT 1 FROM consents WHERE id = tg AND withdrawn_at IS NULL AND given_at > at) THEN newer := newer + 1; CONTINUE; END IF;
    ELSIF k = 'invitation' THEN
      UPDATE member_invitations SET status = 'revoked', revoked_at = at WHERE id = tg AND status = 'invited' AND created_at <= at;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n = 0 AND EXISTS (SELECT 1 FROM member_invitations WHERE id = tg AND status = 'invited' AND created_at > at) THEN newer := newer + 1; CONTINUE; END IF;
    ELSIF k = 'membership' THEN
      -- a member switched back on after the suspension has a newer updated_at (memberships_touch, 0001)
      UPDATE memberships SET status = 'suspended' WHERE id = tg AND status = 'active' AND updated_at <= at;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n = 0 AND EXISTS (SELECT 1 FROM memberships WHERE id = tg AND status = 'active' AND updated_at > at) THEN newer := newer + 1; CONTINUE; END IF;
    ELSE
      UPDATE prescriptions SET status = 'revoked', revoked_at = at WHERE id = tg AND status IN ('signed','issued') AND signed_at <= at;
      GET DIAGNOSTICS n = ROW_COUNT;
      IF n = 0 AND EXISTS (SELECT 1 FROM prescriptions WHERE id = tg AND status IN ('signed','issued') AND signed_at > at) THEN newer := newer + 1; CONTINUE; END IF;
    END IF;
    IF n > 0 THEN applied := applied + 1; ELSE skipped := skipped + 1; END IF;  -- else: already ended in this copy
  END LOOP;
  RETURN jsonb_build_object('applied', applied, 'kept', kept, 'newer', newer, 'skipped', skipped, 'refused', refused);
END $$;

-- How many deletions and revocations recorded in this database are NOT in force (0 = all replayed).
-- A revocation is in force unless its row is still live and dates from before the revocation; a delete is
-- in force unless its row is still here (and not one a rule keeps: a report a doctor added to a visit, a
-- prescribed medicine, an item of a prescription that is no longer a draft).
CREATE OR REPLACE FUNCTION restore_unreplayed() RETURNS INT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT (SELECT count(*) FROM revocation_records rr WHERE
            (rr.kind = 'access_grant' AND EXISTS (SELECT 1 FROM access_grants g WHERE g.id = rr.target_id AND g.tenant_id = rr.tenant_id AND g.status IN ('pending','active') AND g.created_at <= rr.revoked_at))
         OR (rr.kind = 'family_link' AND EXISTS (SELECT 1 FROM family_links f WHERE f.id = rr.target_id AND f.tenant_id = rr.tenant_id AND f.status IN ('invited','active') AND f.invited_at <= rr.revoked_at))
         OR (rr.kind = 'consent' AND EXISTS (SELECT 1 FROM consents c WHERE c.id = rr.target_id AND c.tenant_id = rr.tenant_id AND c.withdrawn_at IS NULL AND c.given_at <= rr.revoked_at))
         OR (rr.kind = 'invitation' AND EXISTS (SELECT 1 FROM member_invitations i WHERE i.id = rr.target_id AND i.tenant_id = rr.tenant_id AND i.status = 'invited' AND i.created_at <= rr.revoked_at))
         OR (rr.kind = 'prescription' AND EXISTS (SELECT 1 FROM prescriptions x WHERE x.id = rr.target_id AND x.tenant_id = rr.tenant_id AND x.status IN ('signed','issued') AND x.signed_at <= rr.revoked_at))
         OR (rr.kind = 'membership' AND EXISTS (SELECT 1 FROM memberships m WHERE m.id = rr.target_id AND m.tenant_id = rr.tenant_id AND m.status = 'active' AND m.updated_at <= rr.revoked_at)))::int
       + (SELECT count(*) FROM deletion_tombstones d WHERE
            (d.scope = 'person' AND EXISTS (SELECT 1 FROM patients p WHERE p.id = d.patient_id AND p.status <> 'deleted'))
         OR (d.scope = 'account' AND EXISTS (SELECT 1 FROM users u WHERE u.id = d.user_id AND u.status <> 'deleted'))
         OR (d.scope = 'record' AND d.kinds[1] = 'report' AND EXISTS (SELECT 1 FROM reports r WHERE r.id = d.record_id AND NOT EXISTS (SELECT 1 FROM encounter_attachments a WHERE a.report_id = r.id)))
         OR (d.scope = 'record' AND d.kinds[1] = 'medicine' AND EXISTS (SELECT 1 FROM patient_medications m WHERE m.id = d.record_id AND m.source <> 'prescription'))
         OR (d.scope = 'record' AND d.kinds[1] = 'rx_item' AND EXISTS (SELECT 1 FROM prescription_items i JOIN prescriptions x ON x.id = i.prescription_id WHERE i.id = d.record_id AND x.status IN ('ai_draft','draft'))))::int $$;

-- Open for the API? (false while the database is sealed after a restore). The API and its health check call it.
CREATE OR REPLACE FUNCTION restore_gate_open() RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT NOT EXISTS (SELECT 1 FROM mb_gate.restore_seal) $$;

-- After a restore: replay, check, end the restored sessions, open. One transaction: any failure leaves the
-- database exactly as it was, sealed. p: the ledger of the NEWEST database or export
-- {format: 'medbridge-restore-ledger', version: 1, tombstones: [...], revocations: [...]} (scripts/review-ledger.sh).
-- Running it again on an open database replays again and changes nothing.
CREATE OR REPLACE FUNCTION restore_replay(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t JSONB; r JSONB; sealed TIMESTAMPTZ; ended INT := 0; bad INT;
BEGIN
  IF jsonb_typeof(p) IS DISTINCT FROM 'object' OR p->>'format' IS DISTINCT FROM 'medbridge-restore-ledger' OR p->>'version' IS DISTINCT FROM '1'
     OR jsonb_typeof(p->'tombstones') IS DISTINCT FROM 'array' OR jsonb_typeof(p->'revocations') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'refused: this is not a MedBridge restore ledger (scripts/review-ledger.sh)';
  END IF;
  SELECT sealed_at INTO sealed FROM mb_gate.restore_seal;
  t := rights_replay_tombstones(p->'tombstones');
  r := revocations_replay(p->'revocations');
  bad := restore_unreplayed();
  IF bad > 0 THEN
    RAISE EXCEPTION 'refused: % deletion(s) or revocation(s) are still not in force after the replay; the database stays closed', bad;
  END IF;
  IF sealed IS NOT NULL THEN
    -- every session that came back with the backup ends: signing in, the two-step check and any step-up
    -- (approving a prescription, deleting data) start fresh on the restored database
    UPDATE mb_auth.sessions SET revoked_at = now() WHERE revoked_at IS NULL;
    GET DIAGNOSTICS ended = ROW_COUNT;
    DELETE FROM mb_gate.restore_seal;
  END IF;
  PERFORM adm_audit(platform_tenant(), 'restore.replay', 'restore', NULL,
    jsonb_build_object('tombstones', t, 'revocations', r, 'sessions_ended', ended, 'opened', sealed IS NOT NULL), NULL);
  RETURN jsonb_build_object('tombstones', t, 'revocations', r, 'sessions_ended', ended, 'was_sealed', sealed IS NOT NULL, 'gate', 'open');
END $$;

-- ---------------------------------------------------------------------
-- 4. A draft prescription item removed by the doctor writes a deletion tombstone (record kind rx_item)
-- ---------------------------------------------------------------------
-- 0023 rights_record_core, plus kind rx_item: only an item of a prescription that is still a draft
-- (rx_item_guard refuses any other, and a signed prescription keeps its items).
CREATE OR REPLACE FUNCTION rights_record_core(p_kind TEXT, p_id UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE n INT;
BEGIN
  IF p_kind = 'report' THEN
    -- a report a doctor added to a visit belongs to that visit and stays (same rule as 0017 and 0021)
    IF EXISTS (SELECT 1 FROM encounter_attachments WHERE report_id = p_id) THEN RETURN false; END IF;
    UPDATE documents SET wrapped_dek = '\x00'::bytea, deleted_at = coalesce(deleted_at, now())
     WHERE id = (SELECT document_id FROM reports WHERE id = p_id) AND NOT legal_hold AND deleted_at IS NULL;
    DELETE FROM ocr_results WHERE report_id = p_id;
    DELETE FROM reports WHERE id = p_id;  -- values go with it (ON DELETE CASCADE)
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSIF p_kind = 'medicine' THEN
    -- a medicine from a doctor's signed prescription stays (same rule as 0019 and 0021)
    IF EXISTS (SELECT 1 FROM patient_medications WHERE id = p_id AND source = 'prescription') THEN RETURN false; END IF;
    DELETE FROM reminders WHERE medication_id = p_id;
    DELETE FROM patient_medications WHERE id = p_id;
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSIF p_kind = 'rx_item' THEN
    IF NOT EXISTS (SELECT 1 FROM prescription_items i JOIN prescriptions x ON x.id = i.prescription_id WHERE i.id = p_id AND x.status IN ('ai_draft','draft')) THEN
      RETURN false;
    END IF;
    DELETE FROM prescription_items WHERE id = p_id;
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSE
    RAISE EXCEPTION 'refused: unknown record kind';
  END IF;
  RETURN n > 0;
END $$;

-- Called by the API (clinical.py rx_item_delete) right after it removed one item, in the same transaction.
-- It writes the tombstone only for the treating side of that prescription: the caller is a member and a
-- doctor of the prescription's organisation with a live grant for the person, the prescription is still a
-- draft, and the item is really gone. Nothing else; it deletes nothing itself.
CREATE OR REPLACE FUNCTION rx_item_tombstone(p_rx UUID, p_item UUID) RETURNS BOOLEAN LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE x prescriptions;
BEGIN
  SELECT * INTO x FROM prescriptions WHERE id = p_rx;
  IF x.id IS NULL OR x.tenant_id IS DISTINCT FROM ctx_tenant() OR NOT ctx_is_member() OR NOT has_role('doctor') OR NOT has_grant(x.patient_id, 'prescriptions') THEN
    RAISE EXCEPTION 'not_found: no such prescription';
  END IF;
  IF x.status NOT IN ('ai_draft','draft') THEN RAISE EXCEPTION 'refused: items are locked once a prescription is approved'; END IF;
  IF EXISTS (SELECT 1 FROM prescription_items WHERE id = p_item) THEN RAISE EXCEPTION 'refused: the item is still on the prescription'; END IF;
  INSERT INTO deletion_tombstones (tenant_id, scope, patient_id, record_id, kinds, requested_by)
    VALUES (platform_tenant(), 'record', x.patient_id, p_item, '{rx_item}', ctx_user());
  RETURN true;
END $$;

-- 0023 rights_replay_tombstones, plus: an rx_item tombstone acts only on an item of a prescription of the
-- tombstone's own person. Everything else as in 0023.
CREATE OR REPLACE FUNCTION rights_replay_tombstones(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t JSONB; done INT := 0; skipped INT := 0; pid UUID; uid UUID; who UUID; rec UUID;
BEGIN
  FOR t IN SELECT * FROM jsonb_array_elements(coalesce(p, '[]')) LOOP
    pid := nullif(t->>'patient_id', '')::uuid; uid := nullif(t->>'user_id', '')::uuid; who := (t->>'requested_by')::uuid;
    rec := nullif(t->>'record_id', '')::uuid;
    IF NOT EXISTS (SELECT 1 FROM users WHERE id = who)
       OR EXISTS (SELECT 1 FROM deletion_tombstones d WHERE d.scope = t->>'scope' AND d.patient_id IS NOT DISTINCT FROM pid AND d.user_id IS NOT DISTINCT FROM uid
                    AND d.record_id IS NOT DISTINCT FROM rec AND d.created_at = (t->>'created_at')::timestamptz) THEN  -- already done in this database
      skipped := skipped + 1; CONTINUE;
    END IF;
    IF t->>'scope' = 'person' AND EXISTS (SELECT 1 FROM patients WHERE id = pid AND status <> 'deleted') THEN
      PERFORM rights_erase_core(pid, who, false); done := done + 1;
    ELSIF t->>'scope' = 'items' AND EXISTS (SELECT 1 FROM patients WHERE id = pid AND status <> 'deleted') THEN
      PERFORM rights_items_core(pid, who, ARRAY(SELECT jsonb_array_elements_text(t->'kinds')), false); done := done + 1;
    ELSIF t->>'scope' = 'account' AND EXISTS (SELECT 1 FROM users WHERE id = uid AND status <> 'deleted') THEN
      PERFORM rights_close_core(uid, false); done := done + 1;
    ELSIF t->>'scope' = 'record' AND rec IS NOT NULL AND EXISTS (SELECT 1 FROM patients WHERE id = pid AND status <> 'deleted')
          AND (t->'kinds'->>0 IS DISTINCT FROM 'rx_item'
               OR EXISTS (SELECT 1 FROM prescription_items i JOIN prescriptions x ON x.id = i.prescription_id WHERE i.id = rec AND x.patient_id = pid))
          AND rights_record_core(t->'kinds'->>0, rec) THEN
      done := done + 1;
    ELSE skipped := skipped + 1; CONTINUE;
    END IF;
    INSERT INTO deletion_tombstones (tenant_id, scope, patient_id, user_id, record_id, kinds, requested_by, created_at)
      VALUES (platform_tenant(), t->>'scope', pid, uid, rec, ARRAY(SELECT jsonb_array_elements_text(coalesce(t->'kinds', '[]'))), who, coalesce((t->>'created_at')::timestamptz, now()));
  END LOOP;
  PERFORM adm_audit(platform_tenant(), 'tombstones.replay', 'deletion', NULL, jsonb_build_object('replayed', done, 'skipped', skipped), NULL);
  RETURN jsonb_build_object('replayed', done, 'skipped', skipped);
END $$;

-- Who may call what. The API roles: only the gate check, and the rx item tombstone (which checks the caller).
-- Everything that replays, verifies or captures: mb_definer only (a restore, run by the owner).
REVOKE ALL ON FUNCTION restore_gate_open() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION restore_gate_open() TO mb_app, mb_auth, mb_definer;
REVOKE ALL ON FUNCTION rx_item_tombstone(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rx_item_tombstone(UUID, UUID) TO mb_app, mb_definer;
DO $$ DECLARE f RECORD; BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'mb' AND p.proname IN ('revocation_capture','revocations_replay','restore_unreplayed','restore_replay','rights_record_core','rights_replay_tombstones') LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO mb_definer', f.sig);
  END LOOP;
END $$;

RESET ROLE;

SELECT mb_meta.apply_definer_exemptions();
