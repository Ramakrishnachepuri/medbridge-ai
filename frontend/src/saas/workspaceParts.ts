// UAT P1 (2026-12-30): the workspace screens as lazily loaded parts (lazyPart.tsx), one chunk per workspace's
// screens, and preloadWorkspace, which entry.tsx calls before the first paint. Kept out of WorkspaceView.tsx so
// that file exports components only.
import { type Group, group, part } from "./lazyPart";
import type { Ws } from "./types";

// UAT P1: each workspace's screens are their own chunk (lazyPart.tsx); a page starts loading its own at once.
const adminG = group(() => import("./admin/AdminWorkspace"));
const insightsG = group(() => import("./admin/ClinicInsights"));
const doctorG = group(() => import("./clinical/DoctorWorkspace"));
const careG = group(() => import("./clinical/PatientCare"));
const recordsG = group(() => import("./patient/PatientWorkspace"));
const visitG = group(() => import("./patient/VisitPrepSection"));
const familyG = group(() => import("./family/FamilyWorkspace"));
const patientG = group(() => import("./patient/v2/PatientApp"));
const messagesG = group(() => import("./messaging/DoctorMessages"));
export const AdminOverview = part(adminG, "AdminOverview");
export const AdminSection = part(adminG, "AdminSection");
export const MyInvitations = part(adminG, "MyInvitations");
export const ClinicInsights = part(insightsG, "ClinicInsights");
export const DoctorWorkspace = part(doctorG, "DoctorWorkspace");
export const MedicalReference = part(doctorG, "MedicalReference");
export const PatientCare = part(careG, "PatientCare");
export const RecordsView = part(recordsG, "RecordsView");
export const VisitPrepSection = part(visitG, "VisitPrepSection");
export const FamilyPeople = part(familyG, "FamilyPeople");
export const FamilyProfile = part(familyG, "FamilyProfile");
export const FamilyUpdates = part(familyG, "FamilyUpdates");
export const FamilyVisits = part(familyG, "FamilyVisits");
export const PatientApp = part(patientG, "PatientApp");
export const DoctorMessages = part(messagesG, "DoctorMessages");
const PAGE_GROUPS: Record<Ws, Group<unknown>[]> = {
  patient: [patientG, recordsG, visitG, careG],
  family: [familyG, careG],
  doctor: [doctorG, messagesG, careG],
  admin: [adminG, insightsG],
};
/** Starts loading the screens of the page's own workspace (entry.tsx, before the first paint). */
export function preloadWorkspace(ws: Ws): Promise<unknown> {
  return Promise.all((PAGE_GROUPS[ws] ?? []).map((g) => g.load())).catch(() => undefined);
}

