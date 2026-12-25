# MedBridge review environment on Render: step-by-step guide

For: the project owner. Updated 13 December 2026 (milestone M3, branch `saas-review`; deployment safeguards added).
Cost: **$0**. Data: **synthetic only**. Hark has no Render access, so you click the buttons; this guide
tells you exactly which ones. Related pages: [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md) (export, restore,
monthly renewal), [REVIEW-MAINTENANCE.md](REVIEW-MAINTENANCE.md), [PROVIDER-SWITCH.md](PROVIDER-SWITCH.md),
[SCALING.md](SCALING.md), [SAAS-ENV.md](SAAS-ENV.md) (every variable).

> Secrets rule: every password, token, database URL and passphrase goes into **your password
> manager only**. Never paste one into Hark, a chat, an email or a screenshot; Hark never needs them
> and never asks for them. You type them into Render, your terminal or the sign-in page yourself.

> Stop rule: if Render asks for a card or any payment detail at any step, **stop there** and tell
> Hark. Do not add a card "just to continue". Without a card, every free limit simply pauses the
> service; with a card, the same limit can bill you.

## 0. Before you start (10 minutes)

1. The review code is on branch **`saas-review`** of `medbridge-ai` (CI green). Nothing is merged to `main`.
2. Have an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Aegis,
   2FAS or similar) and a password manager.
3. Make a long random token for the one-time enrolment page and keep it in your password manager.
   Any 40+ character random string works (a password manager's generator is fine).

## 1. Create a separate Hobby workspace (5 minutes)

1. Sign in at https://dashboard.render.com.
2. Open the workspace switcher (top left) and choose **New workspace**. Name it `MedBridge Review`.
   Plan: **Hobby** (free).
3. If the form asks for a card: **stop**.
4. In the new workspace, open **Billing** and confirm there is **no payment method**. Leave it that way.

## 2. Connect GitHub, limited to one repository (3 minutes)

1. In the new workspace: **New > Blueprint**. Render asks to connect GitHub.
2. On GitHub's screen choose **Only select repositories** and pick **medbridge-ai** only.

## 3. Create the Blueprint from the review branch (5 minutes, plus about 10 minutes of building)

1. **New > Blueprint**, repository **medbridge-ai**, branch **`saas-review`**.
2. **Blueprint Path**: **`render.review.yaml`**. Do **not** use `render.yaml`; that file is production's.
3. Render lists three resources, all marked Free:
   `medbridge-review-db` (PostgreSQL 16), `medbridge-review-api` (web service),
   `medbridge-review-web` (static site). If any of them shows a paid plan or a price, stop.
4. Render asks for the values marked `sync: false`. Enter exactly:

   | Key | Service | What to enter |
   |---|---|---|
   | `SAAS_ALLOWED_ORIGINS` | medbridge-review-api | `https://medbridge-review-web.onrender.com` (no trailing slash; fix in section 4 if Render adds a suffix) |
   | `REVIEW_BOOTSTRAP_TOKEN` | medbridge-review-api | your 40+ character token from step 0 |

   Render generates `SAAS_JWT_SECRET`, `SAAS_TOTP_KEY` and `SAAS_FIELD_KEY` itself (each a random
   256-bit value). You never need to see them, but **never delete or regenerate `SAAS_FIELD_KEY` or
   `SAAS_TOTP_KEY`**: the encrypted fields and authenticator secrets in the database depend on them.
   Everything else (`SAAS_ENV=review`, `AUTH_PROVIDER=local`, `SAAS_COOKIE_SAMESITE=strict`, `VITE_API_BASE=/` (one site through the web's `/api/*` rewrite, docs/security/safari-same-site.md),
   `SAAS_ROBOTS=noindex`, `SAAS_TRANSCRIBER=mock`, `SAAS_NOTE_PROVIDER=mock`, `SAAS_NOTE_FALLBACK=none`,
   `SAAS_ASSISTANT_RETRIEVER=faiss`, `PYTHON_VERSION`, `NODE_VERSION`, `VITE_REVIEW_ENV=1`) is set by the
   file and needs no input. `SAAS_DATABASE_URL` is linked to the database automatically.
5. Click **Apply**. The first build takes several minutes. Each API start runs the migrations, the
   synthetic seed and the review bootstrap (free services have no pre-deploy step), all idempotent.

**Database access (closed by default).** The Blueprint sets `ipAllowList: []` on the database, so
its external access is **closed**: nobody on the internet can connect, whatever the password. The API
is not affected (it uses Render's private network, and adds `sslmode=require` so that hop is
encrypted too). After Apply, check: Render > `medbridge-review-db` > Info > **Networking** shows no
allowed address (no `0.0.0.0/0`). If it shows one, delete it.
Only for a manual backup or restore you add **your own current address** as `/32` for a few minutes
and remove it right after ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md), sections 2 to 4). A Blueprint
sync puts the list back to empty, which is intended.
If the API log ever shows `server does not support SSL` (Render documents TLS on internal
connections, so this is not expected), the API refuses to start on purpose; tell Hark rather than
removing `SAAS_DB_SSLMODE`.

