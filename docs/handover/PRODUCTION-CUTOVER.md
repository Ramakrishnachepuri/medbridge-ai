# MedBridge production cutover runbook: https://medbridge.rsprsai.com (v1.1.1 to the SaaS), with rollback

Status on 2026-12-23: **done.** The cutover ran on 2026-12-22 (08:45 CST) and production now runs `2559d13`
with Continue with Google on; the current state, the Blueprint sync risk and the rollback for `2559d13` are in
**section 8**. The text below is the runbook as it was prepared before the cutover. Every step waited for the owner's
written production approval (owner rule: production on https://medbridge.rsprsai.com only after explicit
approval). Hark never touches `main`, tags, DNS, Netlify, GitHub Pages settings or Render without that approval,
and never sees a password, key or connection string. Earliest date proposed by the owner: 2027-01-08.

Times are given in CST (the owner's clock) and IST (where most people using MedBridge are). The cutover window
is a quiet hour in India: **2027-01-08 02:30 to 04:30 IST = 2027-01-07 15:00 to 17:00 CST**.

**Branch `saas-production` does not exist yet.** `render.production.yaml` names it as a placeholder. Hark
creates it at cutover from the approved SHA (the exact review commit the owner approves for production in
writing), and pushes it only after the owner's yes (timeline T-7 days and step R2). It is never made from a
moving branch such as `saas-review` or `saas-m10-final`. Until it exists, use a checkout of that approved SHA
(`git checkout <approved SHA>`) wherever a step below says branch `saas-production`; the files are the same.

## 0. Gates (all must be true before step C1)

| # | Gate | Evidence |
|---|---|---|
| G1 | Owner's written production approval for the exact SHA | message reference in PROD-REPORT |
| G2 | **PROD-B1 resolved** (built on `saas-m10-final-prod`): `AUTH_PROVIDER=local` is MedBridge's own sign-in, and on production it starts only when every safeguard holds (`backend/medbridge/saas/prod_guard.py` C1 to C9: secure host-only cookies, the production origin, strong distinct keys, rate limits, password policy, step-up, no dev or review paths, no synthetic seed, registration off); otherwise the API refuses to start and names what is missing | CI green on the integrated SHA; rehearsal step F and G (PROD-REPORT) |
| G3 | Final integrated SHA green in CI three times, one review deploy, owner UAT signed | m10/final reports |
| G4 | Live rollback rehearsal (session R) done on review | ROLLBACK-REHEARSAL.md section 3 |
| G5 | Owner decisions D1 (root page: replaced 2026-12-20, the MedBridge landing page at the root and v1.1.1 at the unlisted `/records/`), D2 (noindex), D3 (email), D4 (real patient data), D5 (a MedBridge Verification Clinic for signed-in checks; approved 2026-12-19 with writes for the pre-cutover run only: PRODUCTION-VERIFICATION-ACCOUNTS.md) | PROD-DESIGN.md section 9, PROD-REPORT |
| G6 | Data protection checklist complete | PRODUCTION-DATA-PROTECTION.md |
| G7 | One backup and one restore drill done on the production database (empty schema is fine) | PRODUCTION-BACKUPS.md sections 3 and 6 |
| G9 | D5: before C1 the verification clinic is gone and both switches are off: `PROD_VERIFICATION_WRITES` off (pinned off in `render.production.yaml`; the API also refuses verification writes after `PROD_VERIFICATION_WRITES_UNTIL` and refuses to start once that time has passed or once the clinic was removed with the switch still on), `PROD_VERIFICATION_ACCOUNTS` off, `verification status` shows `"rows_in_scope": 0`. The custom domain is never switched while verification accounts exist | V5i to V5k results |
| G8 | Optional but recommended (needs its own approval, it changes `main`): `scripts/rollback/sw-retire.js` added as `/sw.js` to the GitHub Pages build of v1.1.1 BEFORE the cutover, so the full rollback path (section 6.2) also removes the SaaS app-shell worker. Today's v1.1.1 registers no worker, so the file does nothing for current visitors | a v1.1.x tag on `main`, CI green |

## 1. Timeline

| When (CST) | When (IST) | What | Who | Takes |
|---|---|---|---|---|
| T-7 days | | Gates G1 to G7; Hark prepares branch `saas-production` (= approved SHA) and `rollback-v111-prod` (section 6.1), pushes only after the owner's yes | owner, Hark | |
| T-3 days | | Owner session part 1: Neon (N1 to N6), Render (R1 to R8, with R6a and R6b), verification on the onrender.com address (V1 to V5l) | owner | about 120 minutes |
| T-1 day, before 15:00 | T-1 day, before 02:30 | Namecheap: lower the TTL of `medbridge` (D1) | owner | 5 minutes |
| 2027-01-07 15:00 | 2027-01-08 02:30 | Cutover C1 to C9 | owner (Hark on chat) | about 45 minutes |
| 2027-01-07 15:45 to 17:00 | 03:15 to 04:30 | Watch window: checks every 15 minutes; rollback decision point at 16:30 CST | owner, Hark | |
| T+1 day | | Backup (PRODUCTION-BACKUPS.md section 3), raise the TTL back (P2) | owner | 15 minutes |
| T+7 days | | Weekly backup, retention, usage check (Render bandwidth, Neon CU-hours) | owner | 20 minutes |

## 2. Owner session part 1 (T-3 days): Neon, Render, verification on onrender.com

One action per step. Keep each value in the password manager only.

**Neon** (https://console.neon.tech, free account, no card)

| Step | Action | You should see |
|---|---|---|
| N1 | Create project `medbridge-prod`, Postgres 16, region AWS Asia Pacific (Singapore) | project with database `neondb`, role `neondb_owner` |
| N2 | Branches > production > Computes > Edit: minimum **0.25 CU**, maximum **0.25 CU** (scale to zero stays at 5 minutes) | 0.25 to 0.25 CU (protects the 100 CU-hours a month) |
| N3 | Connect > role `neondb_owner` > copy the direct string to the password manager as `MB prod neondb_owner URL`, ending `?sslmode=verify-full&sslrootcert=system`. On your computer: `read -rs NEON_OWNER_URL && export NEON_OWNER_URL` then `psql "$NEON_OWNER_URL" -v ON_ERROR_STOP=1 -v tmp="$(openssl rand -base64 30)Aa1!" -f scripts/prod/neon-owner.sql` | last line `mb_owner ready: login=f bypassrls=f superuser=f createrole=t; database medbridge owner=mb_owner` |
| N4 | Neon Console > Roles > `mb_owner` > Reset password; copy its connection string for database **`medbridge`** (direct, not pooled) as `MB prod owner URL` with `?sslmode=verify-full&sslrootcert=system&channel_binding=require`. Then `psql "$NEON_OWNER_URL" -c 'ALTER ROLE mb_owner LOGIN'`. **The URL's user must be `mb_owner` and its path `/medbridge`** (`postgresql://mb_owner:...@<host>/medbridge?...`), never Neon's default `neondb_owner` and `/neondb`. Check: `psql "<MB prod owner URL>" -XAtc 'SELECT current_user, current_database()'` | `ALTER ROLE`; the check prints `mb_owner|medbridge` |
| N5 | Backup login: PRODUCTION-BACKUPS.md section 2 steps 2 to 5 (after R8, when the migrations have created the tables) | `mb_backup` connects |
| N6 | `unset NEON_OWNER_URL`. Keep `MB prod neondb_owner URL` for emergencies only | |

**Repair, once, if the API or a command already ran on Neon's default string** (live finding 2026-12-20:
`neondb_owner` on `neondb` made MedBridge's tables in `neondb` and its API roles as `neondb_owner`; while those
roles exist, the migrations as `mb_owner` on `medbridge` stop with `permission denied to grant role "mb_app"`).
In this order: (1) Render > `medbridge-saas-api` > Environment > `SAAS_DATABASE_URL` = `MB prod owner URL` (N4) >
Save only. (2) On your computer: `psql "$NEON_OWNER_URL" -X -v ON_ERROR_STOP=1 -v confirm=remove-medbridge-from-neondb -f scripts/prod/neondb-cleanup.sql`
(as `neondb_owner` on `neondb` only; it removes the MedBridge schemas from `neondb`, including any account made
there, and the MedBridge roles `neondb_owner` created; `mb_owner` and `medbridge` are untouched; safe to run
again); last line `neondb cleaned: MedBridge schemas left=0, MedBridge roles made by neondb_owner left=0`.
(3) Continue at R6 (the deploy runs the migrations into `medbridge`), then R6a and R6b again.

**Render** (a NEW workspace, for example "MedBridge Production", Hobby, no card; never the review or v1 workspace)

| Step | Action | You should see |
|---|---|---|
| R1 | Create the workspace; Settings > Notifications: email for deploy failures and usage | workspace is empty |
| R2 | Hark (after your yes) pushes branch `saas-production` = the approved SHA. New > Blueprint > repo `medbridge-ai`, branch `saas-production`, Blueprint Path `render.production.yaml` | two services listed: `medbridge-saas-api`, `medbridge-web`; nothing named medbridge-api or medbridge-review-* |
| R3 | When asked for `SAAS_DATABASE_URL`: paste `MB prod owner URL` (N4: user `mb_owner`, path `/medbridge`; run the N4 check `psql "<MB prod owner URL>" -XAtc 'SELECT current_user, current_database()'` first, it must print `mb_owner|medbridge`). Never Neon's default string (`neondb_owner`, `/neondb`): on production the API, migrate, bootstrap, verification and platform-tenant.sql refuse it (`production database role refused: ... role neondb_owner to database neondb ...`). Apply | services created. Render also starts a first deploy of both services when it creates them, even with `autoDeployTrigger: off` (seen on production 2026-12-20). A failure of that first deploy is expected: carry on with R4 to R6, and the Manual Deploy at R6 (API) and R7 (web) retries it after those fixes |
| R4 | `medbridge-saas-api` > top of the page: note its address (on production 2026-12-20: `medbridge-saas-api.onrender.com`). If it is not exactly `medbridge-saas-api.onrender.com`, tell Hark the address: Hark changes the `/api/*` line in `render.production.yaml` in a reviewed commit and you Manual Sync the Blueprint. The web address is a separate one: note it at R8 | address noted |
| R5 | `medbridge-saas-api` > Environment: check `SAAS_JWT_SECRET`, `SAAS_TOTP_KEY`, `SAAS_FIELD_KEY` show generated values (do not open them in a shared screen). Copy `SAAS_FIELD_KEY` and `SAAS_TOTP_KEY` once into the password manager and the offline copy (PRODUCTION-DATA-PROTECTION.md K3) | 3 generated values |
| R6 | `medbridge-saas-api` > Manual Deploy > Deploy latest commit | Live; logs show the migrations and no traceback. If the log says `production start refused: ... Missing: ...`, stop and send Hark that line (it names only settings, never a value). If it says `production database role refused: SAAS_DATABASE_URL connects as role ... to database ...`, the URL is not `mb_owner` on `/medbridge`: Environment > `SAAS_DATABASE_URL` = `MB prod owner URL` (N4), Save, deploy again. If it says `certificate verify failed`, check Environment shows `SSL_CERT_FILE` = `/etc/ssl/certs/ca-certificates.crt` (set by the Blueprint: the database driver's own OpenSSL looks for its CA list in a file that does not exist on Render, so `sslrootcert=system` trusts nothing without it) |
| R6a | PROD-G10, once. First `psql "<MB prod owner URL>" -XAtc 'SELECT current_user, current_database()'` (must print `mb_owner|medbridge`), then: `psql "<MB prod owner URL>" -X -q -v ON_ERROR_STOP=1 -f scripts/prod/platform-tenant.sql` (it refuses any other role or database with `production database role refused`) (production has no seed, so the platform organisation every sign-in records its device on must be created once) | `NOTICE:  platform tenant: MedBridge platform, real` |
| R6b | First platform admin (you), after R6a. On your computer, in the repo's `backend` folder, set the production values exactly as PRODUCTION-VERIFICATION-ACCOUNTS.md step 1 (`SAAS_DATABASE_URL` = `MB prod owner URL`: user `mb_owner`, path `/medbridge`, checked with `psql "<MB prod owner URL>" -XAtc 'SELECT current_user, current_database()'` printing `mb_owner|medbridge`; the commands refuse anything else; the three keys from R5, `SAAS_ENV=prod`, `AUTH_PROVIDER=local`, `SAAS_ALLOWED_ORIGINS=https://medbridge.rsprsai.com`, `SAAS_DB_SSLMODE=verify-full`, and `SSL_CERT_FILE` = your computer's CA list: `/etc/ssl/certs/ca-certificates.crt` on Linux and WSL Ubuntu, `/etc/ssl/cert.pem` on macOS; without it the database driver can answer `certificate verify failed`, as the API did on Render). Then `python -m medbridge.saas.bootstrap status`, and `python -m medbridge.saas.bootstrap create-owner --email <your real address> --name "<your name>" --base-url https://medbridge.rsprsai.com --confirm "create the first platform admin"`. It prints a one-time setup link (24 hours, single use) once. Sign-in works only on `https://medbridge.rsprsai.com`, which serves the SaaS only after C5, so this first link normally expires unused: that is expected and safe (nothing can be done with the account until a password is set). At C6a you print a fresh link with `new-setup-link` (works only until you set a password; any earlier link stops working) | `status` first shows `{"platform_tenant": true, "platform_admins": 0}`; then `The first platform admin was created...` and one link; `status` shows `"platform_admins": 1`. A second `create-owner` refuses (`a platform admin already exists`) | 5 min |
| R7 | `medbridge-web` > Manual Deploy > Deploy latest commit | Live (a few minutes) |
| R8 | `medbridge-web` > top of the page: note the web address. On production (2026-12-20) it is `medbridge-web-aqjr.onrender.com`: Render added `-aqjr` because `medbridge-web.onrender.com` belongs to an unrelated company and is **not ours**. Use the R8 address everywhere below (V1, C3, C4) and never `medbridge-web.onrender.com` | address noted (`medbridge-web-aqjr.onrender.com`) |

**Verification on the onrender.com address** (before any DNS change; on your computer or by Hark)

| Step | Action | You should see |
|---|---|---|
| V1 | `WEB=https://<R8 address> API=https://<R4 address> ORIGIN=https://medbridge.rsprsai.com bash scripts/prod/post-production-checks.sh` (ORIGIN: the browser origin the API allows, sent as the Origin header, because the browser address is not switched yet). On production: `WEB=https://medbridge-web-aqjr.onrender.com API=https://medbridge-saas-api.onrender.com` | `== N passed, 0 failed`; one INFO line says the address is not yet medbridge.rsprsai.com |
| V2 | `psql "<MB prod owner URL>" -X -q -v ON_ERROR_STOP=1 -f scripts/prod/rls-check.sql` | `rls-check: all PASS` |
| V3 | Client IP, direct and through the `/api/*` rewrite (docs/security/client-ip.md, finding 2026-12-21). Needs `SAAS_REWRITE_PROXIES=74.220.48.0/20` on `medbridge-saas-api` (Blueprint Manual Sync, or Environment > add it > Save) and the API deployed at the fixed SHA. (a) Hark: `python3 scripts/prod/client-ip-check.py send --web https://medbridge-web-aqjr.onrender.com --api https://medbridge-saas-api.onrender.com --origin https://medbridge.rsprsai.com` (one refused sign-in direct, one through the rewrite, an address with no account) and tells you its public IP and the output of `python3 scripts/prod/client-ip-check.py expect <that IP>`. (b) You, within 30 minutes: `psql "<MB prod owner URL>" -X -q -c "<the SQL the expect command printed>"` (read only) and send Hark the bucket names and counts (no personal data: hashes only) | `direct 4xx rewrite 4xx` (not 429, not 5xx); your list has `pw_login_ip:<hash of Hark's IP>` with 2 tries and `pw_login_ip:rewrite` with at least 1; no new bucket from the check is the hash of a Render address. If the rewrite try sits under another hash: stop, Hark rechecks the Render outbound ranges with you (Connect > Outbound) |
| V4 | Neon > Backup & Restore > Create snapshot (the one free manual snapshot) | snapshot listed |
| V5 | D5 approved and extended (owner, 2026-12-19): signed-in checks of all five workspaces, writes included, on the onrender.com address, BEFORE the custom domain. One action per row; full detail in PRODUCTION-VERIFICATION-ACCOUNTS.md section "Steps". Set the step 1 values there first | |
| V5a | `python -m medbridge.saas.verification status > ~/mbv-before.json` | file written; `"tenant": false, "accounts": 0` |
| V5b | `python -m medbridge.saas.verification create --out ~/medbridge-verification.json --confirm "MedBridge Verification Clinic"` | `created the verification clinic; accounts: verify.patient@example.test, ...` |
| V5c | Render > `medbridge-saas-api` > Environment: `PROD_VERIFICATION_ACCOUNTS` = `on`, `PROD_VERIFICATION_WRITES` = `on`, add `PROD_VERIFICATION_WRITES_UNTIL` = now plus 3 hours in UTC (for example `2027-01-04T18:00:00Z`; at most 24 hours away) > Save (the API restarts) | Live; no traceback |
| V5d | `python3 scripts/prod/verify-production.py run --api https://<R4 address> --creds ~/medbridge-verification.json --state ~/mbv-state.json` | only PASS lines; last line `== N passed, 0 failed` (75 in the local rehearsal of the integrated UAT fix build, 2026-12-20) |
| V5e | Render: `PROD_VERIFICATION_WRITES` = `off`, delete `PROD_VERIFICATION_WRITES_UNTIL` > Save | Live |
| V5f | `python3 scripts/prod/verify-production.py check-writes-off --api https://<R4 address> --creds ~/medbridge-verification.json` | `== 9 passed, 0 failed` |
| V5g | `python -m medbridge.saas.verification disable` | `{"accounts_disabled": 6, "sessions_revoked": ...}` |
| V5h | `python3 scripts/prod/verify-production.py check-disabled --api https://<R4 address> --creds ~/medbridge-verification.json --state ~/mbv-state.json` | `== 13 passed, 0 failed` |
| V5i | `python -m medbridge.saas.verification remove --confirm "MedBridge Verification Clinic"` | `{"removed": {...}, "real_rows_unchanged": N}` |
| V5j | `python -m medbridge.saas.verification status > ~/mbv-after.json` then `python3 scripts/prod/verify-production.py check-removed --before ~/mbv-before.json --after ~/mbv-after.json` | `== 6 passed, 0 failed` (zero rows in every table, no residue, real rows unchanged) |
| V5k | Render: `PROD_VERIFICATION_ACCOUNTS` = `off` > Save | Live (the API would refuse to start with it off while accounts existed; they are gone) |
| V5l | Delete `~/medbridge-verification.json` and `~/mbv-state.json` (they held the passwords, keys and session tokens); keep the two status files if you like (counts only) | files gone |

## 3. Cutover day

**D1 (T-1 day).** Namecheap > Domain List > `rsprsai.com` > Manage > Advanced DNS. Find the record
`CNAME | medbridge | ramakrishnachepuri.github.io.` (TTL Automatic, 1799 seconds as read on 2026-12-18) > edit
TTL to **1 min** > Save. Change nothing else: the `@` A record `75.2.60.5` and `www` CNAME `rsprsai.netlify.app`
belong to the RSPRS AI website on Netlify and stay exactly as they are. Netlify needs no change at all.

| Step | When (CST / IST) | Action | You should see | Takes |
|---|---|---|---|---|
| C1 | 15:00 / 02:30 | Gate G9 first: `python -m medbridge.saas.verification status` shows `"tenant": false, "accounts": 0, "rows_in_scope": 0` and Render shows `PROD_VERIFICATION_WRITES` and `PROD_VERIFICATION_ACCOUNTS` off (if not: stop, do V5e to V5k). Then backup of production (PRODUCTION-BACKUPS.md section 3), even if nearly empty; and confirm the v1.1.1 site works at https://medbridge.rsprsai.com | G9 true; `backup OK` | 10 min |
| C2 | 15:10 / 02:40 | Render > `medbridge-web` > Settings > Custom Domains > Add `medbridge.rsprsai.com` | "Verification pending"; GitHub Pages still serves the address | 2 min |
| C3 | 15:12 / 02:42 | Namecheap > Advanced DNS > the `medbridge` CNAME > value `<R8 address>.`, on production `medbridge-web-aqjr.onrender.com.` (exactly the target Render shows in C2; never `medbridge-web.onrender.com.`, which is not ours) > Save. Do not add an A or AAAA record for `medbridge` | saved | 2 min |
| C4 | 15:15 / 02:45 | Wait, then `dig +short CNAME medbridge.rsprsai.com @dns1.registrar-servers.com` | the R8 address with a final dot: `medbridge-web-aqjr.onrender.com.` | 1 to 5 min |
| C5 | 15:20 / 02:50 | Render > Custom Domains > Verify | "Certificate issued" (Render's managed TLS). Until then a browser that already follows the new DNS sees a certificate warning: this is the only expected gap | 2 to 15 min |
| C6 | 15:35 / 03:05 | `bash scripts/prod/post-production-checks.sh` | `== N passed, 0 failed` with "served on https://medbridge.rsprsai.com" | 3 min |
| C6a | 15:38 / 03:08 | With the R6b values set again: `python -m medbridge.saas.bootstrap new-setup-link --email <the R6b address> --base-url https://medbridge.rsprsai.com --confirm "create the first platform admin"`. Open the printed link (only on your own device; never paste it into a chat): set your password, sign in at `admin.html`, add your authenticator app | `A new one-time setup link...`; then the platform admin Home opens after the authenticator step | 5 min |
| C7 | 15:40 / 03:10 | Root page and device records (section 5, D1 as replaced 2026-12-20). (a) Open https://medbridge.rsprsai.com/ (b) on a laptop that used v1.1.1 before, open https://medbridge.rsprsai.com/records/#/data (c) on that laptop open patient.html, sign in, Profile > Privacy > Records on this device (only possible once a patient account exists; skip at the owner-only launch) | (a) the MedBridge landing page (burgundy bar, "MedBridge", Sign in with the five workspaces, no form, no link to the earlier app) (b) the v1.1.1 app with the same counts as before C2 (c) the same counts and "Open the first MedBridge app" | 5 min |
| C8 | 15:45 / 03:15 | Tell Hark "cutover C6 C7 done" with the two result lines | Hark records it | |
| C9 | 15:45 to 17:00 / 03:15 to 04:30 | Watch: run C6 every 15 minutes; Render > Logs for tracebacks; Neon > Monitoring | all green | 75 min |

**Rollback decision (16:30 CST / 04:00 IST at the latest, or at once on any trigger below):** if any of these
holds, go to section 6.1 now and decide the cause later: the checks fail twice in a row; the root page (the landing
page) or a workspace does not draw; device records do not show at `/records/` with the counts they had at `/` before C2; a traceback repeats in the
Render logs; Neon is suspended.

**GitHub Pages: leave it exactly as it is.** Do not remove `medbridge.rsprsai.com` from the Pages settings and
do not touch `pages.yml`. The domain is verified on the owner's GitHub account, so nobody else can claim it,
and the 2026-12-11 outage (02:26 to 08:37 CST) was caused by a Pages custom domain missing at deploy time:
keeping it configured makes the full rollback (6.2) a DNS change only. (This replaces PROD-DESIGN.md step 4's
"remove the custom domain from GitHub Pages".)

## 4. After the cutover

| Step | When | Action |
|---|---|---|
| P1 | T+1 day | Backup; then the weekly routine (PRODUCTION-BACKUPS.md) |
| P2 | T+1 day, if all green | Namecheap: TTL of `medbridge` back to Automatic. Keep 1 minute for 7 days instead if you want faster rollback |
| P3 | T+7 days | Render > Billing > Monthly Included Usage (bandwidth, pipeline minutes); Neon > Usage (CU-hours, storage, network transfer); compare with PRODUCTION-LIMITS.md section 2 |
| P4 | T+30 days | Restore drill (PRODUCTION-BACKUPS.md section 6) |
| P5 | 6 months (from 2027-01-08) | Decide how long the v1.1.1 app stays at `/records/` for export, its own "Delete all my data" and the consented import, and when to retire it (D1, replaced 2026-12-20). Retiring it means removing `records/index.html` from the build in its own reviewed commit; the device records stay in the browser either way |

## 5. Legacy v1.1.1 data on the day (nothing deleted)

* A person's v1.1.1 records are in their own browser, in the IndexedDB database `medbridge-personal` of
  `https://medbridge.rsprsai.com`. The cutover keeps that exact origin (scheme, host, port), so the records stay
  where they are and stay readable by whatever app is served there. Nothing on the server holds them; no step
  of this runbook reads, moves or deletes them.
* The SaaS only ever opens that database read-only and without a version (no upgrade), counts its stores, and
  reads profiles, reports and medicines only when the person presses "Download my records" or "Choose what to
  add" (LEGACY-REPORT.md section 2). That screen (patient workspace, Profile > Privacy > Records on this device)
  also has "Open the first MedBridge app", which opens `/records/`. Copying into the SaaS account happens only after the person ticks the consent
  line; each item keeps its device id `v1:<id>`, so nothing is added twice, and the device copy is never changed.
* **On production at launch nobody can do that copy yet**: real patient onboarding is off, public registration
  is off, and SAAS_ENV=prod refuses synthetic data (decision D5 adds only the verification clinic). So on the day, people keep their
  records on the device and keep using them in the v1.1.1 app at `/records/` (D1, replaced 2026-12-20).
* **Root page (D1, owner decision replaced 2026-12-20).** https://medbridge.rsprsai.com/ shows the MedBridge landing
  page (the redesigned welcome page: burgundy #800020 and white, "MedBridge" alone, Sign in to the five workspaces,
  no sign-up, noindex). The v1.1.1 app is no longer at the root and the landing page has no link to it. It is kept,
  unchanged (frozen code, `frontend/src/app` untouched), at the unlisted page **`/records/`** on the same origin:
  `noindex, nofollow, noarchive` in the page and in the `X-Robots-Tag` header, in no sitemap (there is none) and not in
  `robots.txt` (a Disallow line would publish the address). It is reached from the patient workspace's device records
  screen and from this runbook. Its own backup file ("Export"), "Load a backup file" and "Delete all my data" work
  there as before.
* **Old bookmarks.** A bookmark to `/` or to a v1.1.1 screen such as `/#/reports` now opens the landing page (the
  hash is ignored; the landing page never opens the device database). The same screen is at `/records/#/reports`.
  The records themselves did not move: they belong to the origin, not to the page, so `/records/` shows them with the
  same person selected (the v1.1.1 settings in local storage are per origin too). The prescription check address on
  a printed QR code, `/#v=<code>`, still opens the public check at the root. The consented import becomes available only
  when the owner opens onboarding, with its own approval.
* Deleting device records stays the person's own choice, in the v1.1.1 app's "Delete all my data" at `/records/#/data`.
  Keep that page on the same origin for at least 6 months (P5).
* A rollback (section 6) keeps the origin too, so v1.1.1 reopens the same records (rehearsed: 19 of 19 checks on
  Chromium and Firefox, database byte for byte unchanged, ROLLBACK-REHEARSAL.md).

## 6. Rollback to v1.1.1 (tag `v1.1.1`, commit `8dfa2d1`)

Rollback never touches the Neon database: SaaS accounts and anything imported stay there for a later roll
forward. The device records were never changed, so v1.1.1 opens them as before.

### 6.1 Fast path: v1.1.1 on the same Render static site (about 10 minutes, DNS unchanged)

Prepared before the cutover by Hark, after the owner's yes: branch **`rollback-v111-prod`** = the code of tag
`v1.1.1` plus `scripts/rollback/sw-retire.js` copied to `frontend/public/sw.js` (so the build serves it as
`/sw.js`, which retires the SaaS app-shell worker and its `mb-shell-*` caches and never touches IndexedDB) plus
`scripts/rollback/records-redirect.html` copied to `frontend/public/records/index.html` (D1, 2026-12-20: after a
rollback v1.1.1 is the root again, so a bookmark to `/records/` forwards to `/`; a fixed target, no script; the
Blueprint's `/records/*` rewrite stays on the service during a rollback and then finds this page). It
never changes `main` or the tag. It builds with the same command as production (`npm ci && npm run build:demo`,
v1.1.1's own script, output `dist-demo`).

| Step | Action | You should see | Takes |
|---|---|---|---|
| B1 | Render > `medbridge-web` > Environment > `VITE_API_BASE` = `https://medbridge-api-f8n7.onrender.com` > Save (v1.1.1 calls its own assistant API directly, exactly as its GitHub Pages build does; with `/` its assistant would call the SaaS API and fail) | saved | 1 min |
| B2 | Settings > Branch > `rollback-v111-prod` > Save | saved | 1 min |
| B3 | Manual Deploy > Deploy latest commit | Live | 3 to 6 min |
| B4 | Open https://medbridge.rsprsai.com/ in a browser that used the SaaS; then https://medbridge.rsprsai.com/records/; then `chrome://serviceworker-internals` | v1.1.1 at the root with the device records; `/records/` forwards to the root; no MedBridge worker listed (reload once if one is) | 3 min |
| B5 | Tell Hark "rollback done" | Hark records it, then works out the cause | |

Do not press Blueprint Sync while rolled back (it would set the branch and `VITE_API_BASE` back). The Blueprint
headers stay on during the rollback (noindex included), which v1.1.1 does not need but does not mind.
Roll forward: `VITE_API_BASE` = `/`, branch `saas-production`, Manual Deploy, then C6 and C7 (a) and (b).

### 6.2 Full path: DNS back to GitHub Pages (about 40 minutes plus DNS caches)

Use when Render itself is the problem. GitHub Pages still serves v1.1.1 from `main` with its custom domain set
(section 3).

| Step | Action | You should see | Takes |
|---|---|---|---|
| F1 | Namecheap > Advanced DNS > `medbridge` CNAME value back to `ramakrishnachepuri.github.io.` (TTL 1 min) | saved | 2 min |
| F2 | GitHub > repo > Settings > Pages: custom domain still `medbridge.rsprsai.com`; wait for the DNS check, then make sure Enforce HTTPS is ticked | "DNS check successful" | 5 to 30 min |
| F3 | Open https://medbridge.rsprsai.com/ (and, for a bookmark, `/records/`) | v1.1.1 with the device records. `/records/` also shows v1.1.1 with the same records: GitHub Pages answers an unknown path with the build's `404.html`, which is the v1.1.1 app (`scripts/pages-fallback.mjs`), on the same origin | 2 min |
| F4 | Only if G8 was not done: the SaaS app-shell worker can stay in browsers that opened the SaaS (pages still come from the network first, so v1.1.1 is shown online). Hark prepares the G8 change for approval at once | | |

## 7. Timings summary

| Action | Expected |
|---|---|
| Owner session part 1 (N, R, V) | about 90 minutes |
| Cutover C1 to C8 | about 45 minutes, of which up to 15 minutes certificate issuance |
| Fast rollback 6.1 | about 10 minutes |
| Full rollback 6.2 | about 40 minutes plus resolver caches (TTL 1 minute from D1) |
| Disaster restore (PRODUCTION-BACKUPS.md section 7) | 30 to 60 minutes |

## 8. Production state since 2026-12-23: commit `2559d13`, Continue with Google on

Recorded 2026-12-23 (all items verified that day). This section is the current production state; sections 0 to 7
above are the cutover runbook as it was used on 2026-12-22.

### 8.1 Release

| Item | Value |
|---|---|
| Production code | branch `saas-production` = `2559d13` (from branch `saas-m12-navfix`) |
| Render services | API `medbridge-saas-api` and web `medbridge-web` both Live on `2559d13`, deployed by the owner 2026-12-23 12:54 to 13:04 CST |
| Previous production | `daed64f` (the rollback target; no migration between `daed64f` and `2559d13`); before that `ca2f48f` |
| v1.1.1 | branch `main` = tag `v1.1.1` = `8dfa2d1`, untouched |
| Database | migration head `0052` (unchanged by this release) |
| CI | runs #255 (51282878763), #256 (51287180508), #257 (51291088813): each 27/27 jobs green, 8035 tests |
| Pre-deploy backup | encrypted backup verified, 88 tables; Neon manual snapshot replaced at 2026-12-23 18:43:03 UTC (Neon Free keeps one) |
| Post-deploy backup | medbridge-prod-20261223T2009Z.dump.enc, encrypted backup verified 2026-12-23, 88 tables, ledger and HMAC tags OK; Neon snapshot of 18:43:03 UTC kept |
| Post-deploy checks | `scripts/prod/post-production-checks.sh`: 136 passed, 1 failed. The one failure is the flags check, which still expects Google sign-in off; that is expected now. The script needs a "Google on" expectation mode in a future code release |

By design, not faults: the Applications card and list are hidden while the doctor and clinic application flags
are off (the admin page reads `/api/v2/auth/options` for `applications.available`), and email is in test mode
with no sender (owner decision D3).

### 8.2 Continue with Google on production

Google Cloud (the owner's account, no billing account):

| Item | Value |
|---|---|
| Project | `medbridge-ai` |
| OAuth consent screen | External, publishing status Testing, the owner's Gmail is the only test user |
| Scopes | `openid`, `email`, `profile` only |
| OAuth client | Web application "MedBridge production"; authorised JavaScript origin `https://medbridge.rsprsai.com`; authorised redirect URI `https://medbridge.rsprsai.com/patient.html` |
| Client ID and secret | held only in the owner's Bitwarden entry "MB prod Google OAuth client". The first secret was disabled after it was exposed and a new one was created; never paste either value anywhere else |

Render `medbridge-saas-api` > Environment (set by hand by the owner, Save only, then a manual deploy):

| Variable | Value |
|---|---|
| `SAAS_GOOGLE_CLIENT_ID` | from the Bitwarden entry |
| `SAAS_GOOGLE_CLIENT_SECRET` | from the Bitwarden entry |
| `SAAS_GOOGLE_SIGNIN_REDIRECT_URI` | `https://medbridge.rsprsai.com/patient.html` |
| `SAAS_FLAG_GOOGLE_SIGNIN` | `on` |

Still off on production: public registration, real patient onboarding, doctor and clinic applications, password
reset email, passkeys, Google Calendar, Google Meet. `GET /api/v2/auth/options` answers Google enabled with
mode `redirect` and registration off. Google only signs in an account that already exists; it never creates one
while registration is off.

Live test by the owner on 2026-12-23:

| Step | Result |
|---|---|
| 7a | Password plus authenticator code to the platform admin workspace: PASS |
| 7b | First Continue with Google asked for the password sign-in once, then linked the Google account: PASS |
| 7c | A later Google sign-in asked only for the authenticator code, showed no dashboard before it, and the role stayed Platform admin only: PASS |

Backend tests `tests_saas/test_m12_google_prod.py` (5/5) prove: no second-step bypass for platform admin, doctor
or clinic admin through Google; Google never grants a role; an unknown Google account is refused. The
unknown-account refusal was not tested live.

### 8.3 Blueprint sync risk and recovery (read before touching the Blueprint)

**The risk.** `render.production.yaml` pins `SAAS_FLAG_GOOGLE_SIGNIN` to `"off"`. A Blueprint sync would reset
the flag to off while the hand-set `SAAS_GOOGLE_SIGNIN_REDIRECT_URI` stays. The API then refuses to start with
"SAAS_GOOGLE_SIGNIN_REDIRECT_URI is set but SAAS_FLAG_GOOGLE_SIGNIN is off", and the platform is down until it
is fixed.

**Rule: never run a Blueprint sync while Google sign-in is on.** Change production settings only by hand in
Render > `medbridge-saas-api` > Environment, Save, then Manual Deploy.

**Recovery if a sync happened anyway:**

1. Render > `medbridge-saas-api` > Environment. Either set `SAAS_FLAG_GOOGLE_SIGNIN=on` again (Google stays
   on), or delete `SAAS_GOOGLE_SIGNIN_REDIRECT_URI` (Google goes off). Save.
2. Manual Deploy of the API (`medbridge-saas-api`), latest commit of `saas-production`.
3. Verify: `https://medbridge.rsprsai.com/api/v2/health` answers 200, and
   `https://medbridge.rsprsai.com/api/v2/auth/options` shows Google as you intended (enabled with mode
   `redirect`, or off).

**Permanent fix (future code release, not built yet):** change `render.production.yaml` so it does not pin
`SAAS_FLAG_GOOGLE_SIGNIN` (`sync: false`), and add a Blueprint guard test for it.

**Turning Google off on purpose:** in Render Environment remove `SAAS_GOOGLE_SIGNIN_REDIRECT_URI` and set
`SAAS_FLAG_GOOGLE_SIGNIN=off` together, Save, then Manual Deploy of the API. Check `/api/v2/auth/options`.

### 8.4 Rollback for `2559d13`

1. Hark points branch `saas-production` back to `daed64f`, only with the owner's approval of that push.
2. The owner runs Manual Deploy of `medbridge-saas-api`, then of `medbridge-web` with "Clear build cache and
   deploy".
3. Google environment settings can stay (`daed64f` has the same Google code), or be removed together as in 8.3
   "Turning Google off on purpose".
4. No database step: there is no migration between `daed64f` and `2559d13`. A rollback across migration `0052`
   (to `ca2f48f` or earlier) is untested and must be confirmed by a developer before it is tried.
5. DNS is unchanged by this release. The full DNS rollback stays as in section 6.2: Namecheap `medbridge` CNAME
   back to `ramakrishnachepuri.github.io.`.

### 8.5 Owner follow-ups still open (2026-12-23)

| Item | Status |
|---|---|
| Post-deploy encrypted backup | done 2026-12-23 (medbridge-prod-20261223T2009Z, 88 tables, verified) |
| Off-computer copy of the newest backup | open (owner) |
| P2 Namecheap TTL of `medbridge` back to a normal value | open |
| P3 Usage review (Render bandwidth and build minutes, Neon compute, storage, transfer) | due about 2026-12-29 |
| C9 log watch after the deploy | open |
| Legal drafts in `docs/legal/` | pending counsel |
| Real-device UAT (Safari macOS, iPhone and iPad, Android Chrome) | open |
| K3 offline copy of the generated keys | declined by the owner for now |

Next release: the owner's feedback of 2026-12-23 is captured as requirements for the next release (not built,
not deployed), together with the Blueprint fix in 8.3 and the "Google on" mode for the post-deploy checks.
