// P3 (consolidated assessment 2026-12-28, section 6 item 3): "Work with Us" or "Partner with Us" with an account that
// already exists. The sign-in page keeps the chosen application kind for this tab only (sessionStorage), and the
// workspace page that opens after sign-in (or after Google's return to the fixed redirect page) opens that
// application form once. Only "doctor" or "clinic", written by MedBridge's own pages, never read from the address
// bar, valid for 30 minutes. It only opens a form: it never gives a role and never chooses a page.
export type ApplyKind = "doctor" | "clinic";

const KEY = "mb.apply-intent";
const MAX_AGE_MS = 30 * 60 * 1000;

function store(): Storage | undefined {
  try {
    return typeof window !== "undefined" ? window.sessionStorage : undefined;
  } catch {
    return undefined;
  }
}

/** Kept by the sign-in page when the person chose a doctor or clinic application. */
export function keepApplyIntent(kind: ApplyKind | undefined, now = Date.now()): void {
  if (kind !== "doctor" && kind !== "clinic") return;
  try {
    store()?.setItem(KEY, JSON.stringify({ kind, at: now }));
  } catch {
    /* storage full or blocked: the person can still open Add a role from My roles */
  }
}

/** The kept kind, when it is one of the two values and fresh; anything else is treated as absent. */
export function peekApplyIntent(now = Date.now()): ApplyKind | undefined {
  try {
    const raw = store()?.getItem(KEY);
    if (!raw) return undefined;
    const v = JSON.parse(raw) as { kind?: unknown; at?: unknown };
    const fresh = typeof v.at === "number" && now - v.at >= 0 && now - v.at <= MAX_AGE_MS;
    return fresh && (v.kind === "doctor" || v.kind === "clinic") ? v.kind : undefined;
  } catch {
    return undefined;
  }
}

/** Forget the kept kind (once a workspace page has used it, or on sign out). */
export function dropApplyIntent(): void {
  try {
    store()?.removeItem(KEY);
  } catch {
    /* nothing kept */
  }
}
