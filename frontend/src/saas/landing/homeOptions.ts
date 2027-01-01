// WS2 (owner UAT 2026-12-31, decision D3, and the 17:33 CST choice of homepage option A): the one small pilot notice,
// and what the home page says about availability once the pilot ends.
// * Option A is the only home page layout (the owner chose it on 2026-12-31 17:33 CST); option B, its build variable
//   and its address switch are gone.
// * Pilot notice: shown until 26 January 2027, 12:00 CST (18:00 UTC, the end of the open pilot), then never again; the
//   person can dismiss it, and this browser remembers that (a plain flag, nothing personal).
// * After the pilot: the commercial availability line is a draft for the owner to approve. Until COMMERCIAL_NOTICE_APPROVED
//   is set to true by the owner's written approval, nothing is shown after the pilot ends (never unapproved wording).

import { rememberPilotNoticeDismissed, storedPilotNoticeDismissed } from "../shell/prefs";
import { type T3 } from "../shell/i18n";

/** 2027-01-26 12:00 CST (UTC-06:00) = 18:00 UTC: owner decision D3. */
export const PILOT_NOTICE_UNTIL = Date.UTC(2027, 0, 26, 18, 0, 0);
export { PILOT_NOTICE_KEY } from "../shell/prefs";

/** Whether the pilot notice shows: before the end of the pilot and not dismissed in this browser. */
export function pilotNoticeVisible(now: number, dismissed: boolean): boolean {
  return now < PILOT_NOTICE_UNTIL && !dismissed;
}

/** PLACEHOLDER, needs the owner's written approval before it may be shown (and counsel's view of any claim in it). */
export const COMMERCIAL_NOTICE_APPROVED = false;
export const COMMERCIAL_NOTICE_DRAFT: T3 = [
  "[OWNER TO APPROVE] MedBridge is open for patients, doctors and clinics.",
  "[OWNER TO APPROVE] MedBridge రోగులు, డాక్టర్లు, క్లినిక్‌ల కోసం అందుబాటులో ఉంది.",
  "[OWNER TO APPROVE] MedBridge मरीज़ों, डॉक्टरों और क्लिनिकों के लिए उपलब्ध है।",
];

/** Which availability notice the home page shows at this moment: the pilot notice, the approved commercial line, or none. */
export function availabilityNotice(now: number, dismissed: boolean, approved: boolean = COMMERCIAL_NOTICE_APPROVED): "pilot" | "commercial" | null {
  if (now < PILOT_NOTICE_UNTIL) return dismissed ? null : "pilot";
  return approved ? "commercial" : null;
}

/** The dismissed flag lives with the device's other small choices (shell/prefs.ts, the one pinned localStorage file). */
export const readDismissed = (): boolean => storedPilotNoticeDismissed();
export const writeDismissed = (): void => rememberPilotNoticeDismissed();
