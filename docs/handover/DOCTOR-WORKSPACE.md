# Doctor workspace

> Synthetic data only. MedBridge is not clinically validated and is not a medical device. Notes and prescriptions are signed with a demo hash, not a legal electronic signature, and a demo prescription is never legally valid. Nothing here is a claim of HIPAA, DPDP, ABDM or clinical compliance.

Page: `doctor.html`. Code: `frontend/src/saas/clinical/` (screens), `backend/medbridge/saas/clinical.py`, `clinical_ai.py`, `rxnotify.py`, `scheduling.py`, migrations 0004 (clinical), 0007, 0017, 0030, 0031, 0035, 0041, 0043. Synthetic review accounts: `kiran.doctor@example.test` (doctor, also runs a practice), `farah.doctor@example.test` (doctor only).

## 1. Who uses it

A person with an active `doctor` membership in a clinic. Doctors always need a second factor (authenticator or passkey, `aal2`) on every call, and signing needs a fresh code. A doctor sees a patient's record only while the patient has granted access (or during an approved emergency access window); the database enforces this with row level security, not the screen.

## 2. Navigation (level 1, same order on phone and desktop)

From `frontend/src/saas/shell/navConfig.ts` (`NAV_LEVEL1.doctor`) and the labels in `shell/i18n.ts`.

| Item | Level 2 | What it is for |
|---|---|---|
| Today | | Counts, the next patient (Start visit), Needs you (notes to sign, follow-ups due), Later today, and "Done today (n)" with Seen or Did not come per visit (shown only when there is one) |
| Schedule | Appointments, Visit, AI Medical Scribe | Appointments by day (Start, Chart) and My hours; a visit step by step: permission, listening, note, prescription, follow-up |
| Patients | Patients, Follow-ups, Documents | People who shared their records, the chart (summary, results, readings, shared documents, history), who should come back and when, reports patients shared |
| Notes | | Notes waiting for your signature, and notes you signed (sign, amend) |
| Prescriptions | | Prescriptions you signed (PDF), and checking a printed one |

The header also has **Medical reference** (book icon) on every doctor page, the bell, the role chip (with a caret for multi-role accounts) and the account area with **Sign-in and calendar** (passkeys, Google Calendar, the room link), drawn only when the server offers one of them (`auth/AccountExtras.tsx`).

## 3. A visit, step by step

| Step | Screen | API |
|---|---|---|
| Open the visit | Today > Start visit, or Schedule > Appointments > Start | `POST /api/v2/encounters` |
| 1. Permission | The patient agrees to recording, or not | `POST /api/v2/encounters/{eid}/recording-consent`, `.../recording-consent/withdraw` |
| 2. Listen (AI Medical Scribe) | Transcript (mock on review; self-hosted Whisper only when `SAAS_TRANSCRIBER=whisper_self`, otherwise the audio route answers 501) | `POST .../transcript`, `POST .../transcript-audio` |
| 3. Note | A draft from the AI chain (mock on review), the doctor edits and signs with a code | `POST .../note-draft`, `POST .../notes`, `PUT /api/v2/notes/{nid}`, `POST /api/v2/notes/{nid}/approve`, `POST /api/v2/notes/{nid}/amend` |
| Vitals, problems, attachments | During the visit | `POST .../vitals`, `POST .../problems`, `PUT /api/v2/problems/{rid}`, `GET`/`POST .../attachments` |
| 4. Prescribe | Medicines from the catalogue, checks (interactions and other rules), review each item, sign | `POST /api/v2/encounters/{eid}/rx-draft`, `POST /api/v2/prescriptions`, `POST .../items`, `GET .../checks`, `POST .../items/{iid}/review`, `POST .../review`, `POST .../approve` |
| 5. Follow-up | Care plan and when to come back | `POST .../care-plan`, `POST /api/v2/care-plan/{cid}/status` |
| Finish | Close the visit | `POST /api/v2/encounters/{eid}/close` |

The AI never signs anything. A draft note is labelled as AI-written until the doctor edits and signs it; simulated AI runs only in `demo` and `test`, and personal data goes only to self-hosted providers ([SAAS-ENV.md](SAAS-ENV.md) section 6).

## 4. Prescriptions after signing (M10)

