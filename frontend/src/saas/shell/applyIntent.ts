// P3 (consolidated assessment 2026-12-28, section 6 item 3): "Work with Us" or "Partner with Us" with an account that
// already exists. After sign-in the sign-in page opens the person's workspace page with a fixed fragment,
// #apply-doctor or #apply-clinic, and that page opens the application form once and takes the fragment out of the
// address at once (as the invitation and email-link fragments do). Two fixed values only; nothing is kept in browser
// storage (DEC-7). It only opens a form in the person's own session: it never gives a role and never chooses a page
// (the page itself is still the allowlisted destination of signinRoutes.ts).
export type ApplyKind = "doctor" | "clinic";

/** The fragment for a kind, or "" for anything else. */
export function applyHash(kind: string | undefined): string {
  return kind === "doctor" || kind === "clinic" ? `#apply-${kind}` : "";
}

/** The kind a fragment asks for, only for the two fixed values. */
export function applyKindFrom(hash: string): ApplyKind | undefined {
  return hash === "#apply-doctor" ? "doctor" : hash === "#apply-clinic" ? "clinic" : undefined;
}

/** The kind this page was opened with (read only; see dropApplyIntent). */
export function peekApplyIntent(): ApplyKind | undefined {
  return typeof window !== "undefined" ? applyKindFrom(window.location.hash) : undefined;
}

/** Take the fragment out of the address once the page has used it (a reload opens the workspace itself). */
export function dropApplyIntent(): void {
  if (typeof window === "undefined" || !applyKindFrom(window.location.hash)) return;
  window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
}
