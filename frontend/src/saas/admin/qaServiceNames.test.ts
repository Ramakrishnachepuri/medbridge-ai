// UAT QA D9 regression: Platform settings showed the service chips and choices ("Test mode, nothing is sent",
// "Demo seal", "Cloud AI service (synthetic data only)" ...) in English on the Telugu and Hindi screens: show()
// and the choice list used SERVICE_NAME directly instead of axs().
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { axs } from "./adText";
import { SERVICE_NAME } from "./i18n";

describe("Platform settings service names are in the chosen language (UAT QA D9)", () => {
  it("every service name with words has a Telugu and a Hindi line in their scripts", () => {
    for (const [k, en] of Object.entries(SERVICE_NAME)) {
      expect(axs("en", en)).toBe(en);
      if (k === "sms_dlt") continue; // "SMS" is the same word in all three languages
      const te = axs("te", en) ?? "";
      const hi = axs("hi", en) ?? "";
      expect(te, k).not.toBe(en);
      expect(hi, k).not.toBe(en);
      expect(te, k).toMatch(/[\u0C00-\u0C7F]/);
      expect(hi, k).toMatch(/[\u0900-\u097F]/);
    }
  });
  it("the settings screen reads the service names through axs()", () => {
    const src = readFileSync(join(__dirname, "AdminWorkspace.tsx"), "utf8");
    expect(src).not.toMatch(/\{SERVICE_NAME\[|: \(SERVICE_NAME\[/);
    expect((src.match(/axs\(lang, SERVICE_NAME\[/g) ?? []).length).toBe(2);
  });
});
