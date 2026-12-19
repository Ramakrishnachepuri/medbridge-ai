"""Review e2e only: per-test database isolation for frontend/e2e-review (M9 test isolation).

    python scripts/review-e2e-db.py snapshot   # once, in global-setup, after the five accounts are enrolled
    python scripts/review-e2e-db.py restore    # before EVERY test (e2e-review/fixtures.ts, auto fixture)
    python scripts/review-e2e-db.py sessions <email> idle|absolute|revoke|stale   # M9 DEC-7 (session.spec.ts)
    python scripts/review-e2e-db.py legacy-shapes   # M10 docfix (docfix.spec.ts): rows shaped like older builds
    python scripts/review-e2e-db.py legacy-shapes-all   # M10 final (legacy-audit.spec.ts): the same plus older rows for every workspace
    python scripts/review-e2e-db.py rx-asha         # M10 track RX (rx-notify.spec.ts): Asha booked with Dr Kiran
rx-asha gives Dr Kiran (solo practice) a confirmed video visit with Asha (the review patient account), with
Asha's telemedicine consent for that practice and the doctor's care grant, as a booking would leave them, so
Dr Kiran can prescribe for Asha and Asha can see it. Written as the superuser in one transaction.

legacy-shapes adds to Ravi's record (Dr Kiran, solo practice) rows like those the live review database holds
after several builds: an open visit with a signed note v1 replaced by a signed v2 (the seeded note's own
ciphertext, so both open), and older visits whose stored values cannot be opened (a plaintext note body, a
value in the field format sealed with another key, a plaintext prescription diagnosis and provisional
diagnosis, a signed prescription without items). Rows are written as the server's superuser with the
immutability triggers off for this one transaction, exactly as an older build could have left them.

sessions moves one account's live sessions past the idle window (their refresh tokens become 31 minutes
old) or past the absolute limit (expires_at in the past), or revokes them, so the session e2e can check
that a reload then signs the person out, without waiting 30 minutes or changing any limit. stale moves
the last code entry of those sessions (mfa_at, auth_at, reauth_at) 6 minutes back, past the 5-minute fresh identity
window, so "Sign out on other devices" must go through the confirm step; the window itself is unchanged.

snapshot copies the freshly migrated, seeded, bootstrapped and enrolled review database
(SAAS_DATABASE_URL) to <db>_pristine with CREATE DATABASE ... TEMPLATE. restore drops the test database
(WITH (FORCE): a request left running by a failed test is cut off too) and creates it again from
<db>_pristine. Everything a test can change lives in that database: appointments, slots, consents,
grants, sessions, TOTP last-used steps and the sign-in rate-limit buckets (auth.py _limit, shared
through the database). So a test that fails half-way, or one that books and never cancels, or one that
uses up an account's 5-per-5-minutes sign-in budget, leaves nothing for the next test. The limit itself
is untouched.

This is a test-harness script, not part of the API: no HTTP route reaches it, it is in no build, and it
refuses to run unless
  * REVIEW_E2E_ADMIN_URL is set (a maintenance login that may CREATE/DROP DATABASE: the throwaway CI
    service's postgres user, or the local throwaway server's), and
  * both URLs point at 127.0.0.1 / localhost, and
  * the database name contains "e2e" (review_e2e), so it can never touch a real review or production DB.
The API keeps using the Render-like non-superuser owner in SAAS_DATABASE_URL; the API opens a new
connection per transaction (saas/db.py, no pool), so it simply connects to the new copy.
Synthetic data only.
"""

from __future__ import annotations

import os
import sys
import time
from urllib.parse import urlparse

import psycopg
from psycopg import sql

LOCAL = {"127.0.0.1", "localhost", "::1"}


def _fail(msg: str) -> None:
    print(f"review-e2e-db: {msg}", file=sys.stderr)
    sys.exit(2)


def _target() -> tuple[str, str]:
    app = os.environ.get("SAAS_DATABASE_URL", "")
    admin = os.environ.get("REVIEW_E2E_ADMIN_URL", "")
    if not app or not admin:
        _fail("set SAAS_DATABASE_URL and REVIEW_E2E_ADMIN_URL (review e2e only)")
    a, m = urlparse(app), urlparse(admin)
    if a.hostname not in LOCAL or m.hostname not in LOCAL or (a.port or 5432) != (m.port or 5432):
        _fail("refused: both URLs must be the same local throwaway PostgreSQL server")
    db = a.path.lstrip("/")
    if "e2e" not in db or not db.replace("_", "").isalnum():
        _fail(f"refused: {db!r} is not an e2e database")
    return admin, db


