-- MedBridge SaaS | 0062 (Message a Doctor, Track B; number provisional until merge, after P5.L 0060).
-- Owner approval 2026-12-28 19:37 CST, frozen baseline v1.0 rows 14.1 to 14.15 and 11.13; decision D41 (free in the
-- pilot; in-app and email notifications, an email never carries medical information or message content; the reply
-- time is set by each doctor). ASSESSMENT 23.2 and 23.4. Synthetic data only outside production.
--
-- Two new tables (the only two this milestone adds):
-- * message_threads: one conversation between a person (patient_id) and one verified doctor (doctor_id) in the
--   doctor's clinic tenant; at most one open conversation per person and doctor; unread counts for both sides.
-- * messages: append-only. body_enc is sealed by the API with the field key (fieldcrypt, column messages.body_enc,
--   bound to "<patient id>/<thread id>"), never stored in clear. document_ids are library files the person shared
--   in this message; each is covered by a live access grant (scope documents, consent purpose 'messaging') to the
--   thread's doctor in the thread's clinic, created here with the same rules as P5.L sharing (rec_share).
--
-- Existing tables gain (no data change): doctors.accepts_messages (default off) and doctors.reply_days (the doctor's
-- own "usually replies within N days", 1 to 14, optional); family_links scopes gain 'message_doctors' (a family member
-- writes for the person only with it); consent_purpose gains 'messaging' (an enum value cannot be removed; the down
-- path leaves it unused); appointments are unchanged (reschedule reuses pt_rebook: cancel and book in one
-- transaction, same doctor only).
--
-- Rules held here (every function is SECURITY DEFINER and checks who the caller is):
-- * the person (owner or guardian) or a family member with message_doctors opens a conversation and writes; only the
--   owner shares files (consent and grant, at most 30 days, revocable with the existing pt_grant_revoke);
-- * the doctor reads and replies only as a doctor in the thread's clinic (ctx tenant), sees only the person's basic
--   profile and the files whose grant is live;
-- * per-person limits (messages a day, new conversations a day) from the API's configuration, checked under a lock;
-- * report and block by either side; a blocked conversation takes no new message;
-- * every list, read, send, share, mark-read, report, block, settings change and reschedule writes an audit row with
--   ids, counts and codes only (never message text, a file title or a name);
-- * notices: an in-app row in notification_outbox for the other side, and (when the API turns email on) an email
--   copy with fixed neutral words only, at most one per conversation and side per hour;
-- * AI never writes in a thread: sender_role is patient, family or doctor, nothing else;
-- * paid messaging hook: price_cents (0 in the pilot) is stored on each conversation; the API's entitlement check
--   never blocks in the pilot;
-- * the API role has no grant on the two new tables (FORCE RLS, no policy for mb_app); only these functions.
SET search_path = mb, public;

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------
CREATE TABLE message_threads (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id),
  patient_id         UUID NOT NULL REFERENCES patients(id),
  doctor_id          UUID NOT NULL REFERENCES doctors(id),
  started_by         UUID NOT NULL REFERENCES users(id),
  started_as         TEXT NOT NULL CHECK (started_as IN ('patient', 'family')),
  status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed', 'blocked')),
  blocked_by         TEXT CHECK (blocked_by IN ('patient', 'doctor')),
  reported_by        TEXT CHECK (reported_by IN ('patient', 'doctor')),
  report_reason      TEXT CHECK (report_reason IN ('abuse', 'spam', 'not_medical', 'other')),
  last_message_at    TIMESTAMPTZ,
  patient_unread     INTEGER NOT NULL DEFAULT 0 CHECK (patient_unread >= 0),
  doctor_unread      INTEGER NOT NULL DEFAULT 0 CHECK (doctor_unread >= 0),
  patient_emailed_at TIMESTAMPTZ,
  doctor_emailed_at  TIMESTAMPTZ,
  price_cents        INTEGER NOT NULL DEFAULT 0 CHECK (price_cents >= 0),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((status = 'blocked') = (blocked_by IS NOT NULL))
);
CREATE UNIQUE INDEX message_threads_one_open ON message_threads (patient_id, doctor_id) WHERE status <> 'closed';
CREATE INDEX message_threads_by_doctor ON message_threads (tenant_id, doctor_id, last_message_at DESC);
CREATE INDEX message_threads_by_patient ON message_threads (patient_id, last_message_at DESC);
CREATE TRIGGER message_threads_touch BEFORE UPDATE ON message_threads FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE messages (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id),
  thread_id      UUID NOT NULL REFERENCES message_threads(id),
  sender_role    TEXT NOT NULL CHECK (sender_role IN ('patient', 'family', 'doctor')),
  sender_user_id UUID NOT NULL REFERENCES users(id),
  body_enc       BYTEA NOT NULL CHECK (octet_length(body_enc) BETWEEN 10 AND 12000),
  document_ids   UUID[] CHECK (document_ids IS NULL OR cardinality(document_ids) BETWEEN 1 AND 10),
  grant_id       UUID REFERENCES access_grants(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  read_at        TIMESTAMPTZ,
  CHECK ((document_ids IS NULL) = (grant_id IS NULL)),
  CHECK (document_ids IS NULL OR sender_role = 'patient')
);
CREATE INDEX messages_by_thread ON messages (thread_id, created_at);
CREATE INDEX messages_by_sender ON messages (sender_user_id, created_at DESC);