## 4. Fix the two URLs if Render changed them (5 minutes)

Render web addresses are unique worldwide, so a name may get a suffix (production's API did).

1. Open each service and copy its real `onrender.com` URL.
2. If different from what you typed: API > Environment: set `SAAS_ALLOWED_ORIGINS` to the real web
   URL. If the API URL differs, the `/api/*` rewrite destination in `render.review.yaml` must be
   changed to it (tell Hark; `VITE_API_BASE` stays `/`).
3. API > **Manual Deploy > Restart service**; Web > **Manual Deploy > Deploy latest commit**.

## 5. First check (2 minutes)

1. Open `https://<api>/api/v2/health`. The first visit can take about a minute (free services sleep
   after 15 minutes). You should see `{"status":"ok","env":"review","database":"ok"}`.
2. Open `https://<web>/` (the site root). You should see the burgundy **REVIEW** banner and the
   common sign-in box asking for **email, password and a 6-digit authenticator code**.

**Sign-in URL (give reviewers only this one):** `https://medbridge-review-web.onrender.com/`

- One page for every role. After sign-in it reads your roles from the server (`/api/v2/me`) and
  opens the right page: Patient `patient.html`, Family `family.html`, Doctor `doctor.html`, Clinic
  admin `admin.html#clinic`, Platform admin `admin.html#platform`. An account with more than one role
  (for example the synthetic Meena: family + patient, Dr Kiran: doctor + clinic admin) gets a short
  chooser that lists only its own roles.
- The destinations are a fixed list in the code (`frontend/src/saas/signinRoutes.ts`); nothing in the
  link (`?next=`, `#...`) can change where you land. The server still checks every request.
- The address bar changes to the workspace page and the workspace opens in the same tab. Since M9
  DEC-7 a reload or typing the address again keeps you signed in (the API's httpOnly refresh cookie;
  no token is ever stored in the browser), and opening the site root while signed in takes you to
  your workspace. You are signed out by Sign out, after 30 minutes without activity, or 12 hours
  after signing in. Each workspace page still has its own sign-in box when you are signed out
  (`/patient.html`, `/family.html`, `/doctor.html`, `/admin.html`).
- `/clinic-admin.html` and `/platform-admin.html` forward to `admin.html#clinic` and
  `admin.html#platform` (static pages, no script).
- Telugu and Hindi on the sign-in page were written with AI help and are not reviewed yet; the page
  says so when either is selected. English is the reference.
- Sign-in normally takes 1 to 3 seconds and is not a cold start (that takes about a minute after 15
  idle minutes). Most of it is round trips to the Singapore servers (each new API call from a browser
  on another site first sends a CORS preflight), plus about 0.2 s of deliberate password hashing on
  the free CPU.

## 6. Enrol the five review accounts, once (10 minutes)

1. In a **private window**, open `https://<api>/review/enrol` (the **API** address).
2. Paste your bootstrap token, leave "Re-issue" empty, press **Show passwords and authenticator codes**.
3. For each of the five accounts (Patient `asha.patient@example.test`, Family `meena.family@example.test`,
   Doctor `kiran.doctor@example.test`, Clinic admin `clinic.admin@example.test`, Platform admin
   `platform.admin1@example.test`): save the **password** in your password manager and scan the
   **QR code** with your authenticator app. Name each entry clearly, for example `MB review Doctor`.
4. This page shows the secrets **only this once**. Close it when done. Do not screenshot it into a
   shared folder.
5. In Render, API > Environment, **delete `REVIEW_BOOTSTRAP_TOKEN`** and save. The enrolment page
   now answers "Not found". (Lost a phone or a password later? Add the token back, enter that one
   email under "Re-issue", then delete the token again. Re-issue rotates both factors.)
   Decision of 14 December 2026: the bootstrap token stays deleted. The sixth account has its own,
   much narrower page (section 6a), and that page can never issue or rotate any of these five.

## 6a. The sixth account: Dr Farah, doctor only (15 minutes, once)

Dr Farah (`farah.doctor@example.test`, synthetic) is a plain clinic doctor: **Doctor** role only, in
Synthetic City Clinic (and, as seeded, Synthetic Group Clinic). No Clinic admin, no Platform admin.
She shows the difference between a regular doctor and Dr Kiran, who runs his own solo practice and so
is also its Clinic admin.

Her page is single-purpose: it can set up **only** Dr Farah, **only** as a doctor (it refuses if her
account holds any other role), works **once**, and only for the **30 minutes** after you make its
one-time value. Render holds only a hash of your enrolment code. Code: `backend/medbridge/saas/review_farah.py`.

1. Make sure the API runs the commit with this page: medbridge-review-api > **Manual Deploy >
   Deploy latest commit**, wait for **Live**. (The web site has no change for this.)
2. In your password manager: generate a random **enrolment code** of 32 or more characters, save it
   as `MB review Farah enrolment code`. Generate a second random value of 16 to 64 characters, save
   it as the **password** of `MB review Doctor-only (Farah)` with username `farah.doctor@example.test`.
3. On your computer, in the repository folder (branch `saas-review`):
   `python3 scripts/review-enrol-farah-value.py` (Windows: `py scripts\review-enrol-farah-value.py`).
   Paste the enrolment code at the two hidden prompts. It prints one line starting with `mbfe1.`:
   that is the **Render value**. It works for 30 minutes from now.
4. Render > medbridge-review-api > **Environment** > **Add Environment Variable**: key
   `REVIEW_ENROL_FARAH`, value the `mbfe1.` line. Choose **Save and deploy**, wait for **Live**.
5. In a **private window** open `https://<api>/review/enrol-farah` (the **API** address). Paste the
   **enrolment code** (not the `mbfe1.` value), then Dr Farah's password twice, press **Set up Dr Farah**.
6. Scan the QR code into your authenticator app (name it `MB review Doctor-only`). The page shows it
   only this once. "Not found" in step 5 means the 30 minutes passed or a step was skipped: start
   again at step 3 with a new enrolment code.
7. Sign in at `https://<web>/` with `farah.doctor@example.test`, her password and the 6-digit code.
   You land straight in the **Doctor** workspace (no chooser).
8. Render > medbridge-review-api > Environment: **delete `REVIEW_ENROL_FARAH`**, **Save and deploy**.
   Then open `https://<api>/review/enrol-farah` again: it says **Not found**. Delete the enrolment
   code from your password manager; it can never be used again.

Lost phone or password later: repeat steps 2 to 8 with a **new** enrolment code. That replaces both
her password and her authenticator and signs her out everywhere. An old code or value never works again.

## 7. Backup login and first backup (25 minutes, from your own computer)

Follow [REVIEW-BACKUPS.md](REVIEW-BACKUPS.md):

1. Section 2, once: open the database to your own `/32` address, create the **read-only backup
   login** `mb_backup` with `scripts/review-backup-role.sql`, give it a password with `\password`
   (your password manager generates it), save the backup URL and a dump passphrase in the password
   manager, and close the database again.
2. Section 3: make the first encrypted export and verify it.
3. Put a calendar reminder at day 25 for the monthly renewal (section 4); free databases expire on day 30.

No GitHub secrets are needed: the backup runs only from your computer, because the database is closed
to the internet (the GitHub backup workflows are not used, REVIEW-BACKUPS.md section 5).

## 8. Live test checklist (30 to 45 minutes)

Do each on **desktop** (Chrome or Edge) and **mobile** (Android Chrome and iPhone Safari).

| # | Check | Desktop | Mobile |
|---|---|---|---|
| 1 | `https://medbridge-review-web.onrender.com/` opens the common sign-in page: burgundy REVIEW banner, "MedBridge" alone (no "Powered by" line since M10 BRAND-01), no browser warnings | | |
| 2 | Patient signs in there with **email + password + authenticator code** (all three on one screen) and lands on `patient.html` | | |
| 2a | Family (Meena) signs in on `/`: chooser shows only **Patient** and **Family**; Family opens `family.html` | | |
| 2b | Doctor (Dr Kiran) signs in on `/`: chooser shows only **Doctor** and **Clinic admin**; Doctor opens `doctor.html` | | |
| 2f | Dr Farah (doctor only) signs in on `/`: no chooser, lands on `doctor.html`, no Members tab. On `/admin.html` (and `/clinic-admin.html`) her sign-in shows only "You have no access to the Clinic and platform admin workspace" and no data (M7 wording) | | |
| 2c | Clinic admin lands on `admin.html#clinic`; Platform admin lands on `admin.html#platform` (no chooser) | | |
| 2d | `/clinic-admin.html` and `/platform-admin.html` open `admin.html`; each per-page sign-in (`/doctor.html` and so on) still works | | |
| 2e | `/?next=https://example.com` then sign in: you still land on your MedBridge workspace page, never on example.com | | |
| 3 | Patient sees own record only; consents list shows; withdraw works | | |
| 4 | Family member sees only the scoped summary | | |
| 5 | Doctor signs in, sees patients with a grant, opens an encounter | | |
| 6 | Doctor: write, review and sign a note. The AI draft answers "AI unavailable" on review (expected: the scripted scribe runs only in demo and test, and no external AI is configured) | | |
| 7 | Clinic admin sees appointment metadata, no clinical notes | | |
| 8 | Platform admin home loads | | |
| 9 | A wrong password, a wrong code or an unknown email all show the **same** message ("That email, password or code is not right."); 6 fast wrong tries on one account show "Too many tries" | | |
| 10 | Telugu and Hindi switch (sign-in page and workspaces), text not cut off, the sign-in page shows the "AI-written, not yet reviewed" note | | |
| 11 | Layout fits a 360 px wide phone, buttons easy to tap | | |
| 12 | Sign out, then the back button does not show private data | | |
| 13 | `noindex` present: browser dev tools > Network > any page > response headers show `X-Robots-Tag: noindex` | | |
| 14 | After about 10 minutes idle, the next action still works or asks you to sign in again (Safari may block the cross-site refresh cookie; signing in again is the expected fallback) | | |

Write down anything odd with the time (IST) and the account used, and share it with Hark.

## 9. Rollback

| Situation | What to do | Time |
|---|---|---|
| A new deploy is broken | Service > **Events**, pick the last good deploy > **Rollback** | 2 to 5 min |
| Want the site offline for a while | Service > Settings > **Suspend** (API and web). Resume later | 1 min |
| Database looks wrong | New free DB and restore the last export ([REVIEW-BACKUPS.md](REVIEW-BACKUPS.md), section 4) | 30 min |
| Stop everything for good | Delete the three resources, then the **MedBridge Review** workspace. Delete the review entries in your password manager and your local exports | 5 min |

None of these touch production.

## 10. Monthly database renewal

The free database expires 30 days after creation. Steps: [REVIEW-BACKUPS.md, section 4](REVIEW-BACKUPS.md#4-restore-into-a-fresh-free-database-the-monthly-renewal-25-to-35-minutes).
About 25 to 35 minutes, once a month.

## 11. $0 check: which services could ever bill

| Service | Can it bill? | Kept at $0 by |
|---|---|---|
| Render Hobby workspace | Only if a card is linked (bandwidth over 5 GB, pipeline minutes over 500) | no card; without a card Render pauses services or builds instead |
| Render free PostgreSQL | No; it expires instead | monthly renewal |
| GitHub Actions (CI only) | Public repo: free. Private repo: free minutes, then blocked unless you set a budget | no budget set; jobs are small |
| Authenticator apps | No | |

Excluded on purpose: SMS services (all bill per message), paid video servers, live payments, any
external AI API key.

## 12. What this does NOT touch

- Production site **medbridge.rsprsai.com** and its DNS records.
- The production Render service **medbridge-api-f8n7** and its workspace.
- The root **`render.yaml`** (production Blueprint). CI checks that `render.review.yaml` differs from it.
- **Netlify** and GitHub Pages deployments from `main`.
- The `main` branch, tags and pull requests.
- Real patient data: none exists here; the API refuses to start if any non-synthetic user appears.