def _drop_connections(c, db: str) -> None:
    c.execute("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = %s AND pid <> pg_backend_pid()", (db,))


def snapshot() -> None:
    admin, db = _target()
    pristine = db + "_pristine"
    with psycopg.connect(admin, autocommit=True) as c:
        owner = c.execute("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = %s", (db,)).fetchone()
        if not owner:
            _fail(f"no database {db}")
        c.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(pristine)))
        for i in range(50):  # the template must have no other session; the API holds none between requests
            _drop_connections(c, db)
            try:
                c.execute(sql.SQL("CREATE DATABASE {} TEMPLATE {} OWNER {}").format(sql.Identifier(pristine), sql.Identifier(db), sql.Identifier(owner[0])))
                break
            except psycopg.errors.ObjectInUse:
                if i == 49:
                    raise
                time.sleep(0.1)
        # nobody may connect to the snapshot itself (it stays an exact copy)
        c.execute(sql.SQL("ALTER DATABASE {} WITH ALLOW_CONNECTIONS false").format(sql.Identifier(pristine)))
    print(f"snapshot {db} -> {pristine}")


def restore() -> None:
    admin, db = _target()
    pristine = db + "_pristine"
    with psycopg.connect(admin, autocommit=True) as c:
        owner = c.execute("SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = %s", (pristine,)).fetchone()
        if not owner:
            _fail(f"no snapshot {pristine}: global-setup takes it after enrolment")
        c.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(db)))
        c.execute(sql.SQL("CREATE DATABASE {} TEMPLATE {} OWNER {}").format(sql.Identifier(db), sql.Identifier(pristine), sql.Identifier(owner[0])))
    print(f"restored {db} from {pristine}")


def sessions(email: str, what: str) -> None:
    admin, db = _target()
    sets = {
        "idle": "UPDATE mb_auth.refresh_tokens t SET created_at = now() - interval '31 minutes' FROM mb_auth.sessions s, mb.users u"
        " WHERE s.id = t.session_id AND u.id = s.user_id AND u.email = %s AND s.revoked_at IS NULL",
        "absolute": "UPDATE mb_auth.sessions s SET expires_at = now() - interval '1 second' FROM mb.users u WHERE u.id = s.user_id AND u.email = %s AND s.revoked_at IS NULL",
        "revoke": "UPDATE mb_auth.sessions s SET revoked_at = now() FROM mb.users u WHERE u.id = s.user_id AND u.email = %s AND s.revoked_at IS NULL",
        # M10 Phase 2a: the sign-in step's own time (auth_at, 0029) moves back with mfa_at, so FR-19 step-up applies too
        "stale": "UPDATE mb_auth.sessions s SET mfa_at = s.mfa_at - interval '6 minutes', auth_at = s.auth_at - interval '6 minutes', reauth_at = NULL FROM mb.users u"
        " WHERE u.id = s.user_id AND u.email = %s AND s.revoked_at IS NULL AND s.mfa_at IS NOT NULL",
    }
    if what not in sets or not email.endswith("@example.test"):
        _fail("usage: review-e2e-db.py sessions <synthetic @example.test email> idle|absolute|revoke|stale")
    url = admin.rsplit("/", 1)[0] + "/" + db
    with psycopg.connect(url, autocommit=True) as c:
        n = c.execute(sets[what], (email,)).rowcount
    if n < 1:
        _fail(f"no live session of {email} to change")
    print(f"sessions {what}: {n}")


