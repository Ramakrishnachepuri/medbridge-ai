# MedBridge user guide (release M16)

This guide explains how each person uses MedBridge, in plain words. It describes only what is in the production release M16 (commit `86c4b9e`, live since 2026-12-25). Every screenshot comes from the real app with **sample (made-up) people**.

> MedBridge is an invite-only pilot with sample information only. It gives no medical advice and makes no claim of HIPAA, DPDP, ABDM or clinical compliance.

## Why we are building MedBridge (the intended vision)

> **This section describes where MedBridge is heading, not what is live today.** The table right after it shows what M16 really does.

**From health questions to professional medical care, all in one connected platform.**

### The problem

Many people use ChatGPT, Google and other AI tools to understand their symptoms, medical reports and medicines. Some then take medicines based on what they read online, without seeing a qualified doctor. This can lead to the wrong treatment and real health risks.

### What MedBridge aims to do

MedBridge aims to bridge the gap between AI health information and professional medical care, in one place. The intended journey for a patient is:

1. **Ask** health questions through MedBridge AI.
2. **Understand** symptoms, reports and general health information in English, Telugu or Hindi.
3. **Connect** with a verified doctor when professional advice is needed.
4. **Consult** the doctor for an affordable fee.
5. **Receive** a valid prescription from the doctor when it is medically appropriate.
6. **Manage** prescriptions, medicines, records and follow-ups in MedBridge.

```mermaid
flowchart LR
    A[Ask MedBridge AI] --> U[Understand in<br/>English, Telugu or Hindi]
    U --> C[Connect with a<br/>verified doctor]
    C --> CO[Consult for an<br/>affordable fee]
    CO --> RX[Prescription when<br/>medically appropriate]
    RX --> M[Manage medicines,<br/>records and follow-ups]
```

### Who it helps

**For patients**
- Care that is easier to reach and easier to afford.
- Less risk from guessing and self-medicating.
- Help in their own language: English, Telugu or Hindi.
- Records and consultations connected in one place.

**For doctors**
- A way to reach more patients.
- Extra income from consultations.
- Appointments, notes, prescriptions and follow-ups managed digitally.

### Safety first

MedBridge AI gives educational health information only. Qualified doctors make clinical decisions and prescribe medicines. MedBridge makes no claim of HIPAA, DPDP, ABDM or clinical compliance.

### Where it stands today (M16, `86c4b9e`)

| Journey step | Status today | What that means |
|---|---|---|
| 1. Ask health questions through MedBridge AI | Partly done | Ask MedBridge (and the AI scribe for doctors) answers only on sample (made-up) accounts. It is off for every other pilot account |
| 2. Understand in English, Telugu or Hindi | Partly done | Screens work in all three languages. Telugu and Hindi text still needs human review before real patients use it. Uploaded reports show their values with normal ranges |
| 3. Connect with a verified doctor | Working for the pilot | Doctors and clinics apply with Google or email and start with no role. Two different platform admins must approve them, each with a fresh authenticator code. Public registration is off |
| 4. Consult the doctor for an affordable fee | Partly done | Booking, check-in and the visit steps (note, prescription, follow-up) work with sample data. A doctor can propose a fee when applying, and a fee can be shown at booking, but billing is not active: no payment provider is connected and nothing is charged. The payment code is a test-only mock that cannot run in production. Google Calendar and Meet links are off |
| 5. Receive a prescription when medically appropriate | Working with sample data | The doctor writes and signs a prescription in the visit (or skips it when none is needed). Prescription emails to patients and the public prescription check are off |
| 6. Manage prescriptions, medicines, records and follow-ups | Working with sample data | Health records, medicines with daily reminders, visits, follow-ups and family sharing work. Real patient data and real patient onboarding are off until clinical, legal, privacy and security approvals exist |

