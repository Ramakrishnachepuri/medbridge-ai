// M9 UI: the new dashboard and landing words follow the copy rules in all three languages, and the
// chart helpers count only real visits.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { landingLinks, LANDING_TEXT } from "../landing/landingText";
import { niceMax, weekBars, weekOf } from "./chart";
import { copyProblems } from "./copy";
import { DASH_TEXT, greeting, greetingKey } from "./dashText";
import { BarChart, LineChart, ModeChip, StatCard } from "./ui";

const tables = { DASH_TEXT, LANDING_TEXT } as Record<string, Record<string, readonly string[]>>;

describe("M9 words", () => {
  for (const [name, table] of Object.entries(tables)) {
    it(`${name}: three languages, none empty, Telugu and Hindi translated, copy rules clean`, () => {
      for (const [k, t] of Object.entries(table)) {
        expect(t, k).toHaveLength(3);
        if (k === "aiNote") {
          expect(t[0]).toBe("");
          expect(t[1].length && t[2].length).toBeTruthy();
          continue;
        }
        for (const s of t) {
          expect(s.trim().length, k).toBeGreaterThan(0);
          expect(copyProblems(s), `${k}: ${s}`).toEqual([]);
        }
        expect(t[1], `${k} te`).not.toBe(t[0]);
        expect(t[2], `${k} hi`).not.toBe(t[0]);
      }
    });
  }
  it("no compliance claims or em dashes anywhere on the landing page", () => {
    const all = Object.values(LANDING_TEXT).flat().join(" ");
    expect(all).not.toMatch(/\u2014|compliant|compliance|HIPAA|DPDP|ABDM|certified/i);
  });
  it("greets in India time with the first name only", () => {
    // 03:00 UTC = 08:30 IST, 09:00 UTC = 14:30 IST, 14:00 UTC = 19:30 IST
    expect(greetingKey(Date.UTC(2026, 11, 15, 3))).toBe("goodMorning");
    expect(greetingKey(Date.UTC(2026, 11, 15, 9))).toBe("goodAfternoon");
    expect(greetingKey(Date.UTC(2026, 11, 15, 14))).toBe("goodEvening");
    expect(greeting("en", "Asha (synthetic)", Date.UTC(2026, 11, 15, 14))).toBe("Good evening, Asha");
    expect(greeting("hi", "Dr Farah (synthetic)", Date.UTC(2026, 11, 15, 3))).toBe("सुप्रभात, Dr Farah");
  });
  it("Sign in goes to the review sign-in page on the review site and to the common sign-in page elsewhere (M12)", () => {
    expect(landingLinks(true).signIn).toBe("/"); // M10 Phase 1 FUNC-22: invitation only; P2: the review landing draws no Get started (p2Ui.test.ts)
    expect(landingLinks(false).signIn).toBe("./signin.html");
  });
});

describe("M9 charts", () => {
  it("axis maximum is rounded and never below 4", () => {
    expect([0, 1, 4, 5, 12, 42, 99].map(niceMax)).toEqual([4, 4, 4, 5, 15, 50, 100]);
  });
  it("week runs Monday to Sunday around the given day", () => {
    expect(weekOf("2026-12-15")).toEqual(["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
    expect(weekOf("2026-12-20")[0]).toBe("2026-12-14");
  });
  it("counts in clinic and online visits per day, leaving cancelled and refunded visits out", () => {
    const days = ["2026-12-14", "2026-12-15"];
    const bars = weekBars(days, { "2026-12-15": [{ mode: "video", status: "confirmed" }, { mode: "in_person", status: "checked_in" }, { mode: "in_person", status: "cancelled_by_clinic" }, { mode: "audio", status: "refunded" }] }, ["Mon", "Tue"]);
    expect(bars).toEqual([{ label: "Mon", a: 0, b: 0 }, { label: "Tue", a: 1, b: 1 }]);
  });
  it("charts carry their numbers as text for screen readers; a line needs two points", () => {
    const bar = renderToStaticMarkup(createElement(BarChart, { data: [{ label: "Mon", a: 2, b: 1 }], aLabel: "In clinic", bLabel: "Video", caption: "Visits this week" }));
    expect(bar).toContain('aria-label="Visits this week"');
    expect(bar).toContain("In clinic: 2");
    expect(renderToStaticMarkup(createElement(LineChart, { points: [{ label: "Sep", value: 140 }], caption: "Sugar" }))).toBe("");
    expect(renderToStaticMarkup(createElement(LineChart, { points: [{ label: "Sep", value: 140 }, { label: "Oct", value: 130 }], caption: "Sugar", unit: "mg/dL" }))).toContain("Oct 130 mg/dL");
  });
  it("stat cards keep their test id and are buttons; mode chips name the place in words", () => {
    const html = renderToStaticMarkup(createElement(StatCard, { label: "Notes to sign", value: 3, icon: "note", testId: "kpi-pending", onClick: () => {}, lang: "en" }));
    expect(html).toContain('data-testid="kpi-pending"');
    expect(html).toContain("<button");
    expect(renderToStaticMarkup(createElement(ModeChip, { mode: "in_person", label: "In clinic" }))).toContain("In clinic");
  });
});
