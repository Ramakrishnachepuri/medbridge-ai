# Try MedBridge yourself, on your own computer (M14)

Written 2026-12-23 for the owner. Everything here runs on your own computer only, with made-up people
(`@example.test` addresses), a local database, a local Google stand-in and a local mailbox. Nothing reaches
production, Google, Resend or anyone's inbox, and it costs nothing.

## 1. Once: what you need

Follow [SETUP-WINDOWS.md](SETUP-WINDOWS.md) sections 1 to 4 and [SETUP-VSCODE.md](SETUP-VSCODE.md) sections 3 to 5:
Git for Windows (with Git Bash), Node 22, Python 3.12 with the backend packages in `backend\.venv`
(`pip install -r requirements-saas-dev.txt`), `npm ci` in `frontend`, and PostgreSQL 16 on port 55432 (the
Docker line in SETUP-VSCODE.md section 5 is the quickest). An authenticator app on your phone (Google
Authenticator, Microsoft Authenticator or similar) for the doctor and admin steps.

## 2. One command

Open **Git Bash** in the repository folder (in VS Code: Terminal, New Terminal, then pick Git Bash) and run:

```bash
bash scripts/demo/try-it-locally.sh
```

If your local PostgreSQL has a password, give the admin login first (local only, never a production value):

```bash
TRY_PG_ADMIN_URL="postgresql://postgres:<your local password>@127.0.0.1:55432/postgres" bash scripts/demo/try-it-locally.sh
```

The first run builds the web site (a few minutes). When it prints **4/4 ready**, open:

| What | Address |
|---|---|
| MedBridge | https://127.0.0.1:4790/ (the browser warns once about the local certificate: Advanced, then Continue to 127.0.0.1) |
| Local mailbox: every email MedBridge sends, with its code or link | http://127.0.0.1:8798/inbox (reload to see new mail) |

Made-up people already there, password `Demo-only-pass-2026!` (or your `DEMO_PASSWORD`): `asha.patient@example.test`
(patient), `meena.family@example.test` (family member of Asha), `kiran.doctor@example.test` (doctor),
`clinic.admin@example.test` (clinic admin), `platform.admin1@example.test` and `platform.admin2@example.test`
(platform admins). Each run starts from a fresh database. Press **Ctrl+C** in Git Bash to stop everything.

Locally every switch is on (public registration, Google, applications, doctor and clinic onboarding), unlike
production, where public registration and real patient onboarding stay off.

## 3. Patient journeys

**3.1 Create an account with email.** On MedBridge, choose Sign in for patients, then **Create an account**. Type a
made-up address such as `lakshmi.try@example.test`, a password of at least 10 characters and tick the Terms and
Privacy notice. Open the mailbox: the newest email "Confirm your email for MedBridge" has a 6-digit code. Type it
on the MedBridge page. You land on your own, empty patient home.

**3.2 Register with Google.** Sign out. On the sign-in page choose **Create an account**, tick the Terms and
Privacy notice box, then press **Continue with Google**. The "Google stand-in" page opens (it is local; nothing goes
to Google). Type a made-up address that ends with `@example.test`, such as `ravi.google@example.test`, and a name,
then press **Continue**. You are back on MedBridge on "Make your profile to start"; fill it in and Save to reach
your new, empty patient home.

**3.3 Forgot password.** Sign out. On the sign-in page choose **Forgot password?**, type `asha.patient@example.test`
and press **Email me the next steps**. The screen says the same thing for every address. In the mailbox, "Reset
your MedBridge password" has a code that works once for 10 minutes (the link, 15 minutes). On MedBridge press
**My email has a code**, type the code and a new password twice, Save. Sign in with the new password: because the
password was just reset, MedBridge asks for one extra check (an emailed code), then opens Asha's home. Try the same
code again: it is refused. Try it for `kiran.doctor@example.test` or `platform.admin1@example.test`: the email has
no code and says who can reset that sign-in (the clinic admin, or another platform admin).

