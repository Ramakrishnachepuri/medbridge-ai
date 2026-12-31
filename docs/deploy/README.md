# docs/deploy: deployment package for the release candidate (RC) on top of saas-production 4a35085

Prepared 2026-12-30 CST. Documentation and local rehearsal only; nothing here has changed production. The RC SHA is the candidate 7e61937 and stays a PLACEHOLDER until integration publishes its RC-CANDIDATE note.

| Document | Use |
|---|---|
| DEPLOY-PLAN.md | the plan: what changes, environment, roles, gates, window, step tables with times, external services, abort rules, owner decisions |
| DEPLOY-CHECKLIST.md | tick boxes for the window: owner and agent steps, verify commands, abort criteria, per-step and total times |
| POST-DEPLOY.md | automated smoke, security checks, real-device checks per workspace and language, free monitoring, sign-off sheet |
| ROLLBACK.md | rollback options R1 to R5 with decision tree and timings |
| BACKUP-RECOVERY.md | encrypted backups, Neon snapshot, restore drill (decision D-6), retention |
| RELEASE-MANIFEST.md | commits, CI, migration checksums, diff stat, dependencies, visible changes, approvals and owner decisions, DNS items |
| REHEARSAL-RESULTS.md | local rehearsal verdicts and timings on 7e61937, refresh 403 root cause, repeat with the committed scripts |
| BACKWARD-COMPAT.md | migration-by-migration compatibility, sessions, measured lock modes, risks |
| evidence/ | raw rehearsal output: logs, results, per-table integrity, lock measurements, checksums, diff stat |
| pdf/ | the documents above rendered with scripts/deploy/render_pdf.py |

Scripts: scripts/deploy/ (README.md there).
