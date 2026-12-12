# MedBridge AI v2.0: interactive prototype

**MedBridge AI · Powered by RSPRS AI.** Branch `v2.0-dev`. This is a clickable prototype of the v2
product, built on top of the working v1.1.0 app. It is not deployed and production v1.1.0 is
unchanged. Educational only, not medical advice. The doctor directory holds six private draft doctor profiles,
pending verification, showing only the facts given (private prototype only); every slot, payment,
email and message is synthetic.

## $0 rule

The prototype adds no paid service, no signup and no API key. Everything that would cost money in a
real product (payments, video, email, SMS/WhatsApp) is a **mock behind a provider interface** in
`frontend/src/app/proto/providers.ts`:

| Interface | Mock (default) | Selected by | Real provider later |
|---|---|---|---|
| `PaymentProvider` (createOrder, capture) | `MockPaymentProvider`: test mode, no SDK, no network | `VITE_PAYMENT_PROVIDER` | Razorpay/Stripe via the MedBridge server |
| `VideoProvider` (createRoom) | `MockVideoProvider`: Google Meet-shaped placeholder link, no meeting | `VITE_VIDEO_PROVIDER` | Meet/Jitsi/Daily |
| `EmailProvider` (send) | `MockEmailProvider`: delivers to the in-app Inbox | `VITE_EMAIL_PROVIDER` | SES/SMTP/transactional email |
| `MessagingProvider` (send sms/whatsapp) | `MockMessagingProvider`: in-app message log | `VITE_MESSAGING_PROVIDER` | SMS (DLT) / WhatsApp Cloud API |

All four variables default to `mock`. A name that is not in `REGISTRY` falls back to the mock and the
What's real page says so, so a misconfigured build can never charge, call or message anyone. Keys for
any future real provider belong on the server, never in the frontend. The INR/USD toggle uses a fixed
illustrative rate (₹84 = US$1), not a live FX service.

## Modules

Home follows the reference layout (burgundy `#873B46` hero "Your health. Your family. One bridge.",
unified search "Find doctors or ask a health question" with voice, 2-column service grid, full-width
MedBridge Global card). The v1.1 features are mapped into the modules:

| Module | Route | Built on |
|---|---|---|
| Consult a Doctor | `#/consult` → `#/consult/doctor/:id` → `#/consult/pay/:appt` → `#/consult/visit/:appt` | new (simulated) |
| Ask MedBridge AI | `#/ask` | v1.1 Ask (RAG via Render API, or offline demo answers) |
| My Care Journey | `#/care-journey` | v1.1 timeline + doctor-visit questions, simulated care plan |
| Health Passport | `#/passport` | v1.1 profiles, reports, medicines, export |
| My Medicines | `#/my-medicines` | v1.1 medicine assistant + prescription OCR, reminders from e-prescriptions |
| Lab Intelligence | `#/labs` | v1.1 report analyzer / OCR / trends |
| Family Connect | `#/family-connect` | v1.1 family profiles, NRI "lives in" setting |
| Voice Assistant | `#/voice` | v1.1 EN/TE/HI voice input |
| MedBridge Global | `#/global` | "Miles Apart. Always Connected." NRI view |
| Role dashboards | `#/dashboard/{patient,doctor,family,admin}` | simulated roles, chosen in the profile menu |
| Inbox / secure Rx | `#/inbox`, `#/rx/:id?t=token` | mock email + OTP |
| About this prototype | `#/about` (old `#/whats-real` still works) | About + What's real register below |
| Profile | `#/account` | people, role dashboards, language, privacy, my data, About |
| Onboarding | `#/start?next=<page>` | first profile only, then straight to `next` (else Home) |

### Navigation (review changes 2026-12-11)

