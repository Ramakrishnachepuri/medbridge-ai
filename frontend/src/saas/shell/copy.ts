// M7 shell copy in plain, warm Indian English (the reference language). No em dashes, no technical
// words, no compliance claims (copy.test.ts checks every string here). Telugu and Hindi are left out on
// purpose: until a translator reviews them, the shell falls back to English, and any AI-written
// Telugu/Hindi added later must show AI_WRITTEN_NOTE.
import type { ShellWs } from "./workspaces";

export const BRAND = { name: "MedBridge", tagline: "Powered by RSPRS AI" } as const;

export const WS_NAME: Readonly<Record<ShellWs, string>> = Object.freeze({
  patient: "Patient",
  family: "Family member",
  doctor: "Doctor",
  clinic_admin: "Clinic admin",
  platform_admin: "Platform admin",
});

export const WS_PURPOSE: Readonly<Record<ShellWs, string>> = Object.freeze({
  patient: "Your health records, visits and who can see them.",
  family: "Help the people who shared their health records with you.",
  doctor: "See your patients, run consultations, sign notes and prescriptions.",
  clinic_admin: "Run your clinic: today's queue, schedules, doctors and staff.",
  platform_admin: "Run MedBridge for every clinic: verify doctors, manage organisations, handle emergency access.",
});

export const SHELL = {
  switchWorkspace: "Switch workspace",
  currentWorkspace: "You are here",
  roleInfo: "What is this workspace?",
  soloOwner: "You run this practice, so you also manage its settings.",
  soloOwnerClinicNote: "You run this practice, so you also manage its settings here. Your patients and notes stay in the Doctor workspace.",
  clinicPicker: "Clinic",
  clinicPickerHelp: "You work at more than one clinic. Pick the one you are seeing patients for now.",
  notifications: "Updates",
  noNotifications: "No new updates.",
  account: "Your account",
  profile: "Your profile",
  language: "Language",
  help: "Help and tips",
  signOut: "Sign out",
  more: "More",
  tipButton: "What does this mean?",
  canSee: "You can see:",
  notShared: "Not shared:",
  demo: "Demo: made-up people only. Closing this tab clears everything.",
} as const;

/** Shown under the top bar whenever Telugu or Hindi text is on screen. */
export const AI_WRITTEN_NOTE = "AI-written, not yet reviewed. English is the reference.";

/** Solo practice onboarding question (phase 2): only "yes" adds the clinic admin role. */
export const SOLO_ONBOARDING = {
  question: "Do you run this practice yourself?",
  yes: "Yes, I run it",
  yesHelp: "You will also manage its settings: schedules, staff and payments.",
  no: "No, someone else runs it",
  noHelp: "Invite the person who manages it. You will only see the Doctor workspace.",
} as const;

/** Empty states: what will appear here and why it is empty. Keyed by workspace tab id. */
export const EMPTY: Readonly<Record<string, string>> = Object.freeze({
  "doctor.today": "No appointments today. When patients book open times at your clinic, they appear here.",
  "doctor.appointments": "No visits booked yet. Patients book the open times your clinic sets in Schedules.",
  "doctor.patients": "No patients yet. When a patient books with you or shares their records, they appear here.",
  "doctor.consultations": "No consultation is open. Start one from Today or Appointments.",
  "doctor.scribe": "No recordings yet. Start one from a consultation.",
  "doctor.notes": "No notes yet. Notes appear here after a consultation.",
  "doctor.prescriptions": "No prescriptions yet. You can write one during a consultation.",
  "doctor.followups": "No follow-ups planned. Add one in the last step of a consultation.",
  "doctor.documents": "No documents shared with you yet. Reports patients share with you appear here.",
  "patient.home": "You have no visits booked. Find a doctor and pick a time that suits you.",
  "patient.visits": "No visits booked. Find a doctor and pick a time that suits you.",
  "patient.records": "No reports yet. Add one by typing the values from your lab report.",
  "patient.ask": "Ask a general health question. Answers come with their sources.",
  "patient.sharing": "You have not shared your records with anyone. Invite a family member or caregiver.",
  "patient.privacy": "No one else has opened your records yet.",
  "family.people": "No one has shared their records with you yet. When someone invites you, their invitation appears here.",
  "family.visits": "No upcoming visits for the people you care for.",
  "family.updates": "No updates yet. New reports and visit changes appear here.",
  "clinic_admin.today": "No visits booked today. Open more times in Schedules so patients can book.",
  "clinic_admin.schedules": "No hours set yet. Add each doctor's weekly hours so patients can book.",
  "clinic_admin.doctors": "No doctors yet. Invite a doctor to join your clinic.",
  "clinic_admin.staff": "No invitations waiting.",
  "clinic_admin.details": "Add your clinic's address, hours and visit fee.",
  "clinic_admin.payments": "No payments yet.",
  "clinic_admin.reports": "Not enough visits yet to show numbers.",
  "clinic_admin.activity": "Nothing recorded yet for the dates you picked.",
  "platform_admin.overview": "Nothing needs a platform admin right now.",
  "platform_admin.verification": "No doctors are waiting for checks.",
  "platform_admin.organisations": "No organisations yet.",
  "platform_admin.emergency": "No emergency requests or sessions to review.",
  "platform_admin.settings": "Settings could not be loaded. Try again in a minute.",
  "platform_admin.team": "No one else in the platform team yet.",
  "platform_admin.activity": "Nothing recorded yet for the dates you picked.",
});

/** Tooltips for counts, statuses and anything a first-time user may not know. */
export const TIP: Readonly<Record<string, string>> = Object.freeze({
  accessUntil: "Patients choose how long you can see their records. After this date they need to share again.",
  notesToSign: "Notes that need your review and signature, including AI drafts.",
  aiDraft: "Written by the AI Medical Scribe from the conversation. Nothing is final until you sign it.",
  fewerThanFive: "Small numbers are hidden to protect privacy.",
  signInSetup: "Doctors and admins must add an authenticator app before they can open their workspace.",
  doctorChecks: "MedBridge checks each doctor's registration. Two different MedBridge admins must agree before the doctor can see patients.",
  emergencyAccess: "In an emergency, two MedBridge admins together can open one patient's records for up to 60 minutes. The patient is always told afterwards.",
  openTimes: "Open times are what patients can book. Add more by opening the next weeks.",
  nriTime: "Times are shown in India time and in the time where you are now.",
  featureRequest: "The MedBridge team reviews every request and replies here.",
});

/** Words that must never appear in user-facing copy (owner rule, 13 Dec addendum). */
export const BANNED_TERMS: readonly RegExp[] = Object.freeze([
  /\btenants?\b/i,
  /\bscopes?\b/i,
  /\bRLS\b/,
  /row[- ]level/i,
  /break[- ]glass/i,
  /\badapters?\b/i,
  /\bmock\b/i,
  /\buuid\b/i,
  /\bCSV\b/,
  /\bPGlite\b/i,
  /\bentitlements?\b/i,
  /\bfeature flags?\b/i,
  /\bHIPAA\b/i,
  /\bDPDP\b/i,
  /\bABDM\b/i,
  /\bcompliant\b|\bcompliance\b/i,
  /\u2014/, // em dash
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i,
]);

/** The banned patterns a piece of copy contains (empty when it is clean). */
export function copyProblems(text: string): string[] {
  return BANNED_TERMS.filter((re) => re.test(text)).map((re) => re.source);
}
