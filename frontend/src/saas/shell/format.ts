// M7: one date and time style everywhere (M7-IA-SPEC.md ground rules): "Mon 14 Dec, 1:30 pm" in
// India time, dates as "Mon 14 Dec" (with the year when it is not this year). No seconds, no ISO dates.
const IST = "Asia/Kolkata";

function parts(d: Date, withYear: boolean): string {
  return d.toLocaleDateString("en-IN", { timeZone: IST, weekday: "short", day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}) }).replace(/,/g, "");
}
const yearOf = (d: Date) => Number(new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric" }).format(d));

/** "Mon 14 Dec, 1:30 pm" (India time). */
export function fmtWhen(iso: string | Date, now = new Date()): string {
  const d = iso instanceof Date ? iso : new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const time = d.toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" }).replace(/\s?([ap])\.?m\.?/i, " $1m").toLowerCase();
  return `${parts(d, yearOf(d) !== yearOf(now))}, ${time}`;
}

/** "Mon 14 Dec" for a date ("2026-12-14") or a moment; the year is added when it is not this year. */
export function fmtDay(v: string | Date, now = new Date()): string {
  const d = v instanceof Date ? v : /^\d{4}-\d{2}-\d{2}$/.test(v) ? new Date(`${v}T12:00:00+05:30`) : new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  return parts(d, yearOf(d) !== yearOf(now));
}

/** "1:30 pm" (India time). */
export function fmtTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" }).replace(/\s?([ap])\.?m\.?/i, " $1m").toLowerCase();
}

/** The India-time calendar day of a moment, as YYYY-MM-DD (for grouping only, never shown). */
export function dayKey(iso: string | Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: IST, year: "numeric", month: "2-digit", day: "2-digit" }).format(iso instanceof Date ? iso : new Date(iso));
}

/** Age in whole years from a date of birth ("1958-03-14"). */
export function ageOf(dob: string | null, now = new Date()): number | null {
  if (!dob || !/^\d{4}-\d{2}-\d{2}/.test(dob)) return null;
  const [y, m, d] = dob.slice(0, 10).split("-").map(Number);
  let a = now.getFullYear() - y;
  if (now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) a -= 1;
  return a;
}

export const MODE_WORD: Readonly<Record<string, string>> = Object.freeze({ video: "Video", audio: "Phone call", text: "Chat", in_person: "In clinic", in_clinic: "In clinic" });
export const LANG_WORD: Readonly<Record<string, string>> = Object.freeze({ en: "English", te: "Telugu", hi: "Hindi", ta: "Tamil", kn: "Kannada", ml: "Malayalam", mr: "Marathi", bn: "Bengali" });
