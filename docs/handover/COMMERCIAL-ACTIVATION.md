# Commercial activation checklist (owner approval section 16)

MedBridge runs today on free tiers with synthetic data only, under a $0 additional spend rule. Nothing on this page has
been bought, signed, switched on or migrated. This page lists what has to happen, in order, before real patients and
real money, and what it is estimated to cost. Every cost below is an **ESTIMATE** built from public list prices and
planning assumptions; none is a quote, and every price must be read again on its source page before anything is bought.

- Price file: `data/p5t/pricing-2026-12-29.json` (each price with its source page, read date and the quoted line).
- Cost model: `backend/medbridge/p5t/cost_model.py` (`python -m medbridge.p5t.cost_model OUT_DIR` writes
  `cost-estimates.json` and `cost-estimates.md`), tested by `backend/tests/test_p5t_cost_model.py`.
- Prices read on 2026-12-29 (America/Chicago), in USD, before GST, payment fees and any discount.

## 1. Checklist

Each line is a gate. Tick it only with evidence (a signed document, an invoice, a report), never on a plan alone.

| # | Item | What done looks like | Owner decision needed |
|---|---|---|---|
| 1 | Paid upgrades | Render Pro workspace and instance sizes, Neon Launch, Resend Pro, Sentry Team, a paid AI model tier, all on the plans in section 3 for the chosen tier; spend limits and billing alerts set on each | yes, spend |
| 2 | Infrastructure migration | Document storage moved to an India region (AWS S3 Mumbai, priced at activation from the AWS calculator; R2 is the comparison line here); ClamAV on its own service (D30); database and storage in regions that match the privacy notice; restore drill repeated on the new setup with equal counts | yes |
| 3 | Clinical and pharmacist validation | 300 gold answers by two clinicians (a third settles disagreements), pharmacist review of medicine content, 30-volunteer comprehension study, 60-plus usability test, native medical translator review of Telugu and Hindi; scored with the clinician-reference kit (`backend/medbridge/p5t/clinician_reference.py`) | yes, quote |
| 4 | Regulatory consultation | Written advice on CDSCO intended use (software as a medical device or not), the Telemedicine Practice Guidelines for Message a Doctor and booking, and DPDP Act readiness | yes, quote |
| 5 | Health-data privacy | DPDP consent and notice wording reviewed by a lawyer, data processing agreements with every processor, approved-provider register entry before any personal data reaches a provider, retention and deletion schedule, breach procedure | yes, quote |
| 6 | Vendor agreements | Signed DPAs and terms with Render, Neon, the storage provider, Resend, Sentry and each AI provider; the AI terms below satisfied | yes |
| 7 | Independent security testing | External penetration test of the web app, API and admin workspaces, findings fixed and retested; P5.S security pack green on saas-int | yes, quote |
| 8 | Payment activation | Razorpay (and Stripe if used) moved from test mode to live mode after KYC, webhooks verified, refunds tested with a real low-value payment, P5.C credit suites green on saas-int | yes |
| 9 | Pricing | Patient and clinic prices set against the cost per active patient below, GST treatment confirmed, refund policy published | yes |
| 10 | Operations readiness | On-call owner, status page, support inbox, incident and breach runbooks, monitoring alerts, backup and restore drill on a schedule, admin access reviewed | yes |

### AI provider terms (read 2026-12-29)

- **Gemini API**: the Gemini API Additional Terms say "You may not use the Services in clinical practice, to provide
  medical advice, or in any manner that is overseen by or requires clearance or approval from a medical device
  regulatory agency", and the Unpaid Services tier uses submitted content to improve Google products. Gemini is
  therefore **not usable for MedBridge's clinical answers on any tier**, and the free tier never for personal data.
  It appears in the cost model only as a price comparison. Source: https://ai.google.dev/gemini-api/terms
- **Groq**: by default Groq does not retain inference data; it may log inputs and outputs for up to 30 days for
  reliability or abuse investigation, and any customer can switch on **Zero Data Retention** in Data Controls.
  Customer data that is retained is held in the United States. Switch ZDR on before personal data. Source:
  https://console.groq.com/docs/your-data
