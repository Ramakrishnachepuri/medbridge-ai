// M9 UI-2: the new words follow the copy rules in all three languages; the clinic chart's week line and
// low-data state count only real visits; the tablet menu keeps every tab's name; the slim review
// banner keeps its exact words.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { REVIEW_BANNER_TEXT } from "../reviewText";
import { ReviewBanner } from "../ReviewBanner";
import { copyProblems } from "./copy";
import { BarChart } from "./ui";
import { lowData, tu, UI2_TEXT, weekLine } from "./ui2Text";
import { barName } from "./navConfig";
import { WorkspaceNav } from "./WorkspaceShell";

describe("M9 UI-2 words", () => {
  it("three languages, none empty, Telugu and Hindi translated, copy rules clean, no em dash", () => {
    for (const [k, t] of Object.entries(UI2_TEXT)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) {
        expect(s.trim().length, k).toBeGreaterThan(0);
        expect(copyProblems(s), `${k}: ${s}`).toEqual([]);
        expect(s, k).not.toMatch(/\u2014|compliant|compliance|HIPAA|certified/i);
      }
      expect(t[1], `${k} te`).not.toBe(t[0]);
      expect(t[2], `${k} hi`).not.toBe(t[0]);
      // every placeholder in English is in Telugu and Hindi too
      for (const ph of t[0].match(/\{\w+\}/g) ?? []) {
        expect(t[1], `${k} te ${ph}`).toContain(ph);
        expect(t[2], `${k} hi ${ph}`).toContain(ph);
      }
    }
  });
  it("fills placeholders", () => {
    expect(tu("en", "linkedSince", { d: "Tue 15 Dec" })).toBe("Sharing with you since Tue 15 Dec");
    expect(tu("hi", "linkedSince", { d: "Tue 15 Dec" })).toContain("Tue 15 Dec");
  });
});

describe("M9 UI-2 clinic chart", () => {
  it("says the week's real totals in words, and that an empty week is empty", () => {
    expect(weekLine("en", 0, 0)).toBe("No visits booked this week yet. New bookings appear here as they come in.");
    expect(weekLine("en", 0, 1)).toBe("1 visit this week: 0 in clinic, 1 by video.");
    expect(weekLine("en", 3, 2)).toBe("5 visits this week: 3 in clinic, 2 by video.");
    expect(weekLine("te", 3, 2)).toContain("5");
  });
  it("a quiet week (busiest day 3 or fewer) is low data; an empty or busy week is not", () => {
    expect([0, 1, 3, 4, 12].map(lowData)).toEqual([false, true, true, false, false]);
  });
  it("in low-data mode each bar carries its number, today is marked and the axis stops just above the busiest day", () => {
    const data = [{ label: "Mon", a: 0, b: 0 }, { label: "Tue", a: 0, b: 1 }, { label: "Wed", a: 2, b: 0 }];
    const html = renderToStaticMarkup(createElement(BarChart, { data, aLabel: "In clinic", bLabel: "Video", caption: "Visits this week", highlight: 1, highlightLabel: "Today", values: true }));
    expect(html).toContain('data-today="true"');
    expect(html.match(/data-today/g)).toHaveLength(1);
    expect(html).toContain(">Today</text>");
    expect(html).toMatch(/font-weight="700"[^>]*>1<\/text>/);
    expect(html).toMatch(/font-weight="700"[^>]*>2<\/text>/);
    // ticks 0, 1, 2, 3 (busiest day 2, axis 3), all whole numbers
    for (const t of ["0", "1", "2", "3"]) expect(html).toContain(`>${t}</text>`);
    expect(html).not.toContain(">1.5</text>");
    // the screen reader table is unchanged
    expect(html).toContain("Video: 1");
  });
  it("the plain chart (no options) draws no numbers over the bars and no today band", () => {
    const html = renderToStaticMarkup(createElement(BarChart, { data: [{ label: "Mon", a: 2, b: 1 }], aLabel: "In clinic", bLabel: "Video", caption: "Visits" }));
    expect(html).not.toContain("data-today");
    expect(html).not.toContain('font-weight="700"');
  });
});

describe("M9 UI-2 tablet menu", () => {
  const items = [
    { id: "today", label: "Today", short: "Today", purpose: "Your day", icon: "dashboard" as const, empty: "" },
    { id: "appointments", label: "Appointments", short: "Visits", purpose: "Who is coming", icon: "calendar" as const, empty: "" },
  ];
  it("the compact menu keeps every tab's full name (screen readers and tooltip) and its test id", () => {
    const html = renderToStaticMarkup(createElement(WorkspaceNav, { items, current: "today", onTab: () => {}, label: "Doctor", compact: true }));
    expect(html).toContain('data-compact="true"');
    for (const n of items) {
      expect(html).toContain(`data-testid="ws-nav-${n.id}"`);
      expect(html).toContain(`aria-label="${n.label}"`);
      expect(html).toContain(`title="${n.label}"`);
    }
    expect(html).toContain('<span class="sr-only">Appointments</span>');
    expect(html).toContain('aria-current="page"');
  });
  it("the full menu shows the names and keeps the purpose as the tooltip", () => {
    const html = renderToStaticMarkup(createElement(WorkspaceNav, { items, current: "today", onTab: () => {}, label: "Doctor" }));
    expect(html).not.toContain("data-compact");
    expect(html).not.toContain('class="sr-only"');
    expect(html).toContain('title="Who is coming"');
  });
});

describe("phone bottom bar names (CI #211, axe label-content-name-mismatch on iPhone)", () => {
  it("a short word that is not in the full name leads the accessible name; the same word stays the label", () => {
    expect(barName({ label: "Prescriptions", short: "Rx" })).toBe("Rx, Prescriptions");
    expect(barName({ label: "Appointments", short: "Visits" })).toBe("Visits, Appointments");
    expect(barName({ label: "Today", short: "Today" })).toBe("Today");
    expect(barName({ label: "Activity log", short: "Activity" })).toBe("Activity log");
    expect(barName({ label: "अपॉइंटमेंट", short: "मुलाक़ातें" })).toBe("मुलाक़ातें, अपॉइंटमेंट");
    expect(barName({ label: "आपातकालीन पहुँच", short: "आपात" })).toBe("आपात, आपातकालीन पहुँच"); // a part of a word is not the word
    expect(barName({ label: "Doctor checks", short: "Doctors" })).toBe("Doctors, Doctor checks");
  });
});

describe("M9 UI-2 review banner", () => {
  it("keeps its exact words and its status role, slimmer", () => {
    const html = renderToStaticMarkup(createElement(ReviewBanner));
    expect(html).toContain(REVIEW_BANNER_TEXT);
    expect(html).toContain('role="status"');
    expect(html).toContain("bg-brand-600");
    expect(html).toContain("sticky top-0");
  });
});
