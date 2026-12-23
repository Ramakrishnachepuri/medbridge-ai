// M13 (SAAS_FLAG_PROFESSIONAL_ONBOARDING): "Apply as a doctor / clinic" opens signin.html?join=doctor or
// ?join=clinic. The intent only decides that Continue with Google may make a new account with no role.
import type { JoinIntent } from "./accountsApi";

/** The join intent from the page address; anything other than doctor or clinic is ignored. */
export function joinIntentFrom(search: string): JoinIntent | undefined {
  const v = new URLSearchParams(search || "").get("join");
  return v === "doctor" || v === "clinic" ? v : undefined;
}
