# MedBridge SaaS: security backlog (open items after M2)

Items found during M1/M2 review that are known, not fixed in M2, and must be decided before any
real (non-synthetic) data. Nothing here is deployed; all data is synthetic.

| # | Finding | Impact | Current mitigation | Proposed fix |
|---|---|---|---|---|
| S1 | **The table owner or a superuser can disable the audit triggers.** `ALTER TABLE audit_log DISABLE TRIGGER ...` (or `session_replication_role = replica`) by the owner/superuser turns off append-only and chaining; rows can then be changed or deleted. | The in-database chain is tamper-evident only against roles below the owner. | The API never connects as owner for requests (`SET LOCAL ROLE mb_app/mb_ai/mb_auth`); `audit_verify.py` re-computes every hash independently. | Run migrations with a separate owner login that the API never holds; ship audit rows off the database (log drain or WORM bucket) and anchor them; alert on `ALTER TABLE ... TRIGGER` via `pgaudit` if the host allows. |
| S2 | **Tail truncation is undetectable without an external anchor.** Deleting the newest N audit rows leaves a valid chain; `audit_verify.py` cannot tell from inside the database. | Loss of the most recent events would go unnoticed. | `audit_verify.py --anchor ID:HEX` detects it when an (id, row_hash) pair was copied out earlier. | Periodically export the head (id, row_hash) to storage outside the database (job + free object storage or a signed commit), and verify against it. |
| S3 | **`tenants.is_synthetic` defaults to TRUE.** Fail safe on purpose (anything not marked real is treated as synthetic and is never exportable). A real tenant must be created with `is_synthetic = false` explicitly, and the flag can never change afterwards. | A real clinic created with the default would be locked as synthetic (its records excluded from exports, refused by the API in prod). | Trigger refuses switching; API refuses synthetic tenants in prod (`environment_mismatch`). | Real-tenant onboarding (MVP) must set `is_synthetic = false` in the same statement; add an onboarding test. |
| S4 | **Migration 0004 was edited after its first local commit (before publish).** `doctor_can_approve` gained care-grant and live-consent checks and clearer sign errors. Nothing had been pushed or applied outside throwaway test databases, so the checksum-drift rule was not violated in any shared environment. | Any local database built from the earlier 0004 refuses to migrate (checksum drift). | `migrate.py` refuses drift loudly. | Rebuild local databases (`--reset`, dev/test only). From the first push of `saas-m2`, 0001-0009 are frozen; changes go in new migrations. |
| S5 | **SECURITY DEFINER helpers rely on a superuser owner** (bypass of FORCE RLS). On a non-superuser owner (Render Postgres) they would run under RLS. | Not deployable as is on Render. | CI and local use a superuser owner. | M3 track's `mb_definer` design (draft in the M3 workspace). Its migrations take numbers 0010 and up. |
| S6 | `*_enc` columns hold plain UTF-8 bytes (synthetic only). | No encryption at rest for clinical text. | Synthetic data only; disk encryption of the host. | API-side envelope encryption with a KMS-held key before real data. |
| S7 | Refresh token in the JSON body, kept in memory by the web client. | XSS could read it. | Short access JWT (10 min), refresh rotation with reuse detection. | httpOnly, SameSite cookie on the API domain. |
| S8 | Demo signature on notes and prescriptions is a SHA-256 content hash, not a legal e-signature. | Not valid for dispensing. | Watermark "DEMO ONLY - NOT A VALID PRESCRIPTION" on every PDF; label in UI and API. | A qualified signing service is out of scope ($0 rule) and needs legal review. |
| S9 | Groq (external) is allowed in dev/demo for synthetic text. | A misconfigured env with real data would be refused by the privacy guard and by the tenant/env checks, but this is one more external path. | Privacy guard + `environment_mismatch` + no key in CI. | Remove the Groq adapter before any real tenant exists, or gate it behind a build flag. |

## Fixed in M2 (for the record)

- Audit chain v1 did not hash every column and joined fields without separators: v2 (0006) hashes
  every column, length-prefixed, including id and prev_hash. See the corrected claim in
  `docs/saas-m1.md`.
- TOTP secrets now encrypted at rest (AES-GCM, `SAAS_TOTP_KEY`, required in demo/prod).
- Approval needs an active care grant and a live telemedicine consent at the moment of approval.
- Re-saving a simulated draft with unchanged text no longer counts as a doctor edit (JSON content
  compare in 0008).
