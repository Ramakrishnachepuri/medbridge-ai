# MedBridge production: free-tier limits, what they mean, and how we live with them at $0

Read from the providers' own pages on 2026-12-18 (CST). Limits change: re-read each source before the owner
session and once a quarter. Nothing here is a promise of uptime, and MedBridge claims no compliance
certification of any kind. Production design: `m10/prod/PROD-DESIGN.md` (Render static site + Render free web
service + Neon Free Postgres, one site at https://medbridge.rsprsai.com).

## 1. Verified limits

| Service and plan | Limit (as published) | Source |
|---|---|---|
| Render free web service (API) | Spins down after **15 minutes** without inbound traffic; spin-up takes **about one minute**; Render shows a loading page to browsers meanwhile | https://render.com/docs/free |
| | **750 free instance hours per workspace per calendar month**; spun-down time does not count; when used up, all free web services of the workspace are suspended until the next month | https://render.com/docs/free |
| | Ephemeral filesystem (lost on redeploy, restart, spin-down); no persistent disk, no shell, no one-off jobs, no scaling, no edge caching; may be restarted at any time; outbound ports 25, 465 and 587 blocked; may be suspended for an uncommonly high volume of service-initiated traffic; rollbacks only to the two most recent previous deploys | https://render.com/docs/free |
| | Health checks: every few seconds; default TCP probe; an HTTP check path must answer within 5 seconds; 60 seconds of failures restarts the instance | https://render.com/docs/health-checks |
| Render static site (web) | Free to deploy; counts against the workspace's monthly included outbound bandwidth and pipeline minutes | https://render.com/docs/free |
| Render Hobby workspace (both services) | **5 GB outbound bandwidth a month included** (then $0.15/GB); without a payment method, overuse **suspends all free services for the rest of the month**; **500 pipeline minutes a month** (without a payment method, new builds are disabled for the month; services keep running); 2 custom domains included; 7 days of logs; 1 workspace, 1 seat on Hobby | https://render.com/pricing, https://render.com/docs/free |
| Render free Postgres (NOT used for production) | Expires **30 days** after creation, deleted after a 14-day grace period; no backups of any kind; one free database per workspace; 1 GB | https://render.com/docs/free |
| Neon Free (database) | **100 CU-hours of compute per project per month** (0.25 CU for 400 hours); autoscaling up to 2 CU | https://neon.com/docs/introduction/plans |
| | **Scale to zero after 5 minutes** of inactivity, cannot be disabled on Free; wakes in a few hundred milliseconds | https://neon.com/docs/introduction/scale-to-zero |
| | **1 GB Postgres storage per project** (20 GB across all projects); over it, inserts, updates and deletes fail; reads and `pg_dump` still work | https://neon.com/docs/introduction/plans |
| | **5 GB public network transfer (egress) per project per month**; over it, the compute is suspended and requests fail until the next billing period | https://neon.com/docs/introduction/plans |
| | 10 branches per project; 3 root branches (a snapshot restore creates one) | https://neon.com/docs/introduction/plans |
| | **Instant restore (PITR): up to 6 hours, limited to 1 GB of change history**; **1 manual snapshot**; no scheduled backups on Free | https://neon.com/docs/introduction/plans |
| | Monitoring 1 day; no spending notifications; no IP Allow (Scale only); no compliance certifications, no uptime SLA, community support | https://neon.com/docs/introduction/plans |
| | When compute hours or egress run out: suspended until the next period; Neon's own way back sooner is upgrading to Launch (needs a payment method: **not allowed by the $0 rule**). No limit deletes data | https://neon.com/docs/introduction/plans |
| | TLS required on every connection; `sslmode=verify-full` recommended (with `sslrootcert=system` on libpq 16+); Neon's proxy terminates TLS, so `pg_stat_ssl` shows `ssl = false` even on an encrypted session | https://neon.com/docs/connect/connect-securely |
| | The project role (`neondb_owner`) is a member of `neon_superuser` with **BYPASSRLS**, CREATEROLE, CREATEDB; roles created with SQL get none of that; Neon accepts only plaintext passwords in SQL (`\password` fails) | https://neon.com/docs/manage/roles |
| Resend Free (email, later, M11) | **100 emails a day and 3,000 a month**, sent and received both count; each To/CC/BCC recipient counts; the day is the UTC calendar day; over quota the API answers 429 and does not queue or retry | https://resend.com/docs/knowledge-base/account-quotas-and-limits |
| | 10 requests a second per team; 3 verified domains; email data kept 30 days; bounce rate under 4% and spam rate under 0.08% or sending may pause | https://resend.com/docs/knowledge-base/account-quotas-and-limits |
| Google Calendar API (later, behind a flag) | Standard Tier (default, never charges): **10,000 requests a minute per project, 600 a minute per user per project**; 403/429 `usageLimits` when exceeded; Standard Tier limits are enforced on all projects from 2027-04-01 | https://developers.google.com/workspace/calendar/api/guides/quota |
| Google OAuth (Calendar consent) | An app that asks for a sensitive or restricted scope without completing verification shows an "unverified app" screen and is capped at **100 new users in total** | https://support.google.com/cloud/answer/7454865 |
| GitHub Pages (the v1.1.1 rollback target) | 1 GB site, **100 GB a month soft bandwidth**, 10 builds an hour soft; not meant for commercial SaaS | https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits |

## 2. What each limit means for MedBridge

| Limit | Effect on MedBridge | Mitigation at $0 (decided) |
|---|---|---|
| 15-minute spin-down, about 1 minute to wake | The first person after a quiet spell waits about a minute; a call through the `/api/*` rewrite may get Render's waiting page (HTML) or a 502 instead of JSON | Already handled in the SaaS: plain-words waiting state and the host 502/HTML/60 s timeout messages (docfix d9770ce). Accept the wait; tell clinics about it in onboarding text later |
| Keep-warm pinger | **Not used.** Render's Acceptable Use Policy forbids attempts to "bypass, circumvent, or defeat any access or usage restrictions" (https://render.com/acceptable-use), and Render support says keeping free services running continuously "with any workaround is likely to cause issues" (https://community.render.com/t/cron-job-doesnt-spins-up-server/21147). It would also keep Neon awake all month (0.25 CU x 744 h = 186 CU-hours, above the 100 allowed), so the database would be suspended in the second half of the month | No pinger, no cron hitting the API, no uptime monitor at short intervals. `post-production-checks.sh` is run by hand only |
| 750 instance hours | One always-on API uses at most 744 hours (31 days). Two free web services in one workspace could run out | Production gets its **own** Render workspace with only `medbridge-saas-api` (and the static site, which uses no instance hours) |
| 5 GB bandwidth a month (Hobby) | Shared by the static site and the API. The patient page loads about 2 MB of scripts before compression (measured on the `build:demo` output, 2026-12-18), so roughly a few thousand first visits a month before the free amount is used; repeat visits are mostly cached. Overuse with no card suspends **every** free service of the workspace until the next month | `/assets/*` immutable cache headers and the app-shell service worker keep repeat visits small; watch Render > Billing > Monthly Included Usage weekly; if it passes 60% before day 20, the owner decides (for example, roll back to v1.1.1 on GitHub Pages for the rest of the month) |
| 500 pipeline minutes | Each API build with the model fetch takes several minutes; frequent deploys could disable builds for the month (the running service stays up) | Manual deploys only (`autoDeployTrigger: off`), `buildFilter` on both services, no PR previews |
| HTTP health check | Render probes every few seconds. An HTTP check on `/api/v2/health` reads the database each time, so Neon could never scale to zero while the API is awake | `render.production.yaml` sets **no** `healthCheckPath`: Render uses the TCP probe. The start command still proves the database (migrations fail without it) and `post-production-checks.sh` reads `/api/v2/health` after each deploy |
| Neon 100 CU-hours | The database runs only while queries come in, plus 5 minutes. Busy all day, every day, it would need 186 CU-hours at 0.25 CU; at autoscaling up to 2 CU it would burn up to 8 times faster. Out of hours = database suspended until next month, the API answers "not available" | Set the production compute to **0.25 CU minimum and 0.25 CU maximum** (runbook N2); the API opens one short connection per request and keeps no idle pool (`db.py`), so nothing holds Neon awake; check Neon > Usage weekly (Free has no spending alerts); expected synthetic-scale use is far below the limit |
| Neon 1 GB storage | The fully seeded synthetic database is 13 MB (measured locally 2026-12-18). The audit log grows with use. Over 1 GB, writes fail (reads still work) | Watch Neon > Storage monthly; at 70%, the owner decides on archiving old audit rows to an encrypted export. Delete unused Neon branches (they count) |
| Neon 5 GB egress | Every query result the API reads from Neon crosses the public internet (Render and Neon are different providers), and every `pg_dump` counts | Weekly backups only (a synthetic-size dump is under 1 MB); no analytics exports from production |
| Neon 6-hour instant restore, 1 snapshot, no scheduled backups | A mistake found the next day cannot be undone inside Neon | **Owner-held encrypted backups** (`scripts/prod/backup.sh`, weekly and before every deploy and migration), monthly restore drill, retention policy (PRODUCTION-BACKUPS.md). Take the one manual Neon snapshot right before each production deploy (it replaces the previous one) |
| Neon open to the internet (no IP Allow on Free) | Anyone may try to connect; only a valid password gets in, over TLS | Long generated passwords from the Neon Console only; `sslmode=verify-full` and `channel_binding=require`; the API uses `mb_owner` (no BYPASSRLS); backups use the read-only `mb_backup`; rotate on any doubt (PRODUCTION-DATA-PROTECTION.md K5) |
| Neon owner has BYPASSRLS | A session that forgot `SET ROLE` would see every row (on Render it sees none) | `scripts/prod/neon-owner.sql`: production owner `mb_owner` without BYPASSRLS, checked by `scripts/prod/rls-check.sql` |
| Resend 100 a day / 3,000 a month, UTC day | Sign-in and invitation emails would stop for the rest of the UTC day (05:30 IST reset) once 100 are sent | Email stays OFF on production (`SAAS_EMAIL_SENDER=none`) until the owner approves Resend (D3). The mailer already caps at 100 a day and 3,000 a month with 20 kept for sign-in emails (`flags.py` `SAAS_EMAIL_DAILY_CAP`, `SAAS_EMAIL_MONTHLY_CAP`, `SAAS_EMAIL_AUTH_RESERVE`) |
| Google Calendar quotas and the 100-user cap | Quotas are far above MedBridge's scale; the unverified-app cap of 100 new users would block doctors beyond 100 | Calendar stays OFF (`SAAS_FLAG_GOOGLE_CALENDAR=off`). Before turning it on for real doctors: OAuth verification (needs a privacy policy URL and Search Console ownership) |
| No SLA, no compliance certifications (Render free, Neon Free) | Fine for synthetic data and a soft launch; not a basis for real patients' records | Real patient onboarding stays OFF (owner rule 2026-12-18). Owner decision D4 before any real person's records. MedBridge makes no HIPAA, DPDP, ABDM or clinical compliance claim |

## 3. Reliability notes

* Expected outages a person may see: the one-minute wake-up; a Render restart at any time (a request in
  flight at that moment fails and the person tries again); Neon or Render maintenance; suspension when a monthly
  limit runs out (until the 1st of the next month).
* The device records of v1.1.1 never depend on any of these services: they stay in the browser on
  `https://medbridge.rsprsai.com` whatever happens to Render or Neon.
* The fastest recovery for the web is the v1.1.1 rollback build on the same address (PRODUCTION-CUTOVER.md
  section 6), about 10 minutes; the full path (DNS back to GitHub Pages) is about 40 minutes plus DNS caches.
* There is no automatic alerting at $0 beyond Render's own emails (deploy failures, usage near limits). The
  owner runs `scripts/prod/post-production-checks.sh` after each deploy and weekly.
