-- MedBridge SaaS | 0045 (UAT fix 2026-12-19, owner item 1): a follow-up is added once, and a doctor can
-- remove one before the note is signed. Synthetic data only. Forward-only, idempotent, additive.
--
--  * Owner UAT on review 1a35c3e: "Add to care plan" pressed several times made nine identical follow-ups.
--    The API now finds the same item on the same note and returns it (clinical.py care_plan_add). This
--    trigger is the database's own guard: an INSERT of an open item with the same note, kind, title
--    (ignoring case and outer spaces) and due date as an open item already there is refused. A
--    transaction-scoped advisory lock per note makes two inserts at the same moment wait for each other, so
--    the second one sees the first. Items already stored are not touched (no index is built over them, so
--    a database that already holds copies migrates as is; the doctor can remove copies on unsigned notes).
--  * Removing before signing: mb_app may DELETE a care plan item only while its note is unsigned
--    (note_is_signed false), inside the tenant, as a doctor with a notes grant for the patient. A signed
--    note's items stay on record (0004 care_plan_guard still locks their content).
--
-- Rollback safety (code-only rollback to 1a35c3e): older code never deletes care plan items, and its
-- repeated identical insert is refused with the usual 409 ("That change is not allowed." or the trigger
-- text) instead of a copy. No table, column or existing function changes. No new table, so the backup
-- role scripts and table counts are unchanged.
SET search_path = mb, public;

CREATE OR REPLACE FUNCTION care_plan_once() RETURNS trigger LANGUAGE plpgsql SET search_path = mb, public AS $$
BEGIN
  IF NEW.status <> 'open' THEN RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('care_plan:' || NEW.note_id::text, 0));
  IF EXISTS (
    SELECT 1 FROM care_plan_items c
    WHERE c.note_id = NEW.note_id AND c.kind = NEW.kind AND c.status = 'open'
      AND lower(btrim(c.title)) = lower(btrim(NEW.title)) AND c.due_on IS NOT DISTINCT FROM NEW.due_on
  ) THEN
    RAISE EXCEPTION 'this care plan item is already on the note';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS care_plan_once_trg ON care_plan_items;
CREATE TRIGGER care_plan_once_trg BEFORE INSERT ON care_plan_items FOR EACH ROW EXECUTE FUNCTION care_plan_once();

GRANT DELETE ON care_plan_items TO mb_app;
DROP POLICY IF EXISTS cp_doctor_del ON care_plan_items;
CREATE POLICY cp_doctor_del ON care_plan_items FOR DELETE TO mb_app USING (
  tenant_id = ctx_tenant() AND has_role('doctor') AND has_grant(patient_id, 'notes') AND NOT note_is_signed(note_id));
