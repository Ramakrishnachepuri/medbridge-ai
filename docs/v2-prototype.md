# MedBridge AI v2.0 — interactive prototype

**MedBridge AI — Powered by RSPRS AI.** Branch `v2.0-dev`. This is a clickable prototype of the v2
product, built on top of the working v1.1.0 app. It is not deployed and production v1.1.0 is
unchanged. Educational only, not medical advice. Every doctor, clinic, slot, payment, email and
message in the prototype is synthetic and fictional.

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
| Dashboards | `#/dashboard/{patient,doctor,family,admin}` | simulated roles |
| Inbox / secure Rx | `#/inbox`, `#/rx/:id?t=token` | mock email + OTP |
| What's real | `#/whats-real` | feature register below |

Commercial flow: doctor search (specialty, language, city, fee, video/in-person) → slot calendar
(IST, shown in your time zone too) → test checkout ("Test mode — no real payment") → video consult
(placeholder Meet link) or in-person (fictional clinic address) → Doctor dashboard: queue, consult
notes, e-prescription, drawn + typed signature (SHA-256 of the prescription, not a legal DSC) → mock
email in the Inbox with a secure link and a one-time code (simulated SMS) → reminders created as real
medicine entries in My Medicines → free follow-up booking. Admin sees doctor verification, all
appointments, the test-payment ledger, the audit log and metrics, all from synthetic data.

Prototype records live in `localStorage` (`mb.proto.v2.personal` / `mb.proto.v2.demo`), apart from
the real IndexedDB data. Nothing is sent anywhere. Personal data is never sent to Gemini (the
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
| Health Passport | Prescriptions received from doctors | **Simulated** | Synthetic e-prescriptions from fictional doctors. |
| Consult a Doctor | Doctor search with specialty, language, city and fee filters | **Simulated** | Synthetic, clearly fictional doctors. No real practice is listed. |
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
| Platform | Accounts, server-side storage and cross-device sync | **Requires future investment** | Today everything stays on this device. Sync needs a backend with consent and security review. |

On screen, a badge marks each screen and section: **Live** (functional), **Prototype — simulated**,
or **Requires future investment**.

## Run and test

```
cd frontend
npm run build:demo && npm run build:remote-test
PW_BROWSERS=chromium,mobile npm run test:e2e:v2      # includes e2e-v2/v2-prototype.spec.ts
PW_BROWSERS=chromium,mobile npm run test:e2e:remote
npm run build:preview   # dist-preview/index.html: one self-contained file, opens from file://
```

The single-file preview (vite-plugin-singlefile, MIT) embeds the demo data and answers `fetch()` for
it from the embedded copies, so it works offline in demo mode. It has no CSP meta tag (its script is
inline) and photo/scanned-PDF OCR is not available in it (the 23 MB OCR engine is not embedded); use
the served build for OCR. It is a review artifact and is never deployed. `v2.0-dev` is not in
`pages.yml`, so nothing publishes it.

## Known limits

- Prototype screens are in English; Home, header and navigation are in English, Telugu and Hindi.
- Roles are simulated with a switcher; there is no sign-in or server.
- Reminders are entries with times; no push notification or SMS is sent.