LEGACY_SHAPES = """
ALTER TABLE mb.clinical_notes DISABLE TRIGGER USER; ALTER TABLE mb.prescriptions DISABLE TRIGGER USER;
ALTER TABLE mb.prescription_items DISABLE TRIGGER USER; ALTER TABLE mb.encounters DISABLE TRIGGER USER;
INSERT INTO mb.encounters (id, tenant_id, patient_id, doctor_id, mode_used, consent_basis, identity_checked, age_checked, provisional_diagnosis_enc, status, started_at, ended_at) VALUES
 ('6e000000-0000-0000-0000-00000000dc01', %(t)s, %(p)s, %(d)s, 'video', 'explicit', true, true, NULL, 'open', now() - interval '2 days', NULL),
 ('6e000000-0000-0000-0000-00000000dc02', %(t)s, %(p)s, %(d)s, 'video', 'explicit', true, true, convert_to('Older build text (synthetic)', 'UTF8'), 'closed', now() - interval '30 days', now() - interval '30 days'),
 ('6e000000-0000-0000-0000-00000000dc03', %(t)s, %(p)s, %(d)s, 'audio', 'explicit', true, true, NULL, 'closed', now() - interval '20 days', now() - interval '20 days');
INSERT INTO mb.clinical_notes (id, tenant_id, encounter_id, patient_id, author_doctor_id, version, supersedes_id, status, provenance, body_enc,
  approved_by_user_id, approved_at, signed_by_user_id, signed_at, signature_method, signature_ref, created_at) VALUES
 ('6f000000-0000-0000-0000-00000000dc01', %(t)s, '6e000000-0000-0000-0000-00000000dc01', %(p)s, %(d)s, 1, NULL, 'amended', 'human',
  (SELECT body_enc FROM mb.clinical_notes WHERE id = '6f000000-0000-0000-0000-000000000001'), %(u)s, now() - interval '2 days', %(u)s, now() - interval '2 days', 'demo_hash', 'legacy-v1', now() - interval '2 days'),
 ('6f000000-0000-0000-0000-00000000dc02', %(t)s, '6e000000-0000-0000-0000-00000000dc01', %(p)s, %(d)s, 2, '6f000000-0000-0000-0000-00000000dc01', 'signed', 'human',
  (SELECT body_enc FROM mb.clinical_notes WHERE id = '6f000000-0000-0000-0000-000000000001'), %(u)s, now() - interval '1 day', %(u)s, now() - interval '1 day', 'demo_hash', 'legacy-v2', now() - interval '1 day'),
 ('6f000000-0000-0000-0000-00000000dc03', %(t)s, '6e000000-0000-0000-0000-00000000dc02', %(p)s, %(d)s, 1, NULL, 'signed', 'human',
  convert_to('{"subjective":"Older build plaintext (synthetic)"}', 'UTF8'), %(u)s, now() - interval '30 days', %(u)s, now() - interval '30 days', 'demo_hash', 'legacy-p', now() - interval '30 days'),
 ('6f000000-0000-0000-0000-00000000dc04', %(t)s, '6e000000-0000-0000-0000-00000000dc03', %(p)s, %(d)s, 1, NULL, 'signed', 'human',
  '\\x6631'::bytea || decode(repeat('00', 44), 'hex'), %(u)s, now() - interval '20 days', %(u)s, now() - interval '20 days', 'demo_hash', 'legacy-k', now() - interval '20 days');
INSERT INTO mb.prescriptions (id, tenant_id, encounter_id, patient_id, doctor_id, status, provenance, diagnosis_enc, rule_check_passed,
  approved_by_user_id, approved_at, signed_by_user_id, signed_at, signature_method, signature_ref, created_at) VALUES
 ('7a000000-0000-0000-0000-00000000dc01', %(t)s, '6e000000-0000-0000-0000-00000000dc02', %(p)s, %(d)s, 'signed', 'human', convert_to('Older build diagnosis (synthetic)', 'UTF8'), true,
  %(u)s, now() - interval '30 days', %(u)s, now() - interval '30 days', 'demo_hash', 'legacy-rx1', now() - interval '30 days'),
 ('7a000000-0000-0000-0000-00000000dc02', %(t)s, '6e000000-0000-0000-0000-00000000dc03', %(p)s, %(d)s, 'signed', 'human', '\\x6631'::bytea || decode(repeat('00', 44), 'hex'), true,
  %(u)s, now() - interval '20 days', %(u)s, now() - interval '20 days', 'demo_hash', 'legacy-rx2', now() - interval '20 days');
INSERT INTO mb.prescription_items (tenant_id, prescription_id, medicine_id, name_as_written, dose_text, frequency_text, duration_days, tm_list_at_issue, provenance, doctor_reviewed)
 SELECT %(t)s, '7a000000-0000-0000-0000-00000000dc01', m.id, 'paracetamol', '1 tablet', 'Once a day', 3, 'O', 'human', true FROM mb.medicine_catalog m WHERE lower(m.generic_name) = 'paracetamol';
ALTER TABLE mb.clinical_notes ENABLE TRIGGER USER; ALTER TABLE mb.prescriptions ENABLE TRIGGER USER;
ALTER TABLE mb.prescription_items ENABLE TRIGGER USER; ALTER TABLE mb.encounters ENABLE TRIGGER USER;
"""


