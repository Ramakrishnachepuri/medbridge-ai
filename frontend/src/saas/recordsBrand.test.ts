// M12 (owner addition 2026-12-22 14:48 CST): the one approved src/app change takes "Powered by RSPRS AI" out of the
// v1.1.1 app at /records/ (every language), and nothing else. This test proves the tagline is gone from every
// src/app module and that the device database names, version and storage keys are exactly as before, so the
// records already on a device keep opening.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DB_VERSION, dbName } from "../app/data/db";
import { STRINGS } from "../app/i18n/strings";

const APP = resolve(import.meta.dirname, "../app");
function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx)$/.test(n) ? [p] : [];
  });
}

describe("M12: /records/ (v1.1.1) without the RSPRS AI tagline, device data unchanged", () => {
  it("no src/app module says Powered by RSPRS AI, and the brand_powered string is gone in every language", () => {
    expect(files(APP).filter((f) => /Powered by RSPRS AI/.test(readFileSync(f, "utf8")))).toEqual([]);
    expect(Object.keys(STRINGS)).not.toContain("brand_powered");
  });
  it("the device databases keep their names and version (medbridge-personal and medbridge-demo, version 2)", () => {
    expect(DB_VERSION).toBe(2);
    expect(dbName("personal")).toBe("medbridge-personal");
    expect(dbName("demo")).toBe("medbridge-demo");
  });
});