-- Append-only: a message never changes, except the moment it is read; nothing is deleted (the erasure of a person
-- seals nothing new: bodies are bound to the person and the field key, and the thread rows stay for the audit trail).
CREATE OR REPLACE FUNCTION msg_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'refused: messages are kept'; END IF;
  IF NEW.id <> OLD.id OR NEW.thread_id <> OLD.thread_id OR NEW.tenant_id <> OLD.tenant_id OR NEW.sender_role <> OLD.sender_role
     OR NEW.sender_user_id <> OLD.sender_user_id OR NEW.body_enc <> OLD.body_enc OR NEW.document_ids IS DISTINCT FROM OLD.document_ids
     OR NEW.grant_id IS DISTINCT FROM OLD.grant_id OR NEW.created_at <> OLD.created_at OR (OLD.read_at IS NOT NULL AND NEW.read_at IS DISTINCT FROM OLD.read_at) THEN
    RAISE EXCEPTION 'refused: a message cannot be changed';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER messages_append_only BEFORE UPDATE OR DELETE ON messages FOR EACH ROW EXECUTE FUNCTION msg_append_only();

ALTER TABLE message_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE message_threads FORCE ROW LEVEL SECURITY;
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE messages FORCE ROW LEVEL SECURITY;
REVOKE ALL ON message_threads, messages FROM PUBLIC;

-- ---------------------------------------------------------------------
-- 2. Columns and values on existing tables
-- ---------------------------------------------------------------------
ALTER TABLE doctors
  ADD COLUMN accepts_messages BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN reply_days       SMALLINT CHECK (reply_days BETWEEN 1 AND 14);

ALTER TABLE family_links DROP CONSTRAINT family_links_scopes_check;
ALTER TABLE family_links ADD CONSTRAINT family_links_scopes_check
  CHECK (scopes <@ ARRAY['view_summary','view_reports','view_medicines','view_prescriptions','view_appointments','manage_records','manage_medicines','book_appointments','pay','join_consult','receive_notifications','ask_ai_on_behalf','message_doctors']::text[]);

ALTER TYPE consent_purpose ADD VALUE IF NOT EXISTS 'messaging';

-- ---------------------------------------------------------------------
-- 3. Who may do what
-- ---------------------------------------------------------------------
-- The person's side: owner (or guardian), or a family member with message_doctors.
CREATE OR REPLACE FUNCTION msg_can(p UUID) RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT ctx_user() IS NOT NULL AND (is_owner(p) OR family_scope(p, 'message_doctors')) $$;

CREATE OR REPLACE FUNCTION msg_need(p UUID) RETURNS TEXT LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE r TEXT;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  r := pt_rel(p);
  IF r IS NULL THEN RAISE EXCEPTION 'not_found: no such person for you'; END IF;
  IF NOT msg_can(p) THEN RAISE EXCEPTION 'forbidden: messaging doctors has not been shared with you'; END IF;
  RETURN CASE WHEN r = 'owner' THEN 'patient' ELSE 'family' END;
END $$;

-- The caller's side in a thread: 'patient' | 'family' | 'doctor', or NULL (a stranger, another clinic, another doctor).
CREATE OR REPLACE FUNCTION msg_side(t message_threads) RETURNS TEXT LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT CASE WHEN ctx_user() IS NULL OR t.id IS NULL THEN NULL
              WHEN t.tenant_id = ctx_tenant() AND has_role('doctor')
                   AND EXISTS (SELECT 1 FROM doctors d WHERE d.id = t.doctor_id AND d.user_id = ctx_user() AND d.tenant_id = t.tenant_id) THEN 'doctor'
              WHEN ctx_tenant() = platform_tenant() AND is_owner(t.patient_id) THEN 'patient'
              WHEN ctx_tenant() = platform_tenant() AND pt_rel(t.patient_id) = 'family' AND family_scope(t.patient_id, 'message_doctors') THEN 'family'
         END $$;

