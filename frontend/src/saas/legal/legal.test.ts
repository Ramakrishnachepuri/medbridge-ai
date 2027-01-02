// WS2 (owner UAT 2026-12-31, N2.1, N2.2; owner decision D4): the six policies. English full text, Telugu and Hindi
// summaries; "Draft under legal review" on every page until counsel signs off; placeholders for what only the owner
// or counsel can give; no compliance claim; linked from the home page footer, every sign-in screen, the doctor and
// clinic forms and Profile; and the review copies in docs/legal/ exactly as generated from the same text.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { copyProblems, RETIRED_TAGLINE } from "../shell/copy";
import { LEGAL_DRAFT_FILE, legalMarkdown } from "./legalMarkdown";
import { DRAFT_STATUS, LEGAL, LEGAL_DOCS, LEGAL_HASH, LEGAL_UI, type LegalDoc, SUMMARY_NOTE, UPDATED, legalFromHash, legalHref } from "./legalText";
import { LegalArticle, LegalLinks, LegalPage } from "./LegalView";

const here = import.meta.dirname;
const src = (p: string) => readFileSync(resolve(here, "..", p), "utf8");
const english = (doc: LegalDoc) => LEGAL[doc].sections.flatMap((s) => [s.h, ...s.p]);
const SCRIPT = { te: /[\u0C00-\u0C7F]/, hi: /[\u0900-\u097F]/ };
const DASH = /[\u2013\u2014]/;

