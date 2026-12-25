# MedBridge

**One place for a family's health records, doctor visits and prescriptions, in English, Telugu and Hindi.**

> **Please read first.** MedBridge is an invite-only pilot. It holds **sample (made-up) information only**. Real patient onboarding is **off**. MedBridge is not a medical device, is not clinically validated and gives no medical advice. It makes **no claim** of HIPAA, DPDP, ABDM or any clinical or legal compliance. In an emergency, call your local emergency number straight away (for example 112 in India, 911 in the US).

- **Live site:** https://medbridge.rsprsai.com
- **Release in production:** M16, commit `86c4b9e` (branch `saas-production`), live since 2026-12-25. Details: [docs/RELEASE-STATUS.md](docs/RELEASE-STATUS.md).

![Patient home in the live app, with sample data](docs/product/images/patient.png)

## What MedBridge is

MedBridge is a website where patients, their families, doctors and clinics work from the same records.
A patient keeps lab reports, medicines and visits in one place. A doctor sees what the patient chose to share, writes notes and prescriptions, and plans the next visit. A clinic runs its appointments and team. A small platform team checks every doctor and clinic before they can work.

## The problem it solves

Health papers get scattered. Reports sit in phone photos, prescriptions in drawers, and a daughter living abroad has no easy way to help her parents. Doctors often start a visit with no history in front of them.
MedBridge puts these in one shared, permission-based record, so the right person sees the right thing at the right time, and nobody else does.

## Who can use it

Today only invited pilot accounts can sign in. Each account gets one or more roles, and each role opens a workspace.

| Workspace | Who it is for | What they can do |
|---|---|---|
| Patient | A person looking after their own health, and people they manage (for example a parent) | Profile (age fills from date of birth), book a doctor, upload reports, medicines, health records, visits, Ask MedBridge, family access, consents |
| Family | A relative the patient invited | See only what the patient shared, book visits for them if allowed, get updates |
| Doctor | A doctor checked by two platform admins | Today's list, schedule, patients, the visit steps (check in, notes, prescription, follow-up), prescriptions |
| Clinic admin | Clinic owner or front desk | Appointments (check in, no-show, cancel), team and invitations, doctor schedules, clinic settings |
| Platform admin | The MedBridge team | Organisations, doctor checks, applications, emergency access review, settings, reports, activity log |

A practical example: Asha (a patient) books Dr Farah for Friday at 1:00 pm. The clinic front desk checks her in. Dr Farah opens the visit, writes a note, signs a prescription and sets a follow-up. Asha's daughter Meena, who Asha invited, sees the new visit in her Family workspace.

Full journeys with screenshots: [docs/product/USER-GUIDE.md](docs/product/USER-GUIDE.md).

## What works today, and what does not

| Status | Feature |
|---|---|
| Working | Email sign-in with an authenticator code, Google sign-in, invitations by email (Resend), the five workspaces, appointments to follow-up, two-admin approval of doctors and clinics, English, Telugu and Hindi screens, country choice for emergency numbers |
| Off (switched off on purpose) | Public registration, real patient onboarding, Google Calendar and Meet links, passkeys, prescription emails to patients, public prescription check |
| Partly done | AI help (Ask MedBridge, AI scribe) runs only for sample accounts; Telugu and Hindi text still needs human review; country is only suggested from the device time zone and the person must confirm it |

The full list is in [docs/product/USER-GUIDE.md](docs/product/USER-GUIDE.md#what-works-what-is-off-what-is-partly-done).

## Tech stack

| Part | Built with |
|---|---|
| Web pages | React 19, TypeScript, Vite |
| Server (API) | Python 3.12, FastAPI |
| Database | PostgreSQL 16 with row level security (each clinic sees only its own rows), 92 tables |
| Hosting | Render (web site and API, free plans), Neon (database, free plan), Cloudflare (Render's network in front of the site) |
| Email | Resend (free plan) |
| Sign-in | MedBridge's own email and password with an authenticator app; Google sign-in |
| AI | Groq, used for sample accounts only |
| Tests | Vitest, pytest, Playwright on six browser types, GitHub Actions |

## How it fits together

```mermaid
flowchart LR
    U[Person in a browser] -->|https| W[MedBridge web site<br/>Render static site]
    W -->|/api/v2 calls| A[MedBridge API<br/>Render web service]
    A --> D[(Neon PostgreSQL<br/>92 tables)]
    A -->|sign-in check| G[Google sign-in]
    A -->|invitation and code emails| R[Resend]
    A -.->|sample accounts only| Q[Groq AI]
```

More detail: [docs/technical/TECHNICAL-GUIDE.md](docs/technical/TECHNICAL-GUIDE.md).

## Current status

- Invite-only pilot. Sample information only. Real patient data stays off until clinical, legal, privacy and security approvals exist.
- Production release M16 (`86c4b9e`) passed 140 of 140 post-release checks on 2026-12-25.
- Cost today: $0 a month, all free plans. Limits and growth costs: [docs/handover/FOUNDER-GUIDE.md](docs/handover/FOUNDER-GUIDE.md).

## Documentation map

| If you want to... | Read |
|---|---|
| See how each person uses MedBridge | [docs/product/USER-GUIDE.md](docs/product/USER-GUIDE.md) |
| Understand the code, database and security | [docs/technical/TECHNICAL-GUIDE.md](docs/technical/TECHNICAL-GUIDE.md) |
| Run, maintain or hand over the service | [docs/handover/FOUNDER-GUIDE.md](docs/handover/FOUNDER-GUIDE.md) |
| See what is in the current release | [docs/RELEASE-STATUS.md](docs/RELEASE-STATUS.md) |
| Deep developer handover pages | [docs/handover/README.md](docs/handover/README.md) |

## The older single-person app

The first MedBridge (v1.1.1, a lab report and medicine explainer that keeps data in the browser) still lives in this repository. On the live site it sits privately at `/records/`. Its notes are in [docs/backend.md](docs/backend.md) and [docs/frontend-v2.md](docs/frontend-v2.md).

## Licence

See [LICENSE](LICENSE). Built by RSPRS AI.
