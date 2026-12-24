# MedBridge public demo

Owner request of 2026-12-23: a public demo that family and friends open from the landing page at
https://medbridge.rsprsai.com/, with no sign up and no password, at $0. This page says what it is, why it cannot
touch production, how to host it, how Reset works and how to look after it.

## 1. What it is

- A static site, `medbridge-demo`, built by `npm run build:public-demo` (folder `frontend/dist-public-demo`). It is
  one page with a relative base (`./`), so it can be served from any origin.
- It opens on a chooser of five workspaces, one tap each: **Patient** (Asha), **Family member** (Meena),
  **Doctor** (Dr Farah), **Clinic admin** (City Clinic) and **Platform admin**. Inside a workspace the existing
  "Demo sign-in" bar switches workspace and sample person (front desk, billing admin, group admin, platform admin 2,
  auditor and the others). If a screen asks for an authenticator code, the demo code is `246810`.
- Every workspace is the real workspace screen (the same React code as the service) on the demo database: the real
  migrations and the synthetic seed in PGlite (PostgreSQL compiled to WebAssembly) in a Web Worker, with the same
  row level security. Nothing is written to a server; the database lives in the worker's memory and a page load
  always starts from the original sample data.
- Things that need a server run in simulated form: AI (Ask, the scribe's transcript and note draft) uses the
  offline, in-browser versions; emails are in-app notices only; there is no Google sign-in or calendar (those
  controls are not drawn, because the demo has no sign-out session); medicine information uses the saved copy
  that ships with the demo (no live lookup); browser speech input is switched off (voice input shows its usual
  "not available on this device" words, because some browsers send speech to an online service).
- One compact banner is on every screen, in English, Telugu or Hindi: "Demo with made-up sample data. Not a
  healthcare service. Please do not enter real health or personal details." While a free text box (a textarea)
  has focus, one short hint says "Sample data only. Please type made-up words here." There are no other repeated
  warnings.
- It is clearly not the service: the page title is "MedBridge Demo" (each workspace "MedBridge Demo: ..."), a
  DEMO badge sits next to the MedBridge name on the chooser, the footer says "This is a demo, not the MedBridge
  service", and the page is `noindex, nofollow, noarchive` (meta tag and header).
- **Reset demo** is always reachable (top bar on the chooser, Demo sign-in bar in a workspace). It asks first
  ("Reset the demo?", Cancel or Yes, reset), then clears this site's localStorage, sessionStorage, IndexedDB and
  Cache Storage (the chosen language is kept) and reloads, which starts a fresh database from the original seed.

The landing page (production build, `frontend/src/saas/landing/`) shows **Try the demo** only when the build has
`VITE_PUBLIC_DEMO_URL` set (an https address): a large burgundy button in the hero with the line "A demo with made-up
sample data. No sign up, nothing real is stored.", a button in the header (tablet and desktop) and the first item
of the phone Menu, in English, Telugu and Hindi. With the variable unset there is no button.

## 2. Isolation: why the demo cannot reach production

| Guarantee | How it is enforced | Checked by |
| --- | --- | --- |
| No request to any other host and none to `/api/` | The page policy is `connect-src 'self'` (meta tag from `src/build/publicDemo.ts`, repeated in the Render header). The demo uses the PGlite client only; the build holds no server session client (no `X-MB-CSRF`). Live medicine lookups and browser speech are off in this build (`__PUBLIC_DEMO__`). | `e2e-public-demo/guard.ts`: every test stops and records any request leaving the demo origin (page, workers, popups, websockets) and any same-origin `/api/` request, and fails on either |
| No production address or credential in the build | `scripts/check-public-demo.mjs` (part of `build:public-demo`) fails on `rsprsai.com`, `onrender.com`, the API service names, `resend.com` and key patterns (Resend, Google, private keys, database URLs). The only allowed mention is the FHIR profile namespace `https://medbridge.rsprsai.com/fhir/StructureDefinition`, an identifier written into exported JSON, never fetched | the build itself |
| No route to an API on the host | `render.public-demo.yaml` has one rewrite, `/*` to `/index.html`, and no `/api` rule; its only environment variable is `NODE_VERSION` | `backend/tests_render/test_render_public_demo_yaml.py` |
| Nothing stored outside the browser | The database is in the worker's memory; the only browser storage written is the language and country choice | Reset test (storage cleared, fresh seed opens) |
| Production bundle keeps no demo code | `build:demo` still runs `check-bundle.mjs dist-demo production root-landing`; CI also runs `check-bundle.mjs dist-public-demo production` and expects it to fail | CI job `e2e-public-demo` |
| Public registration and real onboarding stay off | The demo has no sign-up, password or invite screen of the service; the production API, its flags and `render.production.yaml` are unchanged | n/a |

`frontend/src/app/**` (the v1.1.1 app) is identical to commit 2559d13 and is not part of the public demo build.

## 3. Tests

- `frontend/e2e-public-demo/public-demo.spec.ts` (config `playwright.public-demo.config.ts`): the chooser (title,
  noindex, banner in EN/TE/HI, footer, five choices, no password field); one crawl per workspace that presses every
  navigation item, every tab of every group and the buttons, tabs and in-page links of each screen (up to 20 distinct
  controls per screen), asserting after each step no console error, no request outside the origin, no `/api/` request, the
  banner on screen, nothing still loading and no blank or error screen; the role switcher; the free text hint;
  Reset demo with its confirm; an unknown address.
- `frontend/e2e-public-demo/landing-cta.spec.ts`: the landing button in the first screen on every size, its address,
  EN/TE/HI, header or phone Menu, and that it opens the demo.
- `frontend/src/demo-env/public/publicDemo.test.ts` (vitest): page wiring, CSP, words and copy rules, chooser
  personas, address parsing, titles, `publicDemoUrl` (unset or non-https gives no button).
- CI job `e2e-public-demo` runs both specs on Chromium, Pixel 7 and Firefox, and on WebKit and iPhone 13.
- Run locally: `cd frontend && npm run build:public-demo && VITE_PUBLIC_DEMO_URL=http://127.0.0.1:4191/ npm run build:demo && PW_BROWSERS=chromium,mobile npx playwright test -c playwright.public-demo.config.ts --workers 1`.

## 4. Hosting at $0 (Render Static Site)

Recommended: a free Render Static Site named `medbridge-demo` in the existing "MedBridge Production" workspace (or
the free "MedBridge Review" workspace). Static sites are free on Render; there is no server, database or secret.
The exact settings are in `render.public-demo.yaml` (reference; create the service by hand):

| Setting | Value |
| --- | --- |
| Repository | `Ramakrishnachepuri/medbridge-ai` |
| Name | `medbridge-demo` |
| Branch | `saas-m14-demo` (or `saas-m14` once merged) |
| Root Directory | `frontend` |
| Build Command | `npm ci && npm run build:public-demo` |
| Publish Directory | `dist-public-demo` |
| Environment | `NODE_VERSION` = `22` (nothing else) |
| Rewrite | Source `/*`, Destination `/index.html`, Action Rewrite |
| Headers (path `/*`) | `X-Robots-Tag: noindex, nofollow, noarchive`; `X-Frame-Options: DENY`; `X-Content-Type-Options: nosniff`; `Referrer-Policy: no-referrer`; `Strict-Transport-Security: max-age=31536000`; `Permissions-Policy: camera=(self), geolocation=(), microphone=(self), payment=()`; `Cross-Origin-Opener-Policy: same-origin`; `Content-Security-Policy` as in the yaml (connect-src 'self', worker-src 'self' blob:, 'wasm-unsafe-eval', frame-ancestors 'none') |
| Headers (cache) | `/assets/*`: `public, max-age=31536000, immutable`; `/` and `/index.html`: `no-cache` |
| Pull request previews | Off |

The address is `https://medbridge-demo.onrender.com` (Render adds a suffix if the name is taken; use the address the
dashboard shows). Then the landing button: on the service that serves https://medbridge.rsprsai.com/
(`medbridge-web`), add the environment variable `VITE_PUBLIC_DEMO_URL` = `https://medbridge-demo.onrender.com/` and
deploy a build that contains this change (the landing code reaches `saas-production` through the normal release).

A custom domain such as `demo.rsprsai.com` is optional, not required: it would need one DNS CNAME record
`demo` to `medbridge-demo.onrender.com` and adding the domain in the static site's settings, then
`VITE_PUBLIC_DEMO_URL` would use that address.

Owner steps, one per message: `/workspace/work/mbsaas/m14/PUBLIC-DEMO-STEPS.md` (not in the repository).

## 5. Maintenance

- The demo follows the code: each push to the demo's branch rebuilds it (migrations and seed included). When a
  workspace adds a screen, the crawl presses it automatically (it reads the navigation); a new server-only feature
  must have a PGlite adapter or a "not available in the demo" path, otherwise the crawl fails on the `/api/` or
  outside request.
- Words of the demo: `frontend/src/demo-env/public/publicDemoText.ts` (EN/TE/HI, AI-written Telugu and Hindi,
  not translator reviewed). Chooser personas: `CHOICES` there, ids from `PERSONAS` in `src/demo-env/pglite.ts`.
- To take the demo down: suspend or delete the `medbridge-demo` static site and remove `VITE_PUBLIC_DEMO_URL` from
  the landing build (the button disappears on the next deploy).

| File | Role |
| --- | --- |
| `frontend/src/demo-env/public/PublicDemoApp.tsx` | chooser, banner, footer, free text hint, Reset demo |
| `frontend/src/demo-env/public/entry.tsx` | entry of the page |
| `frontend/src/demo-env/public/reset.ts` | browser storage reset, page titles |
| `frontend/src/demo-env/public/publicDemoText.ts` | words, chooser, address parsing |
| `frontend/src/build/publicDemo.ts` | index.html for the demo, its CSP |
| `frontend/scripts/check-public-demo.mjs` | build guard (no production address or credential, CSP, noindex, one page) |
| `frontend/src/demo-env/DemoWorkspace.tsx` | `persona`, `publicDemo` and `actions` props (the Demo sign-in bar) |
| `frontend/src/saas/landing/Landing.tsx`, `landingText.ts` | Try the demo, `publicDemoUrl` |
| `render.public-demo.yaml` | Render settings (reference) |
