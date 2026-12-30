# MedBridge clinic admin guide

For clinic owners and staff who use the clinic workspace (`admin.html`, clinic side). Synthetic data only in testing; nothing here is a statement of HIPAA, DPDP or clinical compliance.

Checked against branch `saas-rc-cleanup` on 2026-12-29.

## 1. Roles in a clinic

| Role | What it is for |
|---|---|
| `tenant_admin` (clinic admin) | Everything in the clinic workspace: staff, doctors, schedules, clinic details, billing, reports, activity log. |
| `front_desk` | Bookings, check-in, payment references. |
| `doctor_assistant` | Scheduling and intake; no notes or prescriptions. |
| `billing_admin` | Plans, invoices and payment references. |
| `auditor` | Reads the activity log only. |
| `doctor` | Clinical work in the doctor workspace (see [doctor-guide.md](doctor-guide.md)). |

Every staff role needs an authenticator app (second step). The workspace shows each person only the tabs their role allows, and the server refuses anything else.

## 2. Workspace tabs

| Tab | Who sees it | What you do there |
|---|---|---|
| **Home** | everyone | Today's numbers and what needs attention. |
| **Appointments** | everyone | Check patients in, mark a no-show, or cancel a visit. A clinic cancellation frees a future slot; the patient may rebook once. |
| **Schedules** | admin, front desk, assistant | Doctors' weekly hours, open times for booking, and days off. |
| **Doctors** | everyone | Doctors at your clinic and where their verification checks stand. |
| **Staff** | admin | Invite staff, see their roles and pause access. |
| **Clinic details** | admin, front desk, assistant, billing | Address, hours, fees, and the features on your plan. |
| **Payments and plan** | admin, billing | Your plan, its limits, and payments received. No real payment is processed today. |
| **Reports** | admin, billing | Visit and consultation numbers over time. No patient names. |
| **Activity log** | admin, auditor | Who did what and when. Nobody can change or delete it. |

## 3. Common tasks

**Invite a staff member or doctor**: Staff, Invite, enter the email and role. The person sets a password from the emailed link and must add an authenticator before any screen opens. On production, invitation email depends on the email sender the platform team has configured.

**Open a doctor's schedule**: Schedules, choose the doctor, set weekly hours and the visit length, add days off. Open times appear in the patient directory once the doctor is verified.

**Pause someone's access**: Staff, choose the person, pause their access. Resume when needed.

**Records retention**: records a clinic must keep stay kept even when a patient closes their account; the patient's other data is erased (migration 0021).

## 4. Joining MedBridge as a clinic

When the platform team opens clinic applications (Partner with Us), a clinic applies with its details and documents. A platform admin approves it; nothing goes live until then.

See [troubleshooting.md](troubleshooting.md) for sign-in problems.
