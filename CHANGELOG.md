# Changelog

## SaaS M9: v1.1.1 privacy patch merged into the SaaS lineage (branch `saas-m9-v111`, not released or deployed)
- Tag `v1.1.1` (main `8dfa2d1`) merged into `saas-m9` (`f186d5d`): country-specific emergency numbers (`data/emergency.json`, `app/lib/country.ts`, `app/lib/emergency.ts`, `e2e-v2/country.spec.ts`), the US-source 911 note, `MB_PRIVATE_NO_LLM`, no AI model for report values, NHS-based fever-in-pregnancy guidance and Gemini off by default now hold on the SaaS lineage too (legacy app and v1 hosted backend). Gemini stays removed from the SaaS `/api/v2` and its stricter privacy guard is unchanged.
- The legacy app's one-line safety note (and About) take the emergency sentence for the confirmed country instead of the removed `emergency_line` string; with no confirmed country there is no number. The Ask page shows the same note.

## SaaS M1 shared foundation (branch `saas-foundation`, not released or deployed)
- PostgreSQL migrations (`db/migrations`), synthetic seed, automated RLS smoke; FastAPI SaaS API (`medbridge.saas.app`) with local/dev email-code auth, TOTP MFA for doctor and admin roles, refresh rotation, device revoke, rate limits, RBAC + RLS context, consents, family delegation, break-glass. See `docs/saas-m1.md`.
- Four workspace entry points (patient, family, doctor, admin). Demo environment build with DEMO banner, simulated role switching and PGlite workspaces; role switching removed from the production patient build and guarded by `scripts/check-bundle.mjs`.
- Tests: `backend/tests_saas` (PostgreSQL 16), `src/demo-env/pglite.test.ts`, `e2e-saas`; e2e-v2 now runs on the demo environment build.

## v2.0.0-dev (prototype, branch `v2.0-dev`, not released or deployed)
Review round 4 (2026-12-11):
- "Live" badge removed from every screen (Layout route badge, Home service cards, section and tile badges). Prototype / simulated / future badges stay; Functional / Simulated / Future stays explained on About > What's real.
- Doctor directory: per-card "Draft" chip removed; one notice above the six cards on Bookings ("Prototype directory: doctor profiles are drafts pending verification."); no draft label on the doctor page. Admin keeps "Pending verification" with simulated Verify / Hide.
- Tests updated: no Live badge anywhere, no per-card chip, one directory notice, Admin status kept.