Today MedBridge is an invite-only pilot with sample information only. The full feature list is in [What works, what is off, what is partly done](#what-works-what-is-off-what-is-partly-done).

## Words used in this guide

| Word | Meaning |
|---|---|
| Workspace | The set of screens a person sees for one role, for example the Doctor workspace |
| Role | What an account is allowed to do: patient, family member, doctor, clinic admin, platform admin |
| Applicant | Someone who has applied to work as a doctor or clinic but is not approved yet. An applicant has no role |
| Authenticator app | A phone app (such as Google Authenticator) that shows a new 6-digit code every 30 seconds. Staff type it when they sign in |
| Invitation | An email with a one-time link that lets a person accept a role |
| Consent | A patient's permission to share something, which they can withdraw |
| Pilot | The current trial. Only listed, invited addresses can join |
| Sample data | Made-up names and values used for testing. No real patient information |

## 1. Signing in and joining

```mermaid
flowchart TD
    S[Open medbridge.rsprsai.com] --> C{Have an account?}
    C -->|Yes| E[Sign in with email and password<br/>or Continue with Google]
    E --> T[Staff: type the authenticator code]
    T --> WS[Your workspace opens]
    C -->|No, I am a doctor or clinic| AP[Work with Us or Partner with Us<br/>Apply with Google or Apply with email]
    AP --> NR[Account made with no role: an applicant]
    NR --> F[Fill in the application and documents]
    F --> PA[Two different platform admins check it]
    PA -->|Approved| INV[Invitation email with a link]
    INV --> AC[Accept the role and set up the authenticator by QR code]
    AC --> WS
    C -->|No, I am a patient| OFF[Public sign-up is off in the pilot]
```

- **Email sign-in.** Type email and password. Staff then type the 6-digit code from their authenticator app.
- **Google sign-in.** Press Continue with Google. Google returns the account's own address, so it must be the address that was invited.
- **Applying as a doctor or clinic.** Press Work with Us (doctors) or Partner with Us (clinics). Apply with Google or Apply with email. Either way the account starts with **no role**. It never becomes a patient account by accident (this was fixed in M16, UAT-03).
- **Two-admin approval.** A doctor or clinic is approved only when two different platform admins agree, each confirming with a fresh authenticator code.
- **Invitations.** Clinic admins invite their team (front desk, assistant, doctor). The person opens the emailed link, accepts the role and scans a QR code into their authenticator app.
- **Forgot password.** The same screen shows for every address, so nobody can tell which addresses have accounts. Patients get a code and link; staff are told who can help them.
- **Several roles.** One account can hold more than one role, for example a doctor who is also a patient. The Switch workspace button moves between them.

## 2. Patient workspace

![Patient home](images/patient.png)

Example: Asha signs in. Her home shows six actions: Book a doctor, Upload report, Ask MedBridge, My medicines, Health records, My family. On the right she sees her next appointment with Dr Farah, her recent report and today's medicines.

What a patient can do:
1. **Profile.** Enter a date of birth and the Age box fills by itself and locks. If the date of birth is unknown, type the age instead. Clearing the date unlocks the age again (fixed in M16, UAT-01).
2. **Book a doctor.** Pick a doctor, a day and a time. Times show in India time and in your own time zone.
3. **Upload a report** and see its values with normal ranges.
4. **Medicines** and reminders for the day.
5. **Health records**: reports, prescriptions and visit notes in one list.
6. **My family**: invite a relative and choose what they may see (for example Summary, Reports, Visits, Book visits). Add a profile for someone you look after who has no account.
7. **Your country for emergency numbers.** Choose your country at the bottom of the page. MedBridge only suggests one from your device's time zone and never shows a guessed number.

![Profile: age filled from date of birth](images/patient-age-dob.png)

## 3. Family workspace

![Family workspace](images/family.png)

Example: Meena lives abroad. Asha invited her. Meena sees Asha's card with what Asha shares and her next visit, and can book a visit for her if Asha allowed it.

![Family member profile with the same age rule](images/family-age-dob.png)

## 4. Doctor workspace

![Doctor today](images/doctor.png)

Example: Dr Kiran opens Today. He sees visits today, notes to sign, follow-ups due, and Ravi's visit next.

### From appointment to follow-up

```mermaid
flowchart LR
    B[Patient books a slot] --> CI[Front desk checks in<br/>token number given]
    CI --> V[Doctor starts the visit]
    V --> N[Write and sign the note]
    N --> RX[New prescription<br/>or Skip, no prescription needed]
    RX --> FU[Set a follow-up]
    FU --> P[Patient sees the visit,<br/>prescription and follow-up]
```

The visit is a set of steps with Back and Next. While a step is saving, Back and Next are off, so a double tap cannot skip the prescription step (fixed in M16, UAT-05).

## 5. Clinic admin workspace

![Clinic appointments](images/clinic-admin.png)

Example: the front desk at Synthetic City Clinic opens Appointments for Today, finds the 1:00 pm visit with Dr Farah and presses Check in. They can also mark a no-show or cancel. Other pages: Team (invite and manage staff), Schedules (doctor hours and days off), Settings.

## 6. Platform admin workspace

![Platform overview](images/platform-admin.png)

The platform team sees counts of organisations, verified doctors, doctors waiting for checks, applications and emergency access requests. "2 doctors are waiting for checks" means two different admins must each review. Patient records open only through recorded emergency access, which is reviewed afterwards.

## What works, what is off, what is partly done

| Feature | Status | Notes |
|---|---|---|
| Email and password sign-in with authenticator for staff | Working | |
| Google sign-in | Working | |
| Invitation and code emails | Working | Sent by Resend, free plan limits (see the founder guide) |
| Five workspaces, booking, check-in, visit steps, prescriptions, follow-up | Working | |
| Two-admin approval of doctors and clinics | Working | |
| Apply with Google or with email as a doctor or clinic | Working for pilot addresses | Others get the same neutral answer |
| English, Telugu and Hindi screens | Partly done | Telugu and Hindi need human review before real patients |
| AI help (Ask MedBridge, AI scribe drafts) | Partly done | Runs only for sample accounts; off for every other account |
| Country for emergency numbers | Partly done | Suggested from the device time zone; the person confirms or picks it; only reviewed numbers are shown |
| Public registration | Off | Pilot only |
| Real patient onboarding | Off | Waits for clinical, legal, privacy and security approval |
| Google Calendar and Meet links | Off | Built; waits for the owner's Google setup steps |
| Passkeys, prescription emails to patients, public prescription check | Off | Built, switched off in production |

## Not built yet

These are ideas only. They are not in M16.
- Real patient onboarding with signed legal terms.
- Online payments for patients (tables exist; no payment provider is connected).
- A reviewed medical translation of Telugu and Hindi text.
