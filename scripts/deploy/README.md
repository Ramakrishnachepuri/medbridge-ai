# scripts/deploy: coordinated deploy of the release candidate on top of saas-production 4a35085

Documentation for every step is in docs/deploy/ (start with DEPLOY-PLAN.md and DEPLOY-CHECKLIST.md). Nothing here changes production by itself.

| File | What it is | Where it runs |
|---|---|---|
| verify-post-migration.sql | read-only checks after the migrations (ledger, tables, counts, admin lock, registration switch) | owner terminal with the mb_backup login, deploy step D2; also in the rehearsal |
| prod-readonly-smoke.sh | release-specific public smoke: GET, HEAD, OPTIONS and two refused POSTs without a session; no credentials | agent, deploy step E2 and gate G9; `API=... WEB='' ORIGIN=... EXPECT_ENV=test EXPECT_OPEN_PILOT=off` for a local API |
| rehearsal/run-all.sh | full LOCAL rehearsal: integrity, backward compatibility, smokes, migration locks and timing, idempotency, forced failure, encrypted backup and restore, code and schema rollback | a developer machine with PostgreSQL 16; `OLD_DIR=<4a35085 checkout> RC_DIR=<RC checkout> bash scripts/deploy/rehearsal/run-all.sh` |
| rehearsal/rh.sh | the rehearsal phases (pg-start ... pg-stop) used by run-all.sh | same |
| rehearsal/run-locked.sh, phase-8b.sh, cleanup.sh | lock wrapper for a shared machine (REH_LOCK), the refresh 403 probe phase, cleanup by PID | same |
| rehearsal/*.py | dbstate (integrity snapshot), miglocks (per-migration time and locks), apismoke (API smoke, session reuse), compare (verdicts), integrity_csv (per-table file), refprobe (Origin allow-list probe) | same |
| migscan.py | statement-level scan of migrations 0057 to 0070 against the 0056 schema (`OLD_DIR=... RC_DIR=... python scripts/deploy/migscan.py`) | anywhere |
| render_pdf.py | renders a docs/deploy markdown file to PDF with Noto Sans (`NOTO_DIR=<noto font dir> python scripts/deploy/render_pdf.py <in.md> <out.pdf> "<title>"`) | anywhere with reportlab |

Rehearsal environment variables: OLD_DIR and RC_DIR (required), REH_PG_BIN (PostgreSQL 16 bin directory), REH_PY (Python with the backend requirements), REH_WORK (throwaway directory for the cluster, keys, dumps and tokens, default /tmp/mb-rehearsal, removed by `rh.sh pg-stop`), REH_OUT (results, default rehearsal/out, git-ignored), REH_PORT (default 56730). The rehearsal uses synthetic data, 127.0.0.1 only, SAAS_ENV=test and random per-run secrets that never leave REH_WORK.
