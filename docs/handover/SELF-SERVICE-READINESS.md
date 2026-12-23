# Self-service sign-up and onboarding: readiness checklist (M12)

Written 2026-12-22 for the M12 UI/UX release (branch `saas-m12-uiux`). Every switch below is OFF on
production and stays off until the owner turns it on in Render after every line of its checklist is true.
Turning a switch on is an owner decision, one switch at a time, with a written note of the date and reason.
Synthetic `@example.test` accounts only in every test environment.

## What each switch opens

| Switch (Render, API service) | Production now | What it opens |
|---|---|---|
| `SAAS_FLAG_PUBLIC_REGISTRATION=public` (+ `SAAS_PUBLIC_REGISTRATION_APPROVAL`) | `off` | Create account on the sign-in page: email + password with a 6-digit email code, or Continue with Google |
| `SAAS_FLAG_REAL_PATIENT_ONBOARDING=on` | `off` | Lets those new accounts be real patient accounts on production (while off, no patient or family account can be created by any path) |
| `SAAS_FLAG_GOOGLE_SIGNIN=on` (+ `SAAS_GOOGLE_CLIENT_ID`, `SAAS_GOOGLE_SIGNIN_REDIRECT_URI`, `SAAS_GOOGLE_CLIENT_SECRET`) | `on` since 2026-12-23 (existing accounts only, registration off; set by hand, see PRODUCTION-CUTOVER.md section 8) | Continue with Google (redirect flow) for sign-in and account creation |
| `SAAS_FLAG_DOCTOR_APPLICATIONS=on` | `off` | Work with Us form for doctors |
| `SAAS_FLAG_CLINIC_APPLICATIONS=on` | `off` | Partner with Us form for clinics |

## How the self-service flows work (all built and tested on synthetic accounts)

* **Patients (family and friends).** Sign in, then Create account. Email + password: the server sends a 6-digit
  code (and a link) to the address; the account exists only after the code is entered. Continue with Google:
  the Google account (its `sub`) becomes a patient account. An address that already has an account gets a
  "you already have an account" email instead of a second account, and the screen answers the same way either
  way (no enumeration). When Continue with Google finds an existing email account, Google is linked only after
  the person signs in with that account's own password (and second step). Roles never come from Google or
  from registration: a new account is a patient with no records.
* **Doctors and clinics.** Work with Us or Partner with Us stores a pending application (rate limited per IP
  and per address, JSON only, no foreign Origin, one open application per address). Nothing opens on its own.
  A platform admin (two-step session, fresh authenticator code) approves or rejects in Members, Applications.
  Approval, in one database transaction, creates the doctor's own practice (independent doctor, plan
  doctor_solo) or the clinic (plan pilot_free) and gives the role applied for (doctor or clinic admin) to that
  exact email address only: at once when an account with that address exists, else as an invitation. The
  applicant gets an email: a single-use link to create their sign-in (password with an email code, or Continue
  with Google), then they accept the invitation. An approved doctor is verified with the council and
  registration number the admin checked. Both roles must set up an authenticator app (QR code or typed key)
  before any clinic or clinical screen opens. Platform roles are never given this way.

## Checklist before turning a switch on

### Email (needed by every flow that sends a code or a link)
- [ ] `SAAS_EMAIL_SENDER=resend`, `RESEND_API_KEY` and `SAAS_EMAIL_FROM` set (Resend Free, $0), sending domain verified.
- [ ] `SAAS_APP_BASE_URL=https://medbridge.rsprsai.com`.
- [ ] Daily and monthly caps (`SAAS_EMAIL_DAILY_CAP`, `SAAS_EMAIL_MONTHLY_CAP`, `SAAS_EMAIL_AUTH_RESERVE`) fit the Resend Free limits.

### Google (Continue with Google)
- [ ] Owner creates a free Google Cloud OAuth client (type Web application, $0, no billing account needed for sign-in):
      authorised redirect URI exactly `https://medbridge.rsprsai.com/patient.html`; scopes openid, email, profile only;
      OAuth consent screen published with the MedBridge name and the Terms and Privacy links.
- [ ] Render: `SAAS_GOOGLE_CLIENT_ID` (public), `SAAS_GOOGLE_CLIENT_SECRET` (secret, owner enters it, never in chat or git),
      `SAAS_GOOGLE_SIGNIN_REDIRECT_URI=https://medbridge.rsprsai.com/patient.html`, then `SAAS_FLAG_GOOGLE_SIGNIN=on`.
- [ ] One check by the owner with their own Google account on production, then sign out.

### Patient self sign-up
- [ ] Clinical, legal, privacy and security approvals for real patients are written down (the standing rule).
- [ ] Terms of Use and Privacy Notice reviewed by a person for real patients; Telugu and Hindi reviewed by a human translator.
- [ ] No personal health information reaches any LLM until the provider's zero data retention and terms are verified.
- [ ] Backups: the new table is covered (rerun `scripts/review-backup-role.sql` as `mb_owner` after the migration, see below) and one encrypted backup made.
- [ ] Then `SAAS_FLAG_PUBLIC_REGISTRATION=public` with `SAAS_PUBLIC_REGISTRATION_APPROVAL` naming the owner's approval, and `SAAS_FLAG_REAL_PATIENT_ONBOARDING=on`.

### Doctor and clinic applications
- [ ] Email set up (above), so approved applicants get their link (without email, the admin screen says what to tell them).
- [ ] Account creation for staff possible: `SAAS_FLAG_PUBLIC_REGISTRATION=invite` (or `public`), so the approval's single-use link works.
- [ ] A platform admin who will check each doctor's council registration (and each clinic) before approving, and knows the decision is final.
- [ ] Then `SAAS_FLAG_DOCTOR_APPLICATIONS=on` and/or `SAAS_FLAG_CLINIC_APPLICATIONS=on`.

## After deploying this release (whatever the switches)
1. Migration `0052_m12_onboarding_applications.sql` runs at API start (as before for every migration).
2. Rerun the backup role script so `mb_backup` reads the new table (otherwise the export guard refuses):
   `psql "$OWNER_URL" -v ON_ERROR_STOP=1 -f scripts/review-backup-role.sql` (same step as PRODUCTION-BACKUPS.md, step 2).
3. Deploy the API first, then the web site (the web site now has `/signin.html` and the new landing page).
