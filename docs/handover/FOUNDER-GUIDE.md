# MedBridge founder guide: hosting, upkeep and handover (release M17)

This page is for the owner, or anyone taking over MedBridge without a software background. It says where everything lives, what it costs, how to keep it running, and how to hand it on. What MedBridge is and its roadmap are on the [README](../../README.md). Detailed developer pages are linked; this page does not repeat them.

> Never paste a password, key, code, connection string or backup passphrase into chat, an issue, a commit or a document. They live only in the provider dashboards and in the owner's own password manager.

## 1. Where everything is

| What | Where | Plan |
|---|---|---|
| Code | GitHub, `Ramakrishnachepuri/medbridge-ai`. Production code is branch `saas-production` (now `fc95271`, M17) | Free (public repository) |
| Web site | Render static site `medbridge-web`, shown at https://medbridge.rsprsai.com | Free |
| API (server) | Render web service `medbridge-saas-api`, Singapore region, reached at `https://medbridge.rsprsai.com/api/v2` | Free instance |
| Database | Neon PostgreSQL 16, AWS Singapore, 92 tables | Free |
| Email | Resend | Free |
| Domain name | `rsprsai.com` at Namecheap; the `medbridge` record points to Render | Owner's existing domain |
| Google sign-in | The owner's Google Cloud project, without billing | Free |
| AI | Groq, sample accounts only | Free plan |

Branch `main` holds the older v1.1.1 app and its tag. Do not change it as part of SaaS work.

## 2. Free plan limits that matter

Read from the providers' official pages on **2026-12-25**. Prices and limits change, so check again before any decision.

| Provider | Limit on the free plan | What it means for MedBridge | Source |
|---|---|---|---|
| Render web service | Free instance, 512 MB; sleeps after a quiet spell and takes about a minute to wake | The first visitor after a quiet time waits about a minute | https://render.com/pricing and https://render.com/docs/free |
| Render Hobby workspace | 5 GB bandwidth a month included, 500 build minutes a month, 1 team seat, 7 days of logs, 5 builds kept for instant rollback | Enough for a small pilot; frequent deploys use build minutes | https://render.com/pricing |
| Neon Free | 100 CU-hours of compute a month per project, 1 GB storage per project, 5 GB data transfer a month, sleeps after 5 minutes idle, instant restore up to 6 hours or 1 GB of changes, 1 snapshot | Over the compute or transfer limit, the database pauses until next month. Over 1 GB, new writes fail. No data is deleted | https://neon.com/pricing |
| Resend Free | 100 emails a day, 3,000 a month, 3 domains, 30 days of email history | Sign-in codes and invitations stop for the rest of the UTC day after 100 | https://resend.com/pricing |

Earlier detail and how MedBridge lives within them: [PRODUCTION-LIMITS.md](PRODUCTION-LIMITS.md) (read 2026-12-18).

## 3. Deploying a new release

A release goes live only after the owner approves the exact commit and a time window in writing.

1. A developer finishes work on a release branch and CI passes three times (GitHub > Actions > CI). You should see every job with a green tick.
2. Take an encrypted backup (section 5, steps 1 to 4). You should see `backup OK` with the expected table count (92 today).
3. Neon Console > your project > Backup & Restore > Create snapshot. You should see a new snapshot with today's time. It replaces the previous one.
4. The developer moves `saas-production` to the approved commit (fast-forward only).
5. Render > `medbridge-saas-api` > Manual Deploy > Deploy latest commit. Wait until the status says **Live** and the commit matches.
6. Render > `medbridge-web` > Manual Deploy > Clear build cache and deploy. Wait for **Live**.
7. The developer runs `scripts/prod/post-production-checks.sh`. You should see every check pass (M17: 140 of 140).
8. Open https://medbridge.rsprsai.com in a private window and sign in with a pilot account. You should see your workspace.
9. Take a post-deploy backup (section 5).

**Never press Blueprint Sync (Manual Sync) in Render.** Auto Sync is off on purpose. A sync could overwrite live settings such as the email sender and the pilot list.

## 4. Rolling back

If something is wrong after a deploy:

