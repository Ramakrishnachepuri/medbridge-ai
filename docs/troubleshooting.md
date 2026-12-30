# Troubleshooting

Common problems with MedBridge SaaS and what to do. Checked against branch `saas-rc-cleanup` on 2026-12-29. For operators, deeper runbooks are in `docs/handover/` (RECOVERY.md, MAINTENANCE.md, PRODUCTION-BACKUPS.md).

## For people using MedBridge

| Problem | What to do |
|---|---|
| The first page or sign-in is slow, or shows a "waking up" message | The free hosting sleeps after a quiet period and the database scales to zero. The first request wakes both; wait a few seconds and it continues by itself. |
| The emailed code does not arrive | Check spam. Use only the newest code (an earlier one stops working). A new code can be asked for only after a short wait. During the pilot the service has a daily email budget; if it is used up, try again the next day or ask the platform team. |
| "Please confirm it is you" for something you just did | Sensitive actions need a fresh check within 5 minutes. Enter your authenticator code (or the emailed code in the pilot). |
| Signed out unexpectedly | Sessions end after 30 minutes without activity or 12 hours in total, and when you sign out on another device or an admin resets your sign-in. Sign in again. |
| Lost authenticator | Use **Forgot** on the sign-in page. Recovery completes after a waiting period (24 hours by default). Staff can also ask their clinic admin or a platform admin to reset sign-in. |
| "Continue with Google" says it could not sign you in | Google sign-in may be off, or the address is not allowed (pilot allow-list), or the address already has a MedBridge account that must be linked first: sign in with that account, then link Google. The message is neutral on purpose. |
| A part of a record says it "could not be opened" | One stored value could not be decrypted (for example written by an older build). The rest of the screen works; report it to the platform team. |
| A feature mentioned in a guide is missing | It is behind a flag that is off on this site. |
| A doctor does not appear in the directory | Only verified doctors with open times are listed. |

## For operators

| Symptom | Likely cause and fix |
|---|---|
| API does not start after an environment change; Render keeps the previous deploy | A flag or setting failed validation at start-up (`FlagError`, `AdapterConfigError`, `prod_guard` refusal). The log names the variable. Fix the value in the dashboard and redeploy. Common cases: a flag on without its required settings (Google without `SAAS_GOOGLE_CLIENT_ID`, passkeys without `SAAS_WEBAUTHN_RP_ID`, open pilot without `SAAS_PILOT_UNTIL`), `GEMINI_API_KEY` set, a paid adapter selected, `SAAS_MESSAGING_PRICE_CENTS` not 0. |
| A flag turned itself off | A Blueprint sync restored the value pinned in `render.production.yaml`. Turn flags on in the dashboard with Save only. |
| `restore_pending` on every request | The database was restored from a backup and is sealed. Run `scripts/review-replay.sh` with the newest ledger, then restart the API. |
| `migration ... changed after it was applied` | A migration file was edited after it ran. Never edit an applied migration; add a new one. |
| Database connection refused with TLS errors | Production needs `SAAS_DB_SSLMODE=verify-full` and `SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt`; `disable`, `allow` and `prefer` are refused. |
| Email stops part way through the day | A cap was reached (`SAAS_EMAIL_DAILY_CAP`, the pilot `SAAS_EMAIL_DAILY_BUDGET`, or the monthly guard). Sign-in codes keep a reserve. |
| Per-IP limits hit everyone at once | The client IP is read only from trusted proxies (`SAAS_TRUSTED_PROXIES`, `SAAS_CLIENT_IP_HEADER`, `SAAS_REWRITE_PROXIES`). Check that Render's outbound range still matches `SAAS_REWRITE_PROXIES`. |
| Post-production checks fail on the CSP | A build with `VITE_TURNSTILE_SITE_KEY` adds Cloudflare to the CSP by design; use the check script version that expects it. |
| Local tests fail with "GEMINI_API_KEY is set" | Unset provider keys in the shell that runs the tests; the API refuses some keys by design. |
| Local `tests_saas` fail with "permission denied to grant role mb_app" after a superuser run | Database roles are cluster-wide. Run the non-superuser mode on a fresh PostgreSQL cluster, as CI does. |
| Local scripts cannot find PostgreSQL or Playwright | Set `MB_TOOLS_DIR` (folder with `pg/bin`, `venv`, `pw`) and `MB_LOCK_FILE` for `scripts/demo/capture.sh`, `scripts/prod/rehearse-local.sh` and `scripts/rollback/rehearse-local.sh`. |
