// M10 local UAT on 46b04e2 (D-L1 to D-L4): design floors checked in the source of the screens they apply to.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const src = (p: string) => readFileSync(resolve(import.meta.dirname, p), "utf8");

describe("UAT 46b04e2 design floors", () => {
  it("D-L1: chart text is at least 12 px (axis numbers, day labels, today label)", () => {
    const sizes = [...src("shell/ui.tsx").matchAll(/fontSize="(\d+)"/g)].map((m) => Number(m[1]));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
  });
  it("D-L2: the header name wraps and carries its full text as a title (never cut)", () => {
    const shell = src("shell/WorkspaceShell.tsx");
    expect(shell).toContain("title={p.me.display_name}");
    expect(shell).toContain('<span className="break-words font-semibold">{p.me.display_name}</span>');
    expect(shell).not.toContain('<span className="truncate font-semibold">{p.me.display_name}</span>');
  });
  it("D-L3: the Ask notes on phones are at least 14 px", () => {
    expect(src("patient/CountryPicker.tsx")).toContain('text-[14px] text-muted">{at(lang, "countrySaved")}'); // M16: moved out of AskView.tsx
    expect(src("voice/voice.tsx")).toContain('<p className="m-0 text-[14px] text-muted" data-testid={`${testId}-note`}>');
  });
  it("D-L4: the skip link is at least 44 px tall when shown", () => {
    const line = src("shell/WorkspaceShell.tsx").split("\n").find((l) => l.includes('href="#ws-main"'))!;
    expect(line).toContain("focus:min-h-11");
  });
});
