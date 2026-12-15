// M9 chart helpers (pure, unit-tested in chart.test.ts).
/** Rounded maximum for a chart axis: 4 -> 5, 12 -> 15, 42 -> 50 (never below 4, so 1 visit is not a full bar). */
export function niceMax(v: number): number {
  const m = Math.max(4, v);
  const p = 10 ** Math.floor(Math.log10(m));
  for (const s of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (s * p >= m) return s * p;
  return 10 * p;
}

export interface BarDatum {
  label: string;
  a: number;
  b: number;
}


/** Monday to Sunday (YYYY-MM-DD, India calendar) of the week that holds `today` (YYYY-MM-DD). */
export function weekOf(today: string): string[] {
  const [y, m, d] = today.split("-").map(Number);
  const base = new Date(Date.UTC(y, m - 1, d));
  const monday = new Date(base.getTime() - ((base.getUTCDay() + 6) % 7) * 86_400_000);
  return Array.from({ length: 7 }, (_, i) => new Date(monday.getTime() + i * 86_400_000).toISOString().slice(0, 10));
}

const CANCELLED = ["cancelled_by_patient", "cancelled_by_clinic", "refunded"];
export const isOnline = (mode: string) => !["in_person", "in_clinic"].includes(mode);

/** Per day: visits in clinic (a) and online (b); cancelled and refunded visits are left out. */
export function weekBars(days: string[], byDay: Record<string, readonly { mode: string; status: string }[]>, names: string[]): BarDatum[] {
  return days.map((day, i) => {
    const live = (byDay[day] ?? []).filter((x) => !CANCELLED.includes(x.status));
    return { label: names[i], a: live.filter((x) => !isOnline(x.mode)).length, b: live.filter((x) => isOnline(x.mode)).length };
  });
}
