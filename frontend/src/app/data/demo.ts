// Seeds the demo database with the fictional Rao family from data/samples/family.json (the same
// data the sample PDFs are generated from). Only ever written to the "demo" namespace.
import { matchTest, parseRange } from "../../demo/parse";
import { familyData } from "../../demo/data";
import { flagFor } from "../lib/labs";
import { store } from "./db";
import type { LabResult, Medicine, Profile, Relationship, Report } from "./model";

export const DEMO_SEED_VERSION = 1;
const REL: Record<string, Relationship> = { self: "self", mother: "mother", father: "father" };

export function demoRecords(now = "2026-12-01T00:00:00.000Z") {
  const profiles: Profile[] = [];
  const reports: Report[] = [];
  const medicines: Medicine[] = [];
  familyData.members.forEach((m, i) => {
    const pid = `demo-${m.id}`;
    profiles.push({ id: pid, name: m.name, age: m.age, dob: null, relationship: REL[m.relation.toLowerCase()] ?? "other", language: m.id === "arjun" ? "en" : "te", sex: m.sex.toLowerCase() === "female" ? "female" : "male", conditions: "", notes: "", createdAt: `2026-01-0${i + 1}T00:00:00.000Z`, updatedAt: now });
    for (const r of m.reports) {
      const rid = `demo-${m.id}-${r.date}`;
      const results: LabResult[] = r.panels.map((p, j) => {
        const [name, value, unit, range] = p as [string, number, string, string];
        const t = matchTest(name);
        const ref = parseRange(range);
        const base = { id: `${rid}-${j}`, profileId: pid, reportId: rid, testId: t?.id ?? null, name: t?.name ?? name, value, valueText: String(value), comparator: null, unit, refLow: ref?.low ?? null, refHigh: ref?.high ?? null, refText: ref?.text ?? null, unreadable: false, flag: "unknown" as const };
        return { ...base, flag: flagFor(base) };
      });
      reports.push({ id: rid, profileId: pid, date: r.date, lab: familyData.lab, patientName: m.name, source: "demo", fileName: `${m.id}-${r.date}.pdf`, results, createdAt: `${r.date}T10:00:00.000Z` });
    }
    m.medicines.forEach((med, k) =>
      medicines.push({ id: `demo-${m.id}-med-${k}`, profileId: pid, name: med.label, strength: "", schedule: null, notes: med.note, source: "demo", createdAt: `2026-01-0${i + 1}T00:00:0${k}.000Z` }),
    );
  });
  return { profiles, reports, medicines };
}

/** Makes sure the demo family is there. `reset` wipes demo changes and starts again. */
export async function ensureDemo(reset = false) {
  const s = store("demo");
  if (!reset && (await s.getMeta<number>("seed")) === DEMO_SEED_VERSION) return;
  await s.clearAll();
  const { profiles, reports, medicines } = demoRecords();
  for (const p of profiles) await s.putProfile(p);
  for (const r of reports) await s.putReport(r);
  for (const m of medicines) await s.putMedicine(m);
  await s.setMeta("seed", DEMO_SEED_VERSION);
}