Review round 3 (2026-12-11):
- Family members: no "Live" badge and no "Showing for" label on the page (the selected card is highlighted); compact person rows.
- Footer removed from every page. Information sources, the GitHub link, the brand line and prototype details moved to About this prototype (`#/about`, with What's real). Privacy and My data stay in the profile menu. A one-line safety note (not medical advice, emergency numbers) stays only where it matters: Bookings, doctor page, consultation, prescriptions, Doctor dashboard, medicines, labs and reports, doctor visit, Global; Ask keeps its own notice.
- Bookings: the "Search doctors" section (input, filters, count, unmatched note and area chips) is removed; the six doctor cards show directly. Home and Voice doctor searches open the named doctor or the doctors with that specialty; an unmatched doctor search opens Ask prefilled (not sent).
- Doctor data updated: Shiva Prasad (MBBS, MD (Pediatrics); Pediatrics; Senior Consultant; 20 years), Soujanya (MBBS (Osmania); Senior Consultant; 20 years; no specialty), Pranathi (MBBS, DNB (Internal Medicine); Internal Medicine; Consultant), Shathragna (MBBS; Consultant), Anudeep (MBBS; Emergency Medicine; Consultant), Karthik (MBBS, MCh; Neurosurgery; Consultant). All speak Telugu, Hindi, English.
- Cards show only given facts: no "Not provided yet", no fee, no registration or clinic address placeholders; consistent card height and button alignment. Checkout keeps the labelled ₹500 test amount.
- Status reversed to private drafts pending verification (replaces "Added by owner"): tiny "Draft" chip on cards, one "Draft profile, pending verification" label on the doctor page, "Pending verification" in Admin; no consent claim anywhere. Saved "owner" state from earlier builds reads as pending.
- Tests updated to the new spec (no search section, doctor data, no placeholder or consent wording, no footer, About sources, Family page).

Review round 2 (2026-12-11):
- Header matches the review reference: logo tile "MedBridge AI / Powered by RSPRS AI" and only the profile icon at top right. Notifications (with unread count) and the English/Telugu/Hindi switch moved into the profile menu; a dot on the profile icon shows unread notifications. Main nav shows an icon above each label. "Viewing for" moved to the top of the page content.
- Home: removed the "everyday tools" row that repeated Ask AI and Medicines. Its tools stay reachable from their modules (Lab Intelligence, My Care, My Medicines, Family Connect, profile menu).
- Doctor search with no match: "No doctor in this area yet", the six areas as chips, and "Ask MedBridge AI instead" (prefilled, not sent). No doctors invented.
- Private review hosting: works inside an iframe with `sandbox="allow-scripts"` and no `allow-same-origin`. Safe storage adapter (`src/app/lib/safeStorage.ts`) falls back to memory for localStorage/sessionStorage and to an in-memory IndexedDB (`fake-indexeddb`, moved from devDependencies to dependencies, loaded only when needed); banner "Review mode: data is kept only until you close this tab." Forms submit inside a sandbox without `allow-forms`; blocked new-tab links show their address; in-app links and the router work in `about:srcdoc` and when the History API is refused.
- Doctors: the six doctors are the owner's family and have consented, so the "Draft profile: details pending verification and consent" badge is removed everywhere (cards, doctor page, booking, prescription, dashboards, footer, What's real, docs). Admin shows each as "Added by owner" (Verify and Hide stay as simulated steps: "Verified (simulated)", "Hidden (simulated)"); a "pending" state saved by an earlier build reads as "Added by owner". Unchanged: "Not provided yet", "Fee to be confirmed", sample slots, labelled test amount, no invented data.
- Tests: new `e2e-sandbox/` suite (`npm run test:e2e:sandbox`, also in CI for the six browsers), new unit tests `src/app/lib/safeStorage.test.ts`, e2e tests updated to the new header (helpers `pickLang`, `openNotifications`) and Home.

Review changes (2026-12-11):
- Onboarding: the "Who is this for?" form shows only before the first profile exists (`#/start?next=`), with no main nav, then goes straight to the page the person was heading to (else Home). Later people are added from Family / Add a family member only.
- Profile form: compact; Date of birth first, then Age. Only the date of birth is entered; the age is worked out and read-only. Inline errors for a missing, future, unreadable/impossible date and an age over 120.
- Navigation: main nav is Home, Bookings, Ask AI, My Care, Profile. Dashboards, Global, Family and What's real left the nav; Global and Family Connect stay on their Home cards. Profile icon opens a menu with the role dashboards (Patient/Doctor/Family/Admin), Family, Add a family member, Notifications, Privacy, My data and About this prototype (`#/about`, contains What's real; `#/whats-real` still works). Footer links About, Privacy, My data.
- Doctor directory: the 11 fictional doctors are removed. Six draft profiles with only the given facts (Dr. Shiva Prasad, Dr. Soujanya, Dr. Pranathi, Dr. Shathragna, Dr. Anudeep, Dr. Karthik; all Telugu, Hindi, English). No invented fees, ratings, cities, clinics, registration numbers or photos: "Not provided yet", "Fee to be confirmed", draft badge on every card. Test checkout uses a labelled test amount. City, fee and consult-type filters removed; Area and Language filters derive from the given facts only.
- No em dashes in UI copy.

- Interactive v2 prototype on top of v1.1.0: new Home (burgundy hero, unified search with voice, eight service cards, MedBridge Global), header bell and account, Dashboards, What's real.
- Modules: Consult a Doctor, Ask MedBridge AI, My Care Journey, Health Passport, My Medicines, Lab Intelligence, Family Connect, Voice Assistant, MedBridge Global. v1.1 features are mapped into them unchanged.
- Simulated commercial flow with synthetic, fictional doctors: search/filters, slot calendar, test-mode checkout, video (placeholder link) or in-person consult, doctor e-prescription with signature, mock email + OTP, reminders created in My Medicines, free follow-up.
- Role dashboards (Patient, Doctor, Family, Admin) with test-payment ledger, doctor verification and audit log.
- $0 rule: payments, video, email and messaging are Mock providers behind PaymentProvider / VideoProvider / EmailProvider / MessagingProvider (`src/app/proto/providers.ts`, selected by VITE_*_PROVIDER, default mock).
- Every feature labelled Functional / Simulated / Requires future investment (in-app and docs/v2-prototype.md).
- Burgundy is the only accent: low/normal lab flags and success notices no longer use blue/green.
- `npm run build:preview`: offline single-file preview (vite-plugin-singlefile, dev only, never deployed).
- Tests: e2e-v2/v2-prototype.spec.ts (navigation, every service card, full flow, dashboards, mobile layout); unit tests for providers and search routing.

