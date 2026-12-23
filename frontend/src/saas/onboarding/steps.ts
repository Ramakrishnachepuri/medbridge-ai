// M13: the status timeline of a doctor or clinic application (Onboarding.tsx).
import type { MyApplication, OnboardKind } from "./api";

export type StepState = "done" | "now" | "todo" | "stopped";

export function stepsFor(kind: OnboardKind, a: MyApplication | undefined, draftSaved: boolean, mfaEnrolled: boolean): { id: string; label: string; state: StepState }[] {
  const decided = a && a.status !== "pending";
  const steps: { id: string; label: string; state: StepState }[] = [
    { id: "draft", label: draftSaved && !a ? "Your details (saved)" : "Your details", state: a ? "done" : "now" },
    { id: "sent", label: "Sent to the MedBridge team", state: a ? "done" : "todo" },
    { id: "review", label: a?.status === "rejected" ? "Not approved" : "Reviewed by the MedBridge team", state: !a ? "todo" : a.status === "pending" ? "now" : a.status === "rejected" ? "stopped" : "done" },
  ];
  if (kind === "doctor") {
    const v = a?.doctor_status;
    steps.push({ id: "checks", label: "Registration checks by two MedBridge reviewers", state: v === "verified" ? "done" : decided && a?.status === "approved" ? "now" : "todo" });
  }
  steps.push({ id: "mfa", label: "Set up an authenticator app", state: mfaEnrolled ? "done" : decided && a?.status === "approved" ? "now" : "todo" });
  return steps;
}

