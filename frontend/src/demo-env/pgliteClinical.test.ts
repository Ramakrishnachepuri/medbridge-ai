// @vitest-environment node
// M2 in PGlite: the demo's clinical adapter on the real migrations + seed. The database triggers
// enforce consent, TPG lists, step-up and visibility exactly as on the server.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./pglite";
import { DEMO_STEP_UP_CODE, PgliteClinical } from "./pgliteClinical";

const CLINIC = "00000000-0000-0000-0000-0000000000c1";
const SOLO = "00000000-0000-0000-0000-0000000000d1";
const PLATFORM = "00000000-0000-0000-0000-000000000001";
const ASHA = "20000000-0000-0000-0000-000000000001";
const RAVI = "20000000-0000-0000-0000-000000000002";
const FARAH = "10000000-0000-0000-0000-000000000005";
let db: PGlite;

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 90_000);

describe("M2 clinical flow in the demo database", () => {
  it("doctor list, scribe with consent, AI draft, step-up approval, patient sees signed only", async () => {
    const dr = new PgliteClinical(db, FARAH);
    expect((await dr.patients(CLINIC)).map((p) => p.patient_id)).toEqual([ASHA]);
    const eid = await dr.openEncounter(CLINIC, ASHA, "video", "13000000-0000-0000-0000-000000000001");
    await expect(dr.transcript(CLINIC, eid, "fever-en", "mock_script", 0)).rejects.toMatchObject({ status: 409 });
    await dr.recordingConsent(CLINIC, eid, "te");
    await dr.transcript(CLINIC, eid, "fever-en", "mock_script", 0);
    const note = await dr.noteDraft(CLINIC, eid);
    expect(note.status).toBe("ai_draft");
    const asha = new PgliteClinical(db, "10000000-0000-0000-0000-000000000001");
    expect((await asha.patientClinical(PLATFORM, ASHA)).notes).toEqual([]);
    await expect(dr.approveNote(CLINIC, note.id)).rejects.toMatchObject({ code: "step_up_required" });
    await dr.stepUp(DEMO_STEP_UP_CODE);
    await expect(dr.approveNote(CLINIC, note.id)).rejects.toMatchObject({ status: 409 }); // ai_draft -> approved is illegal
    await dr.saveNote(CLINIC, note.id, { subjective: note.body.subjective ?? "", objective: note.body.objective ?? "", assessment: note.body.assessment ?? "", plan: "Paracetamol. Fluids." });
    const signed = await dr.approveNote(CLINIC, note.id);
    expect(signed.status).toBe("signed");
    expect((await asha.patientClinical(PLATFORM, ASHA)).notes.map((n) => n.id)).toEqual([note.id]);
  }, 60_000);

  it("prescriptions: TPG gating, allergy check needs acknowledgement, sign, issue, verify", async () => {
    const dr = new PgliteClinical(db, FARAH);
    await dr.stepUp(DEMO_STEP_UP_CODE);
    const cat = await dr.catalog(CLINIC);
    const id = (n: string) => cat.find((m) => m.generic_name === n)!.id;
    const audio = await dr.openEncounter(CLINIC, ASHA, "audio");
    const r0 = await dr.createRx(CLINIC, audio, "Throat infection");
    await expect(dr.addItem(CLINIC, r0.id, { medicine_id: id("amoxicillin"), dose: "1", frequency: "x", days: 5 })).rejects.toThrow(/List A/);
    await expect(dr.addItem(CLINIC, r0.id, { medicine_id: id("morphine"), dose: "1", frequency: "x", days: 5 })).rejects.toThrow(/cannot be prescribed by telemedicine/);
    const video = await dr.openEncounter(CLINIC, ASHA, "video", "13000000-0000-0000-0000-000000000001");
    const rx = await dr.createRx(CLINIC, video, "Throat infection");
    await dr.addItem(CLINIC, rx.id, { medicine_id: id("amoxicillin"), dose: "1", frequency: "x", days: 5 });
    const checks = await dr.checks(CLINIC, rx.id);
    expect(checks.map((c) => c.kind)).toContain("allergy");
    await expect(dr.approveRx(CLINIC, rx.id, false)).rejects.toThrow(/acknowledge/);
    const s = await dr.approveRx(CLINIC, rx.id, true);
    expect(s.status).toBe("signed");
    expect(await dr.verifyRx(CLINIC, rx.id, s.signature_ref!)).toBe(true);
    const issued = await dr.issueRx(CLINIC, rx.id, "cd".repeat(32), 1234);
    expect(issued.status).toBe("issued");
  }, 60_000);

  it("Kiran's follow-up allows List B; record hides medicines without the scope", async () => {
    const k = new PgliteClinical(db, "10000000-0000-0000-0000-000000000004");
    const rec = await k.record(SOLO, RAVI);
    expect(rec.areas.medicines).toBe(false);
    expect(rec.problems.map((p) => p.code)).toEqual(["I10"]);
    const eid = await k.openEncounter(SOLO, RAVI, "audio");
    const cat = await k.catalog(SOLO);
    const rx = await k.createRx(SOLO, eid, "Hypertension");
    const r = await k.addItem(SOLO, rx.id, { medicine_id: cat.find((m) => m.generic_name === "spironolactone")!.id, dose: "1", frequency: "daily", days: 30 });
    expect(r.items[0].tm_list_at_issue).toBe("B");
    expect((await k.checks(SOLO, rx.id)).map((c) => c.kind)).toContain("data_gap");
    const d = await k.dashboard(SOLO);
    expect(d.follow_ups.map((f) => f.title)).toEqual(["Follow-up consultation with Dr Kiran"]);
  }, 60_000);

  it("Ask MedBridge offline cites the local corpus", async () => {
    const a = await new PgliteClinical(db, FARAH).ask(CLINIC, "What does a high HbA1c mean?");
    expect(a.covered && a.retrieval === "keyword" && a.citations.every((c) => c.url.startsWith("https://medlineplus.gov/"))).toBe(true);
  });
});
