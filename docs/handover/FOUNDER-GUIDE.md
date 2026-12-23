# MedBridge founder guide: plain English for the owner

Written 2026-12-22 and updated 2026-12-23 (production `2559d13`, Continue with Google on) for the owner of MedBridge, who does not need to be an engineer. It explains what MedBridge
is, what runs where, who owns each account, what it costs, what to do every week, and what to do when something
goes wrong. Every technical page it mentions is in this folder ([README.md](README.md) is the index).

> **Please read first.** MedBridge is built and tested only with synthetic (made-up) data. It is not clinically
> validated, it is not a medical device, and nothing it shows is medical advice. MedBridge makes **no claim** of
> HIPAA, DPDP, ABDM or any clinical or legal compliance. Real patient onboarding is **off** on production and
> stays off until clinical, legal, privacy and security approvals are written down.

## 1. What MedBridge is

MedBridge is a website for clinics, doctors and the people they care for. It lives at
https://medbridge.rsprsai.com.

* **The MedBridge platform (SaaS).** Since the cutover on 2026-12-22 (08:45 CST) the address opens the new
  MedBridge: a landing page, one common sign-in, and five workspaces (below). It keeps each clinic's data
  separate from every other clinic's data inside one database. The code running today is commit `2559d13`
  (the M12 release with navigation fixes, live since 2026-12-23 13:04 CST).
* **The original MedBridge v1.1.1.** The earlier single-person explainer for lab reports and medicines still
  works at https://medbridge.rsprsai.com/records/. Its records live only in each person's own browser, never on
  a server, and the new platform never deletes them. It has its own small assistant API on Render.

## 2. The five workspaces

| Workspace | Who uses it | What they do there |
|---|---|---|
| Patient | A person, and the family members they manage | Their own records, reports, medicines, visits, Ask MedBridge, consents, "Your data" controls |
| Family | A caregiver the patient invited | Only what the patient chose to share with them |
| Doctor | A verified doctor | Today's list, schedule, visits with the AI Medical Scribe (a draft the doctor must check), notes, prescriptions |
| Clinic admin | Clinic admin, front desk, doctor's assistant, billing admin, clinic auditor | Clinic home, doctors, schedules and open times, appointments, members, settings |
| Platform admin | The MedBridge team (today: the owner) | Organisations, doctor checks, applications, emergency access, platform settings, activity log |

One account can hold several roles (a doctor who is also a patient). The role chip at the top switches between
the workspaces that account is allowed to see. Detailed guides: [PATIENT-FAMILY-WORKSPACE.md](PATIENT-FAMILY-WORKSPACE.md),
[DOCTOR-WORKSPACE.md](DOCTOR-WORKSPACE.md), [CLINIC-ADMIN-WORKSPACE.md](CLINIC-ADMIN-WORKSPACE.md),
[PLATFORM-ADMIN-WORKSPACE.md](PLATFORM-ADMIN-WORKSPACE.md), [ADMIN-WORKSPACE.md](ADMIN-WORKSPACE.md).

## 3. How sign-in, roles and approval work

* **Sign-in.** MedBridge runs its own sign-in: email and password, then a 6-digit code from an authenticator app
  (for example Google Authenticator or Microsoft Authenticator). Every staff role (doctor, clinic roles, platform
  admin) must use the authenticator app, and sensitive actions ask for a fresh code. The sign-in is kept in a
  secure browser cookie and ends after 30 minutes without activity.
* **Roles are given, never taken.** Nobody can make themselves a doctor or an admin. Roles come from the
  database: a platform admin invites a person, or approves an application, and the role goes to that exact email
  address only.
* **Doctors and clinics apply, a person approves.** The landing page can show "Work with Us" (doctors) and
  "Partner with Us" (clinics). An application is only a request: it gives nobody an account. A platform admin
  checks the doctor's council registration (or the clinic), then approves or rejects with a fresh authenticator
  code. Approval creates the practice or clinic and sends the applicant a single-use link to set up their
  sign-in. Both forms are **off** on production today.
