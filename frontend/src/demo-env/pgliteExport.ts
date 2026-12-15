// Demo only (M9 restore WP-D, row 36): "Download my records" in the demo environment. The server export
// (backend/medbridge/saas/integrations/fhir.py) is the real one; the demo builds the same FHIR R4 shape
// in the browser for the person's own profile, reports with their values and the medicine list, read as
// mb_app under row security (owner or guardian only, audited). The doctor's records are left to the server
// export. Synthetic data only; every resource carries the HTEST "test health data" tag.
import { dayIn, deviceZone } from "../saas/shell/zone";
type Row = Record<string, unknown>;
type Q = (sql: string, params?: unknown[]) => Promise<Row[]>;

const TAG = { tag: [{ system: "http://terminology.hl7.org/CodeSystem/v3-ActReason", code: "HTEST", display: "test health data" }] };
const EXT = "https://medbridge.rsprsai.com/fhir/StructureDefinition";
const INTERP: Record<string, [string, string]> = { low: ["L", "Low"], normal: ["N", "Normal"], high: ["H", "High"] };

function clean(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) {
      if (x === null || x === undefined || x === "" || (Array.isArray(x) && x.length === 0)) continue;
      const c = clean(x);
      if (c && typeof c === "object" && !Array.isArray(c) && Object.keys(c).length === 0) continue;
      out[k] = c;
    }
    return out;
  }
  return v;
}

/** The person's own record as a FHIR R4 collection Bundle (text). Throws "forbidden" for anyone else. */
export async function demoFhirExport(q: Q, pid: string): Promise<{ text: string; counts: Record<string, number> }> {
  const own = await q("SELECT is_owner($1) AS own, pt_rel($1) AS rel", [pid]);
  if (!own[0]?.own || own[0]?.rel !== "owner") throw new Error("forbidden: only the person, or the one who looks after their profile, can download the whole record");
  const [p] = await q("SELECT id::text, convert_from(display_name_enc, 'UTF8') AS name, dob::text, sex, language::text AS language FROM patients WHERE id = $1", [pid]);
  const subj = { reference: `Patient/${pid}` };
  const entry: { fullUrl: string; resource: unknown }[] = [];
  const add = (res: Record<string, unknown>) => entry.push({ fullUrl: `urn:uuid:${res.id}`, resource: clean({ ...res, meta: TAG }) });
  add({
    resourceType: "Patient",
    id: pid,
    name: [{ text: p?.name ?? "" }],
    birthDate: p?.dob,
    gender: ({ female: "female", male: "male", other: "other" } as Record<string, string>)[String(p?.sex ?? "")] ?? "unknown",
    communication: [{ language: { coding: [{ system: "urn:ietf:bcp:47", code: p?.language ?? "en" }] } }],
  });
  const reports = await q("SELECT id::text, report_date::text, lab_name FROM reports WHERE patient_id = $1 ORDER BY report_date, id", [pid]);
  for (const r of reports) {
    const values = await q(
      "SELECT id::text, name, value::float8 AS value, value_text, comparator, unit, ref_low::float8 AS ref_low, ref_high::float8 AS ref_high, ref_text, unreadable, flag::text AS flag, provenance::text AS provenance FROM report_values WHERE report_id = $1 ORDER BY created_at, id",
      [r.id],
    );
    for (const v of values) {
      const unit = (v.unit as string) || null;
      const range = clean({ low: v.ref_low !== null ? { value: v.ref_low, unit } : null, high: v.ref_high !== null ? { value: v.ref_high, unit } : null, text: v.ref_text });
      const flag = INTERP[String(v.flag)];
      add({
        resourceType: "Observation",
        id: v.id,
        status: "final",
        category: [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/observation-category", code: "laboratory" }] }],
        code: { text: v.name },
        subject: subj,
        effectiveDateTime: r.report_date,
        extension: [{ url: `${EXT}/provenance`, valueCode: String(v.provenance ?? "device_ocr") }],
        ...(v.unreadable ? { dataAbsentReason: { text: "unreadable on the report" } } : v.value !== null ? { valueQuantity: { value: v.value, unit, comparator: v.comparator } } : { valueString: v.value_text }),
        referenceRange: Object.keys(range as object).length ? [range] : null,
        interpretation: flag ? [{ coding: [{ system: "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation", code: flag[0], display: flag[1] }] }] : null,
      });
    }
    add({ resourceType: "DiagnosticReport", id: r.id, status: "final", code: { text: r.lab_name || "Laboratory report" }, subject: subj, effectiveDateTime: r.report_date, result: values.map((v) => ({ reference: `Observation/${v.id}` })) });
  }
  const meds = await q(
    "SELECT id::text, name_as_written, strength, schedule_text, times_local::text[] AS times, start_on::text, end_on::text, notes, source, provenance::text AS provenance, created_at::text FROM patient_medications WHERE patient_id = $1 ORDER BY created_at, id",
    [pid],
  );
  const today = dayIn(Date.now(), deviceZone()); // the patient's own day, not the UTC day (M9-TZ)
  for (const m of meds) {
    const times = ((m.times as string[] | null) ?? []).map((t) => `${t.slice(0, 5)}:00`);
    add({
      resourceType: "MedicationStatement",
      id: m.id,
      status: m.end_on && String(m.end_on) < today ? "completed" : "active",
      medicationCodeableConcept: { text: [m.name_as_written, m.strength].filter(Boolean).join(" ") },
      subject: subj,
      effectivePeriod: { start: m.start_on, end: m.end_on },
      dateAsserted: m.created_at,
      dosage: [{ text: m.schedule_text, timing: times.length ? { repeat: { timeOfDay: times } } : null }],
      note: m.notes ? [{ text: m.notes }] : null,
      extension: [
        { url: `${EXT}/medicine-source`, valueCode: String(m.source ?? "self") },
        { url: `${EXT}/medicine-name`, valueString: m.name_as_written },
        { url: `${EXT}/medicine-strength`, valueString: m.strength },
        { url: `${EXT}/provenance`, valueCode: String(m.provenance ?? "human") },
      ],
    });
  }
  const counts: Record<string, number> = {};
  for (const e of entry) {
    const t = (e.resource as { resourceType: string }).resourceType;
    counts[t] = (counts[t] ?? 0) + 1;
  }
  const bundle = { resourceType: "Bundle", type: "collection", timestamp: new Date().toISOString(), meta: TAG, entry };
  return { text: JSON.stringify(bundle), counts };
}
