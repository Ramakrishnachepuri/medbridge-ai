// @vitest-environment node
// M9 final (CI #161 attempt 2): the demo database's startup watchdog and "Start again". Fake workers and a
// manual clock: the watchdog fires only after BOOT_STALL_MS of silence, never while progress arrives, and
// at any moment there is exactly one worker and one database start, whatever the page does (double
// clicks, React StrictMode's second effect, a workspace switch that mounts the page again mid-restart).
import { describe, expect, it } from "vitest";
import { BOOT_STALL_MS, startStallWatchdog, type WatchdogTimers, type WatchdogVisibility } from "./bootWatchdog";
import { createDemoBoot, DemoStalledError, isStalled } from "./bootControl";
import type { FromWorker, ToWorker } from "./db";
import type { WorkerPort } from "./workerDb";

/** A manual clock: timers run only when the test advances time. */
function clock() {
  let now = 0;
  let seq = 0;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const t: WatchdogTimers & { advance(ms: number): void; pending(): number } = {
    set: (fn, ms) => (timers.set(++seq, { at: now + ms, fn }), seq),
    clear: (h) => void timers.delete(h as number),
    advance(ms) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, x]) => x.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    pending: () => timers.size,
  };
  return t;
}
function visibility(): WatchdogVisibility & { set(h: boolean): void; listeners(): number } {
  let hidden = false;
  const ls = new Set<() => void>();
  return {
    hidden: () => hidden,
    onChange: (f) => (ls.add(f), () => void ls.delete(f)),
    set(h) {
      hidden = h;
      ls.forEach((f) => f());
    },
    listeners: () => ls.size,
  };
}
class FakeWorker implements WorkerPort {
  onmessage: ((ev: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((ev: ErrorEvent) => void) | null = null;
  sent: ToWorker[] = [];
  terminated = false;
  postMessage(m: ToWorker) {
    this.sent.push(m);
  }
  terminate() {
    this.terminated = true;
  }
  emit(m: FromWorker) {
    this.onmessage?.({ data: m } as MessageEvent<FromWorker>);
  }
}
const assets = () => ({ wasm: "w", initdb: "i", data: "d", pgcrypto: "p", citext: "c" });
const flush = () => new Promise((r) => setTimeout(r, 0));

function setup() {
  const t = clock();
  const v = visibility();
  const workers: FakeWorker[] = [];
  const boot = createDemoBoot(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  }, assets, { timers: t, visibility: v });
  return { t, v, workers, boot };
}

describe("startup watchdog timeout", () => {
  it("is 45 seconds (evidence in bootWatchdog.ts and the M9 final report, section 3.5)", () => {
    expect(BOOT_STALL_MS).toBe(45_000);
  });
});

describe("startStallWatchdog", () => {
  it("fires once after BOOT_STALL_MS of silence, and leaves no timer or listener behind", () => {
    const t = clock();
    const v = visibility();
    let fired = 0;
    startStallWatchdog(() => fired++, { timers: t, visibility: v });
    t.advance(BOOT_STALL_MS - 1);
    expect(fired).toBe(0);
    t.advance(1);
    expect(fired).toBe(1);
    t.advance(10 * BOOT_STALL_MS);
    expect(fired).toBe(1);
    expect(t.pending()).toBe(0);
    expect(v.listeners()).toBe(0);
  });

  it("never fires while progress keeps arriving, however long the whole start takes", () => {
    const t = clock();
    let fired = 0;
    const w = startStallWatchdog(() => fired++, { timers: t, visibility: visibility() });
    for (let i = 0; i < 100; i++) {
      t.advance(BOOT_STALL_MS - 1000); // 100 steps of 44 s: over an hour in all
      w.progress();
    }
    expect(fired).toBe(0);
    w.stop();
    expect(t.pending()).toBe(0);
  });

  it("does not count time while the page is hidden; counts again from zero when it is shown", () => {
    const t = clock();
    const v = visibility();
    let fired = 0;
    startStallWatchdog(() => fired++, { timers: t, visibility: v });
    t.advance(BOOT_STALL_MS - 1000);
    v.set(true);
    t.advance(10 * BOOT_STALL_MS);
    expect(fired).toBe(0);
    v.set(false);
    t.advance(BOOT_STALL_MS - 1);
    expect(fired).toBe(0);
    t.advance(1);
    expect(fired).toBe(1);
  });

  it("stop() is final: no fire, no timer, no listener", () => {
    const t = clock();
    const v = visibility();
    let fired = 0;
    const w = startStallWatchdog(() => fired++, { timers: t, visibility: v });
    w.stop();
    w.progress();
    v.set(true);
    v.set(false);
    t.advance(10 * BOOT_STALL_MS);
    expect(fired).toBe(0);
    expect(t.pending()).toBe(0);
    expect(v.listeners()).toBe(0);
  });
});

describe("createDemoBoot: one worker, one start", () => {
  it("every start() caller (StrictMode's second effect, a remount) gets the same start and the same worker", async () => {
    const { workers, boot } = setup();
    const a = boot.start();
    const b = boot.start();
    expect(a).toBe(b);
    expect(workers).toHaveLength(1);
    expect(workers[0].sent.filter((m) => m.op === "boot")).toHaveLength(1);
    workers[0].emit({ op: "ready" });
    expect(await a).toBe(await b);
    expect(boot.start()).toBe(a);
    expect(boot.restart()).toBe(a); // nothing to restart: the start that is running (or done) is kept
    expect(workers).toHaveLength(1);
    expect(boot.stats).toEqual({ created: 1, alive: 1 });
  });

  it("a slow start with steady progress never stalls", async () => {
    const { t, workers, boot } = setup();
    const p = boot.start();
    let settled = false;
    p.then(() => (settled = true), () => (settled = true));
    for (const step of ["started", "files", "files", "compiled", "compiled", "extensions", "created", "migrations", "seed"] as const) {
      t.advance(BOOT_STALL_MS - 1);
      workers[0].emit({ op: "progress", step });
    }
    await flush();
    expect(settled).toBe(false);
    workers[0].emit({ op: "ready" });
    await expect(p).resolves.toBeTruthy();
    expect(workers[0].terminated).toBe(false);
    expect(t.pending()).toBe(0);
  });

  it("silence ends the start with DemoStalledError and terminates and releases that worker at once; nothing restarts by itself", async () => {
    const { t, v, workers, boot } = setup();
    const p = boot.start();
    workers[0].emit({ op: "progress", step: "started" });
    workers[0].emit({ op: "progress", step: "files", done: 3, total: 3 });
    expect(boot.phase()).toBe("files:3/3");
    t.advance(BOOT_STALL_MS);
    const e = await p.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(DemoStalledError);
    expect(boot.phase()).toBe("stalled");
    expect(isStalled(e)).toBe(true);
    expect(workers[0].terminated).toBe(true);
    expect(workers[0].onmessage).toBeNull();
    expect(workers[0].onerror).toBeNull();
    expect(t.pending()).toBe(0);
    expect(v.listeners()).toBe(0);
    t.advance(100 * BOOT_STALL_MS);
    expect(workers).toHaveLength(1); // no automatic retry
    expect(boot.start()).toBe(p); // a remount sees the stalled start (the page shows "Start again")
    expect(boot.stats).toEqual({ created: 1, alive: 0 });
  });

  it("a late message from the stalled worker changes nothing", async () => {
    const { t, workers, boot } = setup();
    const p = boot.start();
    t.advance(BOOT_STALL_MS);
    await p.catch(() => {});
    workers[0].emit({ op: "ready" }); // listener removed: never reaches the start
    const again = boot.restart();
    expect(workers).toHaveLength(2);
    workers[0].emit({ op: "ready" });
    let done = false;
    again.then(() => (done = true));
    await flush();
    expect(done).toBe(false);
    workers[1].emit({ op: "ready" });
    await again;
  });

  it("Start again: exactly one new worker however often it is pressed (double click, two components)", async () => {
    const { t, workers, boot } = setup();
    const first = boot.start();
    t.advance(BOOT_STALL_MS);
    await first.catch(() => {});
    const r1 = boot.restart();
    const r2 = boot.restart();
    const r3 = boot.restart();
    expect(r2).toBe(r1);
    expect(r3).toBe(r1);
    expect(boot.start()).toBe(r1); // a workspace switch during the restart joins it
    expect(workers).toHaveLength(2);
    expect(boot.stats).toEqual({ created: 2, alive: 1 });
    expect(workers[1].sent.filter((m) => m.op === "boot")).toHaveLength(1);
    workers[1].emit({ op: "progress", step: "started" });
    expect(boot.phase()).toBe("started");
    workers[1].emit({ op: "ready" });
    await expect(r1).resolves.toBeTruthy();
    expect(boot.phase()).toBe("ready");
    expect(boot.restart()).toBe(r1);
    expect(workers).toHaveLength(2);
    expect(t.pending()).toBe(0);
  });

  it("the restarted start has its own watchdog, and can stall and be restarted again, one worker at a time", async () => {
    const { t, workers, boot } = setup();
    const first = boot.start();
    t.advance(BOOT_STALL_MS);
    await first.catch(() => {});
    for (let i = 1; i <= 3; i++) {
      const r = boot.restart();
      expect(workers).toHaveLength(i + 1);
      expect(workers.filter((w) => !w.terminated)).toHaveLength(1);
      t.advance(BOOT_STALL_MS);
      await expect(r).rejects.toBeInstanceOf(DemoStalledError);
      expect(workers.filter((w) => !w.terminated)).toHaveLength(0);
    }
    const last = boot.restart();
    workers.at(-1)!.emit({ op: "ready" });
    await last;
    expect(boot.stats).toEqual({ created: 5, alive: 1 });
  });

  it("a start the worker reports as failed keeps its message (not a stall), and Start again replaces that worker", async () => {
    const { workers, boot } = setup();
    const p = boot.start();
    workers[0].emit({ op: "failed", message: "wasm missing" });
    await expect(p).rejects.toThrow("wasm missing");
    expect(isStalled(await p.catch((e: unknown) => e))).toBe(false);
    const r = boot.restart();
    expect(workers[0].terminated).toBe(true);
    expect(workers).toHaveLength(2);
    workers[1].emit({ op: "ready" });
    await r;
    expect(boot.stats).toEqual({ created: 2, alive: 1 });
  });
});
