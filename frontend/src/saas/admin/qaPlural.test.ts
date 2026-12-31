// UAT QA D4 regression: organisation cards on the Platform Admin lists said "1 doctors" and "1 active members".
// One of a thing reads singular in English and Telugu (Hindi uses the same word for one and many).
import { describe, expect, it } from "vitest";
import { P41_TABLES } from "./platformCopy";
import { type ClinicListRow, rowLines } from "./platformModel";

const ORG: ClinicListRow = { id: "c9", kind: "clinic", name: "QA Clinic", slug: "qa", status: "active", is_synthetic: true, created_at: "Tue 2026-12-29 5:00 PM CST (UTC-06:00)", parent_name: null, members: 1, doctors: 1 };

describe("organisation card counts (UAT QA D4)", () => {
  it("English: one doctor and one member are singular; other counts stay plural", () => {
    expect(rowLines("clinics", ORG).sub).toBe("Clinic · 1 active member · 1 doctor");
    expect(rowLines("clinics", { ...ORG, members: 0, doctors: 0 }).sub).toBe("Clinic · 0 active members · 0 doctors");
    expect(rowLines("clinics", { ...ORG, members: 2, doctors: 5 }).sub).toBe("Clinic · 2 active members · 5 doctors");
  });
  it("Telugu: singular forms for one, plural for others", () => {
    const one = rowLines("clinics", ORG, "te").sub;
    expect(one).toContain("1 డాక్టర్");
    expect(one).not.toContain("1 డాక్టర్లు");
    expect(one).toContain("1 యాక్టివ్ సభ్యుడు");
    expect(rowLines("clinics", { ...ORG, members: 3, doctors: 2 }, "te").sub).toContain("3 యాక్టివ్ సభ్యులు · 2 డాక్టర్లు");
  });
  it("Hindi: the same word for one and many", () => {
    expect(rowLines("clinics", ORG, "hi").sub).toBe("क्लिनिक · 1 सक्रिय सदस्य · 1 डॉक्टर");
    expect(rowLines("clinics", { ...ORG, members: 3, doctors: 2 }, "hi").sub).toBe("क्लिनिक · 3 सक्रिय सदस्य · 2 डॉक्टर");
  });
  it("every language has the singular words and no dashes", () => {
    for (const t of Object.values(P41_TABLES)) {
      for (const w of [t.memberOne, t.doctorOne]) {
        expect(w.startsWith("1 ")).toBe(true);
        expect(w).not.toMatch(/[\u2013\u2014]/);
      }
    }
  });
});
