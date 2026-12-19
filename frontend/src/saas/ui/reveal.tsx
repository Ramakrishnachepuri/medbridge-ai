// M10 Phase 1 (FUNC-01..25): one shared way to show the result of a press where the person is looking.
// The audit found results drawn far from the button with nothing moving there (FUNC-AUDIT.md patterns
// 1 and 2). Every result line, opened panel and confirmation goes through reveal(): it scrolls the
// element into view (only as far as needed, above the phone's fixed bottom bar thanks to the scroll
// margin below) and moves keyboard focus to it, so screen readers read it too. No animation: instant,
// so it also suits reduced-motion settings.
import { useEffect, useLayoutEffect, useRef } from "react";

/** Keeps a revealed element clear of the phone bottom bar (88 px) and the top edge. */
export const REVEAL_MARGIN = "scroll-mt-4 scroll-mb-[104px]";

/** Counts every reveal, so a result line that keeps itself on screen knows when something newer was shown. */
let revealed = 0;

export function reveal(el: HTMLElement | null, opts: { focus?: boolean; block?: ScrollLogicalPosition } = {}) {
  if (!el) return;
  revealed += 1;
  bringIntoView(el, opts);
}

function bringIntoView(el: HTMLElement, opts: { focus?: boolean; block?: ScrollLogicalPosition }) {
  const { focus = true, block = "nearest" } = opts;
  if (focus) {
    if (!el.hasAttribute("tabindex")) el.setAttribute("tabindex", "-1");
    el.focus({ preventScroll: true });
  }
  if (typeof el.scrollIntoView === "function") el.scrollIntoView({ block, inline: "nearest" });
}

/**
 * A ref that is revealed every time `when` changes to a value other than null, undefined or false
 * (a message text, a counter, an id). Use it on the element that shows the result.
 */
export function useReveal<T extends HTMLElement>(when: unknown, opts?: { focus?: boolean; block?: ScrollLogicalPosition }) {
  const ref = useRef<T>(null);
  const focus = opts?.focus;
  const block = opts?.block;
  useLayoutEffect(() => {
    if (when === null || when === undefined || when === false) return;
    reveal(ref.current, { focus, block });
  }, [when, focus, block]);
  return ref;
}

/** Reveal once, when the element first appears (a panel, a form or a confirmation that just opened). */
export function useRevealOnMount<T extends HTMLElement>(opts?: { focus?: boolean; block?: ScrollLogicalPosition }) {
  const ref = useRef<T>(null);
  const focus = opts?.focus;
  const block = opts?.block;
  useEffect(() => {
    reveal(ref.current, { focus, block });
  }, [focus, block]);
  return ref;
}

const OK_CLS = "m-0 rounded-[10px] bg-[#eaf5ef] p-2 text-[15px] text-[#245a3f] outline-none focus-visible:ring-2 focus-visible:ring-brand-500";
const ERR_CLS = "m-0 rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger outline-none focus-visible:ring-2 focus-visible:ring-brand-500";

/**
 * A success or error line that reveals itself each time `seq` changes (pass a counter that grows with
 * every result, so the same text twice is still shown again). Test ids stay those of each screen.
 */
export function ResultLine({ ok, err, seq, okId, errId, className = "" }: { ok?: string | null; err?: string | null; seq: number; okId: string; errId: string; className?: string }) {
  const ref = useReveal<HTMLParagraphElement>(ok || err ? seq : null);
  useKeepInView(ref, ok || err ? seq : null);
  if (err) return <p ref={ref} tabIndex={-1} className={`${ERR_CLS} ${REVEAL_MARGIN} ${className}`} role="alert" data-testid={errId}>{err}</p>;
  if (ok) return <p ref={ref} tabIndex={-1} className={`${OK_CLS} ${REVEAL_MARGIN} ${className}`} role="status" data-testid={okId}>{ok}</p>;
  return null;
}

/** How long after a result appears the page may still be settling (a list reloading above it). */
const SETTLE_MS = 2000;

/**
 * M10 Phase 2b (CI #180, Pixel 7, M7 D7 "Session added"): a result line is revealed when it appears, but
 * the list above it often reloads a moment later (the row just added) and pushes the line down under the
 * phone's bottom bar. While the page settles, each time its height changes the line is brought back on
 * screen if it has left it (no focus move, no scrolling when it is still in view).
 * CI #181 (iPhone 13, 390x664): it stops as soon as the person moves on, so it never pulls the page back
 * from what they opened next. A press, a key, a scroll by hand or a newer reveal (an explanation, a
 * "Withdraw?" question opening at its row) ends it; before, the newer part opened in view and the line
 * then scrolled the page back to itself, leaving the part off screen.
 */
