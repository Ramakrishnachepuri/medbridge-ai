// The "What's real" register: every v2 feature labelled Functional, Simulated or Requires future
// investment. Shown on the What's real page and mirrored in docs/v2-prototype.md.
import type { Status } from "./ui";

export type Feature = { module: string; feature: string; status: Status; note: string };

export const FEATURES: Feature[] = [
  { module: "Lab Intelligence", feature: "Lab report analyzer (PDF text, scanned PDF and photo OCR in the browser)", status: "functional", note: "Existing v1.1 feature. pdf.js and tesseract.js run on this device; nothing is uploaded." },
  { module: "Lab Intelligence", feature: "Plain-language explanations, abnormal flags and trends over time", status: "functional", note: "Existing v1.1 feature, synthetic sample reports in demo mode." },
  { module: "My Medicines", feature: "Medicine assistant (MedlinePlus, openFDA, RxNorm) and prescription photo OCR", status: "functional", note: "Existing v1.1 feature. Free public APIs called from the browser, saved copies when offline." },
  { module: "My Medicines", feature: "Schedules and calendar (.ics) export of the doctor's timings", status: "functional", note: "Existing v1.1 feature." },
  { module: "My Medicines", feature: "Reminders auto-created from a signed e-prescription", status: "simulated", note: "Real medicine entries are written on this device from a synthetic prescription; no push notification or SMS is sent." },
  { module: "Ask MedBridge AI", feature: "Health Q&A with sources (RAG) via the MedBridge API, or offline demo answers", status: "functional", note: "Existing v1.1 feature. Groq-only for personal context; personal data is never sent to Gemini." },
  { module: "Voice Assistant", feature: "Speak a question in English, Telugu or Hindi; read answers aloud", status: "functional", note: "Browser Web Speech API (free). Not available in every browser; a typed fallback is shown." },
  { module: "Family Connect", feature: "Family profiles kept on this device, switch person", status: "functional", note: "Existing v1.1 feature (IndexedDB)." },
  { module: "Family Connect", feature: "Shared updates to family abroad (WhatsApp/SMS)", status: "simulated", note: "MockMessagingProvider writes to an in-app log. A real WhatsApp/SMS provider requires future investment." },
  { module: "My Care Journey", feature: "Lab trends timeline and doctor-visit questions", status: "functional", note: "Existing v1.1 timeline and doctor page." },
  { module: "My Care Journey", feature: "Care plan steps across booking, consult, prescription and follow-up", status: "simulated", note: "Built from synthetic appointments in this browser." },
  { module: "Health Passport", feature: "Profile, reports and medicines summary; export/backup of your data", status: "functional", note: "Reads your own records on this device; export uses the existing My data page." },
  { module: "Health Passport", feature: "Prescriptions received from doctors", status: "simulated", note: "Synthetic e-prescriptions written in the prototype under draft doctor profiles." },
  { module: "Consult a Doctor", feature: "Doctor directory with search, area and language filters", status: "simulated", note: "Six draft doctor profiles with only the facts given, pending verification and consent. Fees are to be confirmed; missing details show as not provided yet." },
  { module: "Consult a Doctor", feature: "Slot calendar and booking", status: "simulated", note: "Synthetic slots stored in this browser." },
  { module: "Consult a Doctor", feature: "Payment checkout (Razorpay-style)", status: "simulated", note: "MockPaymentProvider, test mode only. No SDK, no keys, no network call to any payment provider." },
  { module: "Consult a Doctor", feature: "Real payment gateway (Razorpay/Stripe) behind the PaymentProvider interface", status: "future", note: "Needs a merchant account, KYC and a server-side integration." },
  { module: "Consult a Doctor", feature: "Video consultation (Google Meet-style link)", status: "simulated", note: "MockVideoProvider returns a placeholder link; no meeting is created." },
  { module: "Consult a Doctor", feature: "Real video provider (Meet/Jitsi/Daily) behind the VideoProvider interface", status: "future", note: "Needs a provider account and server-side room creation." },
  { module: "Doctor dashboard", feature: "Queue, consult notes, e-prescription and drawn/typed signature", status: "simulated", note: "Signature is a SHA-256 hash of the prescription in this browser, not a legal digital signature certificate." },
  { module: "Doctor dashboard", feature: "Legally valid e-prescription (registered DSC, doctor verification against a medical council)", status: "future", note: "Needs regulatory work and a certificate provider." },
  { module: "Patient access", feature: "Secure prescription email with link and one-time code", status: "simulated", note: "MockEmailProvider delivers to the in-app inbox; the OTP 'SMS' is shown in the app. Nothing is emailed or texted." },
  { module: "Patient access", feature: "Real email/SMS delivery behind EmailProvider/MessagingProvider", status: "future", note: "Needs a sending domain or SMS sender registration (DLT in India)." },
  { module: "MedBridge Global", feature: "NRI view: parents in India, local doctor booking, timezone-aware times, INR/USD", status: "simulated", note: "Synthetic bookings; the INR/USD rate is a fixed illustrative rate, not live." },
  { module: "Admin dashboard", feature: "Doctor verification, appointments, test-payment ledger, audit log, metrics", status: "simulated", note: "Computed from synthetic data in this browser only." },
  { module: "Platform", feature: "Accounts, server-side storage and cross-device sync", status: "future", note: "Today everything stays on this device. Sync needs a backend with consent and security review." },
];
