# MedBridge doctor guide

For doctors who use the doctor workspace (`doctor.html`). MedBridge is built and tested with synthetic data; it is not a medical device, its AI drafts are not medical advice, and nothing here is a statement of HIPAA, DPDP or clinical compliance. You remain responsible for every note and prescription you sign.

Checked against branch `saas-rc-cleanup` on 2026-12-29.

## 1. Getting an account

- **Invited by a clinic**: your clinic admin invites you by email. Open the link, set a password, and add an authenticator app (doctors always need the second step).
- **Applying yourself**: when the platform team opens doctor applications (Work with Us, or Google-first onboarding), you apply with your registration details and documents. A platform admin reviews the application; a doctor is verified only when **two different platform admins** agree.
- Until you are verified you do not appear in the patient directory.

## 2. Workspace tabs

| Tab | What you do there |
|---|---|
| **Today** | Your day at a glance and what needs you next. |
| **Appointments** | Your next visit with each patient. Start a consultation from here. |
| **Patients** | People who have shared their records with you, and exactly what you can see. Access comes from a booking or a share and ends when it expires or the patient revokes it. |
| **Visit** | A visit step by step: permission, listening, note, prescription and follow-up. |
| **AI Medical Scribe** | With the patient's recorded permission, listens and writes a draft note for you to check. In production the scribe answers "AI unavailable" (no external model is configured). |
| **Notes** | Notes waiting for your signature, and notes you signed. |
| **Prescriptions** | Prescriptions you signed, and checking a printed one. |
| **Follow-ups** | Who should come back, and when. |
| **Documents** | Reports patients have shared with you. |

## 3. A consultation

1. Open the visit from **Today** or **Appointments**.
2. Record the patient's permission for listening (recording consent) if you use the scribe.
3. Write or check the note. Anything the AI drafted is labelled and must be edited or accepted by you.
4. Write the prescription. Allergy and interaction checks run against the patient's recorded allergies and medicines.
5. **Sign** with a fresh code from your authenticator. The signature is a demo hash, not a legal electronic signature.
6. Set a follow-up if needed.

### Withdraw or replace a prescription

Only the signing doctor can withdraw (reasons: entered in error, wrong patient, wrong medicine or dose, no longer needed) or replace a signed prescription, and both need a fresh code. A replacement starts as a draft; when you sign it, the old one is marked superseded.

### Patient notices

When the platform team turns them on: the patient gets an in-app notice when you sign, an email link if they agreed to email, and you can see the email status (delivered or bounced). The printed PDF carries a check code and QR code for the public check.

## 4. Your schedule

Your clinic admin or front desk sets your weekly hours, open times and days off in the clinic workspace. A solo practice can manage its own. If Google Calendar sync is turned on, you can connect a calendar: MedBridge writes neutral events (no patient name or reason) to a calendar it created, and busy times hide open slots. When Google Meet is off, a video visit can use your own saved room link.

## 5. Messages

When **Message a Doctor** is on and you choose to take messages, patients can write to you. Daily limits apply to both sides. An optional email copy uses fixed neutral words and never includes the message text.

## 6. Good practice

- Never put real patient data into the review site; it holds synthetic `@example.test` people only.
- Sign out on shared computers. A session ends after 30 minutes idle or 12 hours.
- If a step asks for your code again, that is the 5-minute step-up for sensitive actions, not an error.

See [troubleshooting.md](troubleshooting.md) for sign-in and code problems.
