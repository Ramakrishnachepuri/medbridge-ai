# MedBridge SaaS: what to change at each growth step

Updated 13 December 2026 (M3). Today: review only, synthetic data, $0. Every step below that costs
money needs the owner's approval first; nothing here is a commitment. Numbers are planning guides,
not measurements.

| Step | Trigger | What changes | Cost |
|---|---|---|---|
| 0. Review (now) | invite-only testers | Render free: static site + 1 API instance (512 MB, sleeps after 15 minutes) + free PostgreSQL 16 (1 GB, 30-day expiry, no backups). Daily encrypted `pg_dump` kept 7 days as a GitHub artifact | $0 |
| 1. Always-on demo | demos where a one-minute wake-up is not acceptable | keep free, or move the same Docker images to an always-free VM ([PROVIDER-SWITCH.md](PROVIDER-SWITCH.md)); check first whether its sign-up asks for a card. No code change | $0 or approval |
| 2. Pilot with real data | legal, DPA, VAPT and restore-tested backups done (roadmap Pilot gate) | managed PostgreSQL in India with point-in-time recovery and encryption at rest; separate prod environment; real email provider over HTTP; secrets in a key manager; error monitoring; `SAAS_ENV=prod` (local auth refused by design) | paid, approval |
| 3. Several clinics | sustained concurrent users, p95 latency rising | 2+ API instances behind the host's load balancer (the API is stateless; rate limits are already in the database); connection pooler (PgBouncer, transaction mode, works with `SET LOCAL`); CDN for static (already) | paid |
| 4. Heavy AI or files | scribe and documents in real use | audio and documents in object storage (S3-compatible, India region) with signed URLs; a background worker for transcription and PDF jobs (`mb_job` role exists); queue in PostgreSQL first (`SKIP LOCKED`), Redis only if needed | paid |
| 5. Large scale | database CPU or size limits | read replica for reporting; partition `audit_log` by month (hash chain per partition plus anchors); archive old audit partitions; per-region deployments for data residency | paid |

## Things that already scale and must be kept

- Row Level Security with `SET LOCAL` per transaction: safe with a transaction-mode pooler.
- Tenant id on every tenant table and the FORCE RLS rule; the `mb_definer` exemption for owner jobs.
- Plain Docker images and plain `pg_dump`: any step can change host without code changes.

## Things to change before step 2 at the latest

- The API connects as a dedicated login role, not the database owner.
- A real identity provider or a hardened auth provider; the local provider refuses `prod`.
- Key rotation jobs for `SAAS_TOTP_KEY` and `SAAS_FIELD_KEY` (re-encryption; not written yet).
- Backups: provider PITR plus the existing export, with a restore drill every quarter.
- Web app and API on one site (custom domain) so the refresh cookie can be `SameSite=Strict` and is
  not affected by third-party cookie blocking.
