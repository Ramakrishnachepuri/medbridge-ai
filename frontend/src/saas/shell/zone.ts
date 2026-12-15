// M9-TZ: one set of time zone helpers for the whole SaaS front end, the demo database and the tests.
// Rules (m9/TIMEZONE-REPORT.md): moments are stored and sent as UTC instants (timestamptz, ISO with an
// offset); a calendar day only exists in a named zone. Clinic schedules, queues, slots and "today at the
// clinic" use the clinic's zone (CLINIC_TZ unless the clinic says otherwise); the patient's own dates
// (a report they add, an export file) use the zone of the patient's device. Never take the day from
// toISOString() (that is the UTC day) or from Date getters (that is the device zone, unnamed).

/** The zone every seeded and default clinic uses (clinics.timezone default, migration 0001). */
export const CLINIC_TZ = "Asia/Kolkata";

const DAY_MS = 86_400_000;
const ymd = new Map<string, Intl.DateTimeFormat>();
function dayFormat(tz: string): Intl.DateTimeFormat {
  let f = ymd.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    ymd.set(tz, f);
  }
  return f;
}
const toDate = (v: string | number | Date) => (v instanceof Date ? v : new Date(v));

/** The zone of this device ("America/Chicago"), or the clinic zone when the browser does not say. */
export function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || CLINIC_TZ;
  } catch {
    return CLINIC_TZ;
  }
}

/** The calendar day (YYYY-MM-DD) of an instant in a zone. */
export function dayIn(instant: string | number | Date, tz: string): string {
  return dayFormat(tz).format(toDate(instant));
}

/** YYYY-MM-DD plus n calendar days (pure date arithmetic, no zone and no DST involved). */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10); // a UTC date built from parts: no zone shift
}

/** The day n calendar days after today in a zone ("in 7 days" for a follow-up, in the clinic's calendar). */
export function daysFromToday(tz: string, n: number, now: number | Date = Date.now()): string {
  return addDays(dayIn(now, tz), n);
}

/** Minutes east of UTC that a zone shows at an instant (India +330, Chicago -360 or -300). */
export function offsetMinutes(instant: number | Date, tz: string): number {
  const t = toDate(instant).getTime();
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
      .formatToParts(t)
      .map((x) => [x.type, x.value]),
  );
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
  return Math.round((wall - Math.floor(t / 1000) * 1000) / 60_000);
}

/** The instant minus the minutes and seconds the zone's wall clock shows past the hour (India is UTC+5:30,
 * so its whole hours fall at half past in UTC). Same as mb.floor_hour_in (migration 0027). */
export function floorHourIn(instant: number | Date, tz: string): number {
  const t = toDate(instant).getTime();
  const local = t + offsetMinutes(t, tz) * 60_000;
  return t - (((local % 3_600_000) + 3_600_000) % 3_600_000);
}

/** The UTC instant of a wall-clock time (YYYY-MM-DD, minutes after midnight) in a zone, or null when that
 * wall time does not exist there (the hour skipped when the clocks go forward). A wall time that happens
 * twice (clocks go back) gives the later one, standard time, as PostgreSQL does (mb.local_instant, 0027). */
export function wallInstant(day: string, minutes: number, tz: string): number | null {
  const [y, m, d] = day.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d) + minutes * 60_000;
  const candidates = new Set<number>();
  for (const probe of [wall - 14 * 3_600_000, wall + 14 * 3_600_000, wall]) candidates.add(wall - offsetMinutes(probe, tz) * 60_000);
  const ok = [...candidates].filter((t) => t + offsetMinutes(t, tz) * 60_000 === wall).sort((a, b) => a - b);
  return ok.length ? ok[ok.length - 1] : null;
}

/** The seeded "visit later today" of the synthetic clinic (db/seed/0005_seed_clock.sql, mb.seed_visit_start):
 * the clinic's wall clock hour at the seed moment, plus two hours. */
export function seedVisitStart(seedNow: number | Date, tz = CLINIC_TZ): number {
  return floorHourIn(seedNow, tz) + 2 * 3_600_000;
}

/** A short name for a zone to show beside a time: "India time", or the zone's own short name ("CST"). */
export function zoneLabel(tz: string, at: number | Date = Date.now()): string {
  if (tz === "Asia/Kolkata" || tz === "Asia/Calcutta") return "India time";
  const name = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(toDate(at)).find((p) => p.type === "timeZoneName")?.value;
  return name ? `${name} time` : tz;
}

/** One working day's slots on a schedule's wall clock (minutes after midnight), the rule of
 * mb.schedule_day_slots (migration 0027): a slot starts at a wall time that exists, lasts exactly
 * slotMinutes and ends by the end time on the wall clock. No slot in the hour skipped when the clocks go
 * forward; one slot per wall time in the hour repeated when they go back. */
export function daySlots(day: string, startMin: number, endMin: number, slotMinutes: number, tz: string): { starts_at: number; ends_at: number }[] {
  const out: { starts_at: number; ends_at: number }[] = [];
  if (slotMinutes < 5) return out;
  const endWall = wallInstantUtcParts(day, endMin);
  for (let m = startMin; m + slotMinutes <= endMin; m += slotMinutes) {
    const a = wallInstant(day, m, tz);
    if (a === null) continue;
    const b = a + slotMinutes * 60_000;
    if (b + offsetMinutes(b, tz) * 60_000 <= endWall) out.push({ starts_at: a, ends_at: b });
  }
  return out;
}

function wallInstantUtcParts(day: string, minutes: number): number {
  const [y, m, d] = day.split("-").map(Number);
  return Date.UTC(y, m - 1, d) + minutes * 60_000;
}
