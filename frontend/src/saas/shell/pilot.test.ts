// M15: the pilot notice says the owner's words in English, Telugu and Hindi, with the same version as the API.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { PILOT_NOTICE_VERSION, PILOT_TEXT, pilotText } from "./pilotText";

describe("pilot notice", () => {
  it("has every line in the three languages, no dashes, and the API's version", () => {
    for (const k of ["title", "agree", "failed"] as const) expect(PILOT_TEXT[k]).toHaveLength(3);
    expect(PILOT_TEXT.points.map((p) => p.length)).toEqual([5, 5, 5]);
    const all = JSON.stringify(PILOT_TEXT);
    expect(all).not.toMatch(/[\u2013\u2014]/);
    expect(all).not.toMatch(/HIPAA|DPDP|ABDM|complian/i);
    const en = pilotText("en").points.join(" ");
    expect(en).toContain("pilot for testing only");
    expect(en).toContain("Use made-up information only. Do not enter real medical details");
    expect(en).toContain("not a medical service");
    expect(en).toContain("emergencies");
    expect(en).toContain("exported or deleted");
    const py = readFileSync(new URL("../../../../backend/medbridge/saas/pilot.py", import.meta.url), "utf8");
    expect(py).toContain(`NOTICE_VERSION = "${PILOT_NOTICE_VERSION}"`);
  });
});
