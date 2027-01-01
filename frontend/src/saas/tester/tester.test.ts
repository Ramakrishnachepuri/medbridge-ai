// Named testers: the banner, the "Not clinically approved" label and the upload reminder in English, Telugu and Hindi,
// shown only for a tester (GET /auth/options tester true) and never for anyone else.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Lang } from "../shell/i18n";
import { TesterContext } from "./context";
import { MadeUpOnly, NotApproved, TesterBanner } from "./Tester";
import { TESTER_TEXT, testerInfo, tt, untilText } from "./text";

const LANGS: Lang[] = ["en", "te", "hi"];
const esc = (t: string) => t.replace(/'/g, "&#x27;");
const inCtx = (tester: boolean, el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(TesterContext.Provider, { value: tester }, el),
  );

describe("tester words", () => {
  it("have English, Telugu and Hindi, distinct per language, non-empty, with no em or en dashes", () => {
    for (const t of Object.values(TESTER_TEXT)) {
      expect(new Set(t).size).toBe(3);
      for (const s of t) {
        expect(s.trim().length).toBeGreaterThan(3);
        expect(s).not.toMatch(/[\u2013\u2014]/);
      }
    }
  });
  it("say exactly what the owner approved in English", () => {
    expect(tt("en", "banner")).toBe(
      "Tester mode: features here are not yet clinically approved. Use made-up patient data only.",
    );
    expect(tt("en", "notApproved")).toBe("Not clinically approved");
    expect(tt("en", "madeUp")).toMatch(/^Made-up data only\./);
  });
  it("write the end date as an India calendar date", () => {
    expect(untilText("en", "2027-02-26T18:29:00+00:00")).toBe(
      "26 February 2027",
    );
    expect(untilText("en", null)).toBeNull();
    expect(untilText("en", "not a date")).toBeNull();
    expect(untilText("hi", "2027-02-26T18:29:00+00:00")).toContain("2027");
  });
});

describe("tester banner and labels", () => {
  it.each(LANGS)("the banner is drawn in %s with the end date", (lang) => {
    const html = renderToStaticMarkup(
      createElement(TesterBanner, { lang, until: "2027-02-26T18:29:00+00:00" }),
    );
    expect(html).toContain('data-testid="tester-banner"');
    expect(html).toContain(tt(lang, "banner"));
    expect(html).toContain('data-testid="tester-until"');
  });
  it.each(LANGS)("a tester sees the label and the reminder in %s", (lang) => {
    expect(inCtx(true, createElement(NotApproved, { lang }))).toContain(
      tt(lang, "notApproved"),
    );
    expect(inCtx(true, createElement(MadeUpOnly, { lang }))).toContain(
      esc(tt(lang, "madeUp")),
    );
  });
  it.each(LANGS)(
    "anyone else sees nothing in %s (also outside any workspace)",
    (lang) => {
      expect(inCtx(false, createElement(NotApproved, { lang }))).toBe("");
      expect(inCtx(false, createElement(MadeUpOnly, { lang }))).toBe("");
      expect(renderToStaticMarkup(createElement(NotApproved, { lang }))).toBe(
        "",
      );
    },
  );
});

describe("testerInfo", () => {
  it("is true only when the server says tester, once per client", async () => {
    const request = vi.fn().mockResolvedValue({
      tester: true,
      tester_until: "2027-02-26T18:29:00+00:00",
      records_library: true,
    });
    const c = { request };
    expect(await testerInfo(c)).toEqual({
      tester: true,
      until: "2027-02-26T18:29:00+00:00",
    });
    await testerInfo(c);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith("GET", "/auth/options");
  });
  it("is false for a normal account, a failed request and the demo (no HTTP)", async () => {
    expect(
      await testerInfo({
        request: vi.fn().mockResolvedValue({ records_library: false }),
      }),
    ).toEqual({ tester: false, until: null });
    expect(
      await testerInfo({
        request: vi.fn().mockResolvedValue({ tester: "yes" }),
      }),
    ).toEqual({ tester: false, until: null });
    expect(
      await testerInfo({
        request: vi.fn().mockRejectedValue(new Error("offline")),
      }),
    ).toEqual({ tester: false, until: null });
    expect(await testerInfo({})).toEqual({ tester: false, until: null });
    expect(await testerInfo(null)).toEqual({ tester: false, until: null });
  });
});

describe("Platform Admin card words", () => {
  it("have English, Telugu and Hindi, distinct, with no em or en dashes", async () => {
    const { TESTER_ADMIN_TEXT, endOfDayIndia, statusLabel } =
      await import("./adminText");
    for (const t of Object.values(TESTER_ADMIN_TEXT)) {
      expect(new Set(t).size).toBe(3);
      for (const s of t) expect(s).not.toMatch(/[\u2013\u2014]/);
    }
    expect(endOfDayIndia("2027-02-26")).toBe("2027-02-26T23:59:00+05:30");
    expect(endOfDayIndia("26/02/2027")).toBeNull();
    expect(statusLabel("en", "revoked")).toBe("Revoked");
    expect(statusLabel("hi", "mfa_off")).toContain("बंद");
  });
});
