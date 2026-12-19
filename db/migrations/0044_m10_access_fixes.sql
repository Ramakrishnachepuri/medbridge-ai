-- MedBridge SaaS | 0050 (M10 final, access and correctness fixes): two small changes. Synthetic data only.
-- Forward-only, idempotent.
--
--  * Google Calendar: mb_auth.gcal_connections.needs_reconnect_at. Set when Google refuses the stored
--    refresh token (invalid_grant: the doctor removed MedBridge's access, changed their Google password, or
--    the grant expired). While it is set MedBridge stops calling Google with that token and the doctor sees
--    "Reconnect Google Calendar"; connecting again clears it.
--  * Prescription withdraw (safety): the signing doctor can withdraw their own signed prescription even after
--    the care grant for that patient has ended. 0043's rx_withdraw ran with the doctor's own rights, so the
--    row-level policy (rx_doctor_upd: an active care grant) hid the prescription once the grant ended, and a
--    wrong prescription could no longer be withdrawn. rx_withdraw is now SECURITY DEFINER (owned by
--    mb_definer, like every definer function since 0010) and checks for itself: this tenant, the doctor role
--    here, the signing doctor only, a signed or issued prescription, aal2 with a fresh step-up, and a reason
--    from the fixed list. It returns the few facts the API needs for its answer and the audit row (no health
--    detail). rx_replace is unchanged: a newer version still needs an active care grant (0043, invoker).
--
-- Functions replaced here (later migrations that replace the same ones must keep these lines):
--   rx_withdraw (from 0043: dropped and created again as SECURITY DEFINER, now RETURNS JSONB).
SET search_path = mb, public;

ALTER TABLE mb_auth.gcal_connections ADD COLUMN IF NOT EXISTS needs_reconnect_at TIMESTAMPTZ;

-- 0043's version (RETURNS VOID, owned by the migration owner) is dropped once; a re-run finds the new one.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('mb.rx_withdraw(uuid,text)') AND prorettype = 'void'::regtype) THEN
    DROP FUNCTION mb.rx_withdraw(UUID, TEXT);
  END IF;
END $$;

SET LOCAL ROLE mb_definer;

CREATE OR REPLACE FUNCTION rx_withdraw(p_rx UUID, p_reason TEXT) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r prescriptions;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO r FROM prescriptions WHERE id = p_rx AND tenant_id = ctx_tenant() FOR UPDATE;
  IF r.id IS NULL THEN RAISE EXCEPTION 'prescription not found' USING ERRCODE = 'no_data_found'; END IF;
  IF NOT has_role('doctor') THEN RAISE EXCEPTION 'only the signing doctor can withdraw this prescription'; END IF;
  IF r.signed_by_user_id IS DISTINCT FROM ctx_user() THEN RAISE EXCEPTION 'only the signing doctor can withdraw this prescription'; END IF;
  IF r.status NOT IN ('signed','issued') THEN RAISE EXCEPTION 'only a signed prescription can be withdrawn'; END IF;
  IF ctx_aal() IS DISTINCT FROM 'aal2' OR NOT ctx_step_up() THEN RAISE EXCEPTION 'withdrawing needs a fresh two-step check'; END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('entered_in_error','wrong_patient','wrong_medicine_or_dose','no_longer_needed') THEN
    RAISE EXCEPTION 'choose a reason from the list';
  END IF;
  UPDATE prescriptions SET status = 'revoked', revoked_at = now(), withdraw_reason = p_reason, withdrawn_by_user_id = ctx_user(), updated_at = now()
   WHERE id = p_rx
   RETURNING * INTO r;
  RETURN jsonb_build_object('id', r.id, 'patient_id', r.patient_id, 'status', r.status, 'withdraw_reason', r.withdraw_reason, 'revoked_at', r.revoked_at,
                            'care_grant_active', has_grant(r.patient_id, 'prescriptions'));
END $$;

REVOKE ALL ON FUNCTION rx_withdraw(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION rx_withdraw(UUID, TEXT) TO mb_app;

RESET ROLE;
