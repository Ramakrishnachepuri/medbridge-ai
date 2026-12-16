// M9 final (CI #161 attempt 2): the demo database's startup watchdog. The worker posts a progress
// message at every step of its start (pglite.worker.ts, workerProtocol.ts); this fires only when NO
// progress has arrived for BOOT_STALL_MS while the page is visible. A slow start (a slow phone, a slow
// connection: the files report their bytes as they arrive) keeps making progress and never trips it.
// It never restarts anything itself: the page shows a message and a "Start again" button (boot.ts,
// DemoWorkspace.tsx), and only the person's click starts a new worker.

/**
 * The longest silence between two progress messages that still counts as a normal start: 45 seconds.
 *
 * Evidence (rca161/RCA-161-NOTES.md and the M9 final report, section 3.5):
 * - CI, 520 isolated iPhone 13 WebKit boots (run 49656708534): whole start 4.1 to 8.9 s; the longest
 *   single step, PGlite.create (initdb), 2.1 to 5.4 s; compiling both modules 0.2 to 0.8 s.
 * - Local, this progress protocol, Playwright WebKit iPhone 13 profile: whole start 7.5 to 8.1 s, longest
 *   silence 5.2 to 6.1 s. With three busy loops on two cores (the slowest machine we measured): whole start
 *   17.9 to 22.3 s, longest silence 12.5 to 17.1 s (10 boots; the RCA's 20 boots under the same load took
 *   21.7 to 33.3 s in all). iPad (WebKit) under the same load: longest
 *   silence 13.2 to 14.5 s; Chromium (Pixel 7) and Firefox: 2.6 to 6.7 s. Every longest silence is the same step, from the extensions
 *   being set up to PGlite.create returning (fetching the two bundles, starting the module and initdb:
 *   one block of WebAssembly that cannot report progress from inside).
 * - File downloads post their bytes every 250 ms, and the two extension bundles PGlite downloads inside
 *   PGlite.create post every chunk (bundleProgress.ts; before CI #166 that download was silent), so a slow
 *   connection is never silent while bytes arrive.
 * - CI #166 attempt 2 follow-up, iPad WebKit, every .gz delayed 3 s (the saas-m9-boot-watchdog spec's
 *   real-time case): idle 10.0 to 13.2 s in all, longest silence 4.3 to 5.6 s (4 boots); with three busy
 *   loops on this sandbox's two cores, 55.1 to 60.0 s in all, longest silence 32.8 to 36.5 s (5 boots), always
 *   extensions to created (bundles, module start, initdb). That load is far beyond CI (the same case took
 *   8.3 to 16.6 s on CI) but it is the thinnest margin measured: 45 s is 1.23 times it. It is not raised:
 *   a working start under that load still never shows the message.
 * 45 s is 2.6 times the longest silence seen under heavy load and more than 8 times the slowest step on
 * CI, so a slow but working start never shows the message; a stalled worker (CI #161 a2 stayed silent for
 * 44 s and would have stayed silent for ever) shows it after 45 s instead of never.
 */
export const BOOT_STALL_MS = 45_000;

export interface WatchdogTimers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}
/** Whether the page is on screen. A phone that puts the tab in the background pauses the worker too,
 * so time spent hidden never counts as silence; the countdown starts again when the page is shown. */
export interface WatchdogVisibility {
  hidden(): boolean;
  onChange(fn: () => void): () => void;
}

const browserTimers: WatchdogTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};
const browserVisibility: WatchdogVisibility | undefined =
  typeof document === "undefined"
    ? undefined
    : {
        hidden: () => document.visibilityState === "hidden",
        onChange: (fn) => {
          document.addEventListener("visibilitychange", fn);
          return () => document.removeEventListener("visibilitychange", fn);
        },
      };

export interface StallWatchdog {
  /** A progress message arrived: the silence countdown starts again. */
  progress(): void;
  /** The start finished (ready or failed) or was given up: no timer and no listener is left behind. */
  stop(): void;
}

export function startStallWatchdog(onStall: () => void, opts: { ms?: number; timers?: WatchdogTimers; visibility?: WatchdogVisibility } = {}): StallWatchdog {
  const ms = opts.ms ?? BOOT_STALL_MS;
  const timers = opts.timers ?? browserTimers;
  const vis = opts.visibility ?? browserVisibility;
  let handle: unknown = null;
  let stopped = false;
  const disarm = () => {
    if (handle !== null) timers.clear(handle);
    handle = null;
  };
  const arm = () => {
    disarm();
    if (stopped || vis?.hidden()) return;
    handle = timers.set(() => {
      handle = null;
      if (stopped) return;
      stop();
      onStall();
    }, ms);
  };
  const unlisten = vis?.onChange(arm) ?? (() => {});
  function stop() {
    if (stopped) return;
    stopped = true;
    disarm();
    unlisten();
  }
  arm();
  return { progress: arm, stop };
}
