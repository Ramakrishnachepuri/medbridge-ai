// @vitest-environment node
// M9 restore: the demo adapter on the real migrations + seed in PGlite. The same database functions the
// API calls (0019 medicines, 0020 profiles, 0021 data rights) decide here too. Synthetic data only.
import { PGlite } from "@electric-sql/pglite";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { beforeAll, describe, expect, it } from "vitest";
import { migrate } from "./pglite";
import { PglitePatient } from "./pglitePatient";
import { PgliteRestore } from "./pgliteRestore";

const ASHA = "10000000-0000-0000-0000-000000000001";
const MEENA = "10000000-0000-0000-0000-000000000003";
const STRANGER = "10000000-0000-0000-0000-00000000000c";
const P_ASHA = "20000000-0000-0000-0000-000000000001";
const LINK = "31000000-0000-0000-0000-000000000001";
let db: PGlite;
const rs = (u: string) => new PgliteRestore(db, u);
const med = { name: "Metformin (synthetic)", strength: "500 mg", instructions: "1-0-1 after food", times: ["20:00", "08:00"], start_on: "", end_on: "", notes: "" };

beforeAll(async () => {
  db = await PGlite.create({ extensions: { pgcrypto, citext } });
  await migrate(db);
}, 90_000);

describe("restored medicines in the demo (PGlite)", () => {
  it("owner adds, edits, lists and deletes; every change is audited", async () => {
    const { id } = await rs(ASHA).saveMedicine(P_ASHA, med);
    let l = await rs(ASHA).medicines(P_ASHA);
    expect(l.items.find((m) => m.id === id)).toMatchObject({ strength: "500 mg", times: ["08:00", "20:00"], can_edit: true });
    await rs(ASHA).saveMedicine(P_ASHA, { ...med, strength: "1000 mg", end_on: "2027-01-31" }, id);
    l = await rs(ASHA).medicines(P_ASHA);
    expect(l.items.find((m) => m.id === id)).toMatchObject({ strength: "1000 mg", end_on: "2027-01-31" });
    await expect(rs(ASHA).saveMedicine(P_ASHA, { ...med, start_on: "2027-02-01", end_on: "2027-01-01" })).rejects.toMatchObject({ status: 409 });
    await rs(ASHA).deleteMedicine(id);
    expect((await rs(ASHA).medicines(P_ASHA)).items.some((m) => m.id === id)).toBe(false);
    const n = await db.query<{ action: string }>("SELECT action FROM mb.audit_log WHERE action LIKE 'medicine.%' ORDER BY id");
    expect(n.rows.map((r) => r.action)).toEqual(expect.arrayContaining(["medicine.add", "medicine.update", "medicine.delete"]));
  });

  it("a stranger sees nothing; family needs the medicines scopes", async () => {
    await expect(rs(STRANGER).medicines(P_ASHA)).rejects.toMatchObject({ status: 404 });
    await expect(rs(MEENA).medicines(P_ASHA)).rejects.toMatchObject({ status: 403 });
    await new PglitePatient(db, ASHA).setScopes(LINK, ["view_summary", "view_medicines"]);
    const l = await rs(MEENA).medicines(P_ASHA);
    expect([l.relation, l.can_edit, l.can_remind]).toEqual(["family", false, false]);
    await expect(rs(MEENA).saveMedicine(P_ASHA, med)).rejects.toMatchObject({ status: 403 });
  });

  it("in-app reminders turn on, fire into the person's notices without the medicine name, and turn off", async () => {
    const { id } = await rs(ASHA).saveMedicine(P_ASHA, med);
    const on = await rs(ASHA).setReminder(id, true, "Asia/Kolkata");
    expect(on.on).toBe(true);
    await db.query("UPDATE mb.reminders SET next_fire_at = now() - interval '1 hour' WHERE medication_id = $1", [id]);
    await rs(ASHA).medicines(P_ASHA); // opening the medicines fires due reminders
    const notes = await db.query<{ subject: string; body: string }>("SELECT subject, body FROM mb.notification_outbox WHERE template = 'medicine_reminder'");
    expect(notes.rows).toHaveLength(1);
    expect(notes.rows[0].body).not.toContain("Metformin");
    expect((await rs(ASHA).setReminder(id, false, "Asia/Kolkata")).on).toBe(false);
  });
});
