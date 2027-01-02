// rc2 (owner UAT 2027-01-02): a screen that draws its own safety notice (the results notice of a report screen,
// ReportSafety) claims it here, and the workspace footer then leaves out its own safety sentence and emergency line,
// so the screen shows the notice exactly once. The footer keeps its country picker. Claims are counted, so two report
// panels on one screen and their unmounting in any order work; read through useSyncExternalStore like shell/prefs.
import { useEffect, useSyncExternalStore } from "react";

let claims = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => (listeners.add(l), () => listeners.delete(l));

/** Called by a component that draws the one safety notice of its screen, while it is shown. */
export function useClaimSafetyNotice(): void {
  useEffect(() => {
    claims++;
    emit();
    return () => {
      claims--;
      emit();
    };
  }, []);
}

/** True while a screen's own safety notice is shown (the footer then draws no safety line). */
export function useSafetyNoticeClaimed(): boolean {
  return useSyncExternalStore(subscribe, () => claims > 0, () => false);
}
