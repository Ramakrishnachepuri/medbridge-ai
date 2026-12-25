> This page covers the older v1.1.1 personal app (its browser frontend, `frontend/src/app`). For the MedBridge platform see the [project README](../../README.md).

# MedBridge AI frontend v2

The browser app published at https://medbridge.rsprsai.com/ (GitHub Pages, custom domain; until v1.0.1 it was at https://ramakrishnachepuri.github.io/medbridge-ai/). It is a static
React + Vite + TypeScript site. Everything a person saves stays in their own browser.

## Layout of `frontend/src/app`

| Path | What it does |
|---|---|
| `data/model.ts` | Profile, Report, LabResult, Medicine, Schedule. Every record carries `profileId`. |
| `data/db.ts` | IndexedDB (via `idb`). One database per namespace: `medbridge-personal` and `medbridge-demo`. Versioned migrations (`MIGRATIONS[v]`), profile delete cascades to reports and medicines in one transaction, export/import with validation, clear all. |
| `data/demo.ts` | Seeds the fictional Rao family into the demo namespace only (from `data/samples/family.json`, the same source as the sample PDFs). |
| `data/validate.ts` | Profile rules: name required (max 60), age 0 to 120 whole number or a real date of birth not in the future, relationship, language. |
| `lib/router.ts` | Hash routes (`#/reports/new?method=pdf`). Refresh, deep links and Back work on GitHub Pages. |
| `lib/extract.ts` | Report intake. PDF text layer with pdf.js; scanned PDFs and photos with tesseract.js (lazy loaded, engine and English data served from `/ocr/` on this site, so no third party sees the image). Lines whose numbers OCR was unsure about (confidence below 60) become unreadable rows with an empty value. Dates are read day first and flagged when ambiguous. Plausibility notes from the lab catalog. Duplicate detection against saved reports. |
| `lib/labs.ts` | Flags against the report's own range only. Test categories. Safe unit conversion table (glucose and cholesterol mg/dL vs mmol/L, triglycerides, creatinine, hemoglobin/albumin g/L, vitamin D, bilirubin, calcium, and same-unit aliases); anything else is never converted and is flagged. `buildTrends`: sorts by date, merges same-date identical values, flags same-date conflicts, counts unreadable values, describes latest and overall change as increased / decreased / about the same (5% threshold), never better or worse. |
| `lib/explain.ts` | Per-test explanation: what it measures (cached MedlinePlus text from the lab catalog, with link), meaning against the report's range, sex-specific range reminder, comparison with the same person's previous result, questions for the doctor. |
| `lib/meds.ts` | Medicine name handling (Indian brands such as Dolo, Glycomet, Thyronorm; UK/India generics such as paracetamol -> acetaminophen for U.S. databases), prescription text parsing, `.ics` calendar export of the doctor's schedule. |
| `lib/answer.ts` | Local assistant answer: safety check, MedlinePlus topic summary (Tenglish/Hinglish aliases), and "From your report" built from saved values. `buildContext` makes the remote context (values, age, sex, medicine names; never names of people). |
| `services/config.ts` | `VITE_API_BASE` at build time. Empty means local-only mode. No keys in the frontend. |
| `services/remote.ts` | Client for API contract v1 (`/api/v1/health`, `/api/v1/chat`). Typed errors: rate_limited (429, retry_after), unavailable (503, with the server's fallback answer when sent), timeout (75 s), network, bad_response. Calls `onWaking` after 5 s for free-tier cold starts. History capped at 6 turns. |
| `services/local.ts` | The in-browser engine (safety rules, topic retrieval, medicine lookups) shared with the Python parity checks. |
| `i18n/strings.ts` | Every v2 string in English, Telugu and Hindi. A unit test checks all three exist with the same placeholders and no em dashes, and that trend wording never says improved/better/worse. |
| `pages/*` | Welcome, Home, Family, ProfileForm, Reports, ReportNew (choose method, upload, review), ReportDetail, Timeline, Medicines, Ask, Doctor, Privacy, DataPage. |
| `ui/*` | Layout (language selector, nav, demo banner, disclaimer and emergency line), kit (buttons, fields, notices, confirm dialog), TrendChart (drawn at real pixel width), MedicineInfo, voice. |

## Privacy model

- Personal data: IndexedDB in this browser only. No account, no server storage.
- Report files: read in the browser (pdf.js, tesseract.js). Never uploaded, never stored; only confirmed values are saved.
- Medicine lookups: only the medicine name goes to RxNav, openFDA and MedlinePlus Connect. A saved copy is shown when they fail.
- Assistant, local mode (no `VITE_API_BASE`): nothing leaves the browser.
- Assistant, remote mode: questions go to the MedBridge server (Gemini free tier may answer and may use them to improve its products; the UI says so next to the input). Saved values are attached only after the consent dialog, per person, for the browser session, and can be switched off.
- Emergency wording is checked on the device first and shown immediately, without waiting for any server.

## Tests

- `npm run test:unit`: Python parity unit checks plus vitest (`src/app/**/*.test.ts`) for the store, validation, labs, explanations, medicines, assistant helpers, remote client and strings.
- `npm run build:demo && npm run test:e2e:v2`: Playwright against the Pages build. `PW_BROWSERS=chromium,mobile,firefox,webkit` picks browsers. Medicine APIs are mocked (aborted) so the saved-copy path is tested.
- `npm run build:remote-test && npm run test:e2e:remote`: the app built with a fake server address; every call is answered by route mocks that follow contract v1 (consent, badges, 429, 503, cold start, offline, emergency bypass).