**3.4 The patient dashboard.** Sign in as `asha.patient@example.test`. The menu has Home, Visits, Ask MedBridge
(health information with its own disclaimer and emergency line), My health records and Profile; the home has
Book a doctor, Upload report, My medicines and My family. Change the language to Telugu or Hindi from the header.

**3.5 Family access.** Still as Asha, press **My family** on the home. "Family and Sharing" lists Meena (synthetic
family member) with what Asha lets her see (for example Summary, Reports, Visits, Book visits) and the doctors
who can see Asha's records. Sign out and sign in as `meena.family@example.test` (she is also a patient, so choose
the family workspace if MedBridge asks): the family page shows only what Asha shared.

**3.6 Book an appointment.** As Asha, press **Book a doctor** on the home. Each synthetic doctor shows the next
open time; press the doctor's times, a place if MedBridge asks, then a free time. The confirmation shows the type,
place, length and fee; tick the consent box and press **Book visit**. MedBridge says "Booked" and the visit is
under Visits.

## 4. Doctor and clinic journeys

**4.1 Apply as a doctor with Google.** On the landing page press **For Doctors** in the menu, then **Apply with
Google** (or open https://127.0.0.1:4790/signin.html?join=doctor). Tick the Terms box and press **Continue with
Google**. In the Google stand-in type `new.doctor@example.test` and a name, then **Continue**. "Your application
to join MedBridge" opens (this account has no access to patients until it is approved): choose **A doctor**, fill
in the made-up details (council and registration number, qualifications, availability), add a small PDF as a
supporting document, look at the sample preview, and press **Send my application**. The page then shows the
application status.

**4.2 Apply as a clinic.** Sign out, press **For Clinics** in the menu, then Apply with Google (or open
`signin.html?join=clinic`), Continue with Google as `new.clinic@example.test`, choose **A clinic**, fill in the
clinic details, add a document and press **Send my application**.

**4.3 Two platform admins approve.** Sign in as `platform.admin1@example.test` with the password. The first time,
MedBridge shows a QR code: scan it with your phone's authenticator app and type its 6-digit code. Open
**Applications**, show the doctor's supporting documents, open one, and press **Approve** (MedBridge asks "Confirm
it is you": type a fresh authenticator code). Approve the clinic the same way. The doctor is now "under review":
in **Doctors**, open the doctor, record each check (result, a made-up registry link and a note), then press
**Verify**: MedBridge refuses, because a different platform admin must verify. Sign out, sign in as
`platform.admin2@example.test` (its own QR code and authenticator), open **Doctors**, the doctor, and **Verify**:
"Doctor verified".

**4.4 The doctor's and the clinic's dashboards.** Sign in again with Continue with Google as `new.doctor@example.test`.
MedBridge asks for an authenticator first (a doctor always needs one), then opens the doctor workspace. Do the same
as `new.clinic@example.test` for the clinic admin workspace. The seeded `kiran.doctor@example.test` and
`clinic.admin@example.test` show workspaces that already have synthetic patients and visits.

## 5. If something does not work

| What you see | What to do |
|---|---|
| `port 4790 is already in use` | An earlier run is still going: press Ctrl+C in its window, or close it, and run again. |
| `connection refused` on port 55432 | Start PostgreSQL 16 (Docker: `docker start mb-pg16`). |
| The page is blank after the certificate warning | Reload once; the first load builds the local cache. |
| "Too many tries" on an authenticator code | The server allows 5 codes per account in 5 minutes. Wait 5 minutes. |
| No email in the mailbox | Reload the mailbox page; codes arrive within a second. |
| Something else | The logs are in `.try-logs/` in the repository folder (`api.log`, `web.log`, `proxy.log`, `build.log`). |

The web site for this local run is built in development mode into `frontend/dist-localtry` (only that build may
open the local Google stand-in page; a production build opens Google's own page only). Never deploy that folder.

This walkthrough was run in the Hark sandbox on 2026-12-24 (sections 2, 3.2 to 3.6 and 4.1 by a script driving a
browser, the rest by the local end-to-end demo; section 6 of M14-RELEASE.md).
