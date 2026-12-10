// Medicine helpers: name normalisation (Indian and UK names to the names US databases use),
// prescription text parsing (after OCR in the browser), and calendar (.ics) export of the
// schedule the doctor wrote. MedBridge never suggests, changes or checks a dose.
import type { Medicine } from "../data/model";
import { matchMedicine, NOT_MEDICINE, styleLike } from "./rxLexicon";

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

/** Why a candidate needs a closer look. Shown to the user; nothing is changed for them. */
export type RxFlag =
  | "not_listed" // the name is not on the medicine list: it may be misread or a less common medicine
  | "similar" // close to a listed name: the listed spelling is offered, not applied
  | "low_confidence" // the reader was unsure of these letters or numbers
  | "strength_unreadable"; // no strength with a unit could be read (unreadable number, or none found); left empty

export type RxCandidate = {
  name: string;
  strength: string;
  instructions: string;
  line: string;
  /** Lowest OCR word confidence (0-100) of the name and strength words, null when not known. */
  confidence: number | null;
  /** A listed spelling to offer, only when the name read is close to one but not the same. */
  suggestion: string | null;
  flags: RxFlag[];
};
/** A line of OCR output with each word's confidence (0-100), when the reader gave them. */
export type RxLine = { text: string; words?: { text: string; confidence: number }[] };

const NUMBERING = /^\s*(?:\(?\d{1,2}[.)]|[-\u2022*])\s*/;
const FORM = /^(tabs?|tablet|caps?|capsule|syp|syrup|susp|inj|injection|oint|ointment|drops?|gel|cream|sachet|t\.|c\.)\.?\s+/i;
const STRENGTH = /\b(\d+(?:\.\d+)?\s*(?:mg|mcg|µg|g|ml|iu|%))\b/i;
const UNIT_ONLY = /\b(mg|mcg|µg|ml|iu)\b/i;
const FREQ = /\b(\d\s*-\s*\d\s*-\s*\d|od|bd|bid|tds|tid|qid|hs|sos|once daily|twice daily|at night|at bedtime|morning|after food|before food|with food|empty stomach|before breakfast|after breakfast|before lunch|after lunch|before dinner|after dinner|(?:for|x)\s*\d+\s*(?:days?|weeks?|months?))\b/gi;
/** Below this the letters or numbers were read with doubt. */
export const RX_LOW_CONF = 75;
/** Below this a strength number is not shown at all: it is left empty for the user to type. */
export const RX_UNREADABLE_CONF = 55;
/** True when a strength has a number with a unit ("500 mg", "60000 IU", "5 ml"). Empty or "10" is false. */
export function hasStrengthUnit(strength: string): boolean {
  return /\d(?:[.,]\d+)?\s*(?:mg|mcg|µg|ug|g|gm|ml|iu|units?|%)(?![a-z])/i.test(strength);
}
const letters = (w: string) => w.toLowerCase().replace(/[^a-z0-9.%-]/g, "");

/** Finds medicine lines in prescription text. Every candidate must be confirmed by the user. */
export function parsePrescription(text: string, known: string[] = []): RxCandidate[] {
  return parsePrescriptionLines(text.split("\n").map((t) => ({ text: t })), known);
}

/**
 * The same, from OCR lines with word confidences. A line becomes a candidate when it starts with a
 * medicine form (Tab., Cap., Syp...), or its first word is on the medicine list (or close to a listed
 * name), or it is an unlisted word followed by a strength such as "40 mg". Names are kept exactly as
 * read; a close listed spelling is only offered. Numbers the reader doubted are never filled in.
 */
