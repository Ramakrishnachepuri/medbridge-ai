// M9 WP-O: sign-out deletes every Cache Storage entry and the offline memory, then asks the worker to
// put back only the static shell (at once online, when the connection returns if offline). The worker
// is never registered outside production builds.
import { afterEach, describe, expect, it, vi } from "vitest";
import { offlineCountry, rememberServerCountry } from "./offlineAsk";
import { clearOfflineData, registerShellWorker } from "./register";

function env(onLine: boolean) {
  const names = new Set(["mb-shell-abc", "mb-shell-old", "other"]);
  const posted: unknown[] = [];
  const listeners: Record<string, () => void> = {};
  const register = vi.fn();
  vi.stubGlobal("caches", { keys: async () => [...names], delete: async (k: string) => names.delete(k) });
  vi.stubGlobal("navigator", { onLine, serviceWorker: { controller: { postMessage: (m: unknown) => posted.push(m) }, register } });
  vi.stubGlobal("window", { addEventListener: (t: string, f: () => void) => (listeners[t] = f), localStorage: { getItem: () => null }, isSecureContext: true });
  return { names, posted, listeners, register };
}
afterEach(() => vi.unstubAllGlobals());

describe("clearOfflineData (sign-out)", () => {
  it("online: every cache and the remembered country go, then REFILL", async () => {
    const e = env(true);
    rememberServerCountry("IN");
    await clearOfflineData();
    expect([...e.names]).toEqual([]);
    expect(offlineCountry(null)).toBeNull();
    expect(e.posted).toEqual([{ type: "REFILL" }]);
  });
  it("offline: caches go now, the shell comes back when the connection returns", async () => {
    const e = env(false);
    await clearOfflineData();
    expect([...e.names]).toEqual([]);
    expect(e.posted).toEqual([]);
    e.listeners.online();
    expect(e.posted).toEqual([{ type: "REFILL" }]);
  });
});

describe("registerShellWorker", () => {
  it("does nothing when the build has no service worker (dev server, preview, demo environment, tests)", () => {
    const e = env(true);
    registerShellWorker();
    registerShellWorker(false);
    expect(e.register).not.toHaveBeenCalled();
  });
  it("register() resolving without a registration (WebKit, worker blocked) throws nothing (CI #254)", async () => {
    const e = env(true);
    e.register.mockResolvedValue(undefined);
    vi.stubGlobal("document", { readyState: "complete" });
    const seen: unknown[] = [];
    const onRej = (r: unknown) => seen.push(r);
    process.on("unhandledRejection", onRej);
    try {
      registerShellWorker(true);
      expect(e.register).toHaveBeenCalledTimes(1);
      await new Promise((r) => setTimeout(r, 20));
    } finally {
      process.off("unhandledRejection", onRej);
    }
    expect(seen).toEqual([]);
  });
});

// M15 (CI #275 run 51642698855, iPad WebKit, e2e-review/signin.spec.ts:89): a first visit showed "A new version of
// MedBridge is ready" because WebKit delivered the first worker's "installed" state change after it had claimed the
// page. The banner moved the form down between Playwright's hit check and its click. Only a worker installed while
// an OLDER worker controls the page is an update (applyUpdate posts SKIP_WAITING only to such a worker).
describe("update ready (a waiting worker)", () => {
  type Fake = { state: string; posted: unknown[]; postMessage: (m: unknown) => void; listeners: Record<string, () => void>; addEventListener: (t: string, f: () => void) => void };
  const worker = (state: string): Fake => {
    const w: Fake = { state, posted: [], listeners: {}, postMessage: (m) => w.posted.push(m), addEventListener: (t, f) => (w.listeners[t] = f) };
    return w;
  };
  async function setup(controller: Fake | null) {
    vi.resetModules();
    const swListeners: Record<string, () => void> = {};
    const reg: { waiting: Fake | null; installing: Fake | null; listeners: Record<string, () => void>; addEventListener: (t: string, f: () => void) => void } = {
      waiting: null,
      installing: null,
      listeners: {},
      addEventListener: (t, f) => (reg.listeners[t] = f),
    };
    const sw = { controller, register: vi.fn().mockResolvedValue(reg), addEventListener: (t: string, f: () => void) => (swListeners[t] = f) };
    vi.stubGlobal("navigator", { onLine: true, serviceWorker: sw });
    vi.stubGlobal("window", { addEventListener: () => undefined, isSecureContext: true, location: { reload: vi.fn() } });
    vi.stubGlobal("document", { readyState: "complete" });
    const mod = await import("./register");
    mod.registerShellWorker(true);
    await new Promise((r) => setTimeout(r, 0));
    return { mod, reg, sw, swListeners };
  }

  it("first visit, WebKit order (claim first, then the stale 'installed' change): no update offered", async () => {
    const { mod, reg, sw, swListeners } = await setup(null);
    const first = worker("installing");
    reg.installing = first;
    reg.listeners.updatefound();
    // the worker activates and claims this page before the page hears "installed"
    sw.controller = first;
    swListeners.controllerchange();
    first.state = "installed";
    reg.waiting = first; // WebKit still names it as waiting
    first.listeners.statechange();
    mod.applyUpdate();
    expect(first.posted).toEqual([]);
  });

  it("first visit, the controller read back as another object for the same worker: still no update", async () => {
    const { mod, reg, sw, swListeners } = await setup(null);
    const first = worker("installing");
    reg.installing = first;
    reg.listeners.updatefound();
    sw.controller = first;
    swListeners.controllerchange(); // the page heard which worker claimed it
    sw.controller = worker("activated"); // a browser that hands back a different object for it later
    first.state = "installed";
    reg.waiting = first;
    first.listeners.statechange();
    mod.applyUpdate();
    expect(first.posted).toEqual([]);
  });

  it("a page controlled by an older worker: a newly installed worker is offered as an update", async () => {
    const older = worker("activated");
    const { mod, reg } = await setup(older);
    const next = worker("installing");
    reg.installing = next;
    reg.listeners.updatefound();
    next.state = "installed";
    reg.waiting = next;
    next.listeners.statechange();
    mod.applyUpdate();
    expect(next.posted).toEqual([{ type: "SKIP_WAITING" }]);
  });

  it("a page controlled by an older worker with an update already waiting at load: offered", async () => {
    vi.resetModules();
    const older = worker("activated");
    const next = worker("installed");
    const reg = { waiting: next, installing: null, addEventListener: () => undefined };
    vi.stubGlobal("navigator", { onLine: true, serviceWorker: { controller: older, register: vi.fn().mockResolvedValue(reg), addEventListener: () => undefined } });
    vi.stubGlobal("window", { addEventListener: () => undefined, isSecureContext: true, location: { reload: vi.fn() } });
    vi.stubGlobal("document", { readyState: "complete" });
    const mod = await import("./register");
    mod.registerShellWorker(true);
    await new Promise((r) => setTimeout(r, 0));
    mod.applyUpdate();
    expect(next.posted).toEqual([{ type: "SKIP_WAITING" }]);
  });
});