CREATE OR REPLACE FUNCTION msg_thread_need(p_thread UUID) RETURNS message_threads LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t message_threads;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  SELECT * INTO t FROM message_threads WHERE id = p_thread;
  IF t.id IS NULL OR msg_side(t) IS NULL THEN RAISE EXCEPTION 'not_found: no such conversation'; END IF;
  RETURN t;
END $$;

-- The caller's side and the person of a thread, without reading it (no audit row; the API seals the text with it).
CREATE OR REPLACE FUNCTION msg_thread_side(p_thread UUID) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t message_threads;
BEGIN
  t := msg_thread_need(p_thread);
  RETURN jsonb_build_object('patient_id', t.patient_id, 'side', msg_side(t), 'status', t.status);
END $$;

-- The doctor of the caller in the current clinic (ctx tenant), or NULL.
CREATE OR REPLACE FUNCTION msg_my_doctor() RETURNS UUID LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT d.id FROM doctors d WHERE ctx_user() IS NOT NULL AND d.user_id = ctx_user() AND d.tenant_id = ctx_tenant() AND has_role('doctor') LIMIT 1 $$;

-- ---------------------------------------------------------------------
-- 4. JSON shapes
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION msg_thread_json(t message_threads, side TEXT) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('id', t.id, 'patient_id', t.patient_id, 'doctor_id', t.doctor_id, 'doctor_name', d.display_name,
    'specialties', to_jsonb(d.specialties), 'organisation', tn.name, 'reply_days', d.reply_days, 'accepts_messages', d.accepts_messages,
    'status', t.status, 'blocked_by', t.blocked_by, 'reported', t.reported_by IS NOT NULL, 'last_message_at', t.last_message_at,
    'unread', CASE WHEN side = 'doctor' THEN t.doctor_unread ELSE t.patient_unread END, 'price_cents', t.price_cents,
    'started_as', t.started_as, 'created_at', t.created_at, 'side', side)
  FROM doctors d JOIN tenants tn ON tn.id = d.tenant_id WHERE d.id = t.doctor_id $$;

-- Basic profile of the person for the doctor of the thread (the API opens the sealed name; nothing else).
CREATE OR REPLACE FUNCTION msg_person_json(p UUID) RETURNS JSONB LANGUAGE sql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
  SELECT jsonb_build_object('patient_id', x.id, 'name_enc', encode(x.display_name_enc, 'base64'),
    'age', CASE WHEN x.dob IS NOT NULL THEN extract(year FROM age(current_date, x.dob))::int END, 'sex', x.sex, 'language', x.language)
  FROM patients x WHERE x.id = p $$;

-- ---------------------------------------------------------------------
-- 5. Doctors who accept messages, and the doctor's own setting
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION msg_doctors(p_env TEXT, p_specialty TEXT, p_language TEXT) RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF p_env NOT IN ('dev','test','demo','review','prod') THEN RAISE EXCEPTION 'refused: unknown environment'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', d.id, 'display_name', d.display_name, 'specialties', to_jsonb(d.specialties),
      'languages', to_jsonb(d.languages), 'organisation', t.name, 'reply_days', d.reply_days, 'verified', true,
      'label', CASE WHEN d.is_synthetic THEN 'synthetic_verified' ELSE 'verified' END,
      'cities', coalesce((SELECT jsonb_agg(DISTINCT c.city) FROM clinic_doctors cd JOIN clinics c ON c.id = cd.clinic_id WHERE cd.doctor_id = d.id), '[]'::jsonb))
      ORDER BY d.display_name, t.name)
    FROM doctors d JOIN tenants t ON t.id = d.tenant_id
    WHERE d.accepts_messages AND pt_listed(d.id, p_env)
      AND (nullif(p_specialty, '') IS NULL OR p_specialty = ANY (d.specialties))
      AND (nullif(p_language, '') IS NULL OR p_language = ANY (d.languages::text[]))), '[]'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION msg_settings_get() RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors;
BEGIN
  SELECT * INTO d FROM doctors WHERE id = msg_my_doctor();
  IF d.id IS NULL THEN RAISE EXCEPTION 'forbidden: doctors only'; END IF;
  RETURN jsonb_build_object('doctor_id', d.id, 'accepts_messages', d.accepts_messages, 'reply_days', d.reply_days, 'verified', d.status = 'verified');
END $$;