export function parsePrescriptionLines(lines: RxLine[], known: string[] = []): RxCandidate[] {
  const knownSet = new Set([...known, ...Object.keys(INDIAN_BRANDS), ...Object.keys(GENERIC_ALIASES)].map((k) => k.toLowerCase()));
  const out: RxCandidate[] = [];
  for (const raw of lines) {
    const line = raw.text.replace(/\s+/g, " ").trim();
    if (line.length < 3) continue;
    const body = line.replace(NUMBERING, "");
    const hasForm = FORM.test(body);
    const rest = body.replace(FORM, "");
    const words = rest.split(" ");
    const firstWord = (words[0] ?? "").toLowerCase().replace(/[^a-z-]/g, "");
    const sm = STRENGTH.exec(rest);
    const match = matchMedicine(firstWord);
    const listed = knownSet.has(firstWord) || match.kind === "exact";
    if (!hasForm && NOT_MEDICINE.has(firstWord)) continue;
    const strengthLike = !!sm && rest[rest.indexOf(sm[0]) + sm[0].length] !== "/";
    const unlistedWithStrength = strengthLike && /^[a-z][a-z-]{3,}$/.test(firstWord);
    if (!hasForm && !listed && match.kind !== "similar" && !unlistedWithStrength) continue;
    const nameEnd = sm ? rest.indexOf(sm[0]) : rest.search(FREQ);
    const nameRaw = (nameEnd > 0 ? rest.slice(0, nameEnd) : words.slice(0, 2).join(" ")).replace(/[^A-Za-z0-9 -]+/g, " ").replace(/\s+/g, " ").trim().split(" ");
    // the name stops at the first word that starts with a digit ("Omeprazole 2O mg": "2O" is a misread number, not part of the name)
    const cut = nameRaw.findIndex((w, i) => i > 0 && /^\d/.test(w));
    const name = (cut > 0 ? nameRaw.slice(0, cut) : nameRaw).join(" ");
    if (!/[a-z]{3,}/i.test(name)) continue;
    const instr = [...rest.matchAll(FREQ)].map((m) => m[0]).join(", ");
    const flags: RxFlag[] = [];
    let strength = sm ? sm[1].replace(/\s+/g, " ") : "";

    // word confidences for the name and the strength, when the reader gave them
    const ws = raw.words?.map((w) => ({ t: letters(w.text), c: w.confidence })) ?? [];
    const nameTokens = new Set(name.toLowerCase().split(" ").map(letters));
    const strTokens = new Set(strength.toLowerCase().split(" ").map(letters).filter(Boolean));
    const confOf = (set: Set<string>) => {
      const cs = ws.filter((w) => w.t && [...set].some((x) => x && (w.t === x || w.t.startsWith(x) || x.startsWith(w.t)))).map((w) => w.c);
      return cs.length ? Math.min(...cs) : null;
    };
    const nameConf = ws.length ? confOf(nameTokens) : null;
    let strConf = ws.length && strength ? confOf(strTokens) : null;
    if (strength && strConf !== null && strConf < RX_UNREADABLE_CONF) {
      strength = "";
      strConf = null;
      flags.push("strength_unreadable");
    } else if (!strength && UNIT_ONLY.test(rest)) flags.push("strength_unreadable");
    // no strength with a unit was read at all ("Atorvas 1o", or none printed): the person must check it
    if (!flags.includes("strength_unreadable") && !hasStrengthUnit(strength)) flags.push("strength_unreadable");
    const confs = [nameConf, strConf].filter((x): x is number => x !== null);
    const confidence = confs.length ? Math.round(Math.min(...confs)) : null;

    const nameMatch = listed ? match : matchMedicine(name.split(" ")[0] ?? "");
    let suggestion: string | null = null;
    if (!knownSet.has(firstWord)) {
      if (nameMatch.kind === "similar") {
        flags.push("similar");
        suggestion = [styleLike(nameMatch.name, name.split(" ")[0]), ...name.split(" ").slice(1)].join(" ");
      } else if (nameMatch.kind === "none") flags.push("not_listed");
    }
    if (confidence !== null && confidence < RX_LOW_CONF) flags.push("low_confidence");
    out.push({ name, strength, instructions: instr, line, confidence, suggestion, flags });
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
