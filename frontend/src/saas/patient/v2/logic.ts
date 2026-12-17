// M10 Phase 2b: pure helpers of the redesigned patient screens (unit tested in logic.test.ts). Every date
// shown for a visit is India time (IST, UTC+05:30) first, as the server's slots are; the viewer's own clock
// is added by the screens (logic.ts localText) when it differs.
import type { Lang } from "../../shell/i18n";
import type { Appointment, Report, Slot } from "../types";
import type { MedicineRow } from "../restoreTypes";

const IST_MS = 330 * 60_000;
const LOCALE: Record<Lang, string> = { en: "en-IN", te: "te-IN", hi: "hi-IN" };

/** The India calendar day of a moment, as YYYY-MM-DD. */
export function istDay(iso: string): string {
  return new Date(new Date(iso).getTime() + IST_MS).toISOString().slice(0, 10);
}
/** Minutes after India midnight. */
function istMinutes(iso: string): number {
  const d = new Date(new Date(iso).getTime() + IST_MS);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}
/** "9:00 am" in India time (12-hour, as people say it). */
export function istTime(iso: string): string {
  const m = istMinutes(iso);
  const h = Math.floor(m / 60);
  return `${((h + 11) % 12) + 1}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
}
export type DayPart = "morning" | "afternoon" | "evening";
/** Morning before 12:00, afternoon before 17:00, evening after (India time). */
export function dayPart(iso: string): DayPart {
  const m = istMinutes(iso);
  return m < 12 * 60 ? "morning" : m < 17 * 60 ? "afternoon" : "evening";
}

export interface StripDay {
  day: string;
  count: number;
}
/**
 * The date strip of p-book-3-time: every day from the first open day to the last (at most `max` days),
 * with the number of open times; a day with none stays in the strip, shown as closed.
 */
export function dateStrip(slots: readonly Slot[], max = 14): StripDay[] {
  if (!slots.length) return [];
  const counts = new Map<string, number>();
  for (const s of slots) counts.set(istDay(s.starts_at), (counts.get(istDay(s.starts_at)) ?? 0) + 1);
  const days = [...counts.keys()].sort();
  const out: StripDay[] = [];
  for (let t = Date.parse(`${days[0]}T00:00:00Z`), end = Date.parse(`${days[days.length - 1]}T00:00:00Z`); t <= end && out.length < max; t += 86_400_000) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push({ day, count: counts.get(day) ?? 0 });
  }
  return out;
}
/** The open times of one India day, grouped as morning, afternoon and evening, in time order. */
export function slotsByPart(slots: readonly Slot[], day: string): { part: DayPart; slots: Slot[] }[] {
  const of = slots.filter((s) => istDay(s.starts_at) === day).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  return (["morning", "afternoon", "evening"] as const).map((part) => ({ part, slots: of.filter((s) => dayPart(s.starts_at) === part) })).filter((g) => g.slots.length);
}
/** Weekday, day number and month of an India day in the page language ("Thu", "17", "Dec"). */
export function dayParts(day: string, lang: Lang): { weekday: string; num: string; month: string } {
  const d = new Date(`${day}T12:00:00Z`);
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LOCALE[lang], { timeZone: "UTC", ...o }).format(d);
  return { weekday: f({ weekday: "short" }), num: String(d.getUTCDate()), month: f({ month: "long", year: "numeric" }) };
}

/** Upcoming (not cancelled, not finished, starting later) and past visits, nearest first for each. */
export function splitVisits(appts: readonly Appointment[], now = Date.now()): { upcoming: Appointment[]; past: Appointment[] } {
  const live = (a: Appointment) => !a.status.startsWith("cancelled") && a.status !== "completed" && a.status !== "no_show";
  const upcoming = appts.filter((a) => live(a) && Date.parse(a.ends_at || a.starts_at) >= now).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  const past = appts.filter((a) => !upcoming.includes(a)).sort((a, b) => b.starts_at.localeCompare(a.starts_at));
  return { upcoming, past };
}

/** The newest report and how many of its values are outside the printed range. */
export function latestReport(reports: readonly Report[] | null): { report: Report; outside: number } | null {
  if (!reports?.length) return null;
  const report = [...reports].sort((a, b) => b.report_date.localeCompare(a.report_date))[0];
  return { report, outside: report.values.filter((v) => v.flag === "high" || v.flag === "low").length };
}

/** Medicines taken today (started, not ended, India day) and the next time still to come today. */
export function medicinesToday(items: readonly MedicineRow[], now = Date.now()): { count: number; next: string | null } {
  const today = istDay(new Date(now).toISOString());
  const on = items.filter((m) => (!m.start_on || m.start_on <= today) && (!m.end_on || m.end_on >= today));
  const nowMin = istMinutes(new Date(now).toISOString());
  const times = on.flatMap((m) => m.times).map((t) => /^(\d{1,2}):(\d{2})$/.exec(t)).filter((x): x is RegExpExecArray => !!x).map((x) => Number(x[1]) * 60 + Number(x[2]));
  const next = times.filter((t) => t >= nowMin).sort((a, b) => a - b)[0];
  if (next === undefined) return { count: on.length, next: null };
  const h = Math.floor(next / 60);
  return { count: on.length, next: `${((h + 11) % 12) + 1}:${String(next % 60).padStart(2, "0")} ${h < 12 ? "am" : "pm"}` };
}

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/[;,]/g, (c) => `\\${c}`).replace(/\r?\n/g, "\\n");
const icsTime = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** A calendar file (.ics) for one visit: the doctor, the place and the times, nothing about health. */
export function visitIcs(a: Pick<Appointment, "id" | "doctor_name" | "clinic" | "city" | "organisation" | "starts_at" | "ends_at" | "mode">, now = new Date()): string {
  const where = [a.clinic ?? a.organisation, a.city].filter(Boolean).join(", ");
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//MedBridge//Visit//EN",
    "CALSCALE:GREGORIAN",
    "BEGIN:VEVENT",
    `UID:visit-${a.id}@medbridge`,
    `DTSTAMP:${icsTime(now.toISOString())}`,
    `DTSTART:${icsTime(a.starts_at)}`,
    `DTEND:${icsTime(a.ends_at || a.starts_at)}`,
    `SUMMARY:${icsText(`Visit with ${a.doctor_name}`)}`,
    ...(where ? [`LOCATION:${icsText(where)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

/** Save text as a file on the device (calendar files, the data export). */
export function saveFile(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Filter the directory as the chips and search box of p-book-1-doctor do (name or specialty; a language). */
export function matchDoctor(d: { display_name: string; specialties: string[]; languages: string[] }, q: string, chip: string): boolean {
  const t = q.trim().toLowerCase();
  const text = !t || d.display_name.toLowerCase().includes(t) || d.specialties.some((s) => s.toLowerCase().includes(t));
  const c = !chip || (chip.startsWith("lang:") ? d.languages.includes(chip.slice(5)) : d.specialties.includes(chip));
  return text && c;
}
