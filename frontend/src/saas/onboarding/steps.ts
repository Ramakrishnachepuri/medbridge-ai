// M13: the status timeline of a doctor or clinic application (Onboarding.tsx), in the chosen language.
import type { Lang } from "../shell/i18n";
import type { MyApplication, OnboardKind } from "./api";
import { onbT } from "./onbText";

export type StepState = "done" | "now" | "todo" | "stopped";

export function stepsFor(kind: OnboardKind, a: MyApplication | undefined, draftSaved: boolean, mfaEnrolled: boolean, lang: Lang = "en"): { id: string; label: string; state: StepState }[] {
  const decided = a && a.status !== "pending";
  const steps: { id: string; label: string; state: StepState }[] = [
    { id: "draft", label: onbT(draftSaved && !a ? "stDetailsSaved" : "stDetails", lang), state: a ? "done" : "now" },
    { id: "sent", label: onbT("stSent", lang), state: a ? "done" : "todo" },
    { id: "review", label: onbT(a?.status === "rejected" ? "stRejected" : "stReview", lang), state: !a ? "todo" : a.status === "pending" ? "now" : a.status === "rejected" ? "stopped" : "done" },
  ];
  if (kind === "doctor") {
    const v = a?.doctor_status;
    steps.push({ id: "checks", label: onbT("stChecks", lang), state: v === "verified" ? "done" : decided && a?.status === "approved" ? "now" : "todo" });
  }
  steps.push({ id: "mfa", label: onbT("stMfa", lang), state: mfaEnrolled ? "done" : decided && a?.status === "approved" ? "now" : "todo" });
  return steps;
}
