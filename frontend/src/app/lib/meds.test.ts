import { describe, expect, it } from "vitest";
import { buildIcs, lookupName, parsePrescription } from "./meds";

describe("lookupName", () => {
  it("maps Indian brands and generic names to U.S. database names", () => {
    expect(lookupName("Dolo 650")).toEqual({ query: "acetaminophen", generic: "paracetamol", brand: "dolo", usName: "acetaminophen" });
    expect(lookupName("Tab. Metformin 500 mg")).toEqual({ query: "metformin", generic: "metformin", brand: null, usName: null });
    expect(lookupName("Thyronorm 50 mcg").query).toBe("levothyroxine");
    expect(lookupName("Vitamin D3 (cholecalciferol)").query).toBe("cholecalciferol");
  });
});

describe("parsePrescription", () => {
  it("finds medicine lines with strength and the doctor's instructions as written", () => {
    const text = "Dr. A Kumar MBBS\nRx\n1. Tab. Metformin 500 mg 1-0-1 after food\n2. Tab Atorvastatin 10mg at night\nCap. Omeprazole 20 mg OD before breakfast\nReview after 1 month";
    const c = parsePrescription(text);
    expect(c.map((x) => x.name)).toEqual(["Metformin", "Atorvastatin", "Omeprazole"]);
    expect(c[0].strength).toBe("500 mg");
    expect(c[0].instructions).toBe("1-0-1, after food");
    expect(c[1].strength).toBe("10mg");
    expect(c[2].instructions).toBe("OD, before breakfast");
  });
  it("ignores lines that are not medicines", () => {
    expect(parsePrescription("Patient: Sita Rao\nBP 130/80\nFollow up in 2 weeks")).toEqual([]);
  });
});

describe("buildIcs", () => {
  it("makes one daily event per prescribed time", () => {
    const ics = buildIcs({ id: "m1", name: "Metformin", strength: "500 mg", schedule: { times: ["08:00", "20:30"], instructions: "after food", startDate: "2026-12-08", endDate: "2027-01-07" } }, "Sita", new Date(Date.UTC(2026, 11, 7, 10, 0)));
    expect(ics.match(/BEGIN:VEVENT/g)?.length).toBe(2);
    expect(ics).toContain("DTSTART:20261208T080000");
    expect(ics).toContain("DTSTART:20261208T203000");
    expect(ics).toContain("RRULE:FREQ=DAILY;UNTIL=20270107T235959");
    expect(ics).toContain("SUMMARY:Metformin 500 mg (Sita)");
    expect(ics).toContain("after food");
    expect(ics.endsWith("\r\n")).toBe(true);
  });
  it("refuses without times", () => {
    expect(() => buildIcs({ id: "m", name: "X", strength: "", schedule: null }, "A")).toThrow();
  });
});
