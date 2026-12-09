import { describe, expect, it } from "vitest";
import { catalogData } from "./data";
import { matchTest, testSearchNames } from "./parse";

// Live finding 2026-12-08: the test-name list had only "HbA1c", so searching "Hemoglobin A1c" found nothing.
describe("test-name search aliases", () => {
  it("offers US and UK names for HbA1c, and each picks the HbA1c test", () => {
    const names = testSearchNames();
    for (const n of ["HbA1c", "Hemoglobin A1c (HbA1c)", "Haemoglobin A1c (HbA1c)", "A1c", "Glycated hemoglobin"]) {
      expect(names).toContain(n);
      expect(matchTest(n)?.id, n).toBe("hba1c");
    }
    for (const typed of ["hemoglobin a1c", "Hemoglobin A1C", "haemoglobin A1c", "HbA1c test", "glycohemoglobin", "A1C test"]) expect(matchTest(typed)?.id, typed).toBe("hba1c");
  });
  it("every extra name matches its own test, and plain Hemoglobin still means hemoglobin", () => {
    for (const t of catalogData.tests) for (const n of t.also_called ?? []) expect(matchTest(n)?.id, n).toBe(t.id);
    expect(matchTest("Hemoglobin")?.id).toBe("hemoglobin");
    expect(matchTest("Haemoglobin")?.id).toBe("hemoglobin");
    expect(new Set(testSearchNames()).size).toBe(testSearchNames().length);
  });
});
