# Changelog

## v2.0.0-dev (prototype, branch `v2.0-dev`, not released or deployed)
- Interactive v2 prototype on top of v1.1.0: new Home (burgundy hero, unified search with voice, eight service cards, MedBridge Global), header bell and account, Dashboards, What's real.
- Modules: Consult a Doctor, Ask MedBridge AI, My Care Journey, Health Passport, My Medicines, Lab Intelligence, Family Connect, Voice Assistant, MedBridge Global. v1.1 features are mapped into them unchanged.
- Simulated commercial flow with synthetic, fictional doctors: search/filters, slot calendar, test-mode checkout, video (placeholder link) or in-person consult, doctor e-prescription with signature, mock email + OTP, reminders created in My Medicines, free follow-up.
- Role dashboards (Patient, Doctor, Family, Admin) with test-payment ledger, doctor verification and audit log.
- $0 rule: payments, video, email and messaging are Mock providers behind PaymentProvider / VideoProvider / EmailProvider / MessagingProvider (`src/app/proto/providers.ts`, selected by VITE_*_PROVIDER, default mock).
- Every feature labelled Functional / Simulated / Requires future investment (in-app and docs/v2-prototype.md).
- Burgundy is the only accent: low/normal lab flags and success notices no longer use blue/green.
- `npm run build:preview`: offline single-file preview (vite-plugin-singlefile, dev only, never deployed).
- Tests: e2e-v2/v2-prototype.spec.ts (navigation, every service card, full flow, dashboards, mobile layout); unit tests for providers and search routing.

## v1.1.0 (2026-12-11)
- Web app moved to its own domain: https://medbridge.rsprsai.com/ (GitHub Pages custom domain, served from the site root).
  Build base path `/medbridge-ai/` -> `/` (`frontend/vite.config.ts`, `.github/workflows/pages.yml`); test configs follow the new path.
- API CORS default and `render.yaml`: `ALLOWED_ORIGINS` = `https://medbridge.rsprsai.com,https://ramakrishnachepuri.github.io` (old origin kept).
- Docs and README point to the new address.
- Version strings: backend `1.1.0` (health reports `1.1.0-v1`), frontend package `1.1.0`.
- Note: data saved in the browser (IndexedDB/localStorage) on the old github.io address does not carry over to the new domain; export it on the old site and import it on the new one if needed.

## v1.0.1 (2026-12-10)
- Ask page: removed redundant outer border around the question area; no functional changes.
- Version strings: backend `1.0.1` (health reports `1.0.1-v1`), frontend package `1.0.1`.

## v1.0.0 (2026-12-10)
- First tagged release (commit e31710298d01), deployed on Render (API) and GitHub Pages (web app).