## v1.1.1 (unreleased, privacy patch)
- Privacy classifier: any first-person health statement (English, Telugu, Hindi, Hinglish, Tenglish; with or without a number, for example "I have diabetes", "నాకు షుగర్ ఉంది", "मुझे बीपी है") makes a request private: never Gemini, never cached (`privacy.states_personal_health`).
- Report values (shared report context, or the user's own values in the question or conversation) are answered without any AI model: MedlinePlus retrieval plus the user's own values (`MB_REPORT_VALUES_NO_LLM`, default on).
- No personal health information goes to any AI model until the Groq privacy and commercial terms are verified (`MB_PRIVATE_NO_LLM`, default on; `render.yaml` sets it): every question the privacy classifier marks private (first-person health statement, report values, personal identifiers such as an email, phone or ID number, report context; in the question or a user turn) is answered from MedlinePlus retrieval with zero model calls (no Groq, no Gemini, no Telugu/Hindi query rewrite), never cached, logged only with the reason code `private_no_llm`. The answer note says, in EN/TE/HI, that it was answered without any AI model from trusted MedlinePlus pages. General questions without personal details may still use Groq. Classifier also reads the Hinglish first-person verb "hoon"/"हूँ"; Hinglish/Tenglish first-person words are dropped from the offline search query.
- Fever in pregnancy gets short fixed guidance instead of "not in my sources" (EN/TE/HI, no model call): contact your doctor or midwife promptly, get urgent help if the temperature is very high or will not come down or with warning signs, and the emergency line for the confirmed country from `data/emergency.json` (no number when unknown). Other pregnancy questions the saved pages do not cover get a fixed "ask your doctor or midwife" text. Wording based on the NHS pages https://www.nhs.uk/pregnancy/common-symptoms/pregnancy-symptoms-you-need-to-get-help-for/ and https://www.nhs.uk/symptoms/fever-in-adults/ (both cited under the answer); no temperature thresholds or medicines. Never cached. The answer made on the device (no server, server asleep, 429, offline) gives the same fixed texts with the same rules (`frontend/src/app/lib/pregnancy.ts`, checked against the server by `npm run parity`).
- Removed the unused `emergency_line` UI string (it named 911 and 108/112 regardless of country).
- Gemini is off by default (`MB_DISABLE_GEMINI`, default true): no Gemini provider is built even if `GEMINI_API_KEY` is set; the private lane never reaches Gemini.
- English source check with gpt-oss-120b (Groq): citation markers such as 【2】 are read as [2], and a sentence that cites the wrong passage of the same MedlinePlus page is re-checked, unchanged, against that page's other retrieved passages (never other pages, never pooled). Unsupported claims still fail (tests prove it).
- Emergency numbers for the person's country (IN, US, CA, GB, AU, AE, SG; table with official sources in `data/emergency.json`). The browser time zone/language only suggests a country ("Is this your country?"); the person's choice is stored on the device only and sent with each question as a hint. Without a confirmed country no number is shown, only advice to contact local emergency services. Emergency and urgent-topic answers are never cached.
- MedlinePlus is a US site: when a quoted passage says "call 911" and the confirmed country is not the US (or none is confirmed), the quote is left as it is and a short note goes under it ("This source is from the US. For an emergency, use your local emergency number", plus that country's number when known; EN/TE/HI). Answers that quote 911 are never cached.
- Updated disclaimer and privacy text; Gemini claims removed (strings, README, Privacy page). Ask status no longer says "AI server not available" when the server answers from MedlinePlus without an AI model.
- Groq budgets default 8 RPM / 90 RPD (`render.yaml` sets the same).
- Version strings: backend `1.1.1` (health reports `1.1.1-v1`), frontend package `1.1.1`.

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