-- p: {"accepts_messages": bool, "reply_days": 1..14 | null}; keys present are changed.
CREATE OR REPLACE FUNCTION msg_settings_set(p JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE d doctors; days INT;
BEGIN
  SELECT * INTO d FROM doctors WHERE id = msg_my_doctor() FOR UPDATE;
  IF d.id IS NULL THEN RAISE EXCEPTION 'forbidden: doctors only'; END IF;
  IF NOT (p ? 'accepts_messages' OR p ? 'reply_days') THEN RAISE EXCEPTION 'refused: nothing to change'; END IF;
  IF coalesce((p->>'accepts_messages')::boolean, false) AND d.status <> 'verified' THEN RAISE EXCEPTION 'refused: only a verified doctor can take messages'; END IF;
  IF p ? 'reply_days' THEN
    days := nullif(p->>'reply_days', '')::int;
    IF days IS NOT NULL AND (days < 1 OR days > 14) THEN RAISE EXCEPTION 'refused: the reply time is between 1 and 14 days'; END IF;
  END IF;
  UPDATE doctors SET accepts_messages = CASE WHEN p ? 'accepts_messages' THEN (p->>'accepts_messages')::boolean ELSE accepts_messages END,
                     reply_days = CASE WHEN p ? 'reply_days' THEN days ELSE reply_days END, updated_at = now()
   WHERE id = d.id RETURNING * INTO d;
  PERFORM adm_audit(d.tenant_id, 'messaging.settings.update', 'doctor', d.id::text,
    jsonb_build_object('accepts_messages', d.accepts_messages, 'reply_days', d.reply_days));
  RETURN jsonb_build_object('doctor_id', d.id, 'accepts_messages', d.accepts_messages, 'reply_days', d.reply_days, 'verified', d.status = 'verified');
END $$;

-- ---------------------------------------------------------------------
-- 6. Conversations
-- ---------------------------------------------------------------------
-- p_limits: {"threads_per_day", "patient_per_day", "doctor_per_day"} from the API's configuration.
CREATE OR REPLACE FUNCTION msg_thread_open(p UUID, p_doctor UUID, p_env TEXT, p_price INTEGER, p_limits JSONB) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE side TEXT; d doctors; t message_threads; per_day INT := coalesce((p_limits->>'threads_per_day')::int, 5);
BEGIN
  IF ctx_tenant() IS DISTINCT FROM platform_tenant() THEN RAISE EXCEPTION 'forbidden: open your own workspace first'; END IF;
  side := msg_need(p);
  SELECT * INTO d FROM doctors WHERE id = p_doctor;
  IF d.id IS NULL OR NOT pt_listed(d.id, p_env) OR NOT d.accepts_messages THEN RAISE EXCEPTION 'not_found: this doctor does not take messages now'; END IF;
  IF p_price IS NULL OR p_price < 0 THEN RAISE EXCEPTION 'refused: unknown price'; END IF;
  SELECT * INTO t FROM message_threads WHERE patient_id = p AND doctor_id = d.id AND status <> 'closed';
  IF t.id IS NOT NULL THEN
    IF t.status = 'blocked' THEN RAISE EXCEPTION 'blocked: this conversation is closed for new messages'; END IF;
    PERFORM adm_audit(t.tenant_id, 'messaging.thread.open', 'message_thread', t.id::text, jsonb_build_object('by', side, 'existing', true), p);
    RETURN msg_thread_json(t, side) || jsonb_build_object('existing', true);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('msg_threads:' || ctx_user()::text, 0));
  IF (SELECT count(*) FROM message_threads x WHERE x.started_by = ctx_user() AND x.created_at > now() - interval '1 day') >= per_day THEN
    RAISE EXCEPTION 'rate_limited: you have started many conversations today. Please try again tomorrow';
  END IF;
  INSERT INTO message_threads (tenant_id, patient_id, doctor_id, started_by, started_as, price_cents)
    VALUES (d.tenant_id, p, d.id, ctx_user(), side, p_price) RETURNING * INTO t;
  PERFORM adm_audit(t.tenant_id, 'messaging.thread.open', 'message_thread', t.id::text, jsonb_build_object('by', side, 'existing', false, 'price_cents', p_price), p);
  RETURN msg_thread_json(t, side) || jsonb_build_object('existing', false);
END $$;

