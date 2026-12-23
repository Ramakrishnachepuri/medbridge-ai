# Handover checklist: accounts, ownership, secrets and the first week

> MedBridge is an educational portfolio project by RSPRS AI, built and tested with synthetic data only. It makes no claim of HIPAA, DPDP, ABDM or clinical compliance. Real patient onboarding is off until clinical, legal, privacy and security approvals exist.

## 0. Current production state (2026-12-23)

Production is **live**: the cutover ran on 2026-12-22. Branch `saas-production` = `2559d13`; Render
`medbridge-saas-api` and `medbridge-web` both Live on it since 2026-12-23 13:04 CST; previous production `daed64f`
is the code rollback (no migration between them); migration head `0052`; `main` = `v1.1.1` = `8dfa2d1`
untouched. Continue with Google is **on** for existing accounts (Google Cloud project `medbridge-ai`, Testing,
the owner as only test user); every other self-service switch is off. **Never run a Blueprint sync while Google
is on.** Full state, recovery and rollback: [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) section 8. Some rows
below were written before the cutover; where they say "planned", section 8 is the current truth.

Use this page when ownership or day-to-day care of MedBridge moves to a new person, and once a year to check nothing drifted. Tick each line. Where a value is a secret, this page says **where it lives**, never the value.

## 1. Accounts and ownership

Every account is the **owner's own** account, on the free plan, with no card on file. Nobody else (including Hark) holds a login to any of them. If a service ever asks for a card or an upgrade, stop and decide with the owner: the project rule is $0.