* **Continue with Google is on (since 2026-12-23), for existing accounts only.** An account that already exists
  can link Google once, after a normal password sign-in, and then sign in with Google. Staff still enter the
  authenticator code after Google, and Google never gives anyone a role. While the Google app is in "Testing",
  only the test users listed in Google Cloud (today only the owner) can use it.
* **Patients sign themselves up later.** Patient self sign-up (email with a code, or Continue with Google) is
  built and tested on made-up accounts, and **off** on production. Real patient onboarding is also off.
* **Who is the platform admin today.** The first platform admin account was set up on 2026-12-22 with an
  authenticator app. Keep its password and authenticator safe; there is no "forgot password" for it while email
  is off. [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md) section 2 lists where every secret lives.

## 4. What runs where

```
 People's browsers
        |
        v
 medbridge.rsprsai.com   (Namecheap DNS: CNAME to the Render web site)
        |
        v
 Render workspace "MedBridge Production" (Hobby, no card)
   medbridge-web         static site: landing page, sign-in,
     |                   five workspaces, v1.1.1 at /records/
     | /api/* forwarded on the same site
     v
   medbridge-saas-api    MedBridge API (Python, FastAPI)
        |
        v
 Neon project medbridge-prod-pg16 (Free, PostgreSQL 16, Singapore)
   database "medbridge"

 v1.1.1 at /records/ --> its own assistant API "medbridge-api" on Render
                         (medbridge-api-f8n7.onrender.com)
 GitHub Pages still serves v1.1.1 from branch main (full rollback target)
```

| Piece | Where | What it is |
|---|---|---|
| Source code | GitHub repository `Ramakrishnachepuri/medbridge-ai` (public) | All code, tests, documents and the Render Blueprints |
| Production code | Branch `saas-production` = `2559d13` | What Render deploys for the platform; previous production `daed64f` is the code rollback |
| v1.1.1 code | Branch `main` = tag `v1.1.1` = `8dfa2d1` | The original app and its assistant API; tag `v1.1.0` (`a8278cf`) is the older rollback |
| Other tags | `v1.0.0`, `v1.0.1`, `v1.1.0`, `v1.1.1` | Earlier releases of the original app |
| Web site | Render static site `medbridge-web` (`medbridge-web-aqjr.onrender.com`) | Pages and scripts; uses no server time |
| API | Render free web service `medbridge-saas-api` | Sign-in, workspaces, rules; sleeps after 15 minutes without visitors |
| Database | Neon `medbridge-prod-pg16`, database `medbridge`, compute fixed at 0.25 CU | Every account, clinic and record of the platform |
| Domain | Namecheap DNS for `rsprsai.com`, record `medbridge` | Points the address at Render; one line to change for a full rollback |
| v1.1.1 assistant | Render service `medbridge-api` | Answers v1.1.1 questions from MedlinePlus with Gemini or Groq; outside the MedBridge Production workspace |

## 5. Accounts, owners and costs

Every account is the **owner's own**, on a free plan with **no card on file**. Nobody else (including Hark)
holds a login to any of them. Project rule: $0 extra spend; if a service asks for a card, stop and decide.

| Account | Owner | Plan and cost | Limits that matter |
|---|---|---|---|
| GitHub | `Ramakrishnachepuri` | Free, public repository: $0 | Actions minutes for public repositories are free; Pages 1 GB site, 100 GB a month soft bandwidth |
| Render, workspace "MedBridge Production" | the owner's Render login | Hobby workspace, free web service and free static site: $0 | API sleeps after 15 minutes, about 1 minute to wake; 750 instance hours a month; **5 GB outbound bandwidth a month** and **500 build minutes a month** for the whole workspace; with no card, using up bandwidth suspends the services until the next month |
| Render (v1.1.1 assistant `medbridge-api`) | the owner's Render login | Free web service: $0 | Same free web service limits |
| Neon, project `medbridge-prod-pg16` | the owner's Neon login | Free: $0 | **100 compute hours a month**, **1 GB storage**, **5 GB transfer a month**, sleeps after 5 minutes, only 6 hours of undo history and 1 manual snapshot; out of hours or transfer means the database is paused until next month |
| Namecheap | the owner's Namecheap login | DNS is free with the domain | The domain `rsprsai.com` itself renews every year at Namecheap's own price (outside the MedBridge services); keep auto-renew on |
| Resend (email) | not in use yet | Free when set up: $0 | 100 emails a day, 3,000 a month |
| Google Cloud, project `medbridge-ai` (Continue with Google) | the owner's Google account; client ID and secret only in the Bitwarden entry "MB prod Google OAuth client" | No billing account: $0 | Testing status: only listed test users (today the owner); scopes `openid email profile` only |
| Gemini and Groq (v1.1.1 only) | the owner's logins | Free keys: $0 | Daily and per-minute request budgets ([DEPLOYMENT.md](DEPLOYMENT.md)) |

