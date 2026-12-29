// P2 (2026-12-28): the open pilot's last day as an absolute ISO date in India time, shared by the sign-in screens
// and the home page status line (kept small so the home page bundle does not pull in the sign-in screens).

/** Open pilot: the pilot's last day as an absolute ISO date in India time (the pilot's own zone), for example
 * "2027-01-26 (IST)"; an unreadable value gives an empty string. */
export function pilotEndDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  return `${parts} (IST)`;
}