| Service | What MedBridge uses it for | Owner | What to check at handover |
|---|---|---|---|
| **GitHub** | Repository `Ramakrishnachepuri/medbridge-ai` (public), GitHub Actions CI, GitHub Pages for v1.1.1 (`pages.yml`) | GitHub account `Ramakrishnachepuri` | [ ] two-factor on; [ ] who has write access (Settings > Collaborators); [ ] branch protection on `main`; [ ] tags `v1.1.1` (`8dfa2d1`) and `v1.1.0` (`a8278cf`) exist; [ ] Pages custom domain `medbridge.rsprsai.com` still configured; [ ] no database URL or key in Actions secrets for the review workflows (they are not used) |
| **Render** | v1.1.1 hosted API `medbridge-api` (`render.yaml`); review workspace with `medbridge-review-api`, `medbridge-review-web`, `medbridge-review-db` (`render.review.yaml`); production workspace "MedBridge Production" with `medbridge-saas-api` and `medbridge-web` (`render.production.yaml`, live since 2026-12-22, `2559d13` since 2026-12-23; settings changed by hand, no Blueprint sync while Google is on) | the owner's Render login | [ ] two-factor on; [ ] each workspace is on the free (Hobby) plan with no card; [ ] auto-deploy is off on review and production services (`autoDeployTrigger: off`); [ ] GitHub access limited to this one repository |
| **Neon** | Production database (live): project `medbridge-prod-pg16`, database `medbridge`, Singapore, Postgres 16, owner `mb_owner` (no BYPASSRLS), backup login `mb_backup` | the owner's Neon login | [ ] Free plan, no card; [ ] compute fixed at 0.25 CU; [ ] `scripts/prod/neon-owner.sql` was run; [ ] project not shared with anyone |
| **Resend** | Account and prescription email (planned, off): one verified sending domain, API key, one webhook endpoint per environment | the owner's Resend login | [ ] Free plan; [ ] sending domain verified (SPF and DKIM records at Namecheap); [ ] the API key has sending access to that domain only; [ ] webhook endpoints point at `/api/v2/webhooks/resend` on the right host |
| **Google Cloud** | Continue with Google (production: **on** since 2026-12-23, project `medbridge-ai`, consent screen External and Testing, owner as only test user, Web client "MedBridge production"; ID and secret only in the owner's Bitwarden entry "MB prod Google OAuth client"); Google Calendar and Meet off; review uses its own project | the owner's Google account | [ ] no billing account attached; [ ] OAuth consent screen app name "MedBridge"; [ ] scopes only `openid`, `email`, `profile`, and for doctors `calendar.freebusy` and `calendar.app.created`; [ ] redirect URIs exactly `/patient.html` (Continue with Google) and `/gcal/callback/` (Calendar) of each web host: review `https://medbridge-review-web.onrender.com/patient.html` and `https://medbridge-review-web.onrender.com/gcal/callback/`, production `https://medbridge.rsprsai.com/patient.html` and `https://medbridge.rsprsai.com/gcal/callback/` (never the site root: on production it is the MedBridge landing page); [ ] test users are synthetic accounts only |
| **Namecheap** | DNS for `rsprsai.com`: the `medbridge` record (since the 2026-12-22 cutover a CNAME to `medbridge-web-aqjr.onrender.com.`, the production web address of PRODUCTION-CUTOVER.md R8; rollback value `ramakrishnachepuri.github.io.`; `medbridge-web.onrender.com` is not ours), Resend's sending records, Google's domain verification TXT | the owner's Namecheap login | [ ] two-factor on; [ ] domain auto-renew on and the renewal date noted; [ ] the Netlify records are untouched; [ ] the `medbridge` record's current target and TTL noted |
| v1.1.1 providers | Gemini and Groq keys and Upstash Redis for the live v1.1.1 hosted API ([DEPLOYMENT.md](DEPLOYMENT.md) sections 4 and 6) | the owner's logins | [ ] keys only in Render (`medbridge-api` Environment); [ ] free plans |

## 2. Where secrets live

Rule: **owner offline, never in the repository.** The repository holds only placeholders (`.env.example`, `.env.saas.example`) and the Blueprints mark every secret `sync: false` or `generateValue: true`. A test scans for key-shaped strings.

| Secret | Lives in | Owner keeps an offline copy? |
|---|---|---|
| `SAAS_JWT_SECRET`, `SAAS_TOTP_KEY`, `SAAS_FIELD_KEY` (review and, later, production; different per environment) | Render Environment of the API (generated by Render once) | **Yes, the day they are created.** Losing `SAAS_FIELD_KEY` makes the encrypted columns unreadable for good; there is no rotation tool yet |
| `SAAS_RX_VERIFY_KEY` (optional) | Render Environment | Yes, if set (it signs printed prescription codes) |
| Database URLs (review owner and backup login; Neon `mb_owner` and `mb_backup`) | Render Environment (review: from the Render database) and the owner's password manager | Yes |
| Backup dump passphrases (review, production; 24+ characters for production) | the owner's password manager only | Yes; without it no backup can be restored |
| `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` (one per environment) | Render Environment | Yes, or create new ones at Resend |
| `SAAS_GOOGLE_CLIENT_ID`, `SAAS_GOOGLE_CLIENT_SECRET` (one pair per Google Cloud project) | Render Environment; production pair also in the owner's Bitwarden entry "MB prod Google OAuth client" (the first production secret was disabled after exposure and rotated) | Yes, or create a new one in Google Cloud |
| `REVIEW_BOOTSTRAP_TOKEN`, `REVIEW_ENROL_FARAH` | Render Environment, **only while enrolling**, then deleted | No need after enrolment |
| Review account passwords and authenticator secrets (synthetic `@example.test`) | the owner's password manager and authenticator app | Yes |
| v1.1.1 `GEMINI_API_KEY`, `GROQ_API_KEY`, Upstash token, `IP_HASH_SECRET` | Render Environment of `medbridge-api` | As the owner prefers ([DEPLOYMENT.md](DEPLOYMENT.md) section 4) |

Never paste any of these into a chat (including with Hark), an issue, a commit, a screenshot or a support ticket. Load them into a shell with `read -rs` so they never reach the shell history.

## 3. Switches the owner controls (all off on production except Google sign-in, on since 2026-12-23)

Each one is turned on per environment, only after the owner's approval, by setting it in Render and redeploying. Details and dependencies: [SAAS-ENV.md](SAAS-ENV.md).

- [ ] Public registration (`SAAS_FLAG_PUBLIC_REGISTRATION`: off, invite, public) and email (`SAAS_EMAIL_SENDER=resend` with `RESEND_API_KEY`, `SAAS_EMAIL_FROM`, `SAAS_APP_BASE_URL`)
- [x] Google sign-in, **on in production since 2026-12-23** (existing accounts only; never run a Blueprint sync while it is on) (`SAAS_FLAG_GOOGLE_SIGNIN` with `SAAS_GOOGLE_CLIENT_ID`, `SAAS_GOOGLE_CLIENT_SECRET`, `SAAS_GOOGLE_SIGNIN_REDIRECT_URI` = `https://medbridge-review-web.onrender.com/patient.html` on review, `https://medbridge.rsprsai.com/patient.html` on production; production refuses to start with the site root)
- [ ] Passkeys (`SAAS_FLAG_PASSKEYS` with `SAAS_WEBAUTHN_RP_ID`, `SAAS_WEBAUTHN_ORIGINS`; set the RP ID once, at cutover, for production)
- [ ] Google Calendar and Meet (`SAAS_FLAG_GOOGLE_CALENDAR`, `SAAS_FLAG_GOOGLE_MEET`), or the $0 fallback `SAAS_VIDEO_FALLBACK=doctor_link`
- [ ] Prescription notice, email, public check and delivery webhooks (`SAAS_FLAG_RX_PATIENT_NOTIFY`, `SAAS_FLAG_EMAIL_NOTIFICATIONS`, `SAAS_FLAG_RX_PUBLIC_VERIFY`, `SAAS_FLAG_RESEND_WEBHOOKS` with `RESEND_WEBHOOK_SECRET`)
- [ ] Production decision D5, the read-only Verification Clinic (`PROD_VERIFICATION_ACCOUNTS`)
- [ ] Real patient onboarding (`SAAS_FLAG_REAL_PATIENT_ONBOARDING`, off in `render.production.yaml`): **stays off** until clinical, legal, privacy and security approvals; the legal texts in `docs/legal/` are drafts not reviewed by a lawyer, and Telugu and Hindi texts need a human review first. While off, no patient or family account can be created on production by any path; staff invitations still work

Production sign-in (not a switch): existing accounts can always sign in on production with their password and then the authenticator, even with registration off. The first platform admin (the owner) is made once from the owner's terminal with `python -m medbridge.saas.bootstrap create-owner` ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) step R6b, opened at C6a); `new-setup-link` replaces a link that expired unused. Later admins, clinic admins and doctors come from invitations. A clinic admin's staff reset needs an email sender (Resend) and mails a link to the staff member's own workspace page.

Resend setup in one sitting (from the RX track, all free): create the account; add the sending domain and its DNS records at Namecheap and wait for "Verified"; create a sending key for that domain; put `RESEND_API_KEY`, `SAAS_EMAIL_SENDER=resend`, `SAAS_EMAIL_FROM` and `SAAS_APP_BASE_URL` in Render; add one webhook endpoint per environment (events `email.sent`, `email.delivered`, `email.delivery_delayed`, `email.bounced`, `email.complained`) and paste its signing secret as `RESEND_WEBHOOK_SECRET`; then turn the flags on only after approval.

## 4. First-week checks for the new owner or maintainer

Day 1

- [ ] Clone the repository and follow [SETUP-VSCODE.md](SETUP-VSCODE.md) until the SaaS API runs locally and `pytest tests_saas` passes (superuser and non-superuser).
- [ ] Read [README.md](README.md), [ARCHITECTURE.md](ARCHITECTURE.md) section 13 and the workspace guide for the part you will change.
- [ ] Sign in to every account in section 1 and tick its checks.
- [ ] Production (after cutover): `python -m medbridge.saas.bootstrap status` shows exactly one platform admin, and that admin has an authenticator app (PRODUCTION-CUTOVER.md R6b and C6a).

Days 2 and 3

- [ ] Confirm what is deployed: v1.1.1 `GET https://medbridge.rsprsai.com/` and the v1 API `/api/v1/health` (`commit` field); review `GET /api/v2/health` on the review API host. Write down the commits.
- [ ] Find the offline copies of the review keys and passphrases in the owner's password manager (section 2). If any is missing, note it now, not during an incident.
- [ ] Note the review database creation date; the current one must be renewed by **2027-01-07** ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) section 4).