-- The person's conversations (p given) or the doctor's inbox in this clinic (p NULL). Audited.
CREATE OR REPLACE FUNCTION msg_threads(p UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE side TEXT; doc UUID; out JSONB;
BEGIN
  IF ctx_user() IS NULL THEN RAISE EXCEPTION 'forbidden: please sign in'; END IF;
  IF p IS NOT NULL THEN
    IF ctx_tenant() IS DISTINCT FROM platform_tenant() THEN RAISE EXCEPTION 'forbidden: open your own workspace first'; END IF;
    side := msg_need(p);
    SELECT coalesce(jsonb_agg(msg_thread_json(t, side) ORDER BY coalesce(t.last_message_at, t.created_at) DESC), '[]'::jsonb) INTO out
      FROM message_threads t WHERE t.patient_id = p;
    PERFORM adm_audit(platform_tenant(), 'messaging.thread.list', 'patient', p::text, jsonb_build_object('by', side, 'count', jsonb_array_length(out)), p);
    RETURN out;
  END IF;
  doc := msg_my_doctor();
  IF doc IS NULL THEN RAISE EXCEPTION 'forbidden: doctors only'; END IF;
  SELECT coalesce(jsonb_agg(msg_thread_json(t, 'doctor') || jsonb_build_object('person', msg_person_json(t.patient_id))
                            ORDER BY (t.doctor_unread > 0) DESC, coalesce(t.last_message_at, t.created_at) DESC), '[]'::jsonb) INTO out
    FROM message_threads t WHERE t.doctor_id = doc AND t.tenant_id = ctx_tenant() AND t.last_message_at IS NOT NULL;
  PERFORM adm_audit(ctx_tenant(), 'messaging.inbox.list', 'doctor', doc::text, jsonb_build_object('count', jsonb_array_length(out)));
  RETURN out;
END $$;

-- One conversation with its messages (newest 200), the files shared in it and, for the doctor, the person's basic
-- profile; for the person, the visits with this doctor (book and reschedule from the conversation). Audited.
CREATE OR REPLACE FUNCTION msg_thread_get(p_thread UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t message_threads; side TEXT; msgs JSONB; docs JSONB; extra JSONB;
BEGIN
  t := msg_thread_need(p_thread);
  side := msg_side(t);
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'sender_role', m.sender_role, 'mine', m.sender_user_id = ctx_user(),
      'body_enc', encode(m.body_enc, 'base64'), 'document_ids', to_jsonb(m.document_ids), 'created_at', m.created_at, 'read_at', m.read_at)
      ORDER BY m.created_at, m.id), '[]'::jsonb) INTO msgs
    FROM (SELECT * FROM messages WHERE thread_id = t.id ORDER BY created_at DESC, id DESC LIMIT 200) m;
  IF side = 'doctor' THEN
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'mime', d.mime, 'doc_date', d.doc_date, 'folder_key', f.system_key,
        'title_enc', encode(d.title_enc, 'base64'), 'available', true) ORDER BY d.doc_date DESC NULLS LAST, d.id), '[]'::jsonb) INTO docs
      FROM documents d LEFT JOIN record_folders f ON f.id = d.folder_id
     WHERE d.patient_id = t.patient_id AND d.id IN (SELECT unnest(m.document_ids) FROM messages m WHERE m.thread_id = t.id AND m.document_ids IS NOT NULL)
       AND d.deleted_at IS NULL AND d.scan_status = 'clean' AND rec_doc_grant(d.id) IS NOT NULL;
    extra := jsonb_build_object('person', msg_person_json(t.patient_id));
  ELSE
    SELECT coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'mime', d.mime, 'doc_date', d.doc_date, 'folder_key', f.system_key,
        'title_enc', encode(d.title_enc, 'base64'),
        'available', d.deleted_at IS NULL AND EXISTS (SELECT 1 FROM messages m JOIN access_grants g ON g.id = m.grant_id
                       WHERE m.thread_id = t.id AND d.id = ANY (m.document_ids) AND g.status = 'active' AND now() < g.valid_until AND consent_live(g.consent_id)))
        ORDER BY d.doc_date DESC NULLS LAST, d.id), '[]'::jsonb) INTO docs
      FROM documents d LEFT JOIN record_folders f ON f.id = d.folder_id
     WHERE d.patient_id = t.patient_id AND d.purged_at IS NULL
       AND d.id IN (SELECT unnest(m.document_ids) FROM messages m WHERE m.thread_id = t.id AND m.document_ids IS NOT NULL);
    extra := jsonb_build_object('visits', CASE WHEN pt_can(t.patient_id, 'appointments') OR pt_can(t.patient_id, 'book') THEN
      coalesce((SELECT jsonb_agg(pt_appt_json(a) ORDER BY s.starts_at) FROM appointments a JOIN slots s ON s.id = a.slot_id
                 WHERE a.patient_id = t.patient_id AND a.doctor_id = t.doctor_id AND a.status IN ('pending_payment', 'confirmed') AND s.starts_at > now()), '[]'::jsonb)
      ELSE '[]'::jsonb END,
      'can_book', pt_can(t.patient_id, 'book'), 'can_share', is_owner(t.patient_id));
  END IF;
  PERFORM adm_audit(t.tenant_id, 'messaging.thread.read', 'message_thread', t.id::text,
    jsonb_build_object('by', side, 'messages', jsonb_array_length(msgs), 'files', jsonb_array_length(docs)), t.patient_id);
  RETURN msg_thread_json(t, side) || jsonb_build_object('messages', msgs, 'documents', docs) || extra;
