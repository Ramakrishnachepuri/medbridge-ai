# MedBridge AI SaaS, Milestone 2: clinical AI and the doctor workspace

Branch `saas-m2` (child of `saas-foundation` 9b948ce). Synthetic data only. Nothing here is
deployed. MedBridge is a demo: it makes no claim of HIPAA, DPDP, ABDM or clinical compliance or
validation. See `docs/providers.md` for the AI providers and safeguards and
`docs/security-backlog.md` for open security items.

## What is in M2

| Area | Status | Where |
|---|---|---|
| Encounters with a guard (doctor, tenant, appointment, mode), close | Functional | `db/migrations/0004_clinical.sql`, `backend/medbridge/saas/clinical.py` |
| Recording consent per encounter (patient's spoken yes, language, withdraw stops the scribe) | Functional | 0004, API `/api/v2/encounters/{id}/recording-consent` |
| Scribe: transcript (no audio kept), AI SOAP draft, doctor edit, approve with DB step-up, demo signature hash, amendments as new versions | Functional; transcription and note drafting are **Simulated** (scripted synthetic consultations in EN/TE/HI) in demo/test, "AI unavailable" elsewhere | 0004, 0008, `clinical_ai.py`, `data/synthetic/consultations.json` |
| Self-hosted transcription (`whisper_self`) and note drafting (`local`, Ollama) | Wired and guarded, off by default, not in CI | `clinical_ai.py` |
| Prescriptions: catalogue with Telemedicine Practice Guidelines 2020 list gating (list O/A/B, Schedule X and NDPS refused), allergy and interaction checks the doctor must acknowledge, every AI item reviewed (and edited if simulated), approve with step-up | Functional (synthetic catalogue); AI suggestions **Simulated** | 0004, 0008, `db/seed/0002_clinical.sql` |
| Demo prescription PDF with QR and SHA-256, verify endpoint | Functional (demo signature, not legally valid) | `frontend/src/saas/clinical/pdf.ts`, `/api/v2/verify/prescription/{id}` |
| Care plans, problem list, vitals, attachments of existing reports, issue step for a signed prescription | Functional | 0004, `0007_problems_vitals_documents.sql` |
| Doctor dashboard (today, follow-ups), patient list and chart, timeline | Functional | API `/api/v2/doctor/*`, `DoctorClinical.tsx` |
| Ask MedBridge (doctor assistant): local MedlinePlus passages only, citations or "not covered" | Functional (FAISS + fastembed, keyword fallback) | `clinical_ai.ask`, `/api/v2/assistant/ask` |
| Patient and family clinical view (signed notes, prescriptions, care plan; family by scope) | Functional | `PatientCare.tsx`, `/api/v2/patients/{id}/clinical` |
| AI safeguards (simulation only in demo/test, sticky `is_simulated`, provider/model/version audited, privacy guard, Gemini refused, synthetic/real tenant separation, export views) | Functional, tested in CI on every push | 0008, 0009, `tests_saas/test_ai_safeguards.py`, `test_providers.py` |
| TOTP secrets encrypted at rest (AES-GCM) | Functional | `0005_totp_secret_encryption.sql`, `secretbox.py` |
| Audit hash chain v2 and an independent verifier | Functional (tamper-evident, see backlog S1/S2) | `0006_audit_chain_v2.sql`, `audit_verify.py` |
| Demo environment: all of the above in the browser on PGlite with the real migrations, seed and RLS | Functional (demo) | `frontend/src/demo-env/pgliteClinical.ts` |
| Patient notification of a signed prescription | **Simulated** (recorded, not delivered, no medicine names) | `clinical.py` |
| Live audio in the demo | **Simulated**: the MediaRecorder runs only to show the recording state; the transcript comes from a script; audio is never uploaded or kept | `DoctorClinical.tsx` |

## Migrations

| File | Purpose |
|---|---|
| 0001-0003 | M1 (unchanged) |
| 0004_clinical.sql | encounters guard, recording consent and transcripts, note versions, hash, approve+sign, amend, catalogue and TPG gating, rx checks, care plans, DB step-up, TE/HI notices (AI-written, not reviewed) |
| 0005_totp_secret_encryption.sql | TOTP secrets as AES-GCM ciphertext |
| 0006_audit_chain_v2.sql | full-column, length-prefixed audit hash |
| 0007_problems_vitals_documents.sql | problem list, vitals, encounter attachments, prescription issue step |
| 0008_simulation_flags.sql | `is_simulated` everywhere, sticky, doctor-edit rule, model_version, immutable ai_runs, no Gemini, `tenants.is_synthetic`, export views |
| 0009_synthetic_tenant_boundary.sql | synthetic/real boundary triggers |
| seed 0001, 0002 | synthetic people, clinics, catalogue, appointments |

The hardening pass added 0010 (non-superuser owner, from the M3 draft 0007), 0011 (review
environment, from the M3 draft 0008, with a password hash) and 0012 (Telugu and Hindi consent
notices marked "AI-written, not medically or legally reviewed"). 0001-0009 are frozen from the
first push of `saas-m2`.

## Environment variables (SaaS API)

| Variable | Needed | Notes |
|---|---|---|
| `SAAS_ENV` | always | `dev`, `test`, `demo`, `review` or `prod`. Simulation runs only in `demo` and `test`. |
| `SAAS_DATABASE_URL` | always | PostgreSQL 16 |
| `SAAS_JWT_SECRET` | demo, review, prod | dev secret refused outside dev/test |
| `SAAS_TOTP_KEY` | demo, review, prod | base64 of 32 random bytes |
| `SAAS_FIELD_KEY`, `SAAS_COOKIE_SAMESITE`, `SAAS_ALLOWED_ORIGINS`, `SAAS_ROBOTS`, `REVIEW_BOOTSTRAP_TOKEN` | see `docs/handover/SAAS-ENV.md` | added by the hardening pass |
| `SAAS_TRANSCRIBER` | optional | `mock` (default) or `whisper_self` |
| `SAAS_NOTE_PROVIDER`, `SAAS_NOTE_FALLBACK` | optional | see `docs/providers.md` |
| `SAAS_ASSISTANT_RETRIEVER` | optional | `faiss` (default) or `keyword` |
| `SAAS_TEST_ADMIN_URL` | tests only | superuser URL of a throwaway server |

## Run locally

```
cd backend
python -m medbridge.hosted.build_index --fetch-model     # once: ONNX query model for the assistant
SAAS_TEST_ADMIN_URL=postgresql://postgres@127.0.0.1:5432/postgres python -m pytest tests_saas
cd ../frontend
npm run test:unit                                     # includes the clinical logic and PDF tests
npm run build:demo && npm run build:demo-env && npm run test:e2e:saas
npm run build:preview                                 # single offline HTML
```

## Changes vs the approved design (with reasons)

1. Approval also checks an active care grant for the area and a live telemedicine consent at the
   moment of approval (design checked only the doctor and tenant). 0004 was edited for this before
   publish (backlog S4).
2. Gemini is refused in the SaaS in every lane (design allowed it for non-personal content). The
   doctor assistant uses only local retrieval.
3. A simulated AI draft needs a real doctor edit before approval; re-saving the same text does not
   count. Simulated items in a prescription must each be edited.
4. `tenants.is_synthetic` added (default TRUE) with boundary triggers; the API refuses synthetic
   tenants in prod and real tenants outside prod.
5. The prescription PDF is generated in the browser by hand-written PDF code (no PDF library);
   only its hash is stored.
6. Live transcription in the demo is scripted; the self-hosted Whisper path is optional and off.

## Limitations

- Every AI output in demo/test is simulated; no real model is exercised in CI.
- Telugu and Hindi strings and notices are AI-written and marked for review.
- Not deployable on a non-superuser owner yet (backlog S5, M3 track).
- `*_enc` columns are plain bytes in the synthetic seed (backlog S6).
