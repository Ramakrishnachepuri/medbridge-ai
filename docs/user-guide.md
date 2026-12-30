# MedBridge user guide: patients and families

MedBridge helps you keep your health records in one place, book visits with doctors, understand reports in plain words, and share exactly what you choose with family members and caregivers. It is not a medical device and does not diagnose, prescribe or suggest doses. In an emergency call 108 or 112 in India (911 in the US).

Screens are in English, Telugu and Hindi. English is the reference text; Telugu and Hindi labels are marked as AI-written and not medically or legally reviewed.

Checked against branch `saas-rc-cleanup` on 2026-12-29. Some features below are switched on or off by the platform team; a feature that is off simply does not appear.

## 1. Getting in

| Way in | When you see it |
|---|---|
| Email address and password, then a code from an authenticator app (if you set one up) | When your account came from an invitation or an approved sign-up |
| Continue with Google | When the platform team has turned Google sign-in on. Google only proves your email address; it never gives you a role. |
| A code emailed to you | During the pilot, every sign-in can ask for a code sent to your email. Use the newest code; codes expire. |

Tips:

- You stay signed in while you use MedBridge. After 30 minutes without activity, or 12 hours in total, it asks you to sign in again.
- Some actions (exporting all your records, changing who can see them, deleting data) ask you to confirm it is you again, even if you signed in a moment ago. This is on purpose.
- Lost your authenticator? Use **Forgot** on the sign-in page. Recovery waits a set time (24 hours by default) before it completes, so nobody can take over your account quickly.

## 2. The patient workspace (`patient.html`)

| Tab | What you do there |
|---|---|
| **Home** | Your next visit, your records at a glance and quick actions. |
| **Visits** | Book, change or cancel visits with your doctors. Times are shown in India time, and in your own time when your device is elsewhere. Only verified doctors are listed. |
| **My health records** | Reports, medicines, your Health Passport and your doctors' notes in one place. You check and correct every value you add; a number that cannot be read is marked unreadable, never guessed. |
| **Ask MedBridge** | General health questions answered from trusted sources (MedlinePlus), with the sources shown. Emergency words get the emergency numbers at once. Questions about doses or medicine changes are sent back to your doctor or pharmacist. Questions that contain your personal details are not sent to any AI. |
| **Family and sharing** | Choose which family members, caregivers and doctors can see your records, and what each one can see or do. |
| **Privacy** | Who opened your records and when, your permissions (consents), and emergency access. |
| **Profile** | Your details, the people you manage (for example a child or a parent), language and settings, your devices. |

### Booking a visit

1. Open **Visits**, pick a doctor and an open time.
2. Choose what the doctor may see for this visit (your profile, visits, notes and prescriptions; reports and medicines unless you untick them). The doctor's access ends 3 days after the visit, or when you cancel.
3. Confirm. If you press twice, you still get one booking.

### Sharing with family

1. In **Family and sharing**, invite a person by email, pick the relationship and exactly what they may do (for example see a summary, view visits, book visits, manage records or medicines).
2. The person must accept. They see only what you shared; anything else says it is not shared.
3. You can change what they see, or remove them, at any time. They can also stop helping.

### Your privacy controls

- **Access history** lists everyone else who read or changed your records, in plain words. Your own actions are not listed.
- **Emergency access**: in a real emergency a platform admin can open your records for a limited time, only with a second admin's approval. It is recorded, you are told, and you can refuse it, which also ends access already open.
- **Export and delete**: you can export your records and ask for your data to be deleted from **Privacy**.

### Features that may be off

These appear only when the platform team turns them on: **My Health Records library** (upload and organise files), **Message a Doctor**, **connected medical history** (one timeline of reports, prescriptions, medicines and visits), **Which Doctor to Consult?** and the **Voice Health Assistant** (both wait for clinician review), **reading a prescription or medicine pack** (waits for pharmacist review), and **AI usage credits**. No real payment is taken anywhere in MedBridge today.

## 3. The family workspace (`family.html`)

For relatives and caregivers who help someone else.

| Tab | What you do there |
|---|---|
| **People** | Everyone who shared their records with you. Open a person to help them. |
| **Visits** | Visits for the people you care for, in India time and your time. You can book for them only if they allowed it. |
| **Updates** | New notices for you, such as a prescription or an invitation. |
| **Profile** | Your language, your devices and signing out. |

A part that the person did not share stays hidden. When you book for someone, your own consent is recorded.

## 4. Prescriptions

When your doctor signs a prescription it appears in your records straight away. If notices are turned on you also get an in-app notice (and an email link if you agreed to email). The printed PDF carries a check code and a QR code; anyone can check that it is genuine when the public check is turned on. A prescription in MedBridge is a demo record and not a legal prescription.

## 5. Getting help

See [troubleshooting.md](troubleshooting.md) for common problems (codes that do not arrive, a page that seems slow to wake up, being signed out).
