# Forgot password and account recovery, per role (M14)

Written 2026-12-23 for release M14 (branch `saas-m14`). Code: `backend/medbridge/saas/accounts.py` (`forgot`,
`reset`, `recovery_*`, `staff_reset`), `backend/medbridge/saas/mailer.py` (fixed templates),
`backend/medbridge/saas/bootstrap.py` (`recover-platform-admin`), screens in `frontend/src/saas/auth/`.

## 1. What every person sees first (the same for everyone)

"Forgot password?" asks for the email address. The answer and the next screen are the same for every address,
known or not, whatever its role: "If an account uses this email, we sent instructions to it. Please follow the
instructions in the email." The screen also says that some emails have a 6-digit code and that doctors, clinic
staff and admins get no code (their email says who can help), and, when Google sign-in is on, that a person who
signed up with Continue with Google can sign in with Google instead. "My email has a code" opens the code entry.
Nothing on the screen tells whether the address has an account or which role it has. Requests are limited per
address (3 an hour) and per network address (10 an hour) before any lookup, the server does the same work for every
address, and the email is sent after the answer, so the response time does not tell either.

The email comes in the page's language (English, Telugu or Hindi).

## 2. What the email says, per role

| Account | Email | What the person does |
|---|---|---|
| Patient | `reset_code`: a 6-digit code (10 minutes) and a link (15 minutes), each single use, working only in the browser that asked | Types the code (or opens the link there) and a new password. With an authenticator: its code too, or "I lost my authenticator" (24-hour delayed recovery with a cancel link by email, then a fresh emailed code). |
| Family member | `reset_code`, same as a patient | Same. |
| Patient or family member who signs in with Google | `reset_code_google`: the code and link, plus "you can keep using Continue with Google; it does not need a new password" | Either signs in with Google, or resets the password as above. |
| Doctor, doctor's assistant, front desk, billing admin | `reset_staff`: no code, no link. "Ask your clinic admin to reset your sign-in." | The clinic admin uses Admin workspace, Members, Reset sign-in (step-up, reason, identity check). The person gets a 24-hour single-use link, sets a password and must add an authenticator before any screen. |
| Clinic or organisation admin (tenant admin) | `reset_clinic_admin`: no code. "Ask another admin of your clinic or organisation; if there is none, ask the MedBridge team." | Another tenant admin of that clinic, or a MedBridge platform admin, uses Members, Reset sign-in. |
| MedBridge platform admin | `reset_platform_admin`: no code, no clinic wording. "Ask another MedBridge platform admin (Admin workspace, Members, Reset sign-in). If no other platform admin can help, the MedBridge owner follows the platform admin recovery procedure." | Section 3. |
| Auditor or platform support (platform tenant) | `reset_platform_team`: "Ask a MedBridge platform admin." | A platform admin uses Members, Reset sign-in. |
| Staff who signs in with Google | the staff email of their role, which says Continue with Google still works together with the authenticator | If only the password is forgotten, Google plus the authenticator still signs them in. |

Rules that never change: no staff account (any role that needs the authenticator) can reset itself by email; a
reset never removes the need for the authenticator; nobody resets their own sign-in through Members; a clinic admin
cannot reset a platform admin; every reset ends every session and known browser; audit rows `password.forgot`,
`password.reset`, `recovery.request`, `recovery.complete`, `staff.reset`, `staff.reset.complete`,
`platform.break_glass_reset`.

## 3. Platform admin recovery (break-glass)

Order of preference:

1. **Another platform admin** (normal path). Keep at least two platform admins (production has the owner's account;
   add a second one through the platform Members screen before you need it). The second admin signs in with their
   authenticator, opens Admin workspace, Members, the locked-out admin, Reset sign-in, writes the reason and confirms
   the identity check (a video call or in person). The locked-out admin gets the email link, sets a new password and
   adds an authenticator again.
2. **Owner break-glass** (only when no other platform admin can help). From the owner's own computer, with the
   production owner connection string (role `mb_owner`, kept in Bitwarden; never pasted in chat or a file):

   ```
   cd backend
   # the same terminal set-up as create-owner (PRODUCTION-CUTOVER.md step R6b): SAAS_ENV=prod and
   # SAAS_DATABASE_URL = the mb_owner URL from Bitwarden, set only in this terminal
   python -m medbridge.saas.bootstrap recover-platform-admin --email <platform admin address> \
       --base-url https://medbridge.rsprsai.com --reason "<why, at least 10 characters>" \
       --confirm "recover a platform admin"
   ```

   What it does: checks the address is an active platform admin; removes that account's password, authenticator
   and passkeys; ends every session, known browser and sign-in step; stops earlier setup or reset links; prints one
   new setup link (24 hours, works once, stored only as a hash) to the terminal, once; writes the audit row
   `platform.break_glass_reset` (reason length and how many other platform admins exist; never the reason text,
   the link or the address). The person opens the link, sets a new password, signs in, and MedBridge asks for a new
   authenticator before anything else.

   Afterwards: close the terminal, clear the environment variables, and check the activity log for
   `platform.break_glass_reset`. Take a backup before and after (PRODUCTION-BACKUPS.md).

Never reset a platform admin by hand-written SQL, never turn off the authenticator requirement, and never share the
setup link by email to an address you have not confirmed.

**Protected platform admin accounts (GAPS, migrations 0058 and 0070).** Once `protect-platform-admins` has run, a
protected account has **no self-service** for its sign-in: it cannot change its own password, remove its
authenticator or remove a passkey in the web app, even right after signing in again with its authenticator (the
API answers `protected_account` and writes `protected.refused`). Another platform admin cannot either. This is on
purpose: the API sets the identity the database checks and holds the authenticator sealing key, so any "the account
itself may" exception would also let a compromised API, or anyone with the API's database credential, replace the
owner's sign-in. The only way is this section: `recover-platform-admin` from the owner's terminal. It runs with the
owner's terminal flag, so it works on a protected account (it keeps the protection), and the setup link then lets
the owner set a new password and add a new authenticator and passkey (adding is allowed; removing and replacing
are not). To change a password routinely, use the same command; there is no other path.

## 4. Telugu and Hindi

The Telugu and Hindi versions of these emails (`mailer.py`: `reset_code_te/_hi`, `reset_code_google_te/_hi`,
`reset_staff_te/_hi`, `reset_clinic_admin_te/_hi`, `reset_platform_admin_te/_hi`, `reset_platform_team_te/_hi`,
`recovery_requested_te/_hi`, `recovery_code_te/_hi`, `account_changed_te/_hi`, `staff_reset_te/_hi`) and the new screen lines in
`frontend/src/saas/auth/authText.ts` (`resetBody`, `sendLink`, `sentBody`, `sentStaff`, `sentGoogle`, `haveCode`,
`resetStaff`, `lostStaff`) need a **human translator review** before real patients. The admin-sent staff reset email
(`staff_reset`) comes in the person's account language (`mb.users.language`: en, te or hi); the API also takes an
optional `lang` in the Reset sign-in request (the admin screen does not send one yet, so the account language is used).
Its English text now names both cases: "your clinic admin, or a MedBridge platform admin for a platform account".
