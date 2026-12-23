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
