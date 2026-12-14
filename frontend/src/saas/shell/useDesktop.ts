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

