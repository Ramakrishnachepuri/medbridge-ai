// WS2 (owner UAT 2026-12-31 items 1 and 2, the 15:32 CST approval and the 15:41 CST home page brief): the front door.
// Two layouts (A default, B) chosen by the build or ?home= for the owner's review; one Sign in and one Get started;
// the one pilot notice until 2027-01-26 12:00 CST (D3); the one safety line; the six policy links; every menu item and
// every link going somewhere that exists; self-hosted, small, licensed images; and the regression tests of each change
// to the frozen frontend/src/app (owner decision D1, 2026-12-31).
// @vitest-environment jsdom
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Landing from "./Landing";
import { homeVariant, PILOT_NOTICE_KEY, PILOT_NOTICE_UNTIL, pilotNoticeVisible, readDismissed, writeDismissed } from "./homeOptions";
import { LANDING_TEXT } from "./landingText";
import { LEGAL_DOCS, LEGAL_HASH } from "../legal/legalText";
import { SAFETY_TEXT, PUBLIC_EMERGENCY, publicSafetyLine } from "../safety/safetyText";
import { EDUCATIONAL } from "../patient/emergency";
import { STRINGS, tr } from "../../app/i18n/strings";
import { copyProblems } from "../shell/copy";

const FE = resolve(import.meta.dirname, "../../..");
const read = (p: string) => readFileSync(resolve(FE, p), "utf8");
const DASH = /[\u2013\u2014]/;

describe("home page options (D2) and the pilot notice (D3)", () => {
  it("A by default; the build's VITE_HOME_VARIANT; ?home= for the owner's review; anything else is A", () => {
    expect(homeVariant("", undefined)).toBe("A");
    expect(homeVariant("", "B")).toBe("B");
    expect(homeVariant("", "b")).toBe("B");
    expect(homeVariant("?home=b", undefined)).toBe("B");
    expect(homeVariant("?home=A", "B")).toBe("A");
    expect(homeVariant("?home=zzz", undefined)).toBe("A");
    expect(homeVariant("?home=<script>", "x")).toBe("A");
  });
  it("the pilot notice ends at 2027-01-26 12:00 CST (18:00 UTC) and can be dismissed", () => {
    expect(new Date(PILOT_NOTICE_UNTIL).toISOString()).toBe("2027-01-26T18:00:00.000Z");
    expect(pilotNoticeVisible(Date.parse("2026-12-31T21:40:00Z"), false)).toBe(true);
    expect(pilotNoticeVisible(Date.parse("2027-01-26T17:59:59Z"), false)).toBe(true);
    expect(pilotNoticeVisible(Date.parse("2027-01-26T18:00:00Z"), false)).toBe(false);
    expect(pilotNoticeVisible(Date.parse("2026-12-31T21:40:00Z"), true)).toBe(false);
    // the flag is kept by shell/prefs.ts (the pinned localStorage file, noTokenStorage.test.ts) and holds only "1"
    localStorage.removeItem(PILOT_NOTICE_KEY);
    expect(readDismissed()).toBe(false);
    writeDismissed();
    expect(localStorage.getItem(PILOT_NOTICE_KEY)).toBe("1");
    expect(readDismissed()).toBe(true);
    localStorage.setItem(PILOT_NOTICE_KEY, "anything else");
    expect(readDismissed()).toBe(false);
    expect(localStorage.getItem(PILOT_NOTICE_KEY)).toBeNull(); // never kept
  });
  it("every home page word in EN, TE and HI, clean copy, no dashes", () => {
    for (const [k, t] of Object.entries(LANDING_TEXT)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) {
        expect(copyProblems(s), `${k}: ${s}`).toEqual([]);
        expect(s, k).not.toMatch(DASH);
      }
      if (k !== "aiNote") {
        expect(t[1], k).toMatch(/[\u0C00-\u0C7F]/);
        expect(t[2], k).toMatch(/[\u0900-\u097F]/);
      }
    }
  });
});

