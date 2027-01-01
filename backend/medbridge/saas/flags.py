"""M10 Phase 3 feature flags. Every flag is OFF by default, and OFF on the review environment unless the
owner sets it there. With every flag off the API is exactly the M9 API: the new routes answer 404 and the
review sign-in (password + authenticator, review.py) is unchanged.

    SAAS_FLAG_GOOGLE_SIGNIN       off | on          Continue with Google (needs SAAS_GOOGLE_CLIENT_ID)
    SAAS_FLAG_PUBLIC_REGISTRATION off | invite | public
                                  invite: an account can be created only from an admin's invitation email.
                                  public: anyone may create a patient account. The owner must approve
                                  before ANY environment turns it on: SAAS_PUBLIC_REGISTRATION_APPROVAL
                                  must name that approval (a date or message reference), else start-up fails.
    SAAS_EMAIL_SENDER             none | resend | capture
                                  resend: Resend's HTTPS API (RESEND_API_KEY, SAAS_EMAIL_FROM). capture: keeps
                                  messages in memory for tests (dev/test only).
    SAAS_FLAG_PASSKEYS            off | on          passkeys (SAAS_WEBAUTHN_RP_ID, SAAS_WEBAUTHN_ORIGINS)
    SAAS_FLAG_GOOGLE_CALENDAR     off | on          optional doctor Google Calendar sync (every appointment)
    SAAS_FLAG_GOOGLE_MEET         off | on          a Google Meet link for video visits (needs GOOGLE_CALENDAR)
    SAAS_VIDEO_FALLBACK           none | doctor_link
                                  doctor_link: when Meet is off or gives no link, a video visit uses the
                                  doctor's own saved room link ($0 to MedBridge; 0041)
    SAAS_GOOGLE_SIGNIN_REDIRECT_URI  when set (with GOOGLE_SIGNIN on), Continue with Google uses the
                                  OpenID Connect redirect flow (code + PKCE S256 + state + nonce, oidc.py)
                                  instead of Google's script; needs SAAS_GOOGLE_CLIENT_SECRET. On prod it must
                                  be a workspace page (https://<web host>/patient.html), never the site root
    M10 batch, track RX (signed prescription notices; rxnotify.py):
    SAAS_FLAG_RX_PATIENT_NOTIFY   off | on          in-app "a new prescription is ready" notice at signing
    SAAS_FLAG_EMAIL_NOTIFICATIONS off | on          prescription email with a secure link (needs an email sender;
                                                    with resend also RESEND_API_KEY); only with the patient's consent
    SAAS_FLAG_RX_PUBLIC_VERIFY    off | on          public prescription check from the QR code (no sign-in)
    SAAS_FLAG_RESEND_WEBHOOKS     off | on          Resend delivery status webhook (needs RESEND_WEBHOOK_SECRET, whsec_...)
    SAAS_FLAG_ADMIN_DELETION      off | on          P4.3: Platform Admin "Delete test data" (verified test accounts only) and
                                                    "Run retention sweep" (off by default; every check stays in the database)
    SAAS_FLAG_ACCOUNT_DELETION    off | on          GAPS (d): Platform Admin deletion of a real user's account with a grace
                                                    period, cancel during it, notice email (off by default; not on review)
    SAAS_ACCOUNT_DELETION_GRACE_DAYS  grace period of that deletion in days (default 30, 7 to 90)
    SAAS_FLAG_JOB_SCHEDULER       off | on          GAPS (c): the retention job runner (python -m medbridge.saas.jobs run-due);
                                                    refused on production whatever this says (review stack only)
    SAAS_PROTECTED_ADMIN_IDS      GAPS (b): the owner's protected platform admin user ids (UUIDs, comma separated, at
                                                    most 2; no address). The API refuses every change to them as the
                                                    database lock does; the bootstrap protect command protects exactly these
    SAAS_RX_EMAIL_DAILY_CAP       prescription emails a day (default 30) inside the shared Resend Free cap
    SAAS_RESEND_API_URL           dev, test and local review e2e only: a loopback fake Resend (http://127.0.0.1:<port>)
    SAAS_FLAG_REAL_PATIENT_ONBOARDING off | on      production only (OFF until the clinical, legal, privacy and
                                  security approvals): while off no patient or family account can be created on
                                  production by any path (public or invited registration, Google, a patient
                                  invitation). Staff invitations (clinic admins, doctors) still work. Dev, test
                                  and review keep their synthetic patients.
    P5.2 (guidance_api.py, migration 0063):
    SAAS_FLAG_WHICH_DOCTOR        off | on          Which Doctor to Consult? for patients and family members: rules only,
                                  no model, red flags first. While its rules await clinician review it answers only
                                  synthetic accounts; a real account gets the emergency check and nothing else.
                                  Pinned off in render.production.yaml.
    P5.V (voice_api.py, migration 0069):
    SAAS_FLAG_VOICE_ASSISTANT     off | on          Voice Health Assistant for patients and family members: the Which Doctor
                                  rules one spoken turn at a time, red flags first on every turn; speech runs in the
                                  browser (on-device only for real accounts), typing always works; no audio is sent
                                  to or stored by MedBridge; a consultation summary is saved only with consent.
                                  Pinned off in render.production.yaml.
    wire-ux 8.6 (no route, no migration):
    SAAS_FLAG_NEXT_STEPS          off | on          one plain "next step" line under each tab of the five workspaces
                                  (patient, family, doctor, clinic admin, platform admin) in English, Telugu or Hindi.
                                  Words only, drawn by the web app when auth/options says next_steps. Pinned off in
                                  render.production.yaml until the Telugu and Hindi lines have a native review.
    M12 (UI/UX release; applications.py, migration 0052):
    SAAS_FLAG_DOCTOR_APPLICATIONS off | on          the public "Work with Us" doctor application form
    SAAS_FLAG_CLINIC_APPLICATIONS off | on          the public "Partner with Us" clinic registration and enquiry form
                                  Both only store a pending application; a platform admin decides it, and an
                                  approval never gives a role, an account or clinical access by itself.
    M13 (onboarding.py, migration 0054):
    SAAS_FLAG_PROFESSIONAL_ONBOARDING off | on      Google-first doctor and clinic onboarding: Continue with Google
                                  from "Apply as a doctor / clinic" creates an applicant account with NO role
                                  (never a patient, never staff), whose onboarding workspace keeps a draft and
                                  submits it to the platform admin's Applications list. Independent of public
                                  registration and real patient onboarding (both stay off). Approval still needs
                                  two different platform admins to verify a doctor (0053) and the authenticator.
    M14 (owner, 2026-12-23): a professional onboarding window on production is closed to everyone else:
    SAAS_ONBOARDING_ALLOWED_EMAILS comma list of exact Google account emails that may start an application.
                                  Production with SAAS_FLAG_PROFESSIONAL_ONBOARDING=on: required and non-empty
                                  or the API refuses to start. Any other Google account gets the applicant "not open"
                                  answer (applications_closed) and no account is made. Outside production an empty list means any
                                  Google account (dev, test and the local demo use synthetic @example.test people).
    SAAS_ONBOARDING_UNTIL         ISO time with a zone, in the future and at most 24 hours away (production with
                                  the flag on: required). After it the running API treats professional onboarding
                                  as off (applicant routes answer 404, auth/options says false, no new applicant)
                                  and a restart with the flag still on is refused (like PROD_VERIFICATION_WRITES_UNTIL).
    SAAS_FLAG_PATIENT_SIGNUP_TEST off | on          M14, production only (owner, 2026-12-24): while real patient
                                  onboarding stays OFF, lets ONLY the addresses on SAAS_ONBOARDING_ALLOWED_EMAILS
                                  create a patient account (email + password with an emailed code, or Continue with
                                  Google) until SAAS_ONBOARDING_UNTIL (both required, same rules as above). Such an
                                  account is marked synthetic (a test account). Every other address gets the usual
                                  "not open" answer. auth/options says patient_signup_window (never the list).
    M15 (owner, 2026-12-24): a small invite-only pilot on production (owner's family, friends, family doctor):
    SAAS_FLAG_INVITE_PILOT        off | on          production only, off, pinned off in render.production.yaml. Only the
                                  addresses on SAAS_PILOT_ALLOWED_EMAILS can create an account: a patient or family
                                  member (email + password with an emailed code, or Continue with Google), a doctor or
                                  clinic applicant (Apply with Google; two-admin verification still applies) or a
                                  member invited by a clinic admin. Every other address gets the usual "not open"
                                  answer. Pilot accounts are real (not synthetic) and must accept the pilot notice
                                  (pilot.py) before any workspace opens; AI features stay off for them. Needs an email
                                  sender; refused together with real patient onboarding, the patient sign-up test
                                  window or the professional onboarding window (the pilot replaces both windows).
    SAAS_PILOT_ALLOWED_EMAILS     comma list of exact email addresses (required and non-empty with the pilot on).
                                  Never shown in auth/options, a log or an error.
    SAAS_PILOT_UNTIL              optional ISO time with a zone, in the future (no 24-hour limit). After it no new pilot
                                  account can be made (existing ones keep working until a platform admin revokes them);
                                  a passed end time never stops the API from starting (a free Render restart after the
                                  end must not take the service down): the pilot, the open pilot and open sign-up are
                                  simply closed (pilot_open is False), and an open sign-up gets open_pilot_closed.
    Open Google pilot (owner, 2026-12-27; pilot.py, accounts.py):
    SAAS_FLAG_OPEN_PILOT          off | on          production only, off, pinned off in render.production.yaml. Needs
                                  SAAS_FLAG_INVITE_PILOT=on and SAAS_PILOT_UNTIL (required
                                  here, at most 30 days away when the API starts). Then ANYONE (no allow-list) may create a
                                  PATIENT account on the platform tenant, with Continue with Google (an email Google has
                                  verified) or with email + password and the emailed code, and doctors and clinics may
                                  Apply with Google or with email: an applicant account with NO role, exactly as today
                                  (two-admin approval unchanged). Staff (member) invitations, family access (a patient's
                                  family-sharing invitation) and platform admin access are unchanged. Each such account is
                                  a pilot account (marker, notice first, AI off). Needs an email sender (as the pilot).
    SAAS_OPEN_PILOT_MAX_ACCOUNTS  open sign-ups in total, patients and applicants together (default 100, 1 to 1000).
                                  Revoked ones still count. Pilot-list accounts are counted apart and never limited here.
    SAAS_OPEN_PILOT_DAILY_MAX     new open sign-ups per day, patients and applicants together (default 20, 1 to 100). The day is the calendar day
                                  in India (Asia/Kolkata, UTC+05:30), from 00:00 to 24:00 IST.
    SAAS_TURNSTILE_SECRET         optional, never required (Cloudflare Turnstile, free). When set, an open pilot sign-up
                                  (Google or email) needs a Turnstile token that Cloudflare confirms (the web app must be built with
                                  VITE_TURNSTILE_SITE_KEY). Unset: no Turnstile anywhere.
    Email code sign-in for the pilot (owner, 2026-12-27 14:25 CST; accounts.py, mailer.py):
    SAAS_FLAG_EMAIL_CODE_SIGNIN   off | on          production only, off, pinned off in render.production.yaml. Needs
                                  SAAS_FLAG_INVITE_PILOT=on and an email sender. Every sign-in (password or Google, all
                                  five workspaces) then needs a 6-digit code emailed to the account's address (10 minutes,
                                  single use, 5 wrong tries end it, a new one after 60 seconds, at most 3 per address per
                                  15 minutes). An authenticator or passkey stays usable instead (optional; staff are no
                                  longer made to enrol one). A verified email code gives the session aal2 (mfa_at), and a
                                  step-up may be confirmed with an emailed code too; the 5-minute window is unchanged.
                                  While on (or with the open pilot), no invitation can give or accept platform admin.
                                  Email budget (every Resend email counts; UTC days and months):
    SAAS_EMAIL_DAILY_BUDGET       emails a day in total (default 90, at most 100)
    SAAS_EMAIL_STAFF_RESERVE      of those, kept for staff and platform admin sign-in and step-up codes (default 15)
    SAAS_EMAIL_MONTHLY_GUARD      every other email stops at this many in a calendar month (default 2700); the staff
                                  reserve stops at SAAS_EMAIL_MONTHLY_CAP (default 3000)
    SAAS_FLAG_MEDICINE_READS      off | on          P5.4, off, pinned off in render.production.yaml: reading prescriptions,
                                  strips, boxes and pharmacy labels into items the person confirms (medbridge.saas.
                                  medicine_reads). Off: every read is refused. Handwriting also needs a handwriting
                                  reader (SAAS_HANDWRITING_ADAPTER, default none; paid providers are off).
    SAAS_FLAG_DOCUMENT_ANALYSIS   off | on          wire-docs, off, pinned off in render.production.yaml: reading a stored
                                  record (P5.L library) into its type, values with their source line and page, unclear
                                  parts and the 14 answers, compared with earlier stored results (medbridge.saas.
                                  doc_intel). Needs SAAS_FLAG_RECORDS_LIBRARY. Off: the routes do not exist (404) and
                                  auth/options says document_analysis false. Rules only, no model; the answers are drafts
                                  awaiting clinician review. Per-feature limits (per person, per hour):
    SAAS_ANALYSIS_PER_HOUR        report analyses (default 20, 1 to 500)
    SAAS_MEDICINE_READS_PER_HOUR  prescription and medicine photo reads (default 20, 1 to 500)
    SAAS_VOICE_TURNS_PER_HOUR     voice assistant turns and finishes (default 240, 10 to 5000); an emergency is always
                                  answered, also past the limit
    SAAS_FLAG_CONNECTED_HISTORY   off | on          P5.5, off, pinned off in render.production.yaml: one timeline of the person's
                                  reports, prescriptions, medicines (with their source) and visits, and value trends
                                  (medbridge.medical.timeline), GET /api/v2/patient/{pid}/history. Read only, through
                                  pt_records and pt_appointments (relation, consent, family scope and audit unchanged).
                                  Off: the route does not exist (404) and auth/options says connected_history false.
    PROD_VERIFICATION_ACCOUNTS    off | on          D5 (owner decision, OFF): production only. The six
                                  MedBridge Verification Clinic accounts (verification.py) may sign in,
                                  read-only, for the authenticated post-production checks.
    PROD_VERIFICATION_WRITES      off | on          D5 extension (owner approved 2026-12-19, OFF, pinned off in
                                  render.production.yaml): production only, needs PROD_VERIFICATION_ACCOUNTS=on
                                  and PROD_VERIFICATION_WRITES_UNTIL. Verification sessions may then WRITE, but
                                  only on the write allow-list, only in the Verification Clinic and on its one
                                  synthetic record (verification.write_refusal), and only until that time.
    PROD_VERIFICATION_WRITES_UNTIL ISO time with a zone, in the future and at most 24 hours away. After it the
                                  running API refuses verification writes and a restart is refused.

    P5.L (owner approval 2026-12-28 19:37 CST; records.py, migration 0060):
    SAAS_FLAG_RECORDS_LIBRARY     off | on          My Health Records library (upload, folders, search, download,
                                  sharing with a doctor, bin). Off: every library route answers 404. On production it
                                  also needs SAAS_BLOB_ADAPTER=postgres_sealed set explicitly (the production default
                                  stays device_only until the owner approves the deployment), else start-up fails.
    SAAS_RECORDS_UPLOADS_PER_HOUR files one account may add in an hour (default 60, 1 to 1000)

    Message a Doctor (owner approval 2026-12-28 19:37 CST, D41; messaging.py, migration 0062):
    SAAS_FLAG_MESSAGING           off | on          patients message verified doctors who take messages; doctors
                                  reply from an inbox. Off: every messaging route answers 404.
    SAAS_FLAG_MESSAGING_EMAIL     off | on          one email copy with fixed neutral words for a new message (never
                                  content or medical information), at most one per conversation and side an hour
    SAAS_MESSAGING_PER_DAY        messages one person may send in a day (default 20, 1 to 500)
    SAAS_MESSAGING_DOCTOR_PER_DAY messages one doctor may send in a day (default 200, 1 to 2000)
    SAAS_MESSAGING_THREADS_PER_DAY new conversations one person may start in a day (default 5, 1 to 100)
    SAAS_MESSAGING_PRICE_CENTS    the paid-messaging hook; 0 in the pilot (D41). Any other value needs paid
                                  activation and start-up refuses it while the messaging flag is on.

    P5.C credits, plans and payments (owner approval 2026-12-28 19:37 CST, section 10; credits.py, migrations
    0064 to 0066, numbers provisional until merge):
    SAAS_FLAG_CREDITS             off | on          AI usage credits: balance, history, free plans (individual and
                                  family), promo codes, deductions with automatic refunds, expiry, Platform Admin
                                  pricing with approval. Off: every credits, admin pricing and payment webhook route
                                  answers 404 and nothing is charged anywhere. Every price is 0 in the pilot.
    SAAS_FLAG_REAL_PAYMENTS       off               real payments and paid plans. Needs paid activation (a payment
                                  account, keys, terms, the owner's pricing approval): start-up refuses on.
    SAAS_FLAG_REFERRALS           off               referral rewards (the framework exists, disabled). Start-up
                                  refuses on until the owner approves a referral campaign.

    Security assessment SEC-03 rollback safety (2026-12-30; review.py):
    SAAS_FLAG_ARGON2_REHASH       off | on          off (default, pinned off in render.production.yaml): every password
                                  written (new account, change, reset, sign-in) stays the legacy scrypt form that
                                  production 4a35085 can verify, so a code rollback never locks anyone out. Argon2id
                                  hashes are always verified whatever this says. on: new passwords are argon2id and a
                                  legacy scrypt hash is replaced with argon2id at the next password sign-in. The owner
                                  turns it on only after the release is stable; once on, rolling the code back to a
                                  build without argon2id (4a35085) locks out every account rehashed since (they would
                                  need a password reset), so the safe order is: turn the flag off, then roll back.

    Named testers (0071; owner approval 2027-01-01; medbridge.saas.testers; read by testers.master_on, not by Flags):
    SAAS_NAMED_TESTERS            off | on          off (default, pinned off in render.production.yaml). Off: nothing is
                                  built and the API is today's API; the Platform Admin list of named testers can still be
                                  prepared. on: a second app is built from the same code with the restricted features on
                                  (records library, document analysis, medicine reads, connected history, Which Doctor,
                                  voice, messaging at price 0, credits, next steps) and every CA-1 clinical area shown.
                                  Only a request with a verified two-step (aal2) bearer token of an open, unexpired named
                                  tester (mb.named_testers; active account with two-step sign-in on) goes there; every
                                  other request stays in the normal app, unchanged. The tester app checks tester access
                                  again on every request. On a tester's made-up (tester_made) profile, medicine reads may
                                  use the built-in synthetic medicine reference (local data). Never changed for a tester:
                                  real payments and referrals, admin and account deletion, the job scheduler, email, the
                                  security controls, and AI (the data class stays personal, so no model or external AI).
                                  The library features need SAAS_BLOB_ADAPTER=postgres_sealed; without it they are left
                                  out for testers and the API still starts. Rollback: set it off and restart.

A bad value fails closed: the API refuses to start (FlagError) instead of guessing.
"""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from urllib.parse import urlsplit