1. Render > `medbridge-saas-api` > Events > find the previous good deploy (for M17 that is `86c4b9e`, release M16) > Rollback. Wait for **Live**.
2. Do the same for `medbridge-web`.
3. Run the post-production checks again. You should see them pass.

M17 added no database change, so rolling back is code only. What changes for people after a rollback is listed in [M17-RELEASE.md](M17-RELEASE.md). If a release ever includes a migration, read its release page first: [M15-RELEASE.md](M15-RELEASE.md) shows the pattern.

## 5. Backups and recovery

Full steps: [PRODUCTION-BACKUPS.md](PRODUCTION-BACKUPS.md). Overview: [BACKUP-AND-RESTORE.md](BACKUP-AND-RESTORE.md).

1. On your computer, open a terminal in the repository.
2. Run `bash scripts/prod/backup.sh ~/mb-prod-backups`. It asks for the backup connection and passphrase from your password manager (typed, not shown).
3. You should see a last line `backup OK` with 92 tables and the path of the new `.dump.enc` file.
4. Copy the backup folder to a second private place you control, such as an encrypted USB disk.
5. Check a backup without a database: `bash scripts/prod/verify-backup.sh <file>.dump.enc`. You should see it pass.
6. Once a month, do the restore drill in PRODUCTION-BACKUPS.md section 6.

When to back up: weekly, before every deploy, and before any manual change in Neon.
If data is lost or damaged: follow PRODUCTION-BACKUPS.md section 7. Neon's own instant restore only reaches back 6 hours on the free plan.

## 6. Looking after it each month

1. **Render > medbridge-saas-api > Metrics.** Check it is Live and not suspended.
2. **Render > Workspace > Billing or Usage.** Bandwidth and build minutes should be well under 5 GB and 500 minutes.
3. **Neon Console > project > Usage.** Compute under 100 CU-hours, storage under 1 GB, transfer under 5 GB. At 70% of any, plan an upgrade or clean-up.
4. **Resend > Usage.** Emails well under 3,000 a month.
5. **GitHub > Actions.** Run CI on `saas-production` once (Run workflow). All jobs should pass.
6. Take the weekly backups and the monthly restore drill.
7. Routine developer tasks (dependency updates, key changes, flags): [MAINTENANCE.md](MAINTENANCE.md).

## 7. Handing over to a new developer or company

1. Give them this page, [README.md](README.md) (the developer index) and [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md).
2. Add them to GitHub, Render, Neon and Resend with their own login. Never share yours.
3. Transfer each account when ownership moves: GitHub repository transfer, Render workspace owner, Neon project transfer, Resend team owner, Google Cloud project owner, and the domain at Namecheap. Details: [SOURCE-HANDOVER.md](SOURCE-HANDOVER.md).
4. Change every key and password after the handover (MAINTENANCE.md lists them).
5. Ask them to run the local demo first ([TRY-IT-LOCALLY.md](TRY-IT-LOCALLY.md)) and CI once.
6. Keep the rules: sample data only, no compliance claims, owner approval before each production deploy.

## 8. Growing beyond the free plans (estimates)

These are **estimates** built from the providers' published prices read on 2026-12-25. They are not quotes. MedBridge is on $0 today and nothing here has been bought.

| Step | What changes | Estimated monthly cost |
|---|---|---|
| Today: pilot | All free plans | $0 |
| No more sleeping server | Render instance 0.5 CPU, 512 MB at $7; Neon Launch with the database always on at 0.25 CU (about 183 CU-hours at $0.106) plus 1 GB storage at $0.35 | about $7 + $20 = **about $27** |
| Small clinics in daily use | Render Pro workspace $25 plus a 1 CPU, 2 GB instance $25; Neon Launch (Neon's own example for a small always-on SaaS is $26); Resend Pro $20 for 50,000 emails | about **$96** |

Sources: https://render.com/pricing, https://neon.com/pricing, https://resend.com/pricing (all read 2026-12-25).

Money alone is not enough for real patients. Real patient data also needs legal terms reviewed by a lawyer, a privacy review, a security review, reviewed Telugu and Hindi text, and provider plans that offer the agreements real health data needs. Neon states HIPAA is offered on its Scale plan and Render on its Scale plan; MedBridge has not taken either and claims no compliance. What to change at each growth step: [SCALING.md](SCALING.md).
