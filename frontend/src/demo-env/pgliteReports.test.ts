// @vitest-environment node
// M9 reports (UAT-03): migration 0017 in PGlite, the demo environment the SaaS e2e runs on. A report read
// on the device is saved with where it was read, a value is corrected, a report is removed; family
// members need manage_records; strangers get nothing; the seeded values are labelled as sample data.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./pglite";
import { PglitePatient } from "./pglitePatient";

const ASHA = "10000000-0000-0000-0000-000000000001";
const RAVI = "10000000-0000-0000-0000-000000000002";
const MEENA = "10000000-0000-0000-0000-000000000003";
const STRANGER = "10000000-0000-0000-0000-00000000000c";
const P_ASHA = "20000000-0000-0000-0000-000000000001";
const P_RAVI = "20000000-0000-0000-0000-000000000002";
let db: PGlite;
const as = (u: string) => new PglitePatient(db, u);

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 60_000);

describe("M9 reports in the demo environment (PGlite, same database functions as the API)", () => {
  it("the seeded report is labelled as made-up sample data; other patients have no values", async () => {
    const r = await as(ASHA).records(P_ASHA);
    expect(r.reports!.map((x) => x.label)).toEqual(["sample_data"]);
    expect(r.reports![0].values.every((v) => v.id && v.name.endsWith("(synthetic)"))).toBe(true);
    // Ravi's seeded report (seed 0001, an empty synthetic report used by earlier milestones) carries no values
    const ravi = (await as(RAVI).records(P_RAVI)).reports!;
    expect(ravi.flatMap((x) => x.values)).toEqual([]);
    expect(ravi.every((x) => x.label === "sample_data")).toBe(true);
  });

  it("save a report read from a photo, correct a value, remove the report; every step is audited", async () => {
    const { id } = await as(ASHA).addReport(P_ASHA, { report_date: "2026-11-22", lab_name: "Synthetic Diagnostics", source: "image", values: [{ name: "HbA1c", test_id: "hba1c", value_text: "64", unit: "%", ref_low: 4, ref_high: 5.6, unreadable: false, edited: false }] });
    let rep = (await as(ASHA).records(P_ASHA)).reports!.find((x) => x.id === id)!;
    expect([rep.source, rep.label, rep.values[0].test_id, rep.values[0].provenance]).toEqual(["image", "device_ocr_confirmed", "hba1c", "device_ocr"]);
    const vid = rep.values[0].id!;
    await expect(as(MEENA).correctValue(vid, { name: "HbA1c", value_text: "6.4", unit: "%", ref_low: 4, ref_high: 5.6, unreadable: false })).rejects.toMatchObject({ status: 403 });
    await expect(as(STRANGER).correctValue(vid, { name: "HbA1c", value_text: "6.4", unit: "%", ref_low: 4, ref_high: 5.6, unreadable: false })).rejects.toMatchObject({ status: 404 });
    const fix = await as(ASHA).correctValue(vid, { name: "HbA1c", value_text: "6.4", unit: "%", ref_low: 4, ref_high: 5.6, unreadable: false });
    expect(fix.changed).toEqual(["value"]);
    rep = (await as(ASHA).records(P_ASHA)).reports!.find((x) => x.id === id)!;
    expect([rep.values[0].value, rep.values[0].flag, rep.values[0].corrected, rep.values[0].provenance]).toEqual([6.4, "high", true, "human"]);
    await expect(as(RAVI).deleteReport(id)).rejects.toMatchObject({ status: 404 });
    await as(ASHA).deleteReport(id);
    expect((await as(ASHA).records(P_ASHA)).reports!.some((x) => x.id === id)).toBe(false);
    const acts = (await db.query<{ action: string; outcome: string }>("SELECT action, outcome FROM mb.audit_log WHERE entity_id = $1 OR action IN ('report.value.correct', 'report.delete') ORDER BY id", [id])).rows;
    expect(acts.filter((a) => a.outcome === "success").map((a) => a.action)).toEqual(["report.add", "report.value.corrected", "report.deleted"]);
    expect(acts.filter((a) => a.outcome === "denied").length).toBeGreaterThanOrEqual(3);
  });
});
