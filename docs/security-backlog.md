# MedBridge SaaS: security backlog (open items after the pre-M3 hardening pass)

Items found during M1/M2 review that are known and must be decided before any real
(non-synthetic) data. Nothing here is deployed; all data is synthetic. The hardening pass
(branch `saas-hardening`, 13 December 2026) closed S5, S6 (for the threat it covers, see below)
and S7; they are listed under "Fixed in the hardening pass" with what remains.

| # | Finding | Impact | Current mitigation | Proposed fix |
|---|---|---|---|---|
| S1 | **The table owner or a superuser can disable the audit triggers.** `ALTER TABLE audit_log DISABLE TRIGGER ...` (or `session_replication_role = replica`) by the owner/superuser turns off append-only and chaining; rows can then be changed or deleted. | The in-database chain is tamper-evident only against roles below the owner. | The API never connects as owner for requests (`SET LOCAL ROLE mb_app/mb_ai/mb_auth`); `audit_verify.py` re-computes every hash independently. | Run migrations with a separate owner login that the API never holds; ship audit rows off the database (log drain or WORM bucket) and anchor them; alert on `ALTER TABLE ... TRIGGER` via `pgaudit` if the host allows. |
| S2 | **Tail truncation is undetectable without an external anchor.** Deleting the newest N audit rows leaves a valid chain; `audit_verify.py` cannot tell from inside the database. | Loss of the most recent events would go unnoticed. | `audit_verify.py --anchor ID:HEX` detects it when an (id, row_hash) pair was copied out earlier. | Periodically export the head (id, row_hash) to storage outside the database (job + free object storage or a signed commit), and verify against it. |
| S3 | **`tenants.is_synthetic` defaults to TRUE.** Fail safe on purpose (anything not marked real is treated as synthetic and is never exportable). A real tenant must be created with `is_synthetic = false` explicitly, and the flag can never change afterwards. | A real clinic created with the default would be locked as synthetic (its records excluded from exports, refused by the API in prod). | Trigger refuses switching; API refuses synthetic tenants in prod (`environment_mismatch`). | Real-tenant onboarding (MVP) must set `is_synthetic = false` in the same statement; add an onboarding test. |
| S4 | **Migration 0004 was edited after its first local commit (before publish).** `doctor_can_approve` gained care-grant and live-consent checks and clearer sign errors. Nothing had been pushed or applied outside throwaway test databases, so the checksum-drift rule was not violated in any shared environment. | Any local database built from the earlier 0004 refuses to migrate (checksum drift). | `migrate.py` refuses drift loudly. | Rebuild local databases (`--reset`, dev/test only). From the first push of `saas-m2`, 0001-0009 are frozen; changes go in new migrations. |
| S8 | Demo signature on notes and prescriptions is a SHA-256 content hash, not a legal e-signature. | Not valid for dispensing. | Watermark "DEMO ONLY - NOT A VALID PRESCRIPTION" on every PDF; label in UI and API. | A qualified signing service is out of scope ($0 rule) and needs legal review. |
| S9 | Groq (external) is allowed in dev/demo for synthetic text. | A misconfigured env with real data would be refused by the privacy guard and by the tenant/env checks, but this is one more external path. | Privacy guard + `environment_mismatch` + no key in CI. | Remove the Groq adapter before any real tenant exists, or gate it behind a build flag. |
| S10 | **v1 recorded artifacts name `qwen2.5:3b`.** `data/recorded/assistant-recorded.json` (copied to `frontend/public/demo-data/`, so shipped with the v1 demo) and `docs/eval/results-ollama.json` are historical v1 recordings made with Qwen2.5-3B (Qwen Research Licence, non-commercial). | Shipping outputs of a non-commercial model in a commercial product conflicts with the provider review. | M2 changed every default (`OLLAMA_MODEL`, `.env.example`, docker-compose) to `qwen3:4b` and the SaaS local adapter refuses the model. The recordings were left as is: rewriting them would falsify what was run, and regenerating them is outside M2's frozen scope. | Before any commercial launch: re-record with Qwen3 (Apache-2.0) or remove the recorded mode from the v1 demo. Needs an owner decision. |
| S11 | Drug names in generated notes are not cross-checked against the transcript (the unit-aware number check covers numbers and units only). | A model could swap one medicine for another. | Doctor review and sign; prescriptions are separate, checked records. | Add a drug-name cross-check against the catalogue and the transcript before a real model is enabled. |
| S12 | **Field-key rotation and KMS.** `SAAS_FIELD_KEY` (and `SAAS_TOTP_KEY`) are single app-held keys from the environment; there is no re-encryption job and no key versioning beyond the `f1` prefix. | Rotating a key today makes stored values unreadable; a leaked environment exposes both data and key. | Keys only in the host's secret store; synthetic data only; values bound to column and patient (AAD). | Add a key id to the format (`f2` + key id), a re-encryption job, and envelope encryption with a KMS-held key before real data (a free KMS option needs an owner decision). |
| S13 | **Dependency advisories without a fix.** chromadb 1.5.9 (4 advisories) and orjson 3.13.0 (4) are the latest releases and still affected. | Legacy v1 backend only (local Docker mode). | Not installed by the hosted or SaaS API; chromadb runs in-process with no server. `docs/security/dependency-audit.md`. | Re-check before any release that ships the legacy backend; replace Chroma/LangGraph there if no fix appears. |
| S14 | **Review sign-in has no email factor.** Review accounts use password + TOTP (two factors) because Render free blocks SMTP. | Weaker than the production design (email code + TOTP for clinicians). | Invite-only, five synthetic accounts, rate limits, uniform errors, one-time enrolment page. | Production keeps the full flow; `review.py` is mounted only when `SAAS_ENV=review`. |

