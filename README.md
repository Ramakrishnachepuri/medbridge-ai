# MedBridge

**From health questions to professional medical care, all in one connected platform.**

MedBridge brings a family's health records, health questions, verified doctors, prescriptions and follow-ups together in one place, in English, Telugu and Hindi.

> **Please read first.** MedBridge is an **invite-only pilot** that holds **sample (made-up) information only**. Real patient onboarding is **off**. MedBridge AI gives **educational information only**; qualified doctors make clinical decisions and prescribe. MedBridge is not a medical device, is not clinically validated and makes **no claim** of HIPAA, DPDP, ABDM or any clinical or legal compliance. In an emergency, call your local emergency number straight away (for example 112 in India, 911 in the US).

| | |
|---|---|
| Live site | https://medbridge.rsprsai.com (invited pilot accounts only) |
| In production | Release M17, commit `fc95271`, live since 2026-12-27 |
| Next release | M18, not started. The owner is first working on business strategy |
| Running cost today | $0 a month, all free plans |

![Patient home in the live app, with a sample patient](docs/product/images/patient.png)

## Why MedBridge

MedBridge is built for two everyday problems that are really one.

### Problem 1: looking after your own health, and your family's

- Lab reports, prescriptions and health information are hard to understand. They are full of abbreviations, and ranges change from lab to lab.
- Records get scattered: reports in phone photos, prescriptions in drawers, visit notes nowhere.
- Families, often a son or daughter living far away, need to help manage their parents' health remotely.
- Patients need medicine reminders, a simple way to track their health, and help in their own language.

### Problem 2: unsafe self-medication and hard-to-reach doctors

- Many people use ChatGPT, Google and other AI tools to understand their symptoms, reports and medicines.
- Some then take medicines without consulting a qualified doctor, which can lead to the wrong treatment and real health risks.
- MedBridge aims to connect AI-powered health education with affordable consultations and doctor-issued prescriptions, so a question can turn into proper care.

### One connected platform

In MedBridge a person can **ask health questions, manage records, consult a verified doctor, receive a prescription and manage follow-ups**, without leaving one platform. Patients, families, doctors and clinics all work from the same permission-based record, so the right person sees the right thing at the right time, and nobody else does.

**Safety first.** MedBridge AI gives educational information only. Qualified doctors make clinical decisions and prescribe medicines.

| Who | How MedBridge helps (intended) |
|---|---|
| Patients | Care that is easier to reach and to afford, less guessing and self-medicating, help in English, Telugu or Hindi, records and consultations in one place |
| Families | One view of a parent's health, shared only with the patient's permission |
| Doctors | A way to reach more patients, extra income from consultations, appointments, notes, prescriptions and follow-ups handled digitally |
| Clinics | Appointments, team and doctor schedules in one workspace |

## Five workspaces

Each account gets one or more roles, and each role opens a workspace. One account can hold several roles (for example a doctor who is also a patient) and switch between them.

| Workspace | Who it is for | What they can do today |
|---|---|---|
| Patient | A person looking after their own health and people they manage, such as a parent | Profile (age fills from date of birth), book a doctor, upload reports, medicines with daily reminders, health records, visits, Ask MedBridge, family access, consents |
| Family | A relative the patient invited | See only what the patient shared, book visits for them if allowed, follow their next visit |
| Doctor | A doctor checked by two platform admins | Today's list, schedule, patients, the visit steps (check in, note, prescription, follow-up), prescriptions |
| Clinic admin | Clinic owner or front desk | Appointments (check in, no-show, cancel), team and invitations, doctor schedules, clinic settings |
| Platform admin | The MedBridge team | Organisations, doctor and clinic checks, applications, emergency access review, settings, reports, activity log |

## The patient-to-doctor journey

A practical example with sample people: Asha asks MedBridge about her report, then books Dr Farah for Friday at 1:00 pm. The clinic front desk checks her in. Dr Farah opens the visit, writes a note, signs a prescription and sets a follow-up. Asha's daughter Meena, whom Asha invited, sees the new visit in her Family workspace.

```mermaid
flowchart LR
    A[Ask MedBridge AI<br/>educational answers] --> U[Understand reports<br/>and medicines]
    U --> B[Book a verified doctor]
    B --> CI[Clinic checks the<br/>patient in]
    CI --> V[Doctor visit:<br/>note]
    V --> RX[Prescription when<br/>medically appropriate]
    RX --> FU[Follow-up planned]
    FU --> R[Records, medicines and<br/>reminders in one place]
    R --> F[Family sees what<br/>the patient shared]
```

| Journey step | Where it stands in M17 |
|---|---|
| Ask health questions | Partly done. Ask MedBridge answers only on sample accounts |
| Understand in English, Telugu or Hindi | Partly done. All screens work in three languages; Telugu and Hindi text waits for human review |
| Connect with a verified doctor | Working for the pilot. Doctors and clinics apply and two different platform admins approve them |
| Consult for an affordable fee | Partly done. Booking, check-in and visit steps work with sample data. A fee can be shown, but payments are a test-only mock and nothing is charged. Video links (Google Meet) are off |
| Receive a prescription | Working with sample data. Prescription emails to patients and the public prescription check are off |
| Manage records and follow-ups | Working with sample data. Real patient data is off |

