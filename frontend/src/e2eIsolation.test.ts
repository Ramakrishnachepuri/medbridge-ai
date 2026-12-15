// M9 integration (owner rule: a failed browser test must not affect later tests). Guards the isolation
// audit of INTEGRATION-REPORT.md "Test isolation audit": the in-browser suites (e2e-v2, e2e-saas,
// e2e-remote, e2e-sandbox) get fresh state per test by construction: a new BrowserContext for every
// test (empty localStorage and IndexedDB, and an in-memory PGlite started on each page load), mocks
// registered per page, and stateless static servers. This test fails if a spec or helper brings in
// state that outlives one test: beforeAll/afterAll, serial mode, saved storage state, files written
// from a spec, or a mutable module-level variable.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const DIRS = ["e2e-v2", "e2e-saas", "e2e-remote", "e2e-sandbox"];
const files = DIRS.flatMap((d) =>
  readdirSync(join(ROOT, d))
    .filter((n) => /\.(ts|mjs)$/.test(n))
    .map((n) => ({
      name: `${d}/${n}`,
      text: readFileSync(join(ROOT, d, n), "utf8"),
    })),
);

const RULES: [string, RegExp][] = [
  [
    "beforeAll/afterAll share state across tests",
    /\b(beforeAll|afterAll)\s*\(/,
  ],
  [
    "serial mode makes a later test depend on an earlier one",
    /describe\.serial|mode:\s*["']serial["']/,
  ],
  ["saved storage state is shared between tests", /storageState/],
  [
    "a spec must not write files another test could read",
    /\b(writeFileSync|appendFileSync|writeFile|appendFile|mkdirSync)\s*\(/,
  ],
  [
    "a mutable module-level variable outlives one test",
    /^(export\s+)?(let|var)\s/m,
  ],
];

describe("browser suites keep no state between tests (isolation audit)", () => {
  it("finds the spec files", () => {
    for (const d of DIRS)
      expect(
        files.some(
          (f) => f.name.startsWith(`${d}/`) && /\.spec\.ts$/.test(f.name),
        ),
      ).toBe(true);
  });
  for (const [why, re] of RULES) {
    it(why, () => {
      expect(files.filter((f) => re.test(f.text)).map((f) => f.name)).toEqual(
        [],
      );
    });
  }
  it("their web servers are stateless static servers (vite preview or the sandbox host)", () => {
    for (const c of [
      "playwright.v2.config.ts",
      "playwright.saas.config.ts",
      "playwright.remote.config.ts",
      "playwright.sandbox.config.ts",
    ]) {
      const text = readFileSync(join(ROOT, c), "utf8");
      const commands = [...text.matchAll(/command:\s*`([^`]+)`/g)].map(
        (m) => m[1],
      );
      expect(commands.length, c).toBeGreaterThan(0);
      for (const cmd of commands)
        expect(cmd, c).toMatch(
          /^(npx vite preview --outDir dist-[a-z]+ |node e2e-sandbox\/server\.mjs )/,
        );
    }
  });
});
