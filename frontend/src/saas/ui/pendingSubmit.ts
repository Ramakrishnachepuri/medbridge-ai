// UAT 2026-12-19 (owner items 2 and 6): one shared pending and no-double-submit helper for every create,
// save and submit press in the patient, family, clinic admin and platform admin workspaces.
// * The press shows at once that it was taken: the button that was pressed gets aria-busy and disabled
//   (and a "Working on it" look from CSS [aria-busy=true]) until the answer arrives, and the workspace
//   shows "Working on it, please wait." where its result will appear.
// * The same action cannot run twice while the first is still on its way (a second press, a double click,
//   Enter twice): it is ignored. A different action (another row's button) still runs.
// * The result (success or error) replaces the pending line in the same place (ui/reveal.tsx).
// The server side keeps its own guard where a repeated POST could make a duplicate (Idempotency-Key on
// bookings, one live appointment per slot, single-use invitations); this helper only stops the browser
// from sending the second request.
// Integration 2026-12-20: the doctor visit (src/saas/clinical) uses the same guard through `usePending`
// below (exclusive: one visit action at a time on the screen) and the PendButton of ui/PendingLine.tsx;
// one helper for all five workspaces.
import { useCallback, useRef, useState } from "react";

export type PendingLang = "en" | "te" | "hi";

export const PENDING_TEXT: Readonly<Record<PendingLang, string>> = Object.freeze({
  en: "Working on it, please wait.",
  te: "పని జరుగుతోంది, దయచేసి వేచి ఉండండి.",
  hi: "काम हो रहा है, कृपया रुकें।",
});
export const pendingText = (lang: string): string => PENDING_TEXT[(lang === "te" || lang === "hi" ? lang : "en") as PendingLang];

let lastPress: { el: HTMLElement; at: number } | null = null;
const PRESS_WINDOW_MS = 1500;

function pressable(t: EventTarget | null): HTMLElement | null {
  const el = t instanceof Element ? t.closest<HTMLElement>("button, input[type=submit], [role=button]") : null;
  return el ?? null;
}

/** Remember the control the person pressed last (capture phase, so it is known before any handler runs). */
export function trackPresses(doc: Document | undefined = typeof document === "undefined" ? undefined : document): () => void {
  if (!doc) return () => undefined;
  const onPress = (e: Event) => {
    const el = pressable(e.target);
    if (el) lastPress = { el, at: Date.now() };
  };
  const onSubmit = (e: Event) => {
    const s = (e as SubmitEvent).submitter;
    const el = pressable(s ?? null) ?? (e.target instanceof HTMLFormElement ? e.target.querySelector<HTMLElement>("button[type=submit], button:not([type])") : null);
    if (el) lastPress = { el, at: Date.now() };
  };
  doc.addEventListener("click", onPress, true);
  doc.addEventListener("submit", onSubmit, true);
  return () => {
    doc.removeEventListener("click", onPress, true);
    doc.removeEventListener("submit", onSubmit, true);
  };
}
trackPresses();

/** The control pressed for the action starting now: the last press if it was just now, else the focused button. */
function pressedNow(): HTMLElement | null {
  if (lastPress && Date.now() - lastPress.at < PRESS_WINDOW_MS && lastPress.el.isConnected) return lastPress.el;
  const a = typeof document === "undefined" ? null : document.activeElement;
  return a instanceof HTMLElement && pressable(a) === a ? a : null;
}

/**
 * Mark the pressed control as pending; returns the function that puts it back. A control that was already
 * disabled is left as it was.
 */
export function holdPressed(): () => void {
  const el = pressedNow();
  if (!el || el.getAttribute("aria-busy") === "true") return () => undefined;
  const wasDisabled = (el as HTMLButtonElement).disabled === true;
  el.setAttribute("aria-busy", "true");
  el.setAttribute("data-pending", "true");
  if (!wasDisabled && "disabled" in el) (el as HTMLButtonElement).disabled = true;
  return () => {
    el.removeAttribute("aria-busy");
    el.removeAttribute("data-pending");
    if (!wasDisabled && "disabled" in el) (el as HTMLButtonElement).disabled = false;
  };
}

/**
 * One guard per workspace action hook: `start(key)` answers false while an action with the same key is
 * still running (the second press is ignored), else marks it running and returns true; `end(key)` frees it.
 */
export function submitGuard(opts: { exclusive?: boolean } = {}) {
  const running = new Set<string>();
  return {
    start(key: string): boolean {
      if (running.has(key) || (opts.exclusive === true && running.size > 0)) return false;
      running.add(key);
      return true;
    },
    end(key: string) {
      running.delete(key);
    },
    busy(key?: string): boolean {
      return key === undefined ? running.size > 0 : running.has(key);
    },
  };
}

/** Run `f` once per key at a time with the pressed control held pending; resolves undefined when ignored. */
export async function guarded<T>(guard: ReturnType<typeof submitGuard>, key: string, f: () => Promise<T>): Promise<{ ran: true; value: T } | { ran: false }> {
  if (!guard.start(key)) return { ran: false };
  const release = holdPressed();
  try {
    return { ran: true, value: await f() };
  } finally {
    release();
    guard.end(key);
  }
}

/** "Please wait" on a pressed visit button, EN, TE, HI (same order as shell/i18n T3). */
export const WAIT_T3 = ["Please wait", "దయచేసి ఆగండి", "कृपया रुकें"] as const;
export const waitText = (lang: string): string => WAIT_T3[lang === "te" ? 1 : lang === "hi" ? 2 : 0];

/**
 * One action at a time for a screen (the doctor visit). `start` is checked synchronously against the shared
 * guard (not React state), so a double click that lands before React re-renders is still refused (state
 * alone let the second click through: nine follow-ups). `pending` names the running action for the button.
 */
export function usePending() {
  const guard = useRef(submitGuard({ exclusive: true }));
  const current = useRef<string | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  const start = useCallback((key: string) => {
    if (!guard.current.start(key)) return false;
    current.current = key;
    setPending(key);
    return true;
  }, []);
  const end = useCallback(() => {
    if (current.current !== null) guard.current.end(current.current);
    current.current = null;
    setPending(null);
  }, []);
  return { pending, start, end };
}