- **PDF and check code**: the same browser generator (`clinical/rxPdf.ts`) makes the doctor's and the patient's PDF, byte for byte identical, with a printed check code and a QR code (`GET /api/v2/prescriptions/{rid}/verification`). The consult panel shows the check code (`rx-check-code`) next to the older in-app record code (labelled "MedBridge record code (for Check a prescription)").
- **Patient told**: with `SAAS_FLAG_RX_PATIENT_NOTIFY=on` the patient gets an in-app notice at signing; with email on as well, a neutral email. The doctor's chip shows what happened (`GET /api/v2/prescriptions/{rid}/notify-status`): sent, delivered, bounced, or why no email went (email off, opted out, suppressed, busy).
- **Check a printed prescription** (Prescriptions): takes the QR address or the bare check code. With `SAAS_FLAG_RX_PUBLIC_VERIFY=on` it uses the public check; the in-app record code check (`GET /api/v2/verify/prescription/{rid}`) says "Demo check only".
- **Withdraw** (signed prescription, the signing doctor, fresh code): pick one reason (entered in error, wrong patient, wrong medicine or dose, no longer needed); the PDF, the public check and the patient's Records then say "Withdrawn by the doctor" with the reason.
- **Replace with a newer version** (same rules): starts a new draft linked to the old one; when the new one is signed, the old one says "Replaced by a newer version" (PDF stamp "REPLACED BY A NEWER VERSION"). An open draft never changes the old one's public check.
- Prescription email goes to the patient only, never to family members (they see prescriptions in Records when the patient shared them).

## 5. Schedule, hours and video (M10)

- **My hours** (Schedule > Appointments | My hours): weekly hours, days off and open times, read from `GET /api/v2/doctor/my-hours`. The clinic admin or front desk edits schedules (Clinic admin > Schedules).
- **Paused by the clinic**: a clinic admin can pause a doctor at that clinic (`POST /api/v2/admin/doctors/{did}/pause`); the doctor is then not bookable there.
- **Google Calendar** (only with `SAAS_FLAG_GOOGLE_CALENDAR=on`): Sign-in and calendar > Connect. Google's page opens in the whole tab and returns to `/gcal/callback/`. Every booking, rebooking and cancel writes a neutral event (no patient name or reason) into a calendar MedBridge created; busy times hide slots. Disconnect revokes the grant at Google. On the review project (Google "Testing" status) Google ends the calendar authorisation after 7 days, so reconnect weekly there.
- **Video**: with `SAAS_FLAG_GOOGLE_MEET=on` a video visit gets a Meet link; otherwise, with `SAAS_VIDEO_FALLBACK=doctor_link`, the doctor's own saved room link (Google Meet, Zoom, Microsoft Teams or Whereby, https only, no public meet.jit.si). The link shows only in the join window (`GET /api/v2/appointments/{aid}/join`) and only to the visit's people. Changing the room link needs a fresh code.

## 6. Medical reference

The book icon opens the doctor assistant over the page: questions answered from the medical reference library with sources (`POST /api/v2/assistant/ask`, FAISS retriever with the ONNX model, or keyword search) and the medicine catalogue (`GET /api/v2/medicine-catalog`). It answers reference questions; it does not see the open patient's record.

## 7. Rules worth knowing before you change anything

- Every read of an encrypted field goes through `fieldcrypt.open_lenient`: an unreadable stored value shows as "could not be opened" for that row (`clinical/RowGuard.tsx`), never as a failed screen.
- Every clinical action is audited (`rx.approve_sign`, `rx.withdraw`, `rx.replace`, `note.approve_sign`, ...); the activity log words are in `admin/actionWords.ts` (EN, TE, HI).
- Every new screen string needs English, Telugu and Hindi with the same `{placeholders}` and no dashes (`src/saas/i18nParity.test.ts` walks every text table). Doctor strings live in `clinical/drText.ts`, `clinical/rxText.ts`, `clinical/visitText.ts`.
- Minimum 44 px tap targets and 14 px text; brand "MedBridge" only.

## 8. Tests

| Layer | Files |
|---|---|
| Backend (pytest, `backend/tests_saas`) | `test_clinical.py`, `test_m10_rx_notify.py`, `test_m10_rx_withdraw_replace.py`, `test_m10_final_gaps.py` (Today split, My hours), `test_m10_integ.py` (calendar, Meet, room link), `test_m10_docfix_record.py`, `test_review_farah.py` |
| Frontend (vitest) | `frontend/src/saas/clinical/*.test.ts` (for example `rxNotify.test.ts`, `rxWithdraw.test.ts`, `rxRootEntry.test.ts`, `docfix.test.ts`, `DoctorWorkspace.test.ts`), `src/saas/gaps.test.ts` |
| Playwright | `frontend/e2e-saas/saas-m2-clinical.spec.ts`, `saas-m10-p2-famdoc.spec.ts`, `saas-m10-final-gaps.spec.ts`; review site `frontend/e2e-review/rx-notify.spec.ts`, `docfix.spec.ts`, `farah.spec.ts`, `integ.spec.ts` |

## 9. Known limits

- Signing is a demo hash; there is no legal e-signature provider.
- Prescription email and the public check are built but off; turning them on needs the owner's Resend setup and approval ([MAINTENANCE.md](MAINTENANCE.md) section 12, [HANDOVER-CHECKLIST.md](HANDOVER-CHECKLIST.md)).
- The prescription email layout is tested only in the same-origin https layout (`npm run test:e2e:review:rx-email`), which CI does not run; WebKit is untested for that spec.
- Telugu and Hindi texts are AI-written and need a human review before real patients.