function useKeepInView(ref: React.RefObject<HTMLElement | null>, when: unknown) {
  useEffect(() => {
    const el = ref.current;
    if (!el || when === null || when === undefined || when === false || typeof ResizeObserver === "undefined") return;
    const mine = revealed; // this line's own reveal has run (layout effect); anything newer is the person's
    let ro: ResizeObserver | null = null;
    let done = false;
    const stop = () => {
      done = true;
      ro?.disconnect();
      ro = null;
      for (const ev of MOVED_ON) window.removeEventListener(ev, stop, true);
    };
    const check = () => {
      if (done) return;
      if (revealed !== mine) return stop();
      const nav = document.querySelector("[data-testid=ws-nav]");
      const bottom = nav && getComputedStyle(nav).position === "fixed" ? nav.getBoundingClientRect().top : window.innerHeight;
      const r = el.getBoundingClientRect();
      if (r.height > 0 && (r.top < 0 || r.bottom > bottom)) bringIntoView(el, { focus: false });
    };
    ro = new ResizeObserver(check);
    ro.observe(document.body);
    for (const ev of MOVED_ON) window.addEventListener(ev, stop, { capture: true, passive: true });
    const t = window.setTimeout(stop, SETTLE_MS);
    return () => {
      window.clearTimeout(t);
      stop();
    };
  }, [ref, when]);
}

/** What a person does when they move on from a result: press, type, or scroll the page themselves. */
const MOVED_ON = ["pointerdown", "keydown", "wheel", "touchmove"] as const;

/** The phone's fixed bottom bar plus a gap: the same 104 px as the scroll-mb in REVEAL_MARGIN. */
const BAR_CLEAR = 104;
/** How much of a part that just opened must be readable above that line before nothing needs to move. */
const START_SEEN = 64;

/**
 * M10 Phase 2a (CI #178, iPhone 13): bring the start of a part that just opened on screen, but only when it
 * is not (it starts under the phone bottom bar, below the window, or above the top edge). Used for a
 * sub-tab whose content is drawn under the tabs: on a phone the taller Phase 2a header pushed it under the
 * bottom bar, so the press seemed to do nothing. Focus stays on the tab pressed unless `focus` is set.
 */
export function revealStart(el: HTMLElement | null, opts: { focus?: boolean } = {}) {
  if (!el) return;
  const top = el.getBoundingClientRect().top;
  if (top >= 0 && top <= window.innerHeight - BAR_CLEAR - START_SEEN) return;
  reveal(el, { focus: opts.focus ?? false, block: "start" });
}

/** Scroll to the top of the page and put focus on its heading (every tab or section change, FUNC-05). */
export function revealPageTop(headingId: string) {
  window.scrollTo({ top: 0, left: 0 });
  const h = document.getElementById(headingId);
  if (h) h.focus({ preventScroll: true });
}

/**
 * M10 final (IV:154, decided in this build: show the FIRST message). A form pressed with several problems
 * brings the first one (in page order) to the middle of the screen with its message, and puts the cursor in
 * that field, on every screen height. The others stay marked at their fields and are reached by scrolling,
 * as a person fixes them one by one. A problem is an input with aria-invalid, or a group marked data-invalid
 * (choice chips, the consent box); its message is the input's own error line (aria-describedby "-e"), else
 * the group's alert, else the alert right after the group.
 */
export function revealFirstProblem(root: ParentNode | null): HTMLElement | null {
  const bad = root?.querySelector<HTMLElement>("[aria-invalid=true], [data-invalid=true]") ?? null;
  if (!bad) return null;
  const field = bad.matches("input, select, textarea") ? bad : bad.querySelector<HTMLElement>("input, select, textarea, button");
  const ids = (bad.getAttribute("aria-describedby") ?? "").split(/\s+/).filter(Boolean);
  const own = ids.map((i) => document.getElementById(i)).find((e) => e?.getAttribute("role") === "alert") ?? null;
  const next = bad.nextElementSibling instanceof HTMLElement && bad.nextElementSibling.getAttribute("role") === "alert" ? bad.nextElementSibling : null;
  const msg = own ?? bad.querySelector<HTMLElement>("[role=alert]") ?? next ?? bad;
  if (typeof msg.scrollIntoView === "function") msg.scrollIntoView({ block: "center", inline: "nearest" });
  field?.focus({ preventScroll: true });
  return msg;
}