The verified table with every source link is [PRODUCTION-LIMITS.md](PRODUCTION-LIMITS.md). No uptime is
promised by any free plan.

## 6. The weekly owner routine (about 30 minutes)

Do it once a week, on the same day, and also **before every deploy or migration**.

1. **Backup.** Take one encrypted backup with `scripts/prod/backup.sh`, verify it with
   `scripts/prod/verify-backup.sh`, and keep one copy **off this computer** (for example an encrypted USB drive).
   Step by step: [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md) sections 3 and 4. The backup passphrase lives
   only in your password manager; without it no backup can be restored.
2. **Checks.** Run `scripts/prod/post-production-checks.sh` from your own checkout (it only reads). Every line
   should pass. Then open https://medbridge.rsprsai.com, sign in as the platform admin, look at the dashboard,
   and sign out.
3. **Usage.**
   * Render > Billing > Monthly Included Usage: if bandwidth passes 60% before the 20th of the month, decide
     what to do (for example the v1.1.1 rollback for the rest of the month).
   * Neon > Usage: compute hours, storage and transfer. At 70% storage, decide on archiving old audit rows.
   * GitHub > Actions: the latest CI runs are green.
4. **Once a month:** a restore drill into a scratch database ([PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md)
   section 6), and a look at [MAINTENANCE.md](MAINTENANCE.md) Part 2 (dependency updates, keys).

Do **not** add an uptime pinger or a cron job that keeps the API awake: Render's rules forbid it and it would use
up Neon's monthly compute hours.

## 7. If the site is down

| What you see | What it usually is | What to do |
|---|---|---|
| A waiting page or a slow first load | The free API was asleep | Wait one minute and reload |
| Pages load but sign-in or data says "not available" | API restarting, or the database paused | Render > `medbridge-saas-api` > Events and Logs. Neon > the project: is it suspended for the month? Open `/api/v2/health` on the site: 200 is healthy, 503 means the database cannot be read |
| Nothing loads at all | Render static site down, DNS, or the certificate | Render > `medbridge-web` > Events. Namecheap > Advanced DNS: `medbridge` still points at `medbridge-web-aqjr.onrender.com.` |
| Render says the workspace is suspended | Monthly bandwidth or hours used up | Use the full rollback below until the 1st of the next month |

The full incident table is [MAINTENANCE.md](MAINTENANCE.md) section 16. Write down the time (with CST) and what
you saw; a developer needs it.

## 8. How to roll back

Pick the smallest step that fixes the problem. Rollback never touches the Neon database, and v1.1.1 device
records are never changed.

1. **Undo the last deploy (2 minutes).** Render > the service > Events > the previous good deploy > Rollback.
   Render free keeps only the two most recent previous deploys. Roll back the web site and the API together if
   both were deployed.
2. **Go back to the previous production code.** Hark (with your approval) moves branch `saas-production` back to
   `daed64f`; you deploy the API, then the web site (clear the build cache). There is no database change between
   the two. Going back further, to `ca2f48f`, crosses migration `0052`: that is untested and a developer must
   confirm it first. Steps: [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) section 8.4.
3. **Back to v1.1.1 on the same Render site (about 10 minutes).** [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md)
   section 6.1.