END $$;

-- Send one message. p_docs: library files to share with the thread's doctor (owner only; consent 'messaging', one
-- grant, p_days 1 to 30). p_limits as in msg_thread_open. p_notice: the fixed notice words from the API, per language:
-- {"in_app": {"en": [subject, body], ...}, "email": {"on": bool, "synthetic_only": bool, "en": [subject, body], ...}}.
-- Returns the message and, when an email copy was queued, its outbox id, recipient address and language (the API
-- delivers it through the F0 email adapter when one is configured; the copy itself has no message text).
CREATE OR REPLACE FUNCTION msg_send(p_thread UUID, p_body BYTEA, p_docs UUID[], p_days INTEGER, p_lang TEXT, p_limits JSONB, p_notice JSONB)
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t message_threads; side TEXT; ids UUID[]; cid UUID; gid UUID; until TIMESTAMPTZ; lang lang_code; m messages; d doctors;
        per_day INT; to_user UUID; to_email CITEXT; to_lang TEXT; nid UUID; eid UUID; words JSONB; mail JSONB := p_notice->'email'; last_mail TIMESTAMPTZ;
BEGIN
  t := msg_thread_need(p_thread);
  side := msg_side(t);
  IF t.status <> 'open' THEN RAISE EXCEPTION 'blocked: this conversation is closed for new messages'; END IF;
  IF p_body IS NULL OR octet_length(p_body) < 10 OR octet_length(p_body) > 12000 THEN RAISE EXCEPTION 'refused: please write a message'; END IF;
  SELECT * INTO d FROM doctors WHERE id = t.doctor_id;
  per_day := CASE WHEN side = 'doctor' THEN coalesce((p_limits->>'doctor_per_day')::int, 200) ELSE coalesce((p_limits->>'patient_per_day')::int, 20) END;
  PERFORM pg_advisory_xact_lock(hashtextextended('msg_send:' || ctx_user()::text, 0));
  IF (SELECT count(*) FROM messages x WHERE x.sender_user_id = ctx_user() AND x.created_at > now() - interval '1 day') >= per_day THEN
    RAISE EXCEPTION 'rate_limited: you have sent many messages today. Please try again tomorrow';
  END IF;
  IF side <> 'doctor' AND NOT d.accepts_messages AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.thread_id = t.id AND x.sender_role = 'doctor') THEN
    RAISE EXCEPTION 'not_found: this doctor does not take messages now';
  END IF;
  IF p_docs IS NOT NULL AND cardinality(p_docs) > 0 THEN
    IF side <> 'patient' THEN RAISE EXCEPTION 'forbidden: only the person can share their files'; END IF;
    IF p_days IS NULL OR p_days < 1 OR p_days > 30 THEN RAISE EXCEPTION 'refused: sharing lasts between 1 and 30 days'; END IF;
    SELECT array_agg(DISTINCT x) INTO ids FROM unnest(p_docs) x;
    IF cardinality(ids) > 10 THEN RAISE EXCEPTION 'refused: share up to 10 files in one message'; END IF;
    IF (SELECT count(*) FROM documents x WHERE x.id = ANY (ids) AND x.patient_id = t.patient_id AND x.storage_backend IS NOT NULL
          AND x.deleted_at IS NULL AND x.scan_status = 'clean') <> cardinality(ids) THEN
      RAISE EXCEPTION 'refused: a chosen file cannot be shared (it is in the bin, held for a safety check, or not this person''s)';
    END IF;
    until := now() + make_interval(days => p_days);
    lang := CASE WHEN p_lang IN ('te', 'hi') THEN p_lang::lang_code ELSE 'en' END;
    INSERT INTO consents (tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method, expires_at)
      VALUES (t.tenant_id, t.patient_id, ctx_user(), 'messaging', ARRAY['documents'], 'mad-share-v1', lang, 'checkbox', until) RETURNING id INTO cid;
    INSERT INTO access_grants (tenant_id, patient_id, grantee_user_id, grantee_role, source, consent_id, scopes, document_ids, valid_from, valid_until, status)
      VALUES (t.tenant_id, t.patient_id, d.user_id, 'doctor', 'ongoing_care', cid, ARRAY['documents'], ids, now(), until, 'active') RETURNING id INTO gid;
    PERFORM adm_audit(t.tenant_id, 'messaging.share', 'access_grant', gid::text,
      jsonb_build_object('thread', t.id, 'doctor', t.doctor_id, 'files', cardinality(ids), 'days', p_days, 'consent', cid), t.patient_id);
  END IF;
  INSERT INTO messages (tenant_id, thread_id, sender_role, sender_user_id, body_enc, document_ids, grant_id)
    VALUES (t.tenant_id, t.id, side, ctx_user(), p_body, ids, gid) RETURNING * INTO m;
  IF side = 'doctor' THEN
    UPDATE message_threads SET patient_unread = patient_unread + 1, last_message_at = m.created_at WHERE id = t.id;
    SELECT coalesce(x.owner_user_id, x.guardian_user_id) INTO to_user FROM patients x WHERE x.id = t.patient_id;
  ELSE
    UPDATE message_threads SET doctor_unread = doctor_unread + 1, last_message_at = m.created_at WHERE id = t.id;
    to_user := d.user_id;
  END IF;
  SELECT u.email, u.language::text INTO to_email, to_lang FROM users u WHERE u.id = to_user AND u.status = 'active';
  to_lang := CASE WHEN to_lang IN ('te', 'hi') THEN to_lang ELSE 'en' END;
  words := p_notice->'in_app'->to_lang;
  IF to_user IS NOT NULL AND words IS NOT NULL THEN
    INSERT INTO notification_outbox (tenant_id, channel, recipient_user_id, template, subject, body, provider, created_by)
      VALUES (t.tenant_id, 'in_app', to_user, 'message_new', words->>0, words->>1, 'outbox', ctx_user()) RETURNING id INTO nid;
  END IF;
  last_mail := CASE WHEN side = 'doctor' THEN t.patient_emailed_at ELSE t.doctor_emailed_at END;
  IF to_email IS NOT NULL AND coalesce((mail->>'on')::boolean, false) AND mail->to_lang IS NOT NULL
     AND NOT (coalesce((mail->>'synthetic_only')::boolean, true) AND to_email::text !~* '@example\.test$')
     AND (last_mail IS NULL OR last_mail < now() - interval '1 hour') THEN
    INSERT INTO notification_outbox (tenant_id, channel, recipient_user_id, recipient_email, template, subject, body, provider, created_by)
      VALUES (t.tenant_id, 'email', to_user, to_email, 'message_new', mail->to_lang->>0, mail->to_lang->>1, 'outbox', ctx_user()) RETURNING id INTO eid;
    IF side = 'doctor' THEN UPDATE message_threads SET patient_emailed_at = now() WHERE id = t.id;
    ELSE UPDATE message_threads SET doctor_emailed_at = now() WHERE id = t.id; END IF;
  END IF;
  PERFORM adm_audit(t.tenant_id, 'messaging.message.send', 'message', m.id::text,
    jsonb_build_object('thread', t.id, 'by', side, 'files', coalesce(cardinality(ids), 0), 'in_app', nid IS NOT NULL, 'email', eid IS NOT NULL), t.patient_id);
  RETURN jsonb_build_object('id', m.id, 'thread_id', t.id, 'sender_role', m.sender_role, 'mine', true, 'created_at', m.created_at,
    'document_ids', to_jsonb(m.document_ids), 'grant_id', gid, 'patient_id', t.patient_id,
    'email', CASE WHEN eid IS NOT NULL THEN jsonb_build_object('outbox_id', eid, 'to', to_email, 'lang', to_lang) END);