Step-by-step journeys for every role: [docs/product/USER-GUIDE.md](docs/product/USER-GUIDE.md).

## What you can see today

All screenshots come from the real app with sample (made-up) people.

| | |
|---|---|
| ![Family workspace](docs/product/images/family.png) | ![Doctor today](docs/product/images/doctor.png) |
| **Family.** A relative sees only what the patient shares, and the next visit | **Doctor.** Today's visits, notes to sign and follow-ups due |
| ![Clinic appointments](docs/product/images/clinic-admin.png) | ![Platform overview](docs/product/images/platform-admin.png) |
| **Clinic admin.** Today's appointments with check in, no-show and cancel | **Platform admin.** Organisations, doctor checks and emergency access requests |

<p>
<img src="docs/product/images/patient-age-dob.png" alt="Patient profile: age filled from the date of birth" width="320">
<img src="docs/product/images/family-age-dob.png" alt="Family member profile with the same age rule" width="320">
</p>

Highlights of what already works with sample data:

- **One record for the family.** Reports, prescriptions, visit notes and medicines in one list, with family sharing the patient controls and can withdraw.
- **Reports made readable.** Uploaded reports show each value with its normal range.
- **Medicines and reminders.** Today's medicines and daily reminders on the patient home.
- **Doctor visits end to end.** Booking, check-in with a token number, note, prescription (or "no prescription needed") and follow-up.
- **Trust in who you see.** Doctors and clinics are approved by two different platform admins, each with a fresh authenticator code.
- **Emergency numbers that fit.** The person picks or confirms their country, and only reviewed numbers are shown.
- **Three languages.** English, Telugu and Hindi on every screen.

## What works, what is partly done, what is off, what is not built yet