# M10 final (GAPS track, legacy audit of the five workspaces): older-shaped rows outside the doctor record, as
# earlier builds or a damaged copy could have left them. Ravi's name and profile notes stored as plaintext
# (before field encryption), Asha's profile notes sealed with another key, a join link stored as plaintext on
# Asha's video visit, an older visit of Ravi's that is completed and one that was refunded, an emergency
# session of an older build (approved, ended, not reviewed, none of the 0035 refusal columns set). Synthetic data only.
LEGACY_SHAPES_ALL = """
ALTER TABLE mb.patients DISABLE TRIGGER USER; ALTER TABLE mb.appointments DISABLE TRIGGER USER; ALTER TABLE mb.slots DISABLE TRIGGER USER;
UPDATE mb.patients SET display_name_enc = convert_to('Ravi (synthetic)', 'UTF8'), notes_enc = convert_to('conditions: none (older build, not JSON)', 'UTF8') WHERE id = %(p)s;
UPDATE mb.patients SET notes_enc = '\\x6631'::bytea || decode(repeat('00', 44), 'hex') WHERE id = %(asha)s;
UPDATE mb.appointments SET video_ref_enc = convert_to('https://meet.example.test/older-build', 'UTF8'), video_provider = 'jitsi' WHERE id = '13000000-0000-0000-0000-000000000001';
INSERT INTO mb.slots (id, tenant_id, doctor_id, starts_at, ends_at, mode, status) VALUES
 ('12000000-0000-0000-0000-00000000dc01', %(t)s, %(d)s, now() - interval '40 days', now() - interval '40 days' + interval '20 minutes', 'video', 'booked'),
 ('12000000-0000-0000-0000-00000000dc02', %(t)s, %(d)s, now() - interval '35 days', now() - interval '35 days' + interval '20 minutes', 'video', 'booked');
INSERT INTO mb.appointments (id, tenant_id, patient_id, doctor_id, slot_id, booked_by_user_id, kind, mode, status, consent_id, idempotency_key, reason_enc)
 SELECT '13000000-0000-0000-0000-00000000dc01', %(t)s, %(p)s, %(d)s, '12000000-0000-0000-0000-00000000dc01', %(pu)s, 'first', 'video', 'completed', c.id, 'legacy-a1', convert_to('older plaintext reason', 'UTF8')
   FROM mb.consents c WHERE c.patient_id = %(p)s ORDER BY c.given_at LIMIT 1;
INSERT INTO mb.appointments (id, tenant_id, patient_id, doctor_id, slot_id, booked_by_user_id, kind, mode, status, consent_id, idempotency_key)
 SELECT '13000000-0000-0000-0000-00000000dc02', %(t)s, %(p)s, %(d)s, '12000000-0000-0000-0000-00000000dc02', %(pu)s, 'first', 'video', 'refunded', c.id, 'legacy-a2'
   FROM mb.consents c WHERE c.patient_id = %(p)s ORDER BY c.given_at LIMIT 1;
INSERT INTO mb.break_glass_sessions (id, tenant_id, patient_id, requester_user_id, approver_user_id, reason, approved_at, expires_at, created_at) VALUES
 ('1b000000-0000-0000-0000-00000000dc01', '00000000-0000-0000-0000-000000000001', %(p)s, '10000000-0000-0000-0000-000000000009', '10000000-0000-0000-0000-00000000000a',
  'Older build emergency drill (synthetic) for the audit', now() - interval '10 days', now() - interval '10 days' + interval '30 minutes', now() - interval '10 days');
ALTER TABLE mb.patients ENABLE TRIGGER USER; ALTER TABLE mb.appointments ENABLE TRIGGER USER; ALTER TABLE mb.slots ENABLE TRIGGER USER;
"""


def _apply(url: str, script: str, ids: dict) -> None:
    """Run the script in one transaction. The review e2e harness runs it as the superuser service login. A
    non-superuser migration owner (the Render-like tests_saas job) owns the tables, so it runs the ALTER TABLE
    lines itself, but FORCE RLS applies to it: its row writes run as mb_definer, whose zz_definer_all policies
    (0010) let it write every row, as the seed does in migrate.py."""
    with psycopg.connect(url) as c:  # one transaction: all rows or none
        su = c.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()[0]
        for stmt in (x.strip() for x in script.split(";")):
            if not stmt:
                continue
            dml = not su and not stmt.upper().startswith("ALTER ")
            if dml:
                c.execute("SET LOCAL ROLE mb_definer")
            c.execute(stmt, ids if "%(" in stmt else None)
            if dml:
                c.execute("RESET ROLE")