4. **Back to v1.1.1 on GitHub Pages (about 40 minutes).** Namecheap: `medbridge` CNAME back to
   `ramakrishnachepuri.github.io.` (TTL 1 minute), then check GitHub Pages. [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md)
   section 6.2. Use this when Render itself is the problem.

## 9. Turning on self-service registration safely

Every self-service switch is **off** on production and should be turned on one at a time, only after every line
of its checklist is true and you have written down the date and the reason. The checklist is
[SELF-SERVICE-READINESS.md](SELF-SERVICE-READINESS.md). In short:

1. Email first (Resend Free, verified sending domain), because sign-up codes and approval links are emailed.
2. Doctor and clinic applications next (`SAAS_FLAG_DOCTOR_APPLICATIONS`, `SAAS_FLAG_CLINIC_APPLICATIONS`), with
   staff account creation possible (`SAAS_FLAG_PUBLIC_REGISTRATION=invite`) so the approval link works, and a
   platform admin who will check each doctor's council registration before approving.
3. Continue with Google: **done 2026-12-23** for existing accounts (free Google Cloud OAuth client, redirect exactly `https://medbridge.rsprsai.com/patient.html`).
4. Patient self sign-up **last**, and only after legal review of the Terms and Privacy Notice, human review of the
   Telugu and Hindi text, and a verified zero data retention promise from any AI provider that would see personal
   health information.

Each switch is a Render environment setting on `medbridge-saas-api`, followed by a manual deploy. To switch one
off again, set it back to `off` and deploy.

> **Never run a Blueprint sync while Google sign-in is on.** The Blueprint would turn the Google flag off while
> the Google return address stays set, and the API would refuse to start. If it happens: in Render Environment
> set `SAAS_FLAG_GOOGLE_SIGNIN=on` again (or delete `SAAS_GOOGLE_SIGNIN_REDIRECT_URI`), Save, deploy the API, and
> check `/api/v2/health`. Details: [PRODUCTION-CUTOVER.md](PRODUCTION-CUTOVER.md) section 8.3.

## 10. Where to go next

* Technical owner or new developer: [README.md](README.md), then [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md),
  [ARCHITECTURE.md](ARCHITECTURE.md), [SETUP-VSCODE.md](SETUP-VSCODE.md).
* Database: [DATABASE.md](DATABASE.md). API: [API.md](API.md). Future plans: [ROADMAP.md](ROADMAP.md).

## 11. Glossary

| Word | Meaning |
|---|---|
| SaaS | Software as a service: one website that many clinics use, each seeing only its own data |
| Workspace | The part of MedBridge one role uses (patient, family, doctor, clinic admin, platform admin) |
| Tenant or organisation | One clinic or one doctor's own practice inside MedBridge |
| Platform admin | The MedBridge team role that approves doctors and clinics and runs platform settings |
| Authenticator app | A phone app that shows a new 6-digit code every 30 seconds; the second step of sign-in |
| Step-up | Asking for a fresh authenticator code before a sensitive action |
| Flag or switch | A Render environment setting that turns a feature on or off without changing code |
| Render | The company that hosts the MedBridge web site and API |
| Neon | The company that hosts the MedBridge PostgreSQL database |
| Namecheap | The domain company where the `medbridge.rsprsai.com` address is pointed |
| Blueprint | The file in the repository (`render.production.yaml`) that tells Render how to run MedBridge |
| Deploy | Making Render run a new version of the code (always manual for MedBridge) |
| Migration | A numbered database change file in `db/migrations`, applied once, in order, when the API starts |
| RLS (row level security) | A database rule that hides every row a person is not allowed to see, even if the code has a mistake |
| Backup | An encrypted copy of the database the owner keeps; restored only with its passphrase |
| Rollback | Going back to an earlier working version |
| Cold start | The one-minute wake-up of a free API that was asleep |
| CNAME | A DNS record that points one address at another |
| Synthetic data | Made-up people and values used for testing; never real patients |
| ZDR (zero data retention) | A provider's written promise not to keep what it is sent; needed before any personal health information goes to an AI |
| UAT | User acceptance testing: real people trying the product on real devices |
| CI | Continuous integration: the automatic tests GitHub runs on every change |