TRUE = ("on", "true", "1", "yes")
FALSE = ("", "off", "false", "0", "no")
REGISTRATION = ("off", "invite", "public")
SENDERS = ("none", "resend", "capture")
VIDEO_FALLBACKS = ("none", "doctor_link")
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_ISSUERS = ("accounts.google.com", "https://accounts.google.com")
GOOGLE_JWKS = "https://www.googleapis.com/oauth2/v3/certs"
TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
OPEN_PILOT_MAX = 100  # owner default: open sign-ups in total (patients and applicants)
OPEN_PILOT_DAILY_MAX = 20  # owner default: new open sign-ups per day (Asia/Kolkata calendar day)
OPEN_PILOT_DAY_ZONE = "Asia/Kolkata"
OPEN_PILOT_MAX_DAYS = 30  # SAAS_PILOT_UNTIL at most 30 days away while the open pilot is on
_CLIENT_ID = re.compile(r"^[0-9A-Za-z._-]{8,200}$")
_FROM = re.compile(r"^[^<>@\s]{1,60} <[^<>@\s]+@[a-z0-9.-]+\.[a-z]{2,}>$")


class FlagError(RuntimeError):
    """A feature flag or its settings are wrong; the API does not start."""


def _bool(name: str) -> bool:
    v = os.environ.get(name, "").strip().lower()
    if v in TRUE:
        return True
    if v in FALSE:
        return False
    raise FlagError(f"{name}: use on or off")


