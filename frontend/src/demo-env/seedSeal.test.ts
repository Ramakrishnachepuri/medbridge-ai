// Hardening S6: the server encrypts mb_seal(...) seed values; the in-browser demo (no key) turns
// them into UTF-8 and refuses a malformed call.
import { describe, expect, it } from "vitest";
import { SEEDS, demoSeedSql } from "./pglite";

describe("demo seed mb_seal handling", () => {
  it("rewrites every seed call and leaves none behind", () => {
    const all = SEEDS.join("\n");
    expect(all).toContain("mb_seal('patients.display_name_enc'");
    for (const s of SEEDS) expect(demoSeedSql(s)).not.toContain("mb_seal(");
    expect(demoSeedSql("x mb_seal('patients.display_name_enc','20000000-0000-0000-0000-000000000001','O''Neil') y")).toBe("x convert_to('O''Neil','UTF8') y");
  });
  it("refuses a malformed call", () => {
    expect(() => demoSeedSql("mb_seal('patients.display_name_enc','nope','x')")).toThrow(/malformed/);
  });
});