LEGACY_IDS = {
    "t": "00000000-0000-0000-0000-0000000000d1",
    "p": "20000000-0000-0000-0000-000000000002",
    "d": "40000000-0000-0000-0000-0000000000d1",
    "u": "10000000-0000-0000-0000-000000000004",
    "pu": "10000000-0000-0000-0000-000000000002",
    "asha": "20000000-0000-0000-0000-000000000001",
}


def legacy_shapes_all() -> None:
    admin, db = _target()
    url = admin.rsplit("/", 1)[0] + "/" + db
    _apply(url, LEGACY_SHAPES + LEGACY_SHAPES_ALL, LEGACY_IDS)
    print("legacy-shapes-all: the doctor record shapes, plus older patient, visit, emergency and transcript rows")


RX_ASHA = """
INSERT INTO mb.consents (id, tenant_id, patient_id, given_by_user_id, purpose, scopes, notice_version, language, method) VALUES
 ('30000000-0000-0000-0000-0000000e2e01', '00000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001', 'telemedicine_consult', '{}', '2026-12-m1', 'en', 'checkbox');
INSERT INTO mb.slots (id, tenant_id, doctor_id, clinic_id, starts_at, ends_at, mode, status) VALUES
 ('12000000-0000-0000-0000-0000000e2e01', '00000000-0000-0000-0000-0000000000d1', '40000000-0000-0000-0000-0000000000d1', NULL, date_trunc('hour', now()) + interval '5 hours', date_trunc('hour', now()) + interval '5 hours 20 minutes', 'video', 'booked');
INSERT INTO mb.appointments (id, tenant_id, patient_id, doctor_id, slot_id, booked_by_user_id, kind, mode, status, consent_id, idempotency_key) VALUES
 ('13000000-0000-0000-0000-0000000e2e01', '00000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-000000000001', '40000000-0000-0000-0000-0000000000d1', '12000000-0000-0000-0000-0000000e2e01', '10000000-0000-0000-0000-000000000001', 'first', 'video', 'confirmed', '30000000-0000-0000-0000-0000000e2e01', 'e2e-rx-asha');
INSERT INTO mb.access_grants (id, tenant_id, patient_id, grantee_user_id, grantee_role, source, appointment_id, consent_id, scopes, valid_from, valid_until, status) VALUES
 ('32000000-0000-0000-0000-0000000e2e01', '00000000-0000-0000-0000-0000000000d1', '20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000004', 'doctor', 'appointment', '13000000-0000-0000-0000-0000000e2e01', '30000000-0000-0000-0000-0000000e2e01', '{demographics,reports,appointments,notes,prescriptions}', now() - interval '1 hour', now() + interval '3 days', 'active')
"""


def rx_asha() -> None:
    admin, db = _target()
    url = admin.rsplit("/", 1)[0] + "/" + db
    with psycopg.connect(url) as c:  # one transaction: all rows or none
        for stmt in (x.strip() for x in RX_ASHA.split(";")):
            if stmt:
                c.execute(stmt)
    print("rx-asha: Dr Kiran has a confirmed video visit with Asha and a care grant")


def legacy_shapes() -> None:
    admin, db = _target()
    url = admin.rsplit("/", 1)[0] + "/" + db
    ids = {"t": "00000000-0000-0000-0000-0000000000d1", "p": "20000000-0000-0000-0000-000000000002", "d": "40000000-0000-0000-0000-0000000000d1", "u": "10000000-0000-0000-0000-000000000004"}
    with psycopg.connect(url) as c:  # one transaction: all rows or none
        for stmt in (x.strip() for x in LEGACY_SHAPES.split(";")):
            if stmt:
                c.execute(stmt, ids if "%(" in stmt else None)
    print("legacy-shapes: Ravi has 3 more visits, 4 signed notes (2 unreadable) and 2 signed prescriptions (both unreadable)")


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "snapshot":
        snapshot()
    elif cmd == "restore":
        restore()
    elif cmd == "legacy-shapes":
        legacy_shapes()
    elif cmd == "legacy-shapes-all":
        legacy_shapes_all()
    elif cmd == "rx-asha":
        rx_asha()
    elif cmd == "sessions" and len(sys.argv) == 4:
        sessions(sys.argv[2], sys.argv[3])
    else:
        _fail("usage: review-e2e-db.py snapshot|restore|legacy-shapes|legacy-shapes-all|rx-asha|sessions <email> idle|absolute|revoke")