# The workspace pages that finish Continue with Google (WorkspaceSignIn); production must use one of them.
GOOGLE_RETURN_PAGES = ("/patient.html", "/family.html", "/doctor.html", "/admin.html")


def _https_origin_ok(o: str, env: str) -> bool:
    if o.startswith("https://") and not o.endswith("/"):
        return True
    return env in ("dev", "test") and bool(re.match(r"^http://(localhost|127\.0\.0\.1)(:\d+)?$", o))


@dataclass(frozen=True)
class Flags:
    env: str = "dev"
    google_signin: bool = False
    registration: str = "off"
    email_sender: str = "none"
    passkeys: bool = False
    google_calendar: bool = False
    # settings the flags need (never a secret: the API keys are read where they are used)
    google_client_id: str = ""
    google_issuers: tuple[str, ...] = GOOGLE_ISSUERS
    google_jwks_url: str = GOOGLE_JWKS
    webauthn_rp_id: str = ""
    webauthn_rp_name: str = "MedBridge"
    webauthn_origins: tuple[str, ...] = ()
    app_base_url: str = ""
    email_from: str = ""
    email_daily_cap: int = 100
    email_monthly_cap: int = 3000
    email_auth_reserve: int = 20
    recovery_delay_s: int = 24 * 3600
    gcal_redirect_uri: str = ""
    gcal_adapter: str = "google"
    google_meet: bool = False
    video_fallback: str = "none"
    google_signin_redirect_uri: str = ""
    google_auth_url: str = GOOGLE_AUTH_URL
    google_token_url: str = GOOGLE_TOKEN_URL
    rx_patient_notify: bool = False
    email_notifications: bool = False
    rx_public_verify: bool = False
    resend_webhooks: bool = False
    admin_deletion: bool = False  # P4.3 SAAS_FLAG_ADMIN_DELETION (off by default)
    account_deletion: bool = False  # GAPS (d) SAAS_FLAG_ACCOUNT_DELETION (off by default)
    account_deletion_grace_days: int = 30  # GAPS (d) SAAS_ACCOUNT_DELETION_GRACE_DAYS
    job_scheduler: bool = False  # GAPS (c) SAAS_FLAG_JOB_SCHEDULER (off by default; never production)
    protected_admin_ids: tuple[str, ...] = ()  # GAPS (b) SAAS_PROTECTED_ADMIN_IDS
    rx_email_daily_cap: int = 30
    resend_url: str = "https://api.resend.com/emails"
    registration_approval: str = field(default="", repr=False)
    verification_accounts: bool = False  # D5: PROD_VERIFICATION_ACCOUNTS (production only, off by default)
    verification_writes: bool = False  # D5 extension: PROD_VERIFICATION_WRITES (production only, off, needs the above)
    verification_writes_until: float = 0.0  # PROD_VERIFICATION_WRITES_UNTIL as a UTC epoch (0 = not set)
    real_patient_onboarding: bool = False  # SAAS_FLAG_REAL_PATIENT_ONBOARDING (production only, off by default)
    which_doctor: bool = False  # P5.2 SAAS_FLAG_WHICH_DOCTOR (off by default; pinned off on production)
    voice_assistant: bool = False  # P5.V SAAS_FLAG_VOICE_ASSISTANT (off by default; pinned off on production)
    next_steps: bool = False  # wire-ux 8.6 SAAS_FLAG_NEXT_STEPS (off by default; pinned off on production)
    doctor_applications: bool = False  # M12 SAAS_FLAG_DOCTOR_APPLICATIONS (off by default)
    clinic_applications: bool = False  # M12 SAAS_FLAG_CLINIC_APPLICATIONS (off by default)
    professional_onboarding: bool = False  # M13 SAAS_FLAG_PROFESSIONAL_ONBOARDING (off by default)
    onboarding_allowed_emails: frozenset = field(default_factory=frozenset, repr=False)  # M14 SAAS_ONBOARDING_ALLOWED_EMAILS
    onboarding_until: float = 0.0  # M14 SAAS_ONBOARDING_UNTIL as a UTC epoch (0 = not set)
    patient_signup_test: bool = False  # M14 SAAS_FLAG_PATIENT_SIGNUP_TEST (production only, off by default)
    invite_pilot: bool = False  # M15 SAAS_FLAG_INVITE_PILOT (production only, off by default)
    pilot_allowed_emails: frozenset = field(default_factory=frozenset, repr=False)  # M15 SAAS_PILOT_ALLOWED_EMAILS
    pilot_until: float = 0.0  # M15 SAAS_PILOT_UNTIL as a UTC epoch (0 = no end date)
    open_pilot: bool = False  # SAAS_FLAG_OPEN_PILOT (production only, off by default; needs the invite pilot)
    open_pilot_max: int = OPEN_PILOT_MAX
    open_pilot_daily_max: int = OPEN_PILOT_DAILY_MAX
    turnstile: bool = False  # SAAS_TURNSTILE_SECRET is set (the secret itself is read where it is used)
    email_code_signin: bool = False  # SAAS_FLAG_EMAIL_CODE_SIGNIN (production only, off; needs the invite pilot)
    medicine_reads: bool = False  # P5.4 SAAS_FLAG_MEDICINE_READS (off by default, pinned off in production)
    document_analysis: bool = False  # wire-docs SAAS_FLAG_DOCUMENT_ANALYSIS (off by default, pinned off in production)
    analysis_per_hour: int = 20  # wire-docs 10.8 SAAS_ANALYSIS_PER_HOUR
    medicine_reads_per_hour: int = 20  # wire-docs 10.8 SAAS_MEDICINE_READS_PER_HOUR
    voice_turns_per_hour: int = 240  # wire-docs 10.8 SAAS_VOICE_TURNS_PER_HOUR
    connected_history: bool = False  # P5.5 SAAS_FLAG_CONNECTED_HISTORY (off by default, pinned off in production)
    email_daily_budget: int = 90
    email_staff_reserve: int = 15
    email_monthly_guard: int = 2700
    records_library: bool = False  # P5.L SAAS_FLAG_RECORDS_LIBRARY (off by default)
    argon2_rehash: bool = False  # SEC-03 SAAS_FLAG_ARGON2_REHASH (off by default; pinned off in production)
    records_uploads_per_hour: int = 60
    messaging: bool = False  # Message a Doctor SAAS_FLAG_MESSAGING (off by default)
    messaging_email: bool = False
    messaging_per_day: int = 20
    messaging_doctor_per_day: int = 200
    messaging_threads_per_day: int = 5
    messaging_price_cents: int = 0
    credits: bool = False  # P5.C SAAS_FLAG_CREDITS (off by default)

    @property
    def platform_admin_locked(self) -> bool:
        """Pilot modes: no invitation may give or accept the platform admin role (the existing accounts only)."""
        return self.env == "prod" and (self.open_pilot or self.email_code_signin)

    @property
    def pilot_open(self) -> bool:
        """M15: production, the invite-only pilot on, real patient onboarding off, and its end date (if any) not passed."""
        import time

        return self.env == "prod" and self.invite_pilot and not self.real_patient_onboarding and (self.pilot_until == 0.0 or self.pilot_until > time.time())

    @property
    def open_pilot_on(self) -> bool:
        """Open Google pilot: the flag on and the pilot open (production, invite pilot on, end date not passed)."""
        return self.open_pilot and self.pilot_open

    def pilot_allows(self, email: str) -> bool:
        """M15: may an account be made for this address in the pilot? Open pilot and on the pilot list."""
        return self.pilot_open and email.strip().lower() in self.pilot_allowed_emails

    @property
    def onboarding_open(self) -> bool:
        """M14: professional onboarding is on AND its window (SAAS_ONBOARDING_UNTIL, when set) has not ended."""
        import time

        if self.invite_pilot:  # M15: the pilot opens Apply with Google for the pilot list only
            return self.pilot_open
        return self.professional_onboarding and (self.onboarding_until == 0.0 or self.onboarding_until > time.time())

    def onboarding_allows(self, email: str) -> bool:
        """M14: may this Google account start an application? Open window, and on the allow-list when there is one."""
        if self.invite_pilot:  # M15: in the pilot the doctor and clinic applicants come from the pilot list
            return self.pilot_allows(email) or self.open_pilot_on  # open pilot: any address (no role, approvals unchanged)
        return self.onboarding_open and (not self.onboarding_allowed_emails or email.strip().lower() in self.onboarding_allowed_emails)

    @property
    def patient_test_open(self) -> bool:
        """M14: production, real patient onboarding off, the patient sign-up test window on and not ended."""
        import time

        return self.env == "prod" and self.patient_signup_test and not self.real_patient_onboarding and self.onboarding_until > time.time()

    def patient_signup_allows(self, email: str) -> bool:
        """M14: may a new patient account be made for this address? Always outside production and with real
        patient onboarding on; otherwise only an allow-listed address inside the test window."""
        return (
            self.patient_accounts
            or (self.patient_test_open and email.strip().lower() in self.onboarding_allowed_emails)
            or self.pilot_allows(email)
            or self.open_pilot_on  # open pilot: any address (Google-verified, or confirmed by the emailed code)
        )

    def open_signup(self, email: str, kind: str) -> bool:
        """Open pilot: is a new account for this address and kind an OPEN sign-up (counted against the open pilot
        limits)? Only a patient or a role-less applicant, never staff; an address on the pilot list stays a
        pilot-list account, counted apart."""
        return self.env == "prod" and self.open_pilot_on and kind in ("patient", "applicant") and not self.pilot_allows(email)

    @property
    def applications(self) -> bool:
        """M12: at least one of the public application forms (or M13 onboarding) is on (the platform admin screens exist)."""
        return self.doctor_applications or self.clinic_applications or self.professional_onboarding

    @property
    def accounts(self) -> bool:
        """Email + password accounts (registration, password sign-in, reset, recovery) are on."""
        return self.registration in ("invite", "public")

    @property
    def sign_in(self) -> bool:
        """Signing in to an EXISTING account with its password (then the authenticator, a passkey or an email
        code as the policy asks). Separate from creating an account: on production it is always on, so the
        owner, clinic admins and doctors can sign in while registration stays off (PROD-B1 access fix)."""
        return self.accounts or self.env == "prod"

    @property
    def patient_accounts(self) -> bool:
        """A new patient or family account may be created (by whatever path the registration flags open)."""
        return self.env != "prod" or self.real_patient_onboarding

    @property
    def email(self) -> bool:
        return self.email_sender != "none"

    def public_view(self) -> dict:
        """What the sign-in page may know (GET /api/v2/auth/options). No secret, no address."""
        return {
            "google": {
                "enabled": self.google_signin,
                "client_id": self.google_client_id if self.google_signin else None,
                # redirect: OpenID Connect code flow through MedBridge's server (no Google script on the page);
                # script: Google Identity Services in the page (needs the CSP build switch VITE_GOOGLE_GIS=1)
                "mode": ("redirect" if self.google_signin_redirect_uri else "script") if self.google_signin else None,
            },
            "registration": self.registration,
            "password_sign_in": self.sign_in,
            "password_reset": self.sign_in and self.email,
            "patient_onboarding": self.patient_accounts,
            # M14: a time-boxed, allow-listed patient sign-up test window is open (never the list itself)
            "patient_signup_window": self.patient_test_open,
            # M15: the invite-only pilot is open (never the list); the sign-in page then offers Create an account
            "invite_pilot": self.pilot_open,
            # open pilot: anyone may create a patient account (Google or email) and doctors and clinics may apply
            "open_pilot": self.open_pilot_on,
            "open_pilot_until": _iso(self.pilot_until) if self.open_pilot_on else None,
            "turnstile": self.open_pilot_on and self.turnstile,
            # pilot: every sign-in needs a code emailed to the account (an authenticator or passkey also works)
            "email_code_signin": self.email_code_signin,
            # P5.L: the web app asks GET /patient/{pid}/storage only when the library is served (a flag-off probe
            # would answer 404, which a browser reports as a console error)
            "records_library": self.records_library,
            # P5.C: the web app asks the credits routes only when credits are on (no flag-off 404 in the console)
            "credits": self.credits,
            "passkeys": {"enabled": self.passkeys, "rp_id": self.webauthn_rp_id if self.passkeys else None},
            "google_calendar": self.google_calendar,
            "google_meet": self.google_calendar and self.google_meet,
            "video_fallback": self.video_fallback,
            "applications": {"doctor": self.doctor_applications, "clinic": self.clinic_applications},
            "professional_onboarding": self.onboarding_open,
            # P5.5: the connected medical history (timeline and trends) on My health records
            "connected_history": self.connected_history,
            # P5.2: Which Doctor to Consult? is served (the web app shows its Home tile only then; no probe of a 404 route)
            "which_doctor": self.which_doctor,
            # P5.V: the Voice Health Assistant is served (Home tile and the Which Doctor voice hook only then)
            "voice_assistant": self.voice_assistant,
            # wire-ux 8.6: one next-step line under each workspace tab (words only; the web app draws them only then)
            "next_steps": self.next_steps,
            # P5.4: medicine reads are served (the web app shows Upload Prescription and Scan Medicine on Home only then,
            # and only with records_library on, where the files are kept)
            "medicine_reads": self.medicine_reads,
            # wire-docs: reading a stored record into values with their source (needs the records library)
            "document_analysis": self.document_analysis and self.records_library,
            # M14: when the open window ends (never the allow-list); the post-production checks read it
            "professional_onboarding_until": _iso(self.onboarding_until) if self.onboarding_open and self.onboarding_until and not self.invite_pilot else None,
        }

    def rx_view(self) -> dict:
        """What the web app may know about the prescription notice features (no secret)."""
        return {"patient_notify": self.rx_patient_notify, "email": self.email_notifications, "public_verify": self.rx_public_verify, "delivery_status": self.resend_webhooks}


