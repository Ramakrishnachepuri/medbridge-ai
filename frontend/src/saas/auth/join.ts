// M13 (SAAS_FLAG_PROFESSIONAL_ONBOARDING): "Apply as a doctor / clinic" opens signin.html?join=doctor or
// ?join=clinic. The intent only decides that Continue with Google may make a new account with no role.
import type { JoinIntent } from "./accountsApi";

/** The join intent from the page address; anything other than doctor or clinic is ignored. */
export function joinIntentFrom(search: string): JoinIntent | undefined {
  const v = new URLSearchParams(search || "").get("join");
  return v === "doctor" || v === "clinic" ? v : undefined;
}

/** M16 UAT-03: the join intent of this page (signin.html?join=...), for the common sign-in page. */
export function pageJoinIntent(): JoinIntent | undefined {
  return typeof window !== "undefined" ? joinIntentFrom(window.location.search) : undefined;
}

/** M16 UAT-03: the fixed same-origin page to return to after Sign out on the application page. */
export function joinPage(j: JoinIntent | undefined): string {
  return j === "doctor" || j === "clinic" ? `/signin.html?join=${j}` : "/signin.html";
}

/** M16 UAT-03: Work with Us > Apply with email opens signin.html?join=...&with=email on the email form. */
export function joinWithEmailFrom(search: string): boolean {
  return !!joinIntentFrom(search) && new URLSearchParams(search || "").get("with") === "email";
}

/** P2 (2026-12-28, assessment section 9): Get started on the home page opens signin.html?start (the role chooser);
 * ?start=patient, ?start=doctor and ?start=clinic open that journey's first screen. No start: undefined. Any other
 * value is the chooser. Fixed values only; nothing from the address is ever used as a destination. */
export type StartChoice = "chooser" | "patient" | JoinIntent;
export function startFrom(search: string): StartChoice | undefined {
  const q = new URLSearchParams(search || "");
  if (!q.has("start")) return undefined;
  const v = q.get("start");
  return v === "patient" || v === "doctor" || v === "clinic" ? v : "chooser";
}
