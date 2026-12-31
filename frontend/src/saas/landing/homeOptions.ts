// WS2 (owner UAT 2026-12-31, decisions D2 and D3): the two home page layouts for the owner to choose from, and the one
// small pilot notice.
// * Layout: option A (photo hero, default) or option B (product-screen hero). The build chooses with VITE_HOME_VARIANT
//   ("A" or "B", default A). For the owner's side-by-side review, ?home=a or ?home=b on the page address shows the other
//   option without a new build; it changes the layout only, never what the page can do.
// * Pilot notice: shown until 26 January 2027, 12:00 CST (18:00 UTC, the end of the open pilot), then never again; the
//   person can dismiss it, and this browser remembers that (a plain flag, nothing personal).

import { rememberPilotNoticeDismissed, storedPilotNoticeDismissed } from "../shell/prefs";

export type HomeVariant = "A" | "B";

const norm = (v: string | null | undefined): HomeVariant | null => {
  const s = (v ?? "").trim().toUpperCase();
  return s === "A" || s === "B" ? s : null;
};

/** The layout for this page: ?home= first (owner review), then the build's choice, then A. */
export function homeVariant(search: string, built: string | undefined = import.meta.env?.VITE_HOME_VARIANT as string | undefined): HomeVariant {
  let q: string | null = null;
  try {
    q = new URLSearchParams(search).get("home");
  } catch {
    q = null;
  }
  return norm(q) ?? norm(built) ?? "A";
}

/** 2027-01-26 12:00 CST (UTC-06:00) = 18:00 UTC: owner decision D3. */
export const PILOT_NOTICE_UNTIL = Date.UTC(2027, 0, 26, 18, 0, 0);
export { PILOT_NOTICE_KEY } from "../shell/prefs";

/** Whether the pilot notice shows: before the end of the pilot and not dismissed in this browser. */
export function pilotNoticeVisible(now: number, dismissed: boolean): boolean {
  return now < PILOT_NOTICE_UNTIL && !dismissed;
}

/** The dismissed flag lives with the device's other small choices (shell/prefs.ts, the one pinned localStorage file). */
export const readDismissed = (): boolean => storedPilotNoticeDismissed();
export const writeDismissed = (): void => rememberPilotNoticeDismissed();