END $$;

-- The caller has read the conversation: their unread count goes to 0 and the other side's messages get read_at.
CREATE OR REPLACE FUNCTION msg_mark_read(p_thread UUID) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t message_threads; side TEXT; n INT;
BEGIN
  t := msg_thread_need(p_thread);
  side := msg_side(t);
  IF side = 'doctor' THEN
    UPDATE messages SET read_at = now() WHERE thread_id = t.id AND sender_role <> 'doctor' AND read_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    UPDATE message_threads SET doctor_unread = 0 WHERE id = t.id;
  ELSE
    UPDATE messages SET read_at = now() WHERE thread_id = t.id AND sender_role = 'doctor' AND read_at IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    UPDATE message_threads SET patient_unread = 0 WHERE id = t.id;
  END IF;
  PERFORM adm_audit(t.tenant_id, 'messaging.thread.mark_read', 'message_thread', t.id::text, jsonb_build_object('by', side, 'messages', n), t.patient_id);
  RETURN jsonb_build_object('ok', true, 'read', n);
END $$;

-- Report a conversation (either side) and optionally block it; a blocked conversation takes no new message.
CREATE OR REPLACE FUNCTION msg_report(p_thread UUID, p_reason TEXT, p_block BOOLEAN) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE t message_threads; side TEXT; who TEXT;
BEGIN
  t := msg_thread_need(p_thread);
  side := msg_side(t);
  who := CASE WHEN side = 'doctor' THEN 'doctor' ELSE 'patient' END;
  IF side = 'family' THEN RAISE EXCEPTION 'forbidden: only the person or the doctor can report this conversation'; END IF;
  IF p_reason NOT IN ('abuse', 'spam', 'not_medical', 'other') THEN RAISE EXCEPTION 'refused: choose a reason'; END IF;
  UPDATE message_threads SET reported_by = who, report_reason = p_reason,
         status = CASE WHEN coalesce(p_block, false) THEN 'blocked' ELSE status END,
         blocked_by = CASE WHEN coalesce(p_block, false) THEN who ELSE blocked_by END
   WHERE id = t.id RETURNING * INTO t;
  PERFORM adm_audit(t.tenant_id, 'messaging.thread.report', 'message_thread', t.id::text, jsonb_build_object('by', who, 'reason', p_reason, 'blocked', t.status = 'blocked'), t.patient_id);
  RETURN msg_thread_json(t, side);
