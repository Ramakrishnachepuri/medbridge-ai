// @vitest-environment node
// M5: the patient and family demo adapter on the real migrations + seed in PGlite. The same pt_* / fam_*
// database functions the API calls decide here too.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./pglite";
import { PgliteAdmin } from "./pgliteAdmin";
import { DEMO_STEP_UP_CODE, PgliteClinical } from "./pgliteClinical";
import { PglitePatient } from "./pglitePatient";

const ASHA = "10000000-0000-0000-0000-000000000001";
const RAVI = "10000000-0000-0000-0000-000000000002";
const MEENA = "10000000-0000-0000-0000-000000000003";
const STRANGER = "10000000-0000-0000-0000-00000000000c";
const P_ASHA = "20000000-0000-0000-0000-000000000001";
const P_RAVI = "20000000-0000-0000-0000-000000000002";
const FARAH = "40000000-0000-0000-0000-0000000000c1";
let db: PGlite;
const as = (u: string) => new PglitePatient(db, u);
const bk = { consent: true, language: "en" as const, reason: "", share_reports: true, share_medicines: true };

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 60_000);

describe("patient demo adapter (PGlite, same database functions as the API)", () => {
  it("home, records with confirmed values, and nothing for a stranger", async () => {
    const h = await as(ASHA).home(P_ASHA);
    expect([h.name, h.relation, h.reports]).toEqual(["Asha (synthetic)", "owner", 1]);
    const r = await as(ASHA).records(P_ASHA);
    expect(r.reports![0].values.find((v) => v.unreadable)?.value).toBeNull();
    await expect(as(STRANGER).records(P_ASHA)).rejects.toMatchObject({ status: 404 });
  });

  it("directory: verified synthetic doctors plus the six labelled drafts, never bookable", async () => {
    const d = await as(ASHA).directory();
    expect(d.items.map((x) => x.display_name).sort()).toEqual(["Dr Farah (synthetic)", "Dr Farah (synthetic)", "Dr Kiran (synthetic)"]);
    expect(d.drafts).toHaveLength(6);
    expect(d.drafts.every((x) => x.label_text === "Draft profile, pending verification" && x.bookable === false)).toBe(true);
  });

  it("book with consent, replay the same key, refuse a taken slot, cancel frees it", async () => {
    const slot = (await as(ASHA).slots(FARAH))[0];
    await expect(as(ASHA).book(P_ASHA, { ...bk, consent: false, slot_id: slot.id }, "demo-key-0001")).rejects.toMatchObject({ code: "consent_required" });
    const a = await as(ASHA).book(P_ASHA, { ...bk, slot_id: slot.id }, "demo-key-0002");
    expect(a.status).toBe("confirmed");
    expect((await as(ASHA).book(P_ASHA, { ...bk, slot_id: slot.id }, "demo-key-0002")).id).toBe(a.id);
    await expect(as(RAVI).book(P_RAVI, { ...bk, slot_id: slot.id }, "demo-key-0003")).rejects.toMatchObject({ status: 409 });
    await as(ASHA).cancel(a.id);
    expect((await as(RAVI).book(P_RAVI, { ...bk, slot_id: slot.id }, "demo-key-0004")).status).toBe("confirmed");
  });

  it("clinic cancels, the patient rebooks with the same clinic", async () => {
    const fd = new PgliteAdmin(db, "10000000-0000-0000-0000-000000000008");
    await fd.stepUp(DEMO_STEP_UP_CODE);
    await fd.setAppointmentStatus("00000000-0000-0000-0000-0000000000c1", "13000000-0000-0000-0000-000000000001", "cancelled_by_clinic");
    const old = (await as(ASHA).appointments(P_ASHA)).find((x) => x.id === "13000000-0000-0000-0000-000000000001")!;
    expect([old.status, old.can_rebook]).toEqual(["cancelled_by_clinic", true]);
    const s = (await as(ASHA).slots(FARAH)).at(-1)!;
    const n = await as(ASHA).rebook(old.id, { ...bk, slot_id: s.id }, "demo-key-0005");
    expect(n.rebooked_from).toBe(old.id);
  });

  it("M9: Dr Kiran's patient list shows a patient once with two live visits; a rebook sent again with its key returns the same visit", async () => {
    const KIRAN_USER = "10000000-0000-0000-0000-000000000004";
    const KIRAN = "40000000-0000-0000-0000-0000000000d1";
    const SOLO = "00000000-0000-0000-0000-0000000000d1";
    const [s1, s2, s3] = (await as(RAVI).slots(KIRAN)).slice(0, 3);
    const a1 = await as(RAVI).book(P_RAVI, { ...bk, slot_id: s1.id }, "demo-key-m9-01");
    await as(RAVI).book(P_RAVI, { ...bk, slot_id: s2.id }, "demo-key-m9-02");
    const ravi = (await new PgliteClinical(db, KIRAN_USER).patients(SOLO)).filter((p) => p.patient_id === P_RAVI);
    const live = (await as(RAVI).appointments(P_RAVI)).filter((x) => x.doctor_id === KIRAN && x.status === "confirmed").sort((x, y) => x.starts_at.localeCompare(y.starts_at));
    expect(live.map((x) => x.id)).toContain(a1.id);
    expect(ravi.map((p) => p.next_appointment?.id)).toEqual([live[0].id]); // one row, the earliest live visit
    const moved = await as(RAVI).rebook(a1.id, { ...bk, slot_id: s3.id }, "demo-key-m9-03");
    expect((await as(RAVI).rebook(a1.id, { ...bk, slot_id: s3.id }, "demo-key-m9-03")).id).toBe(moved.id);
    expect((await as(RAVI).appointments(P_RAVI)).filter((x) => x.starts_at === moved.starts_at && x.doctor_id === KIRAN && x.status === "confirmed")).toHaveLength(1);
  });

  it("family sees only what is shared; invite, accept, scope change and leave", async () => {
    const r = await as(MEENA).records(P_ASHA);
    expect(r.medicines).toBeNull();
    expect(r.reports).not.toBeNull();
    await expect(as(MEENA).addMedicine(P_ASHA, "X tablet", "daily")).rejects.toMatchObject({ status: 403 });
    const inv = await as(RAVI).invite(P_RAVI, "meena.family@example.test", "cousin", ["view_summary", "view_medicines"], false, "en");
    expect((await as(MEENA).people()).find((p) => p.id === inv.id)?.name).toBeNull();
    await as(MEENA).accept(inv.id);
    expect((await as(MEENA).people()).find((p) => p.id === inv.id)?.name).toBe("Ravi (synthetic)");
    expect((await as(MEENA).records(P_RAVI)).reports).toBeNull();
    await as(RAVI).setScopes(inv.id, ["view_summary"]);
    expect((await as(MEENA).records(P_RAVI)).medicines).toBeNull();
    await as(MEENA).revokeLink(inv.id);
    await expect(as(MEENA).home(P_RAVI)).rejects.toMatchObject({ status: 404 });
    const hist = await as(RAVI).accessHistory(P_RAVI);
    expect(hist.events.some((e) => e.actor_kind === "family" && e.action === "family.leave")).toBe(true);
  });

  it("Ask: a private question uses no AI and writes no ai_runs row", async () => {
    const before = (await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.ai_runs")).rows[0].n;
    const a = await as(ASHA).ask("My HbA1c is 7.2, is that bad?", "en");
    expect([a.private, a.ai_used]).toEqual([true, false]);
    expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM mb.ai_runs")).rows[0].n).toBe(before);
    const g = await as(ASHA).ask("What is HbA1c and why is it tested?", "en");
    expect(g.ai_used).toBe(true);
    expect((await as(ASHA).ask("I have severe chest pain right now", "te")).answer).toContain("108");
  });

  it("Ask (M9 UAT-02): 'What is fever?' answers from the fever page, without repeats; emergency numbers follow the confirmed country; fever in pregnancy is fixed guidance", async () => {
    const f = await as(ASHA).ask("What is fever?", "en");
    expect([f.kind, f.citations.map((c) => c.url)]).toEqual(["library", ["https://medlineplus.gov/fever.html"]]);
    expect(f.answer).not.toMatch(/ferritin|white blood/i);
    const te = await as(ASHA).ask("జ్వరం అంటే ఏమిటి?", "te");
    expect([te.kind, te.citations[0].url, /[\u0c00-\u0c7f]/.test(te.answer)]).toEqual(["library", "https://medlineplus.gov/fever.html", true]);
    expect(await as(ASHA).emergency()).toEqual({ country: "IN", numbers: ["112", "108", "14416"] });
    const g = await as(ASHA).ask("I am pregnant and have a fever", "en");
    expect([g.kind, g.ai_used, g.citations[0].url.startsWith("https://www.nhs.uk/"), g.answer.includes("112 or 108")]).toEqual(["guidance", false, true, true]);
    await db.query("UPDATE mb.patients SET in_india = false WHERE owner_user_id = $1", [ASHA]);
    const e = await as(ASHA).ask("I have severe chest pain right now", "en");
    expect([e.kind, e.emergency_country, e.answer.includes("local emergency services"), /\d/.test(e.answer)]).toEqual(["emergency", null, true, false]);
    expect(await as(ASHA).emergency()).toEqual({ country: null, numbers: [] });
    await db.query("UPDATE mb.patients SET in_india = true WHERE owner_user_id = $1", [ASHA]);
    // M9 Ask verification: the change back takes effect on the next question too, in every language
    expect(await as(ASHA).emergency()).toEqual({ country: "IN", numbers: ["112", "108", "14416"] });
    for (const l of ["en", "te", "hi"] as const) {
      const back = await as(ASHA).ask("I have severe chest pain right now", l);
      expect([back.kind, back.emergency_country, back.answer.includes("112"), back.answer.includes("108"), back.answer.includes("911")]).toEqual(["emergency", "IN", true, true, false]);
    }
    const lib = await as(ASHA).ask("What causes chest pain?", "en");
    expect(lib.answer.split("\n")[0]).toContain("112 or 108");
  });
});
