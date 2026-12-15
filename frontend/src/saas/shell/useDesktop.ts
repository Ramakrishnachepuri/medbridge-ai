// M7: desktop sidebar from 768 px, phone bottom bar below.
import { useSyncExternalStore } from "react";

const DESKTOP = "(min-width: 768px)";
function subscribe(cb: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const m = window.matchMedia(DESKTOP);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
/** True on screens 768 px and wider (sidebar); false on phones (bottom bar). */
export function useDesktop(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => (typeof window === "undefined" || !window.matchMedia ? true : window.matchMedia(DESKTOP).matches),
    () => true,
  );
}


// M9 UI-2: tablets (768 to 1023 px, an iPad held upright is 810 or 820) get a compact icon menu that
// can be widened, so the page keeps most of the screen.
const TABLET = "(min-width: 768px) and (max-width: 1023.98px)";
function subscribeTablet(cb: () => void) {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const m = window.matchMedia(TABLET);
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
}
/** True on screens from 768 px up to 1023 px (compact side menu); false on phones and on desktops. */
export function useTablet(): boolean {
  return useSyncExternalStore(
    subscribeTablet,
    () => (typeof window === "undefined" || !window.matchMedia ? false : window.matchMedia(TABLET).matches),
    () => false,
  );
}