Header (matches the review reference): the logo tile with **MedBridge AI** and "Powered by RSPRS AI"
on the left, and **only the profile icon** on the right. A small burgundy dot on the profile icon
shows unread notifications. The profile icon opens the **profile menu**: Notifications (with the
unread count), Profile, Family members, Add a family member, **Role dashboards** (Patient / Doctor /
Family / Admin, simulated), **Language** (English / తెలుగు / हिन्दी), Privacy, My data, **About this
prototype** (contains What's real), Exit demo. Before the first profile (welcome, onboarding) the
menu holds only Language. The bell and the EN/TE/HI switch are no longer in the header.

Main nav row (icon above label): **Home, Bookings (`#/consult`), Ask AI (`#/ask`), My Care
(`#/care-journey`), Profile (`#/account`)**. "Showing for: <name>" (switch person) sits at the top of
the page content, except on Family members, which highlights the selected person's card itself.
Dashboards, Global, Family and What's real are not in the main nav; MedBridge Global and Family
Connect are reached from their Home service cards (routes unchanged).

No footer (review round 3): the long footer that repeated on every page is gone. Information
sources (MedlinePlus, openFDA, RxNorm, DailyMed), the GitHub link, the brand line and the prototype
details are on **About this prototype** (`#/about`, with What's real). Privacy and My data are in the
profile menu. A one-line safety note (not medical advice; emergency 108 / 112 India, 911 US; plus the
AI-translation note in Telugu/Hindi) stays only where it matters: Bookings, the doctor page and
consultation, prescriptions, the Doctor dashboard, My Medicines, Medicines, Lab Intelligence, report
detail, reports, the doctor-visit page and MedBridge Global. Ask keeps its own notice and emergency
answers with call buttons.

Family members (review round 3): no "Live" badge and no "Showing for" label on this page; compact
person rows (name, Selected chip, relationship and age, Select / Edit / Delete as 44px buttons).

Home: the old "everyday tools" row (Add a report, Medicines, Ask, Track over time, Family, Doctor
visit) repeated the service cards and is removed. Each tool stays reachable from its module: reports
from Lab Intelligence (add PDF / photo / typed values, saved reports, See trends), trends and doctor
visit prep from My Care, the medicine assistant from My Medicines, Ask AI from its card and the nav,
family from Family Connect and the profile menu.

Bookings (review round 3): the "Search doctors" section (input, Area and Language filters, count,
the unmatched note and area chips) is removed; the six doctor cards show directly. The Home search
(and the Voice Assistant's doctor search) still works: a doctor's name opens that doctor's page, a
specialty one of the doctors has (Pediatrics, Internal Medicine, Emergency Medicine, Neurosurgery)
opens Bookings with only those doctors and a "Show all doctors" link, and a doctor search no listed
doctor matches (for example "heart doctor", "diabetes doctor") opens Ask with the words prefilled,
not sent. No doctors are invented. Old `#/consult?q=` links show all six.

### Onboarding and the profile form

The "Who is this for?" form appears only while there is no profile yet (personal mode). Any page
asked for before then redirects to `#/start?next=<page>` (no main nav there, so the form cannot show
under Home and Dashboards at once); after saving, the app goes straight to that page, else Home.
Later people are added only from Family / profile menu > Add a family member (`#/family/new`).
Field order: Full name, **Date of birth**, **Age**. Only the date of birth is entered; the age is
worked out from it and shown read-only. Errors are inline: date of birth required, a future date, a
date the browser could not read (half typed) or an impossible date, and an age over 120 years. An
older profile saved with only an age keeps that age until a date of birth is added.

### Doctor directory (six private draft profiles, pending verification)

Exactly six profiles with only the facts given (`frontend/src/app/proto/doctors.ts`). All six speak
Telugu, Hindi and English. A blank cell below was not given and is not shown at all.

| Doctor | Qualifications | Specialty | Designation | Experience |
|---|---|---|---|---|
| Dr. Shiva Prasad | MBBS, MD (Pediatrics) | Pediatrics | Senior Consultant | 20 years |
| Dr. Soujanya | MBBS (Osmania) | | Senior Consultant | 20 years |
| Dr. Pranathi | MBBS, DNB (Internal Medicine) | Internal Medicine | Consultant | |
| Dr. Shathragna | MBBS | | Consultant | |
| Dr. Anudeep | MBBS | Emergency Medicine | Consultant | |
| Dr. Karthik | MBBS, MCh | Neurosurgery | Consultant | |

No fee, rating, city, hospital, clinic address, registration number or photo exists for any of
them, and nothing is shown in their place (no "Not provided yet" text). Cards and the doctor page
show no fee; the test checkout keeps a placeholder **test amount (₹500), labelled "Test amount, not
the doctor's fee"**. No consent is claimed anywhere. Status (review round 3, reversing the earlier
"Added by owner" change): every profile is a private draft pending verification. Review round 4: no
per-card chip; the Bookings page shows one notice above the cards, "Prototype directory: doctor
profiles are drafts pending verification.", and the doctor page carries no draft label; the Admin
dashboard shows "Pending verification" (Verify and Hide stay simulated, labelled "Verified
(simulated)" / "Hidden (simulated)"; Hide removes a profile from the directory until reset). State saved by an earlier build ("owner") is read as
pending. Slots are sample slots, labelled as such; video or in-person is a prototype option, not
confirmed by the doctor. Prototype records saved by an earlier build for the old fictional doctors
are dropped on load.

Commercial flow: pick a doctor → sample slot calendar
(IST, shown in your time zone too) → test checkout ("Test mode, no real payment", test amount) → video consult
(placeholder Meet link) or in-person (no clinic address shown) → Doctor dashboard: queue, consult
notes, e-prescription, drawn + typed signature (SHA-256 of the prescription, not a legal DSC) → mock
email in the Inbox with a secure link and a one-time code (simulated SMS) → reminders created as real
medicine entries in My Medicines → free follow-up booking. Admin sees doctor verification, all
appointments, the test-payment ledger, the audit log and metrics, all from synthetic data.

Prototype records live in `localStorage` (`mb.proto.v2.personal` / `mb.proto.v2.demo`), apart from
the real IndexedDB data (in memory instead when storage is blocked, see Private review hosting). Nothing is sent anywhere. Personal data is never sent to Gemini (the
Groq-only rule of the API is unchanged; the prototype adds no AI calls).

## What's real

Every feature is labelled **Functional**, **Simulated** or **Requires future investment** (same list
as the in-app page, from `frontend/src/app/proto/features.ts`):

| Module | Feature | Status | Note |
|---|---|---|---|
| Lab Intelligence | Lab report analyzer (PDF text, scanned PDF and photo OCR in the browser) | **Functional** | Existing v1.1 feature. pdf.js and tesseract.js run on this device; nothing is uploaded. |
| Lab Intelligence | Plain-language explanations, abnormal flags and trends over time | **Functional** | Existing v1.1 feature, synthetic sample reports in demo mode. |
| My Medicines | Medicine assistant (MedlinePlus, openFDA, RxNorm) and prescription photo OCR | **Functional** | Existing v1.1 feature. Free public APIs called from the browser, saved copies when offline. |
| My Medicines | Schedules and calendar (.ics) export of the doctor's timings | **Functional** | Existing v1.1 feature. |
| My Medicines | Reminders auto-created from a signed e-prescription | **Simulated** | Real medicine entries are written on this device from a synthetic prescription; no push notification or SMS is sent. |
| Ask MedBridge AI | Health Q&A with sources (RAG) via the MedBridge API, or offline demo answers | **Functional** | Existing v1.1 feature. Groq-only for personal context; personal data is never sent to Gemini. |
| Voice Assistant | Speak a question in English, Telugu or Hindi; read answers aloud | **Functional** | Browser Web Speech API (free). Not available in every browser; a typed fallback is shown. |
| Family Connect | Family profiles kept on this device, switch person | **Functional** | Existing v1.1 feature (IndexedDB). |
| Family Connect | Shared updates to family abroad (WhatsApp/SMS) | **Simulated** | MockMessagingProvider writes to an in-app log. A real WhatsApp/SMS provider requires future investment. |
| My Care Journey | Lab trends timeline and doctor-visit questions | **Functional** | Existing v1.1 timeline and doctor page. |
| My Care Journey | Care plan steps across booking, consult, prescription and follow-up | **Simulated** | Built from synthetic appointments in this browser. |
| Health Passport | Profile, reports and medicines summary; export/backup of your data | **Functional** | Reads your own records on this device; export uses the existing My data page. |
| Health Passport | Prescriptions received from doctors | **Simulated** | Synthetic e-prescriptions written in the prototype under the listed doctors' names. |
| Consult a Doctor | Doctor directory | **Simulated** | Six private draft profiles, pending verification, with only the facts given. A detail that was not given is not shown; no fees are shown. |
| Consult a Doctor | Slot calendar and booking | **Simulated** | Synthetic slots stored in this browser. |
| Consult a Doctor | Payment checkout (Razorpay-style) | **Simulated** | MockPaymentProvider, test mode only. No SDK, no keys, no network call to any payment provider. |
| Consult a Doctor | Real payment gateway (Razorpay/Stripe) behind the PaymentProvider interface | **Requires future investment** | Needs a merchant account, KYC and a server-side integration. |
| Consult a Doctor | Video consultation (Google Meet-style link) | **Simulated** | MockVideoProvider returns a placeholder link; no meeting is created. |
| Consult a Doctor | Real video provider (Meet/Jitsi/Daily) behind the VideoProvider interface | **Requires future investment** | Needs a provider account and server-side room creation. |
| Doctor dashboard | Queue, consult notes, e-prescription and drawn/typed signature | **Simulated** | Signature is a SHA-256 hash of the prescription in this browser, not a legal digital signature certificate. |
| Doctor dashboard | Legally valid e-prescription (registered DSC, doctor verification against a medical council) | **Requires future investment** | Needs regulatory work and a certificate provider. |
| Patient access | Secure prescription email with link and one-time code | **Simulated** | MockEmailProvider delivers to the in-app inbox; the OTP 'SMS' is shown in the app. Nothing is emailed or texted. |
| Patient access | Real email/SMS delivery behind EmailProvider/MessagingProvider | **Requires future investment** | Needs a sending domain or SMS sender registration (DLT in India). |
| MedBridge Global | NRI view: parents in India, local doctor booking, timezone-aware times, INR/USD | **Simulated** | Synthetic bookings; the INR/USD rate is a fixed illustrative rate, not live. |
| Admin dashboard | Doctor verification, appointments, test-payment ledger, audit log, metrics | **Simulated** | Computed from synthetic data in this browser only. |
| Platform | Accounts, server-side storage and cross-device sync | **Requires future investment** | Today everything stays on this device. Sync needs a backend with the user's permission and a security review. |

On screen, simulated screens and sections carry a **Prototype, simulated** or **Requires future
investment** badge. Working (functional) screens carry no badge (review round 4 removed the "Live"
badge everywhere); Functional / Simulated / Future is explained on About > What's real.

## Private review hosting (sandboxed iframe)

The single-file preview is meant to be hosted as a private review page that runs it inside an iframe
with `sandbox="allow-scripts"` and **without** `allow-same-origin`. There the document has an opaque
origin, so localStorage, sessionStorage, IndexedDB and cookies are blocked, and (no `allow-forms`,
no `allow-popups`) form submission and new windows are blocked too. The app handles this:

- All storage goes through `src/app/lib/safeStorage.ts`: localStorage/sessionStorage fall back to an
  in-memory store, and IndexedDB falls back to an in-memory IndexedDB (`fake-indexeddb`, Apache-2.0,
  loaded only when needed) with the same schema. A banner then says **"Review mode: data is kept only
  until you close this tab."**
- Forms: inside a frame, the app fires the submit event itself after the browser's validity check
  (`src/app/lib/frame.ts`), because a sandbox without `allow-forms` drops it.
- Links that open a new tab: the app tries `window.open`; when the sandbox blocks it, it shows the
  address to copy instead. In-app `#/` links in an `about:srcdoc` frame are routed in-app (a bare
  `#/x` would otherwise resolve against the parent page). The router builds absolute same-document
  URLs and falls back to `location.hash` if the History API is refused.
- Clipboard and share already fall back without errors; nothing navigates the top window.
- Not available in review mode: downloads (backup export, .ics), print, and data surviving a reload.

Test: `npm run build:preview && npm run test:e2e:sandbox` (`e2e-sandbox/`, served from 127.0.0.1 by
`e2e-sandbox/server.mjs`): storage really blocked + banner; the full walk (onboarding with date of
birth, Home, Bookings (six cards, no search section), doctor, slot, test checkout, video, Doctor dashboard
e-prescription with drawn signature, inbox OTP, reminders in My Medicines, follow-up, Notifications,
Family, Family Connect, Family dashboard, Global, Admin "Pending verification", About, blocked GitHub link on About) with 0 uncaught
errors; and the same file as `srcdoc`.

## Run and test

```
cd frontend
npm run build:demo && npm run build:remote-test
PW_BROWSERS=chromium,mobile npm run test:e2e:v2      # includes e2e-v2/v2-prototype.spec.ts
PW_BROWSERS=chromium,mobile npm run test:e2e:remote
npm run build:preview   # dist-preview/index.html: one self-contained file, opens from file://
PW_BROWSERS=chromium,mobile npm run test:e2e:sandbox # the preview inside a sandboxed iframe
```

The single-file preview (vite-plugin-singlefile, MIT) embeds the demo data and answers `fetch()` for
it from the embedded copies, so it works offline in demo mode. It has no CSP meta tag (its script is
inline) and photo/scanned-PDF OCR is not available in it (the 23 MB OCR engine is not embedded); use
the served build for OCR. It is a review artifact and is never deployed. `v2.0-dev` is not in
`pages.yml`, so nothing publishes it.

## Known limits

- Prototype screens are in English; Home, header and navigation are in English, Telugu and Hindi.
- Roles are simulated (profile menu or the dashboard switcher); there is no sign-in or server.
- Reminders are entries with times; no push notification or SMS is sent.
