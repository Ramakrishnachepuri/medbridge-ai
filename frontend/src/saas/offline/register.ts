// M9 WP-O: registers the app-shell service worker (/sw.js, built by src/build/swPlugin.ts) on the SaaS
// pages of production builds, watches for a waiting update, and clears Cache Storage at sign-out.
import { useSyncExternalStore } from "react";
import { resetOfflineState } from "./offlineAsk";

let waiting: ServiceWorker | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const swOk = () => typeof navigator !== "undefined" && "serviceWorker" in navigator;

export function registerShellWorker(enabled: boolean = __SAAS_SW__ && import.meta.env.PROD): void {
  if (!enabled || !swOk() || typeof window === "undefined" || !window.isSecureContext) return;
  const url = `${import.meta.env.BASE_URL}sw.js`;
  const watch = (reg: ServiceWorkerRegistration) => {
    const check = () => {
      // An update waits only when an older worker controls this page; the very first install activates.
      if (reg.waiting && navigator.serviceWorker.controller) {
        waiting = reg.waiting;
        emit();
      }
    };
    check();
    reg.addEventListener("updatefound", () => reg.installing?.addEventListener("statechange", check));
  };
  const go = () => navigator.serviceWorker.register(url, { scope: import.meta.env.BASE_URL, updateViaCache: "none" }).then(watch, () => undefined);
  if (document.readyState === "complete") void go();
  else window.addEventListener("load", () => void go(), { once: true });
}

/** True when a new version is installed and waiting for this tab. */
export function useUpdateReady(): boolean {
  return useSyncExternalStore(
    (f) => (listeners.add(f), () => void listeners.delete(f)),
    () => waiting !== null,
    () => false,
  );
}

/** The person chose "Reload to update": the waiting worker takes over, then the page reloads once. */
export function applyUpdate(): void {
  const w = waiting;
  if (!w || !swOk()) return;
  navigator.serviceWorker.addEventListener("controllerchange", () => window.location.reload(), { once: true });
  w.postMessage({ type: "SKIP_WAITING" });
}

/**
 * Sign-out: forget the offline state kept in memory and delete every Cache Storage entry of this
 * site. The worker then puts back only the static app shell (pages, scripts, styles, fonts).
 */
export async function clearOfflineData(): Promise<void> {
  resetOfflineState();
  if (typeof caches === "undefined") return;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.map((k) => caches.delete(k)));
  } catch {
    return;
  }
  if (!swOk()) return;
  const refill = () => navigator.serviceWorker.controller?.postMessage({ type: "REFILL" });
  // Signed out while offline: the shell is put back as soon as the connection returns.
  if (navigator.onLine === false) window.addEventListener("online", refill, { once: true });
  else refill();
}
