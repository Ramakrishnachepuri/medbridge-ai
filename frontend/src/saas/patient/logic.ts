// Pure helpers for the M5 patient and family screens (tested in logic.test.ts).
import { fmtWhen } from "../shell/format";

/** Same rule as backend medbridge.hosted.privacy.states_personal_values: a number together with a
 * personal reference (my, mine, I have, your report, నా, మీ రిపోర్ట్, मेरा, आपकी रिपोर्ट ...). */
const NUMBER = /(?<![A-Za-z])\d+(?:[.,]\d+)?|[०-९]+|[౦-౯]+/;
const PERSONAL = new RegExp(
  String.raw`\b(?:my|mine|our)\b|\byour\s+(?:own\s+)?(?:report|reports|result|results|value|values|level|levels|reading|readings|number|numbers|lab|labs|test results?)\b` +
    String.raw`|\breport'?s?\s+range\b|\brange\s+(?:on|of|in|from)\s+(?:the|your)\s+report\b|\byour\s+(?:[A-Za-z0-9-]+\s+){1,3}(?:is|was|of|=|came\s+(?:back\s+)?(?:at|as))\s*\d` +
    String.raw`|\b(?:i|me)\s+(?:have|has|had|got|get|am|was|is)\b|\bi'm\b` +
    String.raw`|\b(?:mera|meri|mere|mujhe|mujhko|hamara|hamari|naa|naaku|nenu|maa|mana)\b` +
    String.raw`|నా\s|నాకు|నేను|మా\s|మీ\s*రిపోర్ట|రిపోర్టులో|రిపోర్టు\s*రేంజ్` +
    String.raw`|मेरा|मेरी|मेरे|मुझे|हमारा|हमारी|आपकी\s*रिपोर्ट|आपका\s*(?:मान|वैल्यू|रिज़ल्ट|रिजल्ट)|रिपोर्ट\s*(?:में|की\s*रेंज)`,
  "i",
);
/** Identifiers the backend scrubber removes (email, phone, ID numbers, "my name is ..."). */
const IDENTIFIERS = [
  /[\w.+-]+@[\w-]+\.[\w.-]+/,
  /\b\d{4}\s?\d{4}\s?\d{4}\b/,
  /\b[A-Z]{5}\d{4}[A-Z]\b/,
  /(?<!\d)(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/,
  /\b(?:MRN|UHID|patient id|patient no|reg(?:istration)? no)\.?\s*[:#]?\s*\w+/i,
  /\b(?:my name is|i am called|naa peru|na peru|mera naam|meraa naam)\s+\S+/i,
  /\b(?:I am|I'm|this is|Myself)\s+(?!(?:A|An|The|Not|So|Very|Diabetic|Pregnant|Worried|Scared|On|In|At)\b)[A-Z][a-z]+/,
  /(?:నా\s*పేరు|मेरा\s*नाम)\s*\S+/,
];

/** The privacy guard: a question with the person's own values or identifiers never goes to any AI. */
export function isPrivateQuestion(q: string): boolean {
  if (NUMBER.test(q) && PERSONAL.test(q)) return true;
  return IDENTIFIERS.some((rx) => rx.test(q));
}

/** Flag from the range printed on the report (same rule as pt_flag in 0014). */
export function flagOf(v: number | null, lo: number | null, hi: number | null): "low" | "normal" | "high" | "unknown" {
  if (v === null || (lo === null && hi === null)) return "unknown";
  if (lo !== null && v < lo) return "low";
  if (hi !== null && v > hi) return "high";
  return "normal";
}

/** "Mon 14 Dec, 3:00 pm" in India time (the one M7 style, shell/format.ts). */
export function istText(iso: string): string {
  return fmtWhen(iso);
}
/** The same moment on the viewer's own clock, with the zone name, for family abroad. Null when the viewer is in India time. */
export function localText(iso: string, tz = Intl.DateTimeFormat().resolvedOptions().timeZone): string | null {
  if (!tz || tz === "Asia/Kolkata" || tz === "Asia/Calcutta") return null;
  const d = new Date(iso);
  const ist = new Date(d.toLocaleString("en-US", { timeZone: "Asia/Kolkata" })).getTime();
  const here = new Date(d.toLocaleString("en-US", { timeZone: tz })).getTime();
  if (ist === here) return null;
  const zone = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? tz;
  const day = d.toLocaleDateString("en-IN", { timeZone: tz, weekday: "short", day: "numeric", month: "short" }).replace(/,/g, "");
  const time = d.toLocaleTimeString("en-IN", { timeZone: tz, hour: "numeric", minute: "2-digit" }).replace(/\s?([ap])\.?m\.?/i, " $1m").toLowerCase();
  return `${day}, ${time} ${zone}`;
}

export function rupeesOf(paise: number | null): string | null {
  return paise === null ? null : `₹${(paise / 100).toLocaleString("en-IN")}`;
}

export function newBookingKey(): string {
  const b = new Uint8Array(12);
  crypto.getRandomValues(b);
  return `bk-${Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("")}`;
}

/** Parses the typed value the same way pt_report_add does ("7.2", "<70", ">200"). */
export function numericOf(text: string): number | null {
  const t = text.trim();
  return /^[<>]?\s*-?[0-9]+(\.[0-9]+)?$/.test(t) ? Number(t.replace(/[<>\s]/g, "")) : null;
}

/** M10 Phase 1 (FUNC-03 / DEF-02): one card per doctor. The directory lists one row per place a doctor
 * works (one doctors row, with its own registration entry, per organisation); rows with the same
 * person_key (migration 0028) are the same person and are grouped, each place kept with its own next open
 * time. Without the key (an older server), rows with the same council and registration number are grouped.
 * Order: first seen. */
export interface DoctorGroup<D> { key: string; first: D; places: D[] }
export function groupDirectory<D extends { id: string; council: string | null; registration_number: string | null; display_name: string; person_key?: string }>(items: D[]): DoctorGroup<D>[] {
  const out: DoctorGroup<D>[] = [];
  const by = new Map<string, DoctorGroup<D>>();
  for (const d of items) {
    const key = d.person_key ? `p|${d.person_key}` : d.registration_number ? `r|${d.council ?? ""}|${d.registration_number}` : `id|${d.id}`;
    const g = by.get(key);
    if (g) g.places.push(d);
    else {
      const n = { key, first: d, places: [d] };
      by.set(key, n);
      out.push(n);
    }
  }
  return out;
}

/** The place to show first: the first one with an open time, else the first. */
export function defaultPlace<D extends { id: string; next_slot: string | null }>(places: D[]): string {
  return (places.find((p) => p.next_slot) ?? places[0]).id;
}

/** Length of a slot in whole minutes (null when the times do not parse or end before start). */
export function slotMinutes(s: { starts_at: string; ends_at: string }): number | null {
  const m = Math.round((Date.parse(s.ends_at) - Date.parse(s.starts_at)) / 60000);
  return Number.isFinite(m) && m > 0 ? m : null;
}