VERIFICATION_WRITES_MAX_S = 24 * 3600  # the write window may be at most 24 hours long


def _verification_until(env: str, accounts_on: bool, raw: str, now: float | None = None) -> float:
    """D5 writes: production only, only with the accounts switch on, and only with an explicit end time
    (PROD_VERIFICATION_WRITES_UNTIL, ISO 8601 with a zone, for example 2027-01-07T20:00:00Z) that is in the
    future and at most 24 hours away. A stale switch therefore stops the API from starting (and the running
    API refuses writes after that time: app.py)."""
    import time
    from datetime import datetime

    if env != "prod":
        raise FlagError("PROD_VERIFICATION_WRITES is for production only")
    if not accounts_on:
        raise FlagError("PROD_VERIFICATION_WRITES needs PROD_VERIFICATION_ACCOUNTS=on")
    try:
        t = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
    except ValueError:
        t = None
    if t is None or t.tzinfo is None:
        raise FlagError("PROD_VERIFICATION_WRITES needs PROD_VERIFICATION_WRITES_UNTIL, an ISO time with a zone (for example 2027-01-07T20:00:00Z)")
    until, now = t.timestamp(), time.time() if now is None else now
    if until <= now:
        raise FlagError("PROD_VERIFICATION_WRITES_UNTIL has passed: set PROD_VERIFICATION_WRITES=off (the write window is over)")
    if until - now > VERIFICATION_WRITES_MAX_S:
        raise FlagError("PROD_VERIFICATION_WRITES_UNTIL is more than 24 hours away (keep the write window short)")
    return until


