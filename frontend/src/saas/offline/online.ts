// M9 WP-O: whether the browser says it is online, as a React value (navigator.onLine and the
// online/offline events; Playwright's context.setOffline drives the same events).
import { useSyncExternalStore } from "react";

const hasWindow = () => typeof window !== "undefined" && typeof navigator !== "undefined";
export const isOnline = (): boolean => (hasWindow() ? navigator.onLine !== false : true);

export function subscribeOnline(f: () => void): () => void {
  if (!hasWindow()) return () => undefined;
  window.addEventListener("online", f);
  window.addEventListener("offline", f);
  return () => {
    window.removeEventListener("online", f);
    window.removeEventListener("offline", f);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, isOnline, () => true);
}

/** The page's <html lang> (the workspaces and the sign-in page keep it in step with their picker). */
function docLang(): "en" | "te" | "hi" {
  const l = (typeof document !== "undefined" ? document.documentElement.lang : "en").slice(0, 2).toLowerCase();
  return l === "te" || l === "hi" ? l : "en";
}
function subscribeLang(f: () => void): () => void {
  if (typeof document === "undefined" || typeof MutationObserver === "undefined") return () => undefined;
  const o = new MutationObserver(f);
  o.observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  return () => o.disconnect();
}
export function useDocLang(): "en" | "te" | "hi" {
  return useSyncExternalStore(subscribeLang, docLang, () => "en");
}