- **OpenAI**: abuse monitoring logs are kept up to 30 days by default; **Zero Data Retention needs prior approval by
  OpenAI** and acceptance of extra requirements. Processing health data under the OpenAI **Business Associate and
  Healthcare Addendum** is limited to eligible endpoints once the organization is provisioned. Apply for ZDR and sign
  the healthcare addendum before personal data. Source: https://platform.openai.com/docs/guides/your-data
- Every provider also needs a DPA and an approved-register entry before personal data (CRA A3, P5.A).

## 2. One-time investment

These are quote-only items. No number is estimated for them here, because no quote has been asked for or received:

- clinician and pharmacist review, comprehension study, usability test, Telugu and Hindi medical translation (item 3);
- regulatory advice: CDSCO intended use, Telemedicine Practice Guidelines, DPDP readiness (item 4);
- legal drafting of terms, privacy notice and consent wording (item 5);
- external penetration test and retest (item 7);
- licensed India drug database (if chosen over the open sources);
- AWS S3 Mumbai set-up (priced at activation from the AWS calculator).

## 3. Monthly costs (ESTIMATES)

Two scenarios bracket the range. **Low**: speech stays on the device (browser, $0), a paid model reads the harder half
of the documents, few emails. **High**: a model reads every document and renders Telugu and Hindi, server speech for
voice, more storage and mail. The usage per active user is a planning assumption in `cost_model.py`, not a
measurement.

| Active users | Low (USD a month) | High (USD a month) | Cost per active patient a month (low to high) |
|---|---|---|---|
| 100 | 154.50 | 229.01 | 1.5450 to 2.2901 |
| 1,000 | 249.92 | 430.76 | 0.2499 to 0.4308 |
| 10,000 | 626.45 | 1,277.74 | 0.0626 to 0.1278 |
| 100,000 | 2,900.29 | 7,078.87 | 0.0290 to 0.0708 |

ESTIMATE from public list prices and planning assumptions; not a quote.

What drives each tier (from `cost-estimates.json`):

- **100 users**: fixed costs dominate: Render Pro workspace $25, one or two 1 CPU 2 GB instances, ClamAV on a 2 CPU 4 GB
  service $85, Neon compute about $19 to $39. The AI model is under $1.
- **1,000 users**: Resend Pro ($20) and Sentry Team ($29) start; the high case moves to two 2 CPU 4 GB instances.
- **10,000 users**: Neon compute, bandwidth beyond the included 25 GB and instance count lead; the AI model is about
  $8 (low) to $84 (high) a month.
- **100,000 users**: six to ten 4 CPU 8 GB instances, Neon 8 to 16 CU, bandwidth and email volume lead; the AI model is
  about $83 (low) to $836 (high), server speech $0 (low) to $333 (high).

Model price comparison at the same token volume (cost model `model_alternatives_usd_month`): Groq gpt-oss-20b is
about the same as or slightly cheaper than the OpenAI line, Gemini 3.1 Flash-Lite paid is dearer; Gemini stays excluded by its terms.

Priced from: Render https://render.com/pricing, Neon https://neon.com/pricing, Resend https://resend.com/pricing,
OpenAI https://developers.openai.com/api/docs/pricing, Groq https://console.groq.com/docs/models, Gemini
https://ai.google.dev/gemini-api/docs/pricing, Cloudflare R2 https://developers.cloudflare.com/r2/pricing/, Sentry
https://sentry.io/pricing/ (all read 2026-12-29).

Not in the monthly figures: payment gateway fees (a share of revenue), GST and currency conversion, Sarvam and Deepgram
streaming speech (prices recorded 2026-12-28 in P5-FINAL D8, not re-read), AWS S3 Mumbai, and every quote-only item
in section 2.

## 4. Order of activation

1. Owner approves spend for the chosen tier (items 1 and 9).
2. Vendor agreements and provider terms (item 6 and the AI terms above), then privacy (item 5).
3. Infrastructure migration and restore drill (item 2).
4. Independent security test (item 7) and regulatory advice (item 4) in parallel.
5. Clinical and pharmacist validation (item 3) on the migrated setup.
6. Payment activation (item 8), then operations readiness sign-off (item 10).
7. Only then real patients and real data.
