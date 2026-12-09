// Medicine helpers: name normalisation (Indian and UK names to the names US databases use),
// prescription text parsing (after OCR in the browser), and calendar (.ics) export of the
// schedule the doctor wrote. MedBridge never suggests, changes or checks a dose.
import type { Medicine } from "../data/model";

/** Generic names that differ between India/UK and the U.S. databases (RxNorm, openFDA). */
export const GENERIC_ALIASES: Record<string, string> = {
  paracetamol: "acetaminophen",
  salbutamol: "albuterol",
  glibenclamide: "glyburide",
  frusemide: "furosemide",
  thyroxine: "levothyroxine",
  "l-thyroxine": "levothyroxine",
  adrenaline: "epinephrine",
  lignocaine: "lidocaine",
  "vitamin d3": "cholecalciferol",
};

/** A few very common Indian brand names and their generic medicine. Always check the strip. */
export const INDIAN_BRANDS: Record<string, string> = {
  dolo: "paracetamol",
  crocin: "paracetamol",
  calpol: "paracetamol",
  glycomet: "metformin",
  thyronorm: "levothyroxine",
  eltroxin: "levothyroxine",
  telma: "telmisartan",
  ecosprin: "aspirin",
  atorva: "atorvastatin",
  amlong: "amlodipine",
  pan: "pantoprazole",
  rosuvas: "rosuvastatin",
  losar: "losartan",
};

export type LookupName = { query: string; generic: string; brand: string | null; usName: string | null };

/** "Dolo 650" -> look up acetaminophen, and say it is a brand of paracetamol. */
export function lookupName(input: string): LookupName {
  // "Vitamin D3 (cholecalciferol)": the name in brackets is usually the generic one
  const bracket = /\(([^)]+)\)/.exec(input)?.[1];
  if (bracket && /[a-z]{4,}/i.test(bracket)) input = bracket;
  const base = input.toLowerCase().replace(/\b\d+(\.\d+)?\s*(mg|mcg|µg|g|ml|iu|%)?\b/g, " ").replace(/\b(tab|tabs|tablet|cap|caps|capsule|syp|syrup|inj|injection)\b\.?/g, " ").replace(/[^a-z0-9 -]+/g, " ").replace(/\s+/g, " ").trim();
  const first = base.split(" ")[0] ?? "";
  const brandGeneric = INDIAN_BRANDS[base] ?? INDIAN_BRANDS[first] ?? null;
  const generic = brandGeneric ?? base;
  const us = GENERIC_ALIASES[generic] ?? null;
  return { query: us ?? generic, generic, brand: brandGeneric ? first : null, usName: us };
}

export type RxCandidate = { name: string; strength: string; instructions: string; line: string };
const FORM = /^\s*(?:\d+[.)]\s*)?(tab|tabs|tablet|cap|caps|capsule|syp|syrup|inj|injection|t\.|c\.)\.?\s+/i;
const STRENGTH = /\b(\d+(?:\.\d+)?\s*(?:mg|mcg|µg|g|ml|iu|%))\b/i;
const FREQ = /\b(\d\s*-\s*\d\s*-\s*\d|od|bd|bid|tds|tid|qid|hs|sos|once daily|twice daily|at night|morning|after food|before food|before breakfast|after breakfast|after dinner)\b/gi;

/** Finds medicine lines in prescription text. Every candidate must be confirmed by the user. */
export function parsePrescription(text: string, known: string[] = []): RxCandidate[] {
  const knownSet = new Set([...known, ...Object.keys(INDIAN_BRANDS), ...Object.keys(GENERIC_ALIASES)].map((k) => k.toLowerCase()));
  const out: RxCandidate[] = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (line.length < 3) continue;
    const hasForm = FORM.test(line);
    const words = line.replace(FORM, "").split(" ");
    const firstWord = (words[0] ?? "").toLowerCase().replace(/[^a-z-]/g, "");
    if (!hasForm && !knownSet.has(firstWord)) continue;
    const rest = line.replace(FORM, "");
    const sm = STRENGTH.exec(rest);
    const nameEnd = sm ? rest.indexOf(sm[0]) : rest.search(FREQ);
    const name = (nameEnd > 0 ? rest.slice(0, nameEnd) : words.slice(0, 2).join(" ")).replace(/[^A-Za-z0-9 -]+/g, " ").replace(/\s+/g, " ").trim();
    if (!/[a-z]{3,}/i.test(name)) continue;
    const instr = [...rest.matchAll(FREQ)].map((m) => m[0]).join(", ");
    out.push({ name, strength: sm ? sm[1].replace(/\s+/g, " ") : "", instructions: instr, line });
  }
  return out;
}

const pad = (n: number) => String(n).padStart(2, "0");
const icsEscape = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");

/** A calendar file with one daily repeating event per prescribed time. Times are local (floating). */
export function buildIcs(m: Pick<Medicine, "id" | "name" | "strength" | "schedule">, personName: string, now = new Date()): string {
  if (!m.schedule || !m.schedule.times.length) throw new Error("no_times");
  const start = (m.schedule.startDate || now.toISOString().slice(0, 10)).replace(/-/g, "");
  const until = m.schedule.endDate ? `;UNTIL=${m.schedule.endDate.replace(/-/g, "")}T235959` : "";
  const stamp = `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}00Z`;
  const title = icsEscape(`${m.name}${m.strength ? ` ${m.strength}` : ""} (${personName})`);
  const desc = icsEscape(`As prescribed by the doctor: ${m.schedule.instructions || "see prescription"}. Reminder made with MedBridge AI. It does not change or check doses.`);
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//MedBridge AI//Medicine schedule//EN", "CALSCALE:GREGORIAN"];
  for (const time of m.schedule.times) {
    const [h, min] = time.split(":");
    lines.push("BEGIN:VEVENT", `UID:${m.id}-${h}${min}@medbridge-ai`, `DTSTAMP:${stamp}`, `DTSTART:${start}T${pad(+h)}${pad(+min)}00`, "DURATION:PT10M", `RRULE:FREQ=DAILY${until}`, `SUMMARY:${title}`, `DESCRIPTION:${desc}`, "BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${title}`, "TRIGGER:PT0M", "END:VALARM", "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}
