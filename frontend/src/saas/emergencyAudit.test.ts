// @vitest-environment jsdom
// M10 UAT 2026-12-17 (owner): emergency numbers follow the confirmed country everywhere. The numbers come
// only from data/emergency.json (through patient/emergency.ts); a country is used only when the person
// confirmed it (patient profile "in India" = IN, or a choice on this device); not known = no number, only
// "contact your local emergency services". This file checks every SaaS text source for a hard-coded
// emergency number, the landing footer and the shared safety line in English, Telugu and Hindi.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import table from "../../../data/emergency.json";
import { SafetyLine } from "./ds/components";
import Landing from "./landing/Landing";
import { LANDING_TEXT } from "./landing/landingText";
import { publicSafetyLine } from "./safety/safetyText";
import { emergencyEdu, emergencyNumbers, emergencyText, topicNote, usSourceNote } from "./patient/emergency";
import { COUNTRY_KEY } from "./shell/prefs";

const here = import.meta.dirname;
const front = join(here, "../..");
const LANGS = ["en", "te", "hi"] as const;
/** Every emergency number of the table (112, 108, 14416, 911, 988, 999, 000, 998, 995). */
const ALL = [...new Set(Object.values(table.countries).flatMap((c) => c.numbers))];
const NUM = new RegExp(`(?<![\\d.#-])(${ALL.join("|")})(?![\\d])`);

function files(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) files(p, out);
    else if (/\.(tsx?)$/.test(n) && !/\.test\.tsx?$/.test(n)) out.push(p);
  }
  return out;
}
/** The string literals on a line of code (comments removed). A literal of digits only (an svg y="108") is not text. */
function literals(line: string): string[] {
  if (/^\s*(\/\/|\*|\/\*)/.test(line)) return [];
  const code = line.replace(/\s\/\/ .*$/, "");
  return (code.match(/"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`|'(?:[^'\\]|\\.)*'/g) ?? []).filter((s) => /\p{L}/u.test(s));
}

beforeEach(() => localStorage.clear());

describe("no hard-coded emergency number in any SaaS text", () => {
  it("SaaS screens, texts, landing, sign-in, shared strings and entry pages carry no emergency number of their own", () => {
    const srcs = [...files(here), join(front, "src/components/ui-strings.ts")].filter((f) => !f.endsWith(join("patient", "emergency.ts")));
    const bad: string[] = [];
    for (const f of srcs)
      readFileSync(f, "utf8")
        .split("\n")
        .forEach((line, i) => {
          for (const s of literals(line)) if (NUM.test(s)) bad.push(`${f.slice(front.length + 1)}:${i + 1} ${s.slice(0, 80)}`);
        });
    for (const n of readdirSync(front).filter((x) => x.endsWith(".html"))) if (NUM.test(readFileSync(join(front, n), "utf8").replace(/<[^>]*>/g, " "))) bad.push(n);
    expect(bad).toEqual([]);
  });

  it("no SaaS source uses the v1.1.1 placeholder texts of data/i18n.json that name US and India numbers", () => {
    const bad = files(here).filter((f) => /["'](emergency_body|emergency_topic_note)["']/.test(readFileSync(f, "utf8")));
    expect(bad).toEqual([]);
  });
});

describe("landing page footer (nobody signed in)", () => {
  // drawn in the browser way (createRoot), so the device choice is read as on the real page
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let html = "";
  const draw = async () => {
    const div = document.createElement("div");
    document.body.appendChild(div);
    const root = createRoot(div);
    await act(async () => root.render(createElement(Landing, { review: true })));
    html = div.innerHTML;
    act(() => root.unmount());
    div.remove();
    return html.slice(html.indexOf("<footer"));
  };
  // M14 (owner, 2026-12-23) removed the landing disclaimer banner; WS2 (owner UAT 2026-12-31, N1.4) puts back exactly one
  // concise safety line in the footer, the public one (safety/safetyText.ts): no "not medical advice", and no emergency
  // number, whatever country the device chose (no country is known on a public page). The legal links stay.
  for (const l of LANGS) {
    it(`has exactly the one public safety line, no number and no old disclaimer, keeps the legal links, whatever country the device chose (${l})`, async () => {
      localStorage.setItem("mb.lang", l);
      for (const c of [null, "IN", "GB", "other"]) {
        if (c) localStorage.setItem(COUNTRY_KEY, c);
        else localStorage.removeItem(COUNTRY_KEY);
        const footer = await draw();
        expect(footer).not.toContain("landing-emergency");
        expect(footer).not.toMatch(/not medical advice|educational only|వైద్య సలహా కాదు|सलाह नहीं/i);
        expect(footer).not.toMatch(NUM);
        expect((footer.match(/data-testid="landing-footer-safety"/g) ?? []).length).toBe(1);
        expect(footer).toContain(publicSafetyLine(l));
        expect(footer).toContain('data-testid="landing-legal');
      }
      localStorage.removeItem(COUNTRY_KEY);
      localStorage.removeItem("mb.lang");
    });
  }
  it("the landing text no longer has the footer disclaimer in any language", () => {
    expect(Object.keys(LANDING_TEXT)).not.toContain("footerNote");
  });
});

describe("the rule, in all three languages", () => {
  for (const l of LANGS) {
    it(`India confirmed shows 112 and 108 from the table, never 911 (${l})`, () => {
      expect(emergencyNumbers("IN")).toEqual(table.countries.IN.numbers);
      expect(emergencyText("IN", l)).toContain("112");
      expect(emergencyText("IN", l)).toContain("108");
      expect(emergencyText("IN", l)).not.toContain("911");
      expect(emergencyEdu("IN", l)).toContain(table.countries.IN.topic_numbers[l]);
      expect(topicNote("IN", l)).toContain(table.countries.IN.topic_numbers[l]);
    });
    it(`not known shows no number at all (${l})`, () => {
      expect(emergencyNumbers(null)).toEqual([]);
      for (const s of [emergencyText(null, l), emergencyEdu(null, l), topicNote(null, l), usSourceNote("call 911", null, l) ?? ""]) expect(s).not.toMatch(NUM);
      expect(renderToStaticMarkup(createElement(SafetyLine, { lang: l, country: null }))).not.toMatch(NUM);
    });
    it(`a US source that says 911 gets the note with the confirmed country's number (${l})`, () => {
      expect(usSourceNote("If you have chest pain, call 911.", "IN", l)).toContain(table.countries.IN.topic_numbers[l]);
      expect(usSourceNote("If you have chest pain, call 911.", "US", l)).toBeNull();
      expect(usSourceNote("If you have chest pain, call 911.", null, l)).toBe(table.common.us_source[l]);
    });
  }
});