## Session persistence (M9, owner decision DEC-7, 15 December 2026)

- **Stay signed in after a reload, safely.** Access token and CSRF value in memory only; refresh token
  only in the `mb_refresh` cookie (`HttpOnly; Secure; Path=/api/v2/auth`, SameSite `Strict`, or `None`
  + `Partitioned` when web and API are two sites). After a reload the page asks
  `POST /api/v2/auth/session` (Origin must be allow-listed; missing Origin refused) for the CSRF value
  of its cookie, then refreshes. Rotation on every refresh with reuse detection, idle timeout 30 min
  (`SAAS_SESSION_IDLE_S`), absolute 12 h, server-side logout (access token or cookie + CSRF), "sign out
  everywhere else", and the 5-minute fresh identity check now also guards device revoke and sign out
  everywhere else. No token in localStorage, sessionStorage, IndexedDB or Cache Storage (source test,
  bundle guard, e2e storage scan). Design, threats and tests:
  [security/session-persistence.md](security/session-persistence.md). No migration was needed.
- **Remaining (S15):** browsers that block every third-party cookie (Safari's default) cannot keep a
  cross-site refresh cookie at all: on the two-`onrender.com` review site they sign in again after a
  reload, as before. Fix: one site for web and API (custom domain or a same-origin `/api` proxy), then
  `SAAS_COOKIE_SAMESITE=strict`. Needs an owner decision (a domain costs money; a Render static-site
  rewrite to the API is untested).

## Fixed in the hardening pass (13 December 2026)

- **S7 (refresh token).** The refresh token is no longer in any JSON body. It lives in an
  httpOnly, Secure cookie (`mb_refresh`, SameSite strict by default, `Path=/api/v2/auth`), and
  `/auth/refresh` also needs `X-MB-CSRF`, an HMAC of the refresh token (double-submit value also in
  the `mb_csrf` cookie and the token response). Logout clears both. An Origin outside
  `SAAS_ALLOWED_ORIGINS` is refused on refresh. Tests: `tests_saas/test_auth.py` (`test_s7_*`),
  `frontend/src/saas/http.test.ts`.
- **S6 (`*_enc` columns).** API-side AES-256-GCM (`backend/medbridge/saas/fieldcrypt.py`), key
  `SAAS_FIELD_KEY` (required in demo, review and prod; must differ from `SAAS_TOTP_KEY`), associated
  data binds each value to its column and patient. The synthetic seed writes `mb_seal(...)` calls
  that `migrate.py` turns into ciphertext, so the database never receives plain text. Unchanged
  re-saves keep their ciphertext (the 0008 "not a doctor edit" rule still holds). Tests:
  `tests_saas/test_field_encryption.py` scans every `*_enc` value for plain text. Remaining: S12
  (rotation, KMS). The in-browser PGlite demo has no key and stores its synthetic copies as UTF-8.
- **S5 (definer functions on a non-superuser owner).** Migration 0010 (`mb_definer` owns every
  SECURITY DEFINER function and owner-run view; one `zz_definer_all` policy per RLS table, scoped to
  `mb_definer`; API roles granted to the login owner `WITH INHERIT FALSE, SET TRUE`), seeds run as
  `mb_definer` on a non-superuser owner. The full `tests_saas` suite passes both as a superuser
  and as a `CREATEROLE NOSUPERUSER NOBYPASSRLS` owner; CI runs both
  (`saas-backend-nonsuperuser`). Tests: `tests_saas/test_nonsuperuser_owner.py`.
- Review environment (M3 design) landed with **password + TOTP** sign-in (not TOTP alone),
  `/api/v2/health`, a CORS allow-list and `X-Robots-Tag: noindex` (migration 0011, `review.py`).
- Telugu and Hindi consent notices for all four purposes (including `consult_recording`), version
  `2026-12-r1`, each marked "AI-written, not medically or legally reviewed" in the text, in
  `consent_notices.review_note` (database check) and in the API's `language_note` (migration 0012).
- Dependency audit: npm 0 advisories; SaaS and hosted API pins clean; see S13 for the rest.

## Fixed in M2 (for the record)

- Audit chain v1 did not hash every column and joined fields without separators: v2 (0006) hashes
  every column, length-prefixed, including id and prev_hash. See the corrected claim in
  `docs/saas-m1.md`.
- TOTP secrets now encrypted at rest (AES-GCM, `SAAS_TOTP_KEY`, required in demo/prod).
- Unit-aware number check on generated SOAP notes (the provider review found "30 minutes" turned into "2 hours").
- Local model default `qwen3:4b`; non-commercial models refused by the local adapter.
- Approval needs an active care grant and a live telemedicine consent at the moment of approval.
- Re-saving a simulated draft with unchanged text no longer counts as a doctor edit (JSON content
  compare in 0008).