END $$;

-- ---------------------------------------------------------------------
-- 7. Reschedule a visit (patient side): the same doctor, a new open time; cancel and book in one transaction
-- (pt_rebook: the old slot opens again, the idempotency key replays, the booking rules and consent are pt_book_core's).
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION pt_reschedule(p_env TEXT, p_appt UUID, p JSONB, p_reason BYTEA DEFAULT NULL) RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = mb, public AS $$
DECLARE a RECORD; ns slots; r JSONB;
BEGIN
  SELECT ap.*, s.starts_at INTO a FROM appointments ap JOIN slots s ON s.id = ap.slot_id WHERE ap.id = p_appt;
  IF a.id IS NULL OR pt_rel(a.patient_id) IS NULL THEN RAISE EXCEPTION 'not_found: no such appointment'; END IF;
  IF NOT pt_can(a.patient_id, 'book') THEN RAISE EXCEPTION 'forbidden: booking is not shared with you'; END IF;
  SELECT * INTO ns FROM slots WHERE id = adm_uuid(p->>'slot_id');
  IF ns.id IS NULL THEN RAISE EXCEPTION 'not_found: no such time'; END IF;
  IF ns.doctor_id <> a.doctor_id THEN RAISE EXCEPTION 'refused: choose a new time with the same doctor'; END IF;
  IF ns.id = a.slot_id THEN RAISE EXCEPTION 'refused: choose a different time'; END IF;
  IF NOT EXISTS (SELECT 1 FROM appointments n WHERE n.rebooked_from = a.id AND n.idempotency_key = p->>'idempotency_key') THEN
    IF a.status <> 'confirmed' OR a.starts_at <= now() THEN RAISE EXCEPTION 'refused: only a confirmed future visit can be moved'; END IF;
  END IF;
  r := pt_rebook(p_env, p_appt, p, p_reason);
  PERFORM adm_audit(a.tenant_id, 'appointment.reschedule', 'appointment', (r->>'id'), jsonb_build_object('from', a.id, 'replayed', coalesce((r->>'replayed')::boolean, false)), a.patient_id);
  RETURN r || jsonb_build_object('rescheduled_from', a.id);
END $$;

-- ---------------------------------------------------------------------
-- 8. Privileges
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION msg_append_only(), msg_can(UUID), msg_need(UUID), msg_side(message_threads), msg_thread_need(UUID), msg_thread_side(UUID), msg_my_doctor(),
  msg_thread_json(message_threads, TEXT), msg_person_json(UUID), msg_doctors(TEXT, TEXT, TEXT), msg_settings_get(), msg_settings_set(JSONB),
  msg_thread_open(UUID, UUID, TEXT, INTEGER, JSONB), msg_threads(UUID), msg_thread_get(UUID), msg_send(UUID, BYTEA, UUID[], INTEGER, TEXT, JSONB, JSONB),
  msg_mark_read(UUID), msg_report(UUID, TEXT, BOOLEAN), pt_reschedule(TEXT, UUID, JSONB, BYTEA) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION msg_thread_side(UUID), msg_doctors(TEXT, TEXT, TEXT), msg_settings_get(), msg_settings_set(JSONB), msg_thread_open(UUID, UUID, TEXT, INTEGER, JSONB),
  msg_threads(UUID), msg_thread_get(UUID), msg_send(UUID, BYTEA, UUID[], INTEGER, TEXT, JSONB, JSONB), msg_mark_read(UUID),
  msg_report(UUID, TEXT, BOOLEAN), pt_reschedule(TEXT, UUID, JSONB, BYTEA) TO mb_app;

SELECT mb_meta.apply_definer_exemptions();