def _iso(epoch: float) -> str:
    from datetime import UTC, datetime

    return datetime.fromtimestamp(epoch, UTC).isoformat(timespec="seconds")


ONBOARDING_MAX_S = 24 * 3600  # an onboarding window may be at most 24 hours long


def _onboarding_window(env: str, on: bool, raw_emails: str, raw_until: str, now: float | None = None) -> tuple[frozenset, float]:
    """M14: the allow-list and the end of a professional onboarding window. Production with the flag on needs
    both; a bad or stale value stops the API from starting (fail closed)."""
    import time
    from datetime import datetime

    emails = [e.strip().lower() for e in raw_emails.split(",") if e.strip()]
    for e in emails:
        if not _ADDR_RE.match(e) or len(e) > 254:
            raise FlagError("SAAS_ONBOARDING_ALLOWED_EMAILS: a comma list of exact email addresses")
    until = 0.0
    if not on:
        return frozenset(emails), 0.0
    if env == "prod" and not emails:
        raise FlagError(
            "SAAS_FLAG_PROFESSIONAL_ONBOARDING or SAAS_FLAG_PATIENT_SIGNUP_TEST on production needs SAAS_ONBOARDING_ALLOWED_EMAILS (the Google accounts of the people invited to apply)"
        )
    if raw_until.strip() or env == "prod":
        try:
            t = datetime.fromisoformat(raw_until.strip().replace("Z", "+00:00"))
        except ValueError:
            t = None
        if t is None or t.tzinfo is None:
            raise FlagError("SAAS_FLAG_PROFESSIONAL_ONBOARDING needs SAAS_ONBOARDING_UNTIL, an ISO time with a zone (for example 2026-12-24T22:00:00-06:00)")
        until, now = t.timestamp(), time.time() if now is None else now
        if until <= now:
            raise FlagError("SAAS_ONBOARDING_UNTIL has passed: set SAAS_FLAG_PROFESSIONAL_ONBOARDING and SAAS_FLAG_PATIENT_SIGNUP_TEST off (the onboarding window is over)")
        if until - now > ONBOARDING_MAX_S:
            raise FlagError("SAAS_ONBOARDING_UNTIL is more than 24 hours away (keep the onboarding window short)")
    return frozenset(emails), until


_ADDR_RE = re.compile(r"^[^@\s,]+@[^@\s,]+\.[^@\s,]+$")


