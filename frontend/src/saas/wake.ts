// P1 (2026-12-28, D9, D10, owner-approved assessment section 12): the first call a page makes (GET /auth/options on
// the sign-in page and on Work with Us / Partner with Us) may meet the free API while it is asleep: a gateway page
// (502, 503 or 504, often HTML), no connection, or no answer in time. That is not "sign-in is off" or "applications
// are closed". Such a call is tried again a few times with growing pauses (2, 4, 8, 16 and 30 seconds, about a
// minute in all) while the page says MedBridge is waking up; then the page offers Try again. A real answer (any
// JSON, or a 404 that says the route is not offered) is never retried. No keep-alive pings: only these few tries,
// only while the person is on the page.
import { ApiError } from "./types";

export const WAKE_DELAYS_MS: readonly number[] = Object.freeze([2_000, 4_000, 8_000, 16_000, 30_000]);

/** A failure that a sleeping or waking API gives (worth another try), as opposed to a real answer. */
export function wakeable(e: unknown): boolean {
  if (e instanceof ApiError) return e.status === 0 || e.status >= 500 || e.code === "network" || e.code === "timeout" || e.code === "unavailable";
  return e instanceof TypeError; // fetch's own "failed to fetch"
}

export interface WakeOptions {
  /** Called once, before the first pause, when the first try failed in a waking way. */
  onWaking?: () => void;
  delays?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
  /** The page is still there (a closed page stops trying). */
  live?: () => boolean;
}

const pause = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** P2 (2026-12-28, CI #308 run 52420308771): a device that says it is offline is not meeting a sleeping API, so its
 * failed call is not tried again: the page shows its offline state at once (the app shell's offline banner and the
 * paused sign-in, M9 WP-O) instead of "MedBridge is waking up" for a minute. */
export function deviceOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

/** Runs fn; while it fails in a waking way, waits and tries again (WAKE_DELAYS_MS). Throws the last error. */
export async function withWake<T>(fn: () => Promise<T>, o: WakeOptions = {}): Promise<T> {
  const delays = o.delays ?? WAKE_DELAYS_MS;
  const sleep = o.sleep ?? pause;
  let told = false;
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (!wakeable(e) || deviceOffline() || i >= delays.length || (o.live && !o.live())) throw e;
      if (!told) {
        told = true;
        o.onWaking?.();
      }
      await sleep(delays[i]);
      if (o.live && !o.live()) throw e;
    }
  }
}
