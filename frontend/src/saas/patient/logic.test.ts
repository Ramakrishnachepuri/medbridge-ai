// @vitest-environment node
// M5 patient helpers: the privacy guard matches the backend rule, flags follow the report's own range,
// times show India time and the viewer's clock, fixed Ask texts and draft profiles match the backend copies.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOCTORS } from "../../app/proto/doctors";
import { ASK_TEXT, DRAFT_LABEL } from "./i18n";
import { defaultPlace, flagOf, groupDirectory, isPrivateQuestion, localText, numericOf } from "./logic";

const root = new URL("../../../../", import.meta.url);

describe("privacy guard (no personal question reaches any AI)", () => {
  it.each(["My HbA1c is 7.2, is that bad?", "my sugar came 180 today what to do", "నా షుగర్ 180 వచ్చింది", "मेरा शुगर 180 है", "I am Lakshmi, call me on 9876543210", "my email is a.b@example.test", "your report shows LDL 162 mg/dL"])("private: %s", (q) => {
    expect(isPrivateQuestion(q)).toBe(true);
  });
  it.each(["What is HbA1c and why is it tested?", "What does a high TSH level mean?", "How much water should an adult drink in a day?", "ఎచ్‌బిఎ1సి అంటే ఏమిటి?"])("general: %s", (q) => {
    expect(isPrivateQuestion(q)).toBe(false);
  });
});

describe("helpers", () => {
  it("flags from the range printed on the report, never guessed", () => {
    expect(flagOf(7.2, 4, 5.6)).toBe("high");
    expect(flagOf(3, 4, 5.6)).toBe("low");
    expect(flagOf(5, 4, 5.6)).toBe("normal");
    expect(flagOf(null, 4, 5.6)).toBe("unknown");
    expect(flagOf(5, null, null)).toBe("unknown");
    expect([numericOf("<70"), numericOf("7.2"), numericOf("about 7")]).toEqual([70, 7.2, null]);
  });
  it("shows the viewer's own clock only when it differs from India time (across a US DST change)", () => {
    expect(localText("2026-12-15T05:00:00Z", "Asia/Kolkata")).toBeNull();
    expect(localText("2026-12-15T05:00:00Z", "America/Chicago")).toMatch(/CST/);
    expect(localText("2027-03-15T05:00:00Z", "America/Chicago")).toMatch(/CDT/);
  });
});

describe("copies stay equal to the backend", () => {
  const py = readFileSync(new URL("backend/medbridge/saas/patient.py", root), "utf8");
  it("fixed Ask answers are the same text in Python and TypeScript", () => {
    for (const group of Object.values(ASK_TEXT)) for (const text of Object.values(group)) expect(py).toContain(text);
    expect(py).toContain(DRAFT_LABEL);
  });
  it("the six draft profiles in data/doctors/draft-profiles.json equal the v2 prototype list", () => {
    const json = JSON.parse(readFileSync(new URL("data/doctors/draft-profiles.json", root), "utf8")) as { doctors: unknown[] };
    expect(json.doctors).toEqual(DOCTORS);
  });
  it("no em dash in the patient screens", () => {
    for (const f of ["PatientWorkspace.tsx", "i18n.ts"]) expect(readFileSync(new URL(f, import.meta.url), "utf8")).not.toContain("\u2014");
  });
});

// M10 Phase 1, FUNC-03 / UAT DEF-02: one directory card per doctor, the doctor's places to choose from on it
describe("groupDirectory (one card per doctor)", () => {
  const row = (id: string, name: string, extra: Partial<{ person_key: string; council: string | null; registration_number: string | null; next_slot: string | null; organisation: string }> = {}) => ({ id, display_name: name, council: "TSMC", registration_number: `R-${id}`, next_slot: null, organisation: "Org", ...extra });
  it("groups the rows of one person (same person_key) and keeps each place, in the order first seen", () => {
    const items = [row("f1", "Dr Farah (synthetic)", { person_key: "k-farah", organisation: "Synthetic City Clinic" }), row("f2", "Dr Farah (synthetic)", { person_key: "k-farah", organisation: "Synthetic Health Group" }), row("k1", "Dr Kiran (synthetic)", { person_key: "k-kiran" })];
    const g = groupDirectory(items);
    expect(g.map((x) => x.first.display_name)).toEqual(["Dr Farah (synthetic)", "Dr Kiran (synthetic)"]);
    expect(g[0].places.map((p) => p.id)).toEqual(["f1", "f2"]);
    expect(g[1].places.map((p) => p.id)).toEqual(["k1"]);
  });
  it("two different people with the same name stay two cards", () => {
    const g = groupDirectory([row("a", "Dr Rao (synthetic)", { person_key: "k1" }), row("b", "Dr Rao (synthetic)", { person_key: "k2" })]);
    expect(g).toHaveLength(2);
  });
  it("without person_key (an older server) rows with the same council and registration number are one person; no number means its own card", () => {
    const g = groupDirectory([row("a", "Dr X", { registration_number: "77" }), row("b", "Dr X", { registration_number: "77" }), row("c", "Dr X", { council: "APMC", registration_number: "77" }), row("d", "Dr Y", { registration_number: null }), row("e", "Dr Y", { registration_number: null })]);
    expect(g.map((x) => x.places.map((p) => p.id))).toEqual([["a", "b"], ["c"], ["d"], ["e"]]);
  });
  it("an empty directory has no cards", () => {
    expect(groupDirectory([])).toEqual([]);
  });
  it("the place shown first is the first with an open time, else the first", () => {
    expect(defaultPlace([row("a", "Dr F"), row("b", "Dr F", { next_slot: "2026-12-20T04:30:00Z" })])).toBe("b");
    expect(defaultPlace([row("a", "Dr F"), row("b", "Dr F")])).toBe("a");
  });
});