def _pilot(env: str, on: bool, raw_emails: str, raw_until: str) -> tuple[frozenset, float]:
    """M15: the pilot list and its optional end date. With the pilot on: production only, a non-empty list, and an
    end date (when set) as an ISO time with a zone. No 24-hour limit (the pilot runs for weeks). Fail closed on a bad
    value, but a passed end date never stops the API from starting: the pilot is then closed (Flags.pilot_open)."""
    from datetime import datetime

    emails = [e.strip().lower() for e in raw_emails.split(",") if e.strip()]
    for e in emails:
        if not _ADDR_RE.match(e) or len(e) > 254:
            raise FlagError("SAAS_PILOT_ALLOWED_EMAILS: a comma list of exact email addresses")
    if not on:
        return frozenset(emails), 0.0
    if env != "prod":
        raise FlagError("SAAS_FLAG_INVITE_PILOT is for production only (dev, test and review already allow synthetic people)")
    if not emails:
        raise FlagError("SAAS_FLAG_INVITE_PILOT needs SAAS_PILOT_ALLOWED_EMAILS (the addresses of the people invited to the pilot)")
    until = 0.0
    if raw_until.strip():
        try:
            t = datetime.fromisoformat(raw_until.strip().replace("Z", "+00:00"))
        except ValueError:
            t = None
        if t is None or t.tzinfo is None:
            raise FlagError("SAAS_PILOT_UNTIL must be an ISO time with a zone (for example 2027-02-28T23:59:00-06:00)")
        until = t.timestamp()  # a passed end time is allowed: the pilot is closed (Flags.pilot_open), the API still starts
    return frozenset(emails), until


def _open_pilot(env: str, pilot_on: bool, pilot_until: float, now: float | None = None) -> None:
    """Open pilot: production only, with the invite pilot on, and a required end
    time (SAAS_PILOT_UNTIL) at most 30 days away. Fail closed: the API does not start otherwise. An end time that
    has already passed is NOT refused: the open pilot is then closed (Flags.open_pilot_on is False)."""
    import time

    if env != "prod":
        raise FlagError("SAAS_FLAG_OPEN_PILOT is for production only (dev, test and review already allow synthetic people)")
    if not pilot_on:
        raise FlagError("SAAS_FLAG_OPEN_PILOT needs SAAS_FLAG_INVITE_PILOT=on (the open pilot is part of the pilot)")
    if not pilot_until:
        raise FlagError("SAAS_FLAG_OPEN_PILOT needs SAAS_PILOT_UNTIL, the end of the pilot (an ISO time with a zone, at most 30 days away)")
    now = time.time() if now is None else now
    if pilot_until - now > OPEN_PILOT_MAX_DAYS * 86400:
        raise FlagError("SAAS_PILOT_UNTIL is more than 30 days away (the open pilot runs for 30 days at most)")


def _budget(ints, on: bool) -> dict:
    """Pilot email budget (Resend Free: 100 a day, 3,000 a month). Read only with email code sign-in on."""
    if not on:
        return {}
    daily = ints("SAAS_EMAIL_DAILY_BUDGET", 90, 1, 100)
    reserve = ints("SAAS_EMAIL_STAFF_RESERVE", 15, 0, 50)
    guard = ints("SAAS_EMAIL_MONTHLY_GUARD", 2700, 1, 3000)
    if reserve >= daily:
        raise FlagError("SAAS_EMAIL_STAFF_RESERVE must be smaller than SAAS_EMAIL_DAILY_BUDGET")
    return {"email_daily_budget": daily, "email_staff_reserve": reserve, "email_monthly_guard": guard}


_UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")


def protected_ids(raw: str) -> tuple[str, ...]:
    """GAPS (b): SAAS_PROTECTED_ADMIN_IDS, the owner's protected platform admin user ids (never an address)."""
    ids = tuple(sorted({x.strip().lower() for x in raw.split(",") if x.strip()}))
    if any(not _UUID.match(x) for x in ids):
        raise FlagError("SAAS_PROTECTED_ADMIN_IDS must be user ids (UUIDs), comma separated")
    if len(ids) > 2:
        raise FlagError("SAAS_PROTECTED_ADMIN_IDS takes at most the two platform admin accounts")
    return ids


def _credits_flag() -> bool:
    """P5.C: credits may be on; real payments and referral rewards need the owner's paid activation (fail closed)."""
    if _bool("SAAS_FLAG_REAL_PAYMENTS"):
        raise FlagError("SAAS_FLAG_REAL_PAYMENTS needs paid activation (payment account, keys, terms and the owner's pricing approval); it stays off in the pilot")
    if _bool("SAAS_FLAG_REFERRALS"):
        raise FlagError("SAAS_FLAG_REFERRALS needs the owner's approval of a referral campaign; it stays off in the pilot")
    return _bool("SAAS_FLAG_CREDITS")


