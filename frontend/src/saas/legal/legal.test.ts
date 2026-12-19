// M10 final (UI track): the Terms of Use and the Privacy Notice: three languages, plain words, no compliance
// claim, no review notice on screen, linked from the landing footer, every sign-in screen and Profile, and the
// review copies in docs/legal/ exactly as generated from the same text.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copyProblems, RETIRED_TAGLINE } from "../shell/copy";
import { LEGAL_DRAFT_FILE, legalMarkdown } from "./legalMarkdown";
import { LEGAL, LEGAL_DOCS, LEGAL_UI, legalFromHash, legalHref } from "./legalText";
import { LegalArticle, LegalLinks, LegalPage } from "./LegalView";

const here = import.meta.dirname;
const src = (p: string) => readFileSync(resolve(here, "..", p), "utf8");
const all = (doc: "terms" | "privacy") => {
  const t = LEGAL[doc];
  return [t.title, t.updated, t.intro, t.preview, ...t.sections.flatMap((s) => [s.h, ...s.p])];
};
const SCRIPT = { te: /[\u0C00-\u0C7F]/, hi: /[\u0900-\u097F]/ };

describe("M10 final: Terms of Use and Privacy Notice", () => {
  for (const doc of LEGAL_DOCS) {
    it(`${doc}: every line in English, Telugu and Hindi, translated, plain words, copy rules clean`, () => {
      for (const t of all(doc)) {
        expect(t).toHaveLength(3);
        const [en, te, hi] = t;
        for (const s of t) {
          expect(s.trim().length).toBeGreaterThan(0);
          expect(copyProblems(s), s).toEqual([]);
          expect(s).not.toMatch(/[\u2013\u2014]/); // no en or em dash
        }
        expect(te).toMatch(SCRIPT.te);
        expect(hi).toMatch(SCRIPT.hi);
        expect(te).not.toBe(en);
        expect(hi).not.toBe(en);
      }
    });
    it(`${doc}: no compliance or certification claim, no retired brand, no review notice on screen`, () => {
      const text = all(doc).flat().join(" ");
      expect(text).not.toMatch(/HIPAA|DPDP|ABDM|GDPR|complian|certif|guarantee|counsel|lawyer|legal review|\bdraft for\b|AI-written|AI సహాయంతో రాసింది|AI की मदद से लिखा/i);
      expect(text).not.toMatch(/MedBridge AI|RSPRS/);
      expect(text).not.toMatch(RETIRED_TAGLINE);
      // the date is absolute (a day, a month in words, a year), never "today" or "recently"
      expect(LEGAL[doc].updated[0]).toMatch(/^Last updated: \d{1,2} [A-Z][a-z]+ \d{4}$/);
    });
    it(`${doc}: the review copy in docs/legal is up to date and carries the review notice`, () => {
      const file = readFileSync(resolve(here, "../../../..", LEGAL_DRAFT_FILE[doc]), "utf8");
      expect(file).toBe(legalMarkdown(doc));
      expect(file).toMatch(/DRAFT for owner and legal counsel review/);
      expect(file).toMatch(/not legal advice/);
      for (const t of all(doc)) for (const s of t) expect(file).toContain(s);
    });
  }

  it("the small words have all three languages", () => {
    for (const [k, t] of Object.entries(LEGAL_UI)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) expect(copyProblems(s), `${k}: ${s}`).toEqual([]);
      expect(t[1]).toMatch(SCRIPT.te);
      expect(t[2]).toMatch(SCRIPT.hi);
    }
  });

  it("addresses: welcome.html#terms and #privacy; any other hash is the landing page", () => {
    expect(legalHref("terms", "/")).toBe("/welcome.html#terms");
    expect(legalHref("privacy", "./")).toBe("./welcome.html#privacy");
    expect(legalFromHash("#terms")).toBe("terms");
    expect(legalFromHash("#privacy")).toBe("privacy");
    expect(legalFromHash("#patients")).toBeNull();
    expect(legalFromHash("")).toBeNull();
  });

  it("the article draws one heading per part, the preview line and the other text's link; links are 44 px tall", () => {
    for (const lang of ["en", "te", "hi"] as const) {
      const html = renderToStaticMarkup(createElement(LegalArticle, { doc: "privacy", lang }));
      expect((html.match(/<h2 /g) ?? []).length).toBe(LEGAL.privacy.sections.length);
      expect(html).toContain('data-testid="legal-preview"');
      expect(html).toContain('data-testid="legal-open-terms"');
      expect(html).not.toMatch(/text-\[1[0-3](\.\d+)?px\]/);
    }
    const links = renderToStaticMarkup(createElement(LegalLinks, { lang: "hi" }));
    expect(links).toContain('href="/welcome.html#terms"');
    expect(links).toContain('href="/welcome.html#privacy"');
    expect(links).toContain("उपयोग की शर्तें");
    expect((links.match(/min-h-11/g) ?? []).length).toBe(2);
    const page = renderToStaticMarkup(createElement(LegalPage, { doc: "terms", lang: "te", onLang: () => undefined }));
    expect((page.match(/<h1 /g) ?? []).length).toBe(1);
    expect(page).toContain("వినియోగ నిబంధనలు");
    expect(page).toContain('data-testid="legal-back"');
  });

  it("linked from the landing footer, every sign-in screen, and the patient and family Profile", () => {
    expect(src("landing/Landing.tsx")).toContain('<LegalLinks lang={lang} testId="landing-legal"');
    expect(src("landing/Landing.tsx")).toContain("if (doc) return <LegalPage");
    expect(src("auth/AuthScreens.tsx")).toContain('<LegalLinks lang={lang} testId="signin-legal"'); // CommonSignIn and every new sign-in screen (AuthLayout)
    expect(src("ReviewSignIn.tsx")).toContain('<LegalLinks lang={lang} testId="signin-legal" />');
    expect(src("WorkspaceApp.tsx")).toContain('<LegalLinks lang="en" testId="signin-legal" />');
    expect(src("patient/v2/Profile.tsx")).toContain('testId="pa-profile-terms"');
    expect(src("patient/v2/Profile.tsx")).toContain('testId="pa-profile-privacy-notice"');
    expect(src("family/FamilyWorkspace.tsx")).toContain('testId="fam-profile-terms"');
    expect(src("family/FamilyWorkspace.tsx")).toContain('testId="fam-profile-privacy-notice"');
  });
});
