# MedBridge AI SaaS, Milestone 1: shared foundation

Branch `saas-foundation` (from `v2.0-dev` 2c6c85a). Synthetic data only. Nothing here is deployed.
Design pack: `/workspace/work/mbsaas/design/` (architecture.md, schema.sql, acceptance.md, testing.md).

## What is in M1

| Area | Status | Where |
|---|---|---|
| PostgreSQL schema: tenants, users, roles, memberships, permissions, consents, family links with scopes, time-bound care grants, break-glass sessions, append-only hash-chained audit log (see the correction below), FORCE RLS on every tenant table | Functional | `db/migrations/0001_core_schema.sql` (design schema.sql), `0003_rbac_consent_guards.sql` |
| Versioned migrations with checksum drift refusal | Functional | `backend/medbridge/saas/migrate.py` (`python -m medbridge.saas.migrate --seed`) |
| Synthetic seed: independent doctor, clinic, organisation with a child clinic, patients, family member, staff, two platform admins, auditor | Functional (synthetic) | `db/seed/0001_synthetic.sql` |
| Auth: pluggable `AuthProvider`; local/dev provider with email one-time code (scrypt-hashed, 10 min, 5 tries, single use), HS256 access JWT (10 min), rotating refresh tokens with reuse detection, device list and revoke, logout, TOTP MFA (RFC 6238, replay-proof) required for doctor and admin roles, DB-backed rate limits | Functional (dev/test/demo only; refuses prod) | `backend/medbridge/saas/{auth,tokens,totp}.py`, `db/migrations/0002_auth.sql` |
| Supabase Auth adapter | Stub (refuses to start) | `SupabaseAuthProvider` |
| Email delivery | Simulated (in-process mock mailbox, `/api/v2/dev/mailbox` in dev/test only) | `MockMailbox` |
| RBAC + tenant isolation: membership-validated `X-MB-Tenant`, permission matrix from `role_permissions`, MFA gate, `SET LOCAL ROLE mb_app` + `set_config(app.*)` per request, RLS as second wall, 404 for unrelated patients, audited denials | Functional | `backend/medbridge/saas/{app,db}.py` |
| Consent: record (purpose, scopes, notice version, language, time), withdraw (immutable rows, withdrawal cascades to family links and grants), DPDP-style notices in plain Indian English | Functional (English notices; Telugu/Hindi after review) | API `/api/v2/consents`, `/api/v2/consent-notices` |
| Family delegation: invite with scopes (creates consent), accept, change scopes (new consent), revoke; DB guard stops members changing scopes | Functional | API `/api/v2/family-links` |
| Break-glass: two-person, step-up MFA within 5 min, 60 min cap, every read audited with the session id | Functional (minimal); patient notification Simulated | API `/api/v2/break-glass` |
| Four workspaces: separate entry points `patient.html`, `family.html`, `doctor.html`, `admin.html` with sign-in, workspace chip, tenant picker, role-aware nav and home | Functional (homes only; deeper features in later milestones) | `frontend/src/saas/` |
| Demo environment: `npm run build:demo-env` / `build:preview`; DEMO banner (EN/TE/HI, role=status, not dismissable); simulated role switching; the four workspaces on PGlite with the real migrations, seed and RLS | Functional (demo) | `frontend/src/demo-env/` |
| Production patient bundle has no role switching | Functional, guarded | `frontend/scripts/check-bundle.mjs` (runs in `build` and `build:demo`) |

## Run locally

```
# PostgreSQL 16 (any throwaway server, superuser)
cd backend
SAAS_TEST_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres python -m pytest tests_saas
SAAS_DATABASE_URL=postgresql://postgres@127.0.0.1:5432/medbridge_saas SAAS_ENV=dev python -m medbridge.saas.migrate --seed
SAAS_DATABASE_URL=... SAAS_ENV=dev uvicorn medbridge.saas.app:create_app --factory --port 8001
cd ../frontend
npm run build:demo        # production patient build + workspace pages (guarded)
npm run build:demo-env    # demo environment (banner, role switcher, PGlite)
npm run build:preview     # single offline HTML of the demo environment
npm run test:e2e:saas     # production bundle + workspace sign-in (mocked API)
```

Sign-in in dev/test accepts only `@example.test` addresses. Seed users are listed in `db/seed/0001_synthetic.sql`.

## Changes vs the approved design (with reasons)

1. `v_appointments_admin` is no longer `security_invoker`: with the design's policies a tenant admin saw 0 rows (D4 could not pass). It now runs as owner, exposes metadata columns only and filters on `ctx_tenant()` and staff roles.
2. `grants_ins` replaced: the design let any doctor or front desk insert an access grant for any patient by quoting a consent id (FK checks ignore RLS). Grants now need the patient (or a family member with `book_appointments`) and a live consent of that same patient and tenant. Staff-created grants come from the M2 booking function.
3. `tenants_subtree_admin` policy added so an organisation admin with subtree scope can see the child clinic (C3).
4. Consent rows are immutable except a single withdrawal; withdrawal revokes dependent family links and grants (E5).
5. Family link guard trigger: an active link needs a live `family_sharing` consent covering all its scopes; links start as `invited`; the member can only accept or leave.
6. Auth schema `mb_auth` and roles `mb_auth`, `mb_api` added for the local/dev provider (the design assumed Supabase Auth for MVP; $0 rule and no sign-ups in M1).
7. `permissions` and `role_permissions` seeded from architecture.md 6.2 plus `workspace.*` permissions.
8. The SaaS API is a separate FastAPI app (`medbridge.saas.app`) in the same package instead of new routes in `medbridge.main`, so the v1 API, its tests and the hosted build are untouched.
9. Frontend stays in one Vite project with five HTML entry points instead of the proposed `packages/` + `apps/` monorepo split (that split is MVP scope).
10. e2e-v2 now runs against the demo environment build (`dist-demoenv`), because the simulated role dashboards it tests are demo-only; the production patient build is covered by the new e2e-saas suite.

## Correction (M2 review, 13 December 2026)

The M1 claim "append-only hash-chained audit log" overstated what the v1 chain proved. The v1 row
hash did not cover `id`, `actor_roles`, `break_glass_id`, `request_id` or `ip_hash`, and joined
fields with no separator, so those columns (or a shifted boundary between two fields) could change
without breaking the chain for anyone able to bypass the append-only triggers. Migration 0006
(M2) adds hash v2 over every column, length-prefixed, and an independent verifier
(`backend/medbridge/saas/audit_verify.py`). Even with v2 the chain is tamper-evident, not
tamper-proof: the owner or a superuser can disable the triggers, and deleting the newest rows is
undetectable without an anchor kept outside the database. See `docs/security-backlog.md` (S1, S2).

## Known gaps (M1)

- `*_enc` columns hold plain UTF-8 bytes in the synthetic seed; API-side encryption is M2.
- TOTP secrets are stored unencrypted in `mb_auth` (readable only by the auth role); KMS or the IdP in MVP.
- Refresh token is returned in the JSON body and kept in memory by the web client; httpOnly cookie on the API domain in MVP.
- Patient profile menu is not yet the B2 list (Account, People, Language, Devices, Privacy, My data, About, Sign out); the existing v2 menu minus role switching is kept so existing suites stay valid.
- Telugu and Hindi consent notices are not written yet (English shown with a note).
- Break-glass patient notification and owner alert are recorded, not delivered.
- A4 step-up for note/prescription approval, booking, payments, notes, prescriptions, scribe, flags and entitlements are later milestones.