Days 4 and 5

- [ ] Take one review export and verify it ([BACKUP-AND-RESTORE.md](BACKUP-AND-RESTORE.md)).
- [ ] Run the review e2e suite locally once ([SETUP-VSCODE.md](SETUP-VSCODE.md) section 9.3).
- [ ] Check usage: Render bandwidth and pipeline minutes, Resend sends (if on), Neon (if created).
- [ ] Read the incident playbook ([MAINTENANCE.md](MAINTENANCE.md) section 16) and the rollback paths ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) section 6, [REVIEW-DEPLOY.md](REVIEW-DEPLOY.md) section 9).

End of week

- [ ] Put the routine calendar in your own calendar ([MAINTENANCE.md](MAINTENANCE.md) section 10): weekly backups and usage, the 30-day review renewal, monthly restore drill (production), monthly dependency check.
- [ ] Open items before production: decisions D1 to D5 and gate G8 ([PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) section 0), and the open-items list the owner keeps.

## 5. Dates to know

| Date | What |
|---|---|
| 2027-01-07 | Review database must be renewed by this date (30-day free tier) |
| 2027-01-08 (earliest, only after the owner's explicit approval) | Proposed production cutover of https://medbridge.rsprsai.com to the SaaS; runbook in [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) |
| Every 7 days while Google Calendar is used on the review project | Doctors reconnect Calendar (Google's Testing status) |

## 6. Contacts (fill in)

| Role | Name | How to reach | Notes |
|---|---|---|---|
| Project owner (RSPRS AI) | `<name>` | `<email>` | Approves deploys, production and every switch |
| Developer or maintainer | `<name>` | `<email>` | |
| Backup contact with access to the password manager (emergency only) | `<name>` | `<email or phone>` | |
| Clinical reviewer (before real patients) | `<name>` | `<email>` | Not appointed yet |
| Legal and privacy counsel (before real patients or public launch) | `<name>` | `<email>` | Reviews `docs/legal/*-DRAFT.md` |
| Telugu and Hindi language reviewer | `<name>` | `<email>` | Reviews AI-written texts |
| Render support | | from the Render dashboard (Help) | Free plan |
| Neon support | | from the Neon Console (Help) | Free plan |
| Resend support | | from the Resend dashboard | Free plan |
| Google Cloud OAuth verification | | https://support.google.com/cloud/answer/13464323 | Separate projects for testing and production |
| Namecheap support | | from the Namecheap account (Help Center) | |
