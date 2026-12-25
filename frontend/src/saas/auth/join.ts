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