Kept in line with [docs/product/USER-GUIDE.md](docs/product/USER-GUIDE.md#what-works-what-is-off-what-is-partly-done) and [docs/RELEASE-STATUS.md](docs/RELEASE-STATUS.md).

| Status | Feature |
|---|---|
| **Working** | Email and password sign-in with an authenticator code for staff; Google sign-in; invitation and code emails (Resend); the five workspaces; booking, check-in, visit steps, prescriptions and follow-up; medicines and reminders; family sharing and consents; two-admin approval of doctors and clinics; doctor and clinic applications for pilot addresses |
| **Partly done** | AI help (Ask MedBridge, AI scribe drafts for doctors) runs only on sample accounts; Telugu and Hindi text waits for human review before real patients; country for emergency numbers is suggested from the device time zone and the person confirms it; a consultation fee can be shown, but payments are a test-only mock and nothing is charged |
| **Off (switched off on purpose)** | Real patient data and real patient onboarding; public registration; Google Calendar and Meet links (built, wait for the owner's Google setup); passkeys; prescription emails to patients; public prescription check |
| **Not built yet** | Real patient onboarding with signed legal terms; online payments through a real payment provider; a reviewed medical translation of Telugu and Hindi text |

## How it is built

```mermaid
flowchart LR
    U[Person in a browser] -->|https| W[MedBridge web site<br/>Render static site]
    W -->|same-site /api/v2| A[MedBridge API<br/>FastAPI on Render]
    A -->|row level security| D[(Neon PostgreSQL 16<br/>92 tables)]
    A -->|sign-in check| G[Google sign-in]
    A -->|invitation and code emails| R[Resend]
    A -.->|sample accounts only| Q[Groq AI]
```

| Part | Built with |
|---|---|
| Web pages | React 19, TypeScript, Vite; English, Telugu and Hindi string tables |
| Server (API) | Python 3.12, FastAPI |
| Database | PostgreSQL 16 on Neon, row level security so each organisation sees only its own rows, migrations `0001` to `0056` |
| Hosting | Render (web site and API, free plans), with Cloudflare in front through Render |
| Sign-in | MedBridge's own email and password with an authenticator app (TOTP), Google sign-in, httpOnly cookies, no tokens in browser storage |
| Email | Resend (free plan) |
| AI | Groq, for sample accounts only. No real health information goes to any AI service |
| Tests | Vitest, pytest, Playwright on six browser types, GitHub Actions |

Code layout, database tables, security and integrations: [docs/technical/TECHNICAL-GUIDE.md](docs/technical/TECHNICAL-GUIDE.md).

## Current production status

- **Release M17, commit `fc95271`**, branch `saas-production`, live at https://medbridge.rsprsai.com since 2026-12-27. Previous release M16 (`86c4b9e`) is the code-only rollback target. M17 adds no database change (migrations up to `0056`, 92 tables).
- M17 brings the fixes from the owner's testing of M16: the authenticator code popup for Revoke and team invitations, browser Back from a workspace to a public page signs the person out, an "Already registered? Sign in" link on Work with Us and Partner with Us, and a read-only Email sending status in Platform settings.
- Before release, three CI runs each passed 27 of 27 jobs and 8,413 tests, with none failed, flaky or skipped. After release, 140 of 140 production checks passed on 2026-12-27 and the owner retested every M17 fix in production. Encrypted backups were taken before and after the deploy.
- **Invite-only pilot with sample information only.** Real patient data stays off until clinical, legal, privacy and security approvals exist.
- **M18** has not started. The owner is first working on business strategy. Any future release goes live only after the owner approves the exact commit and time window in writing.

Release details and history: [docs/RELEASE-STATUS.md](docs/RELEASE-STATUS.md) and [CHANGELOG.md](https://github.com/Ramakrishnachepuri/medbridge-ai/blob/fc952714be9803b3200751c8867b427cae61ed6b/CHANGELOG.md).

## Roadmap (intended, not live)

> Everything in this section is a plan. None of it is live, nothing has been bought, and the pilot keeps running on sample information only until each step is approved.

**Scalability.** Move off the free plans in steps as real use grows. These are estimates from the providers' published prices read on 2026-12-25, not quotes:

| Step | Estimated monthly cost |
|---|---|
| Today: pilot on free plans | $0 |
| No sleeping server (Render instance plus an always-on Neon database) | about $27 |
| Small clinics in daily use (Render Pro workspace and a larger instance, Neon Launch, Resend Pro) | about $96 |

Working and sources: [docs/handover/FOUNDER-GUIDE.md](docs/handover/FOUNDER-GUIDE.md#8-growing-beyond-the-free-plans-estimates). What changes at each step: [docs/handover/SCALING.md](docs/handover/SCALING.md).

**Security and trust before real patients.** Legal terms reviewed by a lawyer (today's [terms](docs/legal/TERMS-DRAFT.md) and [privacy notice](docs/legal/PRIVACY-DRAFT.md) are drafts), a privacy review, a security review, reviewed Telugu and Hindi text, provider plans that offer the agreements real health data needs, and turning on passkeys. MedBridge claims no compliance today.

**Commercial capabilities.** Affordable paid consultations through a real payment provider, video visits with Google Calendar and Meet, prescription emails to patients and a public prescription check, and plans for clinics. Parts of this are built and switched off; payments are only a test mock today.

## Where MedBridge started: the v1.1.1 explainer

The first MedBridge (v1.1.1) is a single-person explainer for lab reports and medicines, still in this repository (branch `main`, tag `v1.1.1`) and served privately at `/records/` on the live site. It keeps every record in the person's own browser, with no account and no server database. What it does:

- **Understand my report.** Reads a PDF, photo or typed values on the device (pdf.js, tesseract.js); the person confirms every value, and each test is explained from MedlinePlus against the range printed on that report.
- **Track my health.** Charts each test over time with the report's own range, and says "increased", "decreased" or "about the same", never "better" or "worse".
- **Know my medicines.** Uses, side effects and warnings from RxNorm, openFDA and MedlinePlus Connect, with common Indian brand names mapped to the generic. No dose advice.
- **Ask a health question.** Answers in English, Telugu or Hindi from MedlinePlus pages with sources, emergency words caught on the device first. Personal questions and report values never go to an AI model.
- **Prepare for my doctor visit** and **Privacy and my data** (export, import and delete all).

Its notes: [docs/v1/backend.md](docs/v1/backend.md), [docs/v1/frontend-v2.md](docs/v1/frontend-v2.md), [docs/handover/DEPLOYMENT.md](docs/handover/DEPLOYMENT.md). The SaaS platform above grew out of it.

## Try it on your computer

Every journey can be run locally with sample people, a local database and a local mailbox. Nothing reaches production.

The platform code and the scripts below are on branch `saas-production` ([release M17 source](https://github.com/Ramakrishnachepuri/medbridge-ai/tree/fc952714be9803b3200751c8867b427cae61ed6b)); branch `main` holds the v1.1.1 app and these docs, so check out `saas-production` first.

```bash
bash scripts/demo/try-it-locally.sh   # from the repository root, in Git Bash or any shell
```

Setup and the full test commands: [docs/handover/TRY-IT-LOCALLY.md](docs/handover/TRY-IT-LOCALLY.md), [docs/handover/SETUP-VSCODE.md](docs/handover/SETUP-VSCODE.md) and [docs/technical/TECHNICAL-GUIDE.md](docs/technical/TECHNICAL-GUIDE.md#6-run-it-and-test-it-on-your-computer). Please use only made-up names and values.

## Documentation

| If you want to... | Read |
|---|---|
| See how each person uses MedBridge, with screenshots | [docs/product/USER-GUIDE.md](docs/product/USER-GUIDE.md) |
| Understand the code, database, security and integrations | [docs/technical/TECHNICAL-GUIDE.md](docs/technical/TECHNICAL-GUIDE.md) |
| Run, maintain, grow or hand over the service (plain words) | [docs/handover/FOUNDER-GUIDE.md](docs/handover/FOUNDER-GUIDE.md) |
| See what is in the current release | [docs/RELEASE-STATUS.md](docs/RELEASE-STATUS.md) |
| Find a deep developer page (API, environment, backups, workspaces) | [docs/handover/README.md](docs/handover/README.md) |

## Licence

See [LICENSE](LICENSE). Built by Ramakrishna Chepuri.
