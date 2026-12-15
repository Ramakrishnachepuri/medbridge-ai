// M9 WP-O: which workspace page works offline.
/** The only workspace page that works offline: the patient's Ask (answers from the built-in library). */
export function offlineAllowed(ws: string, tab: string): boolean {
  return ws === "patient" && tab === "ask";
}