def load(env: str) -> Flags:
    """Read and check the flags for this environment (called by create_app; not cached)."""
    g = os.environ.get
    reg = g("SAAS_FLAG_PUBLIC_REGISTRATION", "off").strip().lower() or "off"
    if reg not in REGISTRATION:
        raise FlagError(f"SAAS_FLAG_PUBLIC_REGISTRATION must be one of {REGISTRATION}")
    sender = g("SAAS_EMAIL_SENDER", "none").strip().lower() or "none"
    if sender not in SENDERS:
        raise FlagError(f"SAAS_EMAIL_SENDER must be one of {SENDERS}")
    approval = g("SAAS_PUBLIC_REGISTRATION_APPROVAL", "").strip()
    if reg == "public" and len(approval) < 6:
        raise FlagError("SAAS_FLAG_PUBLIC_REGISTRATION=public needs the owner's approval (SAAS_PUBLIC_REGISTRATION_APPROVAL)")
    if sender == "capture" and env not in ("dev", "test"):
        raise FlagError("SAAS_EMAIL_SENDER=capture is for dev and test only")
    email_from = g("SAAS_EMAIL_FROM", "").strip()
    if sender == "resend":
        if not g("RESEND_API_KEY", "").strip():
            raise FlagError("SAAS_EMAIL_SENDER=resend needs RESEND_API_KEY")
        if not _FROM.match(email_from):
            raise FlagError('SAAS_EMAIL_FROM must look like "MedBridge <no-reply@mail.example.com>"')
    if sender != "none" and not email_from:
        email_from = "MedBridge <no-reply@example.test>"
    base = g("SAAS_APP_BASE_URL", "").strip().rstrip("/")
    if reg != "off" and sender == "none":
        raise FlagError("SAAS_FLAG_PUBLIC_REGISTRATION needs an email sender (SAAS_EMAIL_SENDER) for verification and recovery")
    if (reg != "off" or sender != "none") and not _https_origin_ok(base, env):
        raise FlagError("SAAS_APP_BASE_URL (the web app origin for links in emails) must be an https origin")

    def ints(name: str, default: int, lo: int, hi: int) -> int:
        try:
            v = int(g(name, str(default)).strip() or default)
        except ValueError as e:
            raise FlagError(f"{name} must be a number") from e
        if not lo <= v <= hi:
            raise FlagError(f"{name} must be between {lo} and {hi}")
        return v

    google = _bool("SAAS_FLAG_GOOGLE_SIGNIN")
    gcal = _bool("SAAS_FLAG_GOOGLE_CALENDAR")
    client_id = g("SAAS_GOOGLE_CLIENT_ID", "").strip()
    if (google or gcal) and not _CLIENT_ID.match(client_id):
        raise FlagError("Google sign-in and Google Calendar need SAAS_GOOGLE_CLIENT_ID")
    issuers, jwks = GOOGLE_ISSUERS, GOOGLE_JWKS
    if env in ("dev", "test"):  # a local fake issuer for tests; never anywhere else
        if g("SAAS_GOOGLE_ISSUER"):
            issuers = (g("SAAS_GOOGLE_ISSUER", "").strip(),)
        jwks = g("SAAS_GOOGLE_JWKS_URL", GOOGLE_JWKS).strip()
    elif g("SAAS_GOOGLE_ISSUER") or g("SAAS_GOOGLE_JWKS_URL"):
        raise FlagError("SAAS_GOOGLE_ISSUER / SAAS_GOOGLE_JWKS_URL may be set only in dev and test")

    passkeys = _bool("SAAS_FLAG_PASSKEYS")
    rp_id = g("SAAS_WEBAUTHN_RP_ID", "").strip().lower()
    origins = tuple(o.strip() for o in g("SAAS_WEBAUTHN_ORIGINS", "").split(",") if o.strip())
    if passkeys:
        if not re.match(r"^[a-z0-9.-]{1,253}$", rp_id) or not origins:
            raise FlagError("SAAS_FLAG_PASSKEYS needs SAAS_WEBAUTHN_RP_ID and SAAS_WEBAUTHN_ORIGINS")
        for o in origins:
            host = (urlsplit(o).hostname or "").lower()
            if not _https_origin_ok(o, env) or not (host == rp_id or host.endswith("." + rp_id)):
                raise FlagError("SAAS_WEBAUTHN_ORIGINS: exact https origins on the RP ID's domain")

    real_patients = _bool("SAAS_FLAG_REAL_PATIENT_ONBOARDING")
    verification = _bool("PROD_VERIFICATION_ACCOUNTS")
    if verification and env != "prod":
        raise FlagError("PROD_VERIFICATION_ACCOUNTS is for production only (review and dev have their own synthetic accounts)")
    v_writes = _bool("PROD_VERIFICATION_WRITES")
    v_until = 0.0
    if v_writes:
        v_until = _verification_until(env, verification, g("PROD_VERIFICATION_WRITES_UNTIL", ""))

    onboarding_on = _bool("SAAS_FLAG_PROFESSIONAL_ONBOARDING")
    patient_test = _bool("SAAS_FLAG_PATIENT_SIGNUP_TEST")
    if patient_test and env != "prod":
        raise FlagError("SAAS_FLAG_PATIENT_SIGNUP_TEST is for production only (dev, test and review already allow synthetic patients)")
    if patient_test and sender == "none":
        raise FlagError("SAAS_FLAG_PATIENT_SIGNUP_TEST needs an email sender (the sign-up code is emailed)")
    if patient_test and real_patients:
        raise FlagError("SAAS_FLAG_PATIENT_SIGNUP_TEST is not needed while SAAS_FLAG_REAL_PATIENT_ONBOARDING is on")
    pilot_on = _bool("SAAS_FLAG_INVITE_PILOT")
    if pilot_on:
        if sender == "none":
            raise FlagError("SAAS_FLAG_INVITE_PILOT needs an email sender (sign-up codes and invitations are emailed)")
        if real_patients:
            raise FlagError("SAAS_FLAG_INVITE_PILOT cannot run with SAAS_FLAG_REAL_PATIENT_ONBOARDING on")
        if patient_test or onboarding_on:
            raise FlagError("SAAS_FLAG_INVITE_PILOT replaces SAAS_FLAG_PATIENT_SIGNUP_TEST and SAAS_FLAG_PROFESSIONAL_ONBOARDING: set those off")
    pilot_emails, pilot_until = _pilot(env, pilot_on, g("SAAS_PILOT_ALLOWED_EMAILS", ""), g("SAAS_PILOT_UNTIL", ""))
    open_on = _bool("SAAS_FLAG_OPEN_PILOT")
    if open_on:
        _open_pilot(env, pilot_on, pilot_until)
    email_codes = _bool("SAAS_FLAG_EMAIL_CODE_SIGNIN")
    if email_codes:
        if env != "prod":
            raise FlagError("SAAS_FLAG_EMAIL_CODE_SIGNIN is for production only")
        if not pilot_on:
            raise FlagError("SAAS_FLAG_EMAIL_CODE_SIGNIN needs SAAS_FLAG_INVITE_PILOT=on (it is a pilot mode)")
        if sender == "none":
            raise FlagError("SAAS_FLAG_EMAIL_CODE_SIGNIN needs an email sender (the codes are emailed)")
    turnstile_on = bool(g("SAAS_TURNSTILE_SECRET", "").strip())
    if turnstile_on and not re.match(r"^[0-9A-Za-z._-]{10,200}$", g("SAAS_TURNSTILE_SECRET", "").strip()):
        raise FlagError("SAAS_TURNSTILE_SECRET does not look like a Turnstile secret key")
    onboarding_emails, onboarding_until = _onboarding_window(env, onboarding_on or patient_test, g("SAAS_ONBOARDING_ALLOWED_EMAILS", ""), g("SAAS_ONBOARDING_UNTIL", ""))

    gcal_adapter = g("SAAS_GCAL_ADAPTER", "google").strip().lower() or "google"
    redirect = g("SAAS_GCAL_REDIRECT_URI", "").strip()
    if gcal:
        if gcal_adapter not in ("google", "fake") or (gcal_adapter == "fake" and env not in ("dev", "test")):
            raise FlagError("SAAS_GCAL_ADAPTER must be google (fake only in dev and test)")
        if not _https_origin_ok(base, env):
            raise FlagError("SAAS_FLAG_GOOGLE_CALENDAR needs SAAS_APP_BASE_URL (the link in the event goes to MedBridge)")
        if gcal_adapter == "google" and not g("SAAS_GOOGLE_CLIENT_SECRET", "").strip():
            raise FlagError("SAAS_FLAG_GOOGLE_CALENDAR needs SAAS_GOOGLE_CLIENT_SECRET")
        u = urlsplit(redirect)
        if not u.netloc or not _https_origin_ok(f"{u.scheme}://{u.netloc}", env) or u.query or u.fragment:
            raise FlagError("SAAS_GCAL_REDIRECT_URI must be an https URL")

    meet = _bool("SAAS_FLAG_GOOGLE_MEET")
    if meet and not gcal:
        raise FlagError("SAAS_FLAG_GOOGLE_MEET needs SAAS_FLAG_GOOGLE_CALENDAR (the Meet link comes with the calendar event)")
    fallback = g("SAAS_VIDEO_FALLBACK", "none").strip().lower() or "none"
    if fallback not in VIDEO_FALLBACKS:
        raise FlagError(f"SAAS_VIDEO_FALLBACK must be one of {VIDEO_FALLBACKS}")

    signin_redirect = g("SAAS_GOOGLE_SIGNIN_REDIRECT_URI", "").strip()
    auth_url, token_url = GOOGLE_AUTH_URL, GOOGLE_TOKEN_URL
    if env in ("dev", "test"):  # a local fake Google for tests; never anywhere else
        auth_url = g("SAAS_GOOGLE_AUTH_URL", GOOGLE_AUTH_URL).strip()
        token_url = g("SAAS_GOOGLE_TOKEN_URL", GOOGLE_TOKEN_URL).strip()
    elif g("SAAS_GOOGLE_AUTH_URL") or g("SAAS_GOOGLE_TOKEN_URL"):
        raise FlagError("SAAS_GOOGLE_AUTH_URL / SAAS_GOOGLE_TOKEN_URL may be set only in dev and test")
    if signin_redirect:
        if not google:
            raise FlagError("SAAS_GOOGLE_SIGNIN_REDIRECT_URI is set but SAAS_FLAG_GOOGLE_SIGNIN is off")
        u = urlsplit(signin_redirect)
        if not u.netloc or not _https_origin_ok(f"{u.scheme}://{u.netloc}", env) or u.query or u.fragment:
            raise FlagError("SAAS_GOOGLE_SIGNIN_REDIRECT_URI must be an https URL with no query")
        # M10 final: on production the site root (index.html) is the frozen v1.1.1 app, which never reads Google's
        # return; it must be a SaaS workspace page (the sign-in there finishes and routes by role).
        if env == "prod" and u.path not in GOOGLE_RETURN_PAGES:
            if u.path in ("", "/", "/index.html"):
                raise FlagError(
                    "SAAS_GOOGLE_SIGNIN_REDIRECT_URI must not be the site root on production (the root is the v1.1.1 app, "
                    "which cannot finish Google sign-in): use the patient page, for example https://<web host>/patient.html"
                )
            raise FlagError("SAAS_GOOGLE_SIGNIN_REDIRECT_URI on production must be a MedBridge workspace page: " + ", ".join(GOOGLE_RETURN_PAGES))
        if not g("SAAS_GOOGLE_CLIENT_SECRET", "").strip():
            raise FlagError("SAAS_GOOGLE_SIGNIN_REDIRECT_URI needs SAAS_GOOGLE_CLIENT_SECRET (the code exchange)")
    rx_notify = _bool("SAAS_FLAG_RX_PATIENT_NOTIFY")
    email_notifications = _bool("SAAS_FLAG_EMAIL_NOTIFICATIONS")
    if email_notifications and sender == "none":
        raise FlagError("SAAS_FLAG_EMAIL_NOTIFICATIONS needs an email sender (SAAS_EMAIL_SENDER)")
    rx_verify = _bool("SAAS_FLAG_RX_PUBLIC_VERIFY")
    webhooks = _bool("SAAS_FLAG_RESEND_WEBHOOKS")
    if webhooks and not re.match(r"^whsec_[A-Za-z0-9+/=]{16,200}$", g("RESEND_WEBHOOK_SECRET", "").strip()):
        raise FlagError("SAAS_FLAG_RESEND_WEBHOOKS needs RESEND_WEBHOOK_SECRET (whsec_...)")
    resend_url = "https://api.resend.com/emails"
    if g("SAAS_RESEND_API_URL", "").strip():
        local = g("SAAS_RESEND_API_URL", "").strip().rstrip("/")
        # never a real host: a fake Resend on this machine, and never in prod
        if env == "prod" or not re.match(r"^http://(127\.0\.0\.1|localhost):\d{2,5}$", local):
            raise FlagError("SAAS_RESEND_API_URL may only point at a local fake Resend (http://127.0.0.1:<port>), never in prod")
        resend_url = local + "/emails"

    if email_codes and _budget(ints, True)["email_monthly_guard"] > ints("SAAS_EMAIL_MONTHLY_CAP", 3000, 1, 10000000):
        raise FlagError("SAAS_EMAIL_MONTHLY_GUARD must not be more than SAAS_EMAIL_MONTHLY_CAP")
    return Flags(
        env=env,
        google_signin=google,
        registration=reg,
        email_sender=sender,
        passkeys=passkeys,
        google_calendar=gcal,
        google_client_id=client_id,
        google_issuers=issuers,
        google_jwks_url=jwks,
        webauthn_rp_id=rp_id,
        webauthn_origins=origins,
        app_base_url=base,
        email_from=email_from,
        email_daily_cap=ints("SAAS_EMAIL_DAILY_CAP", 100, 1, 100000),
        email_monthly_cap=ints("SAAS_EMAIL_MONTHLY_CAP", 3000, 1, 10000000),
        email_auth_reserve=ints("SAAS_EMAIL_AUTH_RESERVE", 20, 0, 1000),
        recovery_delay_s=ints("SAAS_RECOVERY_DELAY_S", 24 * 3600, 3600 if env not in ("dev", "test") else 0, 7 * 24 * 3600),
        gcal_redirect_uri=redirect,
        gcal_adapter=gcal_adapter,
        google_meet=meet,
        video_fallback=fallback,
        google_signin_redirect_uri=signin_redirect,
        google_auth_url=auth_url,
        google_token_url=token_url,
        rx_patient_notify=rx_notify,
        email_notifications=email_notifications,
        rx_public_verify=rx_verify,
        resend_webhooks=webhooks,
        admin_deletion=_bool("SAAS_FLAG_ADMIN_DELETION"),
        account_deletion=_bool("SAAS_FLAG_ACCOUNT_DELETION"),
        account_deletion_grace_days=ints("SAAS_ACCOUNT_DELETION_GRACE_DAYS", 30, 7, 90),
        job_scheduler=_bool("SAAS_FLAG_JOB_SCHEDULER"),
        protected_admin_ids=protected_ids(g("SAAS_PROTECTED_ADMIN_IDS", "")),
        rx_email_daily_cap=ints("SAAS_RX_EMAIL_DAILY_CAP", 30, 0, 1000),
        resend_url=resend_url,
        registration_approval=approval,
        verification_accounts=verification,
        verification_writes=v_writes,
        verification_writes_until=v_until,
        real_patient_onboarding=real_patients,
        which_doctor=_bool("SAAS_FLAG_WHICH_DOCTOR"),
        voice_assistant=_bool("SAAS_FLAG_VOICE_ASSISTANT"),
        next_steps=_bool("SAAS_FLAG_NEXT_STEPS"),
        doctor_applications=_bool("SAAS_FLAG_DOCTOR_APPLICATIONS"),
        clinic_applications=_bool("SAAS_FLAG_CLINIC_APPLICATIONS"),
        professional_onboarding=onboarding_on or pilot_on,  # M15: the pilot opens Apply with Google (pilot list only)
        onboarding_allowed_emails=onboarding_emails,
        onboarding_until=onboarding_until,
        patient_signup_test=patient_test,
        invite_pilot=pilot_on,
        pilot_allowed_emails=pilot_emails,
        pilot_until=pilot_until,
        open_pilot=open_on,
        open_pilot_max=ints("SAAS_OPEN_PILOT_MAX_ACCOUNTS", OPEN_PILOT_MAX, 1, 1000),
        open_pilot_daily_max=ints("SAAS_OPEN_PILOT_DAILY_MAX", OPEN_PILOT_DAILY_MAX, 1, 100),
        turnstile=turnstile_on,
        email_code_signin=email_codes,
        medicine_reads=_bool("SAAS_FLAG_MEDICINE_READS"),
        document_analysis=_bool("SAAS_FLAG_DOCUMENT_ANALYSIS"),
        analysis_per_hour=ints("SAAS_ANALYSIS_PER_HOUR", 20, 1, 500),
        medicine_reads_per_hour=ints("SAAS_MEDICINE_READS_PER_HOUR", 20, 1, 500),
        voice_turns_per_hour=ints("SAAS_VOICE_TURNS_PER_HOUR", 240, 10, 5000),
        connected_history=_bool("SAAS_FLAG_CONNECTED_HISTORY"),
        records_library=_bool("SAAS_FLAG_RECORDS_LIBRARY"),
        argon2_rehash=_bool("SAAS_FLAG_ARGON2_REHASH"),
        records_uploads_per_hour=ints("SAAS_RECORDS_UPLOADS_PER_HOUR", 60, 1, 1000),
        messaging=_bool("SAAS_FLAG_MESSAGING"),
        messaging_email=_bool("SAAS_FLAG_MESSAGING_EMAIL"),
        messaging_per_day=ints("SAAS_MESSAGING_PER_DAY", 20, 1, 500),
        messaging_doctor_per_day=ints("SAAS_MESSAGING_DOCTOR_PER_DAY", 200, 1, 2000),
        messaging_threads_per_day=ints("SAAS_MESSAGING_THREADS_PER_DAY", 5, 1, 100),
        messaging_price_cents=ints("SAAS_MESSAGING_PRICE_CENTS", 0, 0, 10_000_000),
        credits=_credits_flag(),
        **_budget(ints, email_codes),
    )