describe("the one safety line (N1.4, 15.1)", () => {
  it("the owner's words, one source, three languages, no old 'Educational only' wording", () => {
    expect(publicSafetyLine("en")).toBe("MedBridge explains health information and does not replace a doctor. In an emergency call your local emergency number.");
    for (const t of [SAFETY_TEXT, PUBLIC_EMERGENCY]) for (const s of t) expect(s).not.toMatch(DASH);
    expect(EDUCATIONAL).toEqual({ en: SAFETY_TEXT[0], te: SAFETY_TEXT[1], hi: SAFETY_TEXT[2] });
    expect(JSON.stringify(EDUCATIONAL)).not.toMatch(/Educational only|not medical advice/i);
  });
  it("D1 regression: frontend/src/app disclaimer_short is the same one line in EN, TE and HI (was 'For learning only. Not medical advice. Always talk to your doctor.')", () => {
    expect(tr("disclaimer_short", "en")).toBe(SAFETY_TEXT[0]);
    expect(tr("disclaimer_short", "te")).toBe(SAFETY_TEXT[1]);
    expect(tr("disclaimer_short", "hi")).toBe(SAFETY_TEXT[2]);
    expect(JSON.stringify(STRINGS.disclaimer_short)).not.toMatch(/learning only|Not medical advice|सिर्फ़ समझने|అవగాహన కోసం మాత్రమే/i);
  });
  it("D1 scope: the only frontend/src/app change of WS2 is disclaimer_short in app/i18n/strings.ts", () => {
    const s = read("src/app/i18n/strings.ts");
    expect(s).toContain("WS2 (owner decision D1, 2026-12-31)");
    expect((s.match(/WS2 \(owner decision D1/g) ?? []).length).toBe(1);
  });
  it("the results screen keeps one note at its foot; the explanation no longer repeats the safety block", () => {
    const r = read("src/saas/patient/reports/SavedReports.tsx");
    expect((r.match(/<ReportSafety /g) ?? []).length).toBe(0);
    expect(read("src/saas/patient/reports/ReportsPanel.tsx")).toContain("<ReportSafety lang={lang} country={country} />");
    expect(r).not.toContain('tr("disclaimer_short"');
  });
});

describe("the home page as drawn (A and B)", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let div: HTMLDivElement;
  let root: Root;
  const q = (id: string) => div.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const all = (sel: string) => [...div.querySelectorAll<HTMLElement>(sel)];
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ open_pilot: true, open_pilot_until: "2027-01-26T18:00:00Z", registration: "public" }), { status: 200, headers: { "content-type": "application/json" } })));
    window.scrollTo = (() => undefined) as typeof window.scrollTo;
    localStorage.clear();
    div = document.createElement("div");
    document.body.appendChild(div);
  });
  afterEach(() => {
    act(() => root.unmount());
    div.remove();
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", "/");
  });
  const draw = async (search = "") => {
    window.history.replaceState(null, "", `/${search}`);
    root = createRoot(div);
    await act(async () => root.render(createElement(Landing, { root: true })));
  };

  for (const v of ["A", "B"] as const) {
    it(`option ${v}: one Sign in, one Get started, no other sign-in button; a real screen and a licensed photo; six footer links; one safety line`, async () => {
      await draw(v === "B" ? "?home=b" : "");
      expect(q("landing")!.dataset.variant).toBe(v);
      const signIns = all("a").filter((a) => /sign in/i.test(a.textContent ?? ""));
      expect(signIns.map((a) => a.dataset.testid)).toEqual(["landing-signin"]);
      expect(signIns[0].getAttribute("href")).toBe("/signin.html");
      expect(all('[data-testid="landing-hero-start"]')).toHaveLength(1);
      expect(all("a").filter((a) => /get started/i.test(a.textContent ?? ""))).toHaveLength(1);
      expect(q("landing-hero-start")!.getAttribute("href")).toBe("/signin.html?start");
      expect(all("a, button").filter((b) => /google|email code|code/i.test(b.textContent ?? ""))).toEqual([]); // Google and email code buttons live on the sign-in page only
      expect(all('[data-testid="landing-step"]')).toHaveLength(3);
      expect(q("landing-shot-patient")).not.toBeNull();
      expect(q("landing-photo-consult")).not.toBeNull();
      expect(q("landing-photo-family")).not.toBeNull();
      for (const d of LEGAL_DOCS) expect(q(`landing-legal-${d}`)!.getAttribute("href")).toBe(`/welcome.html${LEGAL_HASH[d]}`);
      expect(all('[data-testid="landing-footer-safety"]')).toHaveLength(1);
      expect(div.textContent).not.toMatch(/Educational only|not medical advice|Powered by|RSPRS|MedBridge AI|HIPAA|DPDP|ABDM|complian/i);
      expect(div.textContent).not.toMatch(DASH);
      // no letter avatars on the home page any more
      expect(div.querySelector('[data-testid="landing-story-avatar"]')).toBeNull();
      // every in-page link has its target
      for (const a of all('a[href^="#"]')) {
        const h = a.getAttribute("href")!;
        if (h === "#top" || h === "#work-with-us" || h === "#partner-with-us") continue;
        expect(div.querySelector(h), h).not.toBeNull();
      }
      // pictures: self-hosted, AVIF and WebP, lazy below the first screen, with width and height (no layout shift)
      const imgs = all("img") as HTMLImageElement[];
      expect(imgs.length).toBeGreaterThan(3);
      for (const im of imgs) {
        expect(im.getAttribute("src")).toMatch(/^\/home\/[a-z-]+-\d+\.webp$/);
        expect(im.getAttribute("width")).toMatch(/^\d+$/);
        expect(im.getAttribute("alt")!.length).toBeGreaterThan(10);
      }
      expect(imgs.filter((im) => im.getAttribute("loading") === "eager")).toHaveLength(1);
    });
  }

  it("the pilot notice shows once, dismisses, and stays dismissed in this browser", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2026-12-31T21:40:00Z") });
    await draw();
    expect(q("landing-pilot-notice")!.textContent).toContain("26 January 2027");
    await act(async () => q("landing-pilot-dismiss")!.click());
    expect(q("landing-pilot-notice")).toBeNull();
    expect(localStorage.getItem(PILOT_NOTICE_KEY)).toBe("1");
    act(() => root.unmount());
    root = createRoot(div);
    await act(async () => root.render(createElement(Landing, { root: true })));
    expect(q("landing-pilot-notice")).toBeNull();
    vi.useRealTimers();
  });
  it("after 2027-01-26 12:00 CST the pilot notice is gone without any change", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.parse("2027-01-26T18:00:01Z") });
    await draw();
    expect(q("landing-pilot-notice")).toBeNull();
    vi.useRealTimers();
  });
  it("Telugu and Hindi: the whole page in the chosen script, no AI-written notice in ordinary navigation (M10 O10)", async () => {
    for (const [l, re] of [["te", /[\u0C00-\u0C7F]/], ["hi", /[\u0900-\u097F]/]] as const) {
      localStorage.setItem("mb.lang", l);
      await draw();
      expect(q("landing-title")!.textContent).toMatch(re);
      expect(q("landing-footer-safety")!.textContent).toBe(publicSafetyLine(l));
      expect(q("landing-ai-note")).toBeNull();
      act(() => root.unmount());
      root = createRoot(div);
    }
    await act(async () => root.render(createElement(Landing, { root: true })));
  });
});

describe("home page images: self-hosted, licensed, small", () => {
  const files = ["consult-480", "consult-800", "consult-1200", "family-480", "family-800", "app-patient-640", "app-patient-1280", "app-doctor-640", "app-doctor-1280", "app-patient-phone-390", "app-patient-phone-780"];
  it("each picture in AVIF and WebP under public/home, none over 40 kB, all of them under 500 kB", () => {
    let total = 0;
    for (const f of files)
      for (const ext of ["avif", "webp"]) {
        const p = resolve(FE, `public/home/${f}.${ext}`);
        expect(existsSync(p), p).toBe(true);
        const size = statSync(p).size;
        expect(size, p).toBeLessThan(40_000);
        total += size;
      }
    expect(total).toBeLessThan(500_000);
  });
  it("no image comes from another site (the CSP allows images from this site only)", () => {
    const l = read("src/saas/landing/Landing.tsx");
    expect(l).not.toMatch(/https?:\/\/(images\.)?(unsplash|pexels)/i);
    expect(read("src/build/csp.ts")).toContain('["img-src", ["\'self\'", "data:", "blob:"]]');
  });
});