describe("WS2: the six policies", () => {
  it("six policies in the footer order the owner asked for", () => {
    expect(LEGAL_DOCS).toEqual(["terms", "privacy", "refund", "contact", "grievance", "deletion"]);
    expect(LEGAL_DOCS.map((d) => LEGAL[d].title[0])).toEqual(["Terms and Conditions", "Privacy Policy", "Cancellation and Refund Policy", "Contact Us", "Grievance Redressal", "Account and Data Deletion Policy"]);
  });

  for (const doc of LEGAL_DOCS) {
    it(`${doc}: title and summary in English, Telugu and Hindi; English text plain and clean; no dashes`, () => {
      const t = LEGAL[doc];
      for (const tri of [t.title, t.summary]) {
        expect(tri).toHaveLength(3);
        expect(tri[1]).toMatch(SCRIPT.te);
        expect(tri[2]).toMatch(SCRIPT.hi);
        for (const s of tri) {
          expect(s.trim().length).toBeGreaterThan(0);
          expect(copyProblems(s), s).toEqual([]);
          expect(s).not.toMatch(DASH);
        }
      }
      expect(t.sections.length).toBeGreaterThan(2);
      for (const s of english(doc)) {
        expect(s.trim().length).toBeGreaterThan(0);
        expect(copyProblems(s), s).toEqual([]);
        expect(s).not.toMatch(DASH);
      }
    });
    it(`${doc}: no compliance or certification claim, no retired brand, no hard-coded emergency number`, () => {
      const text = [...LEGAL[doc].title, ...LEGAL[doc].summary, ...english(doc)].join(" ");
      expect(text).not.toMatch(/HIPAA|DPDP|ABDM|GDPR|\bcomplian|\bcertified|\bguarantee/i);
      expect(text).not.toMatch(/MedBridge AI|RSPRS/);
      expect(text).not.toMatch(RETIRED_TAGLINE);
      expect(text).not.toMatch(/\b(112|108|911|999)\b/);
    });
    it(`${doc}: the review copy in docs/legal is up to date and carries the review notice`, () => {
      const file = readFileSync(resolve(here, "../../../..", LEGAL_DRAFT_FILE[doc]), "utf8");
      expect(file).toBe(legalMarkdown(doc));
      expect(file).toMatch(/DRAFT for owner and legal counsel review/);
      expect(file).toMatch(/not legal advice/);
      for (const s of english(doc)) expect(file).toContain(s);
      for (const s of LEGAL[doc].summary) expect(file).toContain(s);
    });
  }

  it("the policies name the areas the owner asked for, and leave the unknowns to the owner and counsel", () => {
    const all = (d: LegalDoc) => english(d).join(" ");
    // AI: explanations, not diagnosis; the 2020 telemedicine guidelines; no AI prescribing
    expect(all("terms")).toMatch(/explanations, not a diagnosis/);
    expect(all("terms")).toMatch(/Telemedicine Practice Guidelines/);
    expect(all("terms")).toMatch(/do not prescribe medicines/);
    expect(all("terms")).toMatch(/Payments are not active/);
    expect(all("refund")).toMatch(/Payments are not active/);
    // data protection: the 2023 Act and its Rules, export, deletion, retention, the Board
    expect(all("privacy")).toMatch(/Digital Personal Data Protection Act, 2023/);
    expect(all("privacy")).toMatch(/download all your records/);
    expect(all("privacy")).toMatch(/How long we keep it/);
    expect(all("deletion")).toMatch(/Download your data first/);
    expect(all("grievance")).toMatch(/Information Technology \(Intermediary Guidelines and Digital Media Ethics Code\) Rules, 2021/);
    expect(all("grievance")).toMatch(/\[OWNER TO FILL: name of the Grievance Officer\]/);
    expect(all("contact")).toMatch(/\[OWNER TO FILL: support email address\]/);
    for (const d of LEGAL_DOCS) expect(all(d), d).toMatch(/\[(OWNER TO FILL|COUNSEL TO CONFIRM|OWNER TO FILL AND COUNSEL TO CONFIRM)/);
  });

  it("the small words have all three languages", () => {
    for (const [k, t] of Object.entries(LEGAL_UI)) {
      expect(t, k).toHaveLength(3);
      for (const s of t) expect(copyProblems(s), `${k}: ${s}`).toEqual([]);
      expect(t[1]).toMatch(SCRIPT.te);
      expect(t[2]).toMatch(SCRIPT.hi);
    }
    for (const t of [DRAFT_STATUS, UPDATED]) for (const s of t) expect(s).not.toMatch(DASH);
    expect(UPDATED[0]).toMatch(/^Last updated: \d{1,2} [A-Z][a-z]+ \d{4}$/);
    expect(SUMMARY_NOTE[1]).toMatch(SCRIPT.te);
    expect(SUMMARY_NOTE[2]).toMatch(SCRIPT.hi);
  });

  it("addresses: one hash per policy on welcome.html; any other hash is the home page", () => {
    expect(legalHref("terms", "/")).toBe("/welcome.html#terms");
    expect(legalHref("privacy", "./")).toBe("./welcome.html#privacy");
    for (const d of LEGAL_DOCS) expect(legalFromHash(LEGAL_HASH[d])).toBe(d);
    expect(new Set(Object.values(LEGAL_HASH)).size).toBe(6);
    expect(legalFromHash("#patients")).toBeNull();
    expect(legalFromHash("#how")).toBeNull();
    expect(legalFromHash("")).toBeNull();
  });

  it("each page shows 'Draft under legal review'; TE and HI show the summary note and the English text marked as English", () => {
    for (const doc of LEGAL_DOCS) {
      const en = renderToStaticMarkup(createElement(LegalArticle, { doc, lang: "en" }));
      expect(en).toContain("Draft under legal review");
      expect((en.match(/<h2 /g) ?? []).length).toBe(LEGAL[doc].sections.length);
      expect(en).not.toContain('data-testid="legal-summary-note"');
      expect(en).not.toContain("legal-open-"); // the public page has the six links in its footer
      const inProfile = renderToStaticMarkup(createElement(LegalArticle, { doc, lang: "en", onOther: () => undefined }));
      for (const o of LEGAL_DOCS.filter((x) => x !== doc)) expect(inProfile).toContain(`data-testid="legal-open-${o}"`);
      expect(en).not.toMatch(/text-\[1[0-3](\.\d+)?px\]/);
      for (const lang of ["te", "hi"] as const) {
        const h = renderToStaticMarkup(createElement(LegalArticle, { doc, lang }));
        expect(h).toContain(DRAFT_STATUS[lang === "te" ? 1 : 2]);
        expect(h).toContain('data-testid="legal-summary-note"');
        expect(h).toContain('lang="en" data-testid="legal-full"');
        expect(h).toContain(LEGAL[doc].summary[lang === "te" ? 1 : 2]);
      }
    }
  });

  it("the footer links: six, 44 px tall; the public page has one h1, Back to home, the footer and the one safety line", () => {
    const links = renderToStaticMarkup(createElement(LegalLinks, { lang: "hi" }));
    for (const d of LEGAL_DOCS) expect(links).toContain(`href="/welcome.html${LEGAL_HASH[d]}"`);
    expect(links).toContain("नियम और शर्तें");
    expect((links.match(/min-h-11/g) ?? []).length).toBe(6);
    const page = renderToStaticMarkup(createElement(LegalPage, { doc: "grievance", lang: "te", onLang: () => undefined }));
    expect((page.match(/<h1 /g) ?? []).length).toBe(1);
    expect(page).toContain("ఫిర్యాదుల పరిష్కారం");
    expect(page).toContain('data-testid="legal-back"');
    expect(page).toContain('data-testid="legal-footer"');
    expect((page.match(/data-testid="legal-footer-safety"/g) ?? []).length).toBe(1);
  });

  it("linked from the home page footer, every sign-in screen, the doctor and clinic forms, and the patient and family Profile", () => {
    expect(src("landing/Landing.tsx")).toContain('<LegalLinks lang={lang} testId="landing-legal"');
    expect(src("landing/Landing.tsx")).toContain("if (doc) return <LegalPage");
    expect(src("auth/AuthScreens.tsx")).toContain('<LegalLinks lang={lang} testId="signin-legal"'); // CommonSignIn and every new sign-in screen (AuthLayout)
    expect(src("ReviewSignIn.tsx")).toContain('<LegalLinks lang={lang} testId="signin-legal" />');
    expect(src("WorkspaceApp.tsx")).toContain('<LegalLinks lang="en" testId="signin-legal" />');
    expect(src("landing/ApplyForm.tsx")).toContain('<LegalLinks lang={lang} testId="apply-legal"');
    expect(src("patient/v2/Profile.tsx")).toContain('testId="pa-profile-terms"');
    expect(src("patient/v2/Profile.tsx")).toContain('testId="pa-profile-privacy-notice"');
    expect(src("family/FamilyWorkspace.tsx")).toContain('testId="fam-profile-terms"');
    expect(src("family/FamilyWorkspace.tsx")).toContain('testId="fam-profile-privacy-notice"');
  });
});
