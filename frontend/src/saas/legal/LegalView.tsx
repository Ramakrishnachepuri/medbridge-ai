// The MedBridge policies on screen. LegalArticle is the text of one policy (used inside the patient and family
// Profile, under the page's own title); LegalPage is the public page on welcome.html#terms and the other policy
// hashes; LegalLinks is the footer navigation with the six policy links (home page, every sign-in screen, the doctor
// and clinic forms). WS2 (owner UAT 2026-12-31, N2.1, N2.2, D4): six policies, each showing "Draft under legal review"
// until counsel signs off; English is the full text, Telugu and Hindi show a summary (marked for native review) above
// the English text. Words: legalText.ts.
import { useEffect, useRef } from "react";
import { DsIcon } from "../ds";
import type { Lang } from "../shell/i18n";
import { BrandWordmark } from "../landing/HomeArt";
import { DRAFT_STATUS, DRAFT_STATUS_LINE, LEGAL, LEGAL_DOCS, type LegalDoc, SUMMARY_NOTE, UPDATED, legalHref, lp, lt } from "./legalText";
import { publicSafetyLine } from "../safety/safetyText";

const LINK = "inline-flex min-h-11 items-center rounded-[8px] font-semibold text-[#800020] underline decoration-[#800020]/40 underline-offset-[3px] outline-none transition-colors hover:decoration-[#800020] focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2 motion-reduce:transition-none";

/** The text of one policy under a heading the caller draws (h1 on the public page, the Profile screen title in the app). */
export function LegalArticle({ doc, lang, onOther, testId = `legal-${doc}` }: { doc: LegalDoc; lang: Lang; onOther?: (d: LegalDoc) => void; testId?: string }) {
  const t = LEGAL[doc];
  const others = LEGAL_DOCS.filter((d) => d !== doc);
  return (
    <article className="grid min-w-0 gap-4 text-[16px] leading-relaxed text-[#1f1f22]" lang={lang === "en" ? undefined : lang} data-testid={testId} data-doc={doc}>
      <p className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 text-[15px] text-[#5f6166]">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e6c9d0] bg-[#fbf3f5] px-3 py-1 text-[14px] font-semibold text-[#800020]" data-testid="legal-status">{lp(lang, DRAFT_STATUS)}</span>
        <span data-testid="legal-updated">{lp(lang, UPDATED)}</span>
      </p>
      <p className="m-0 text-[15px] text-[#45474c]" data-testid="legal-status-line">{lp(lang, DRAFT_STATUS_LINE)}</p>
      <p className="m-0 text-[17px]" data-testid="legal-summary">{lp(lang, t.summary)}</p>
      {lang !== "en" ? <p className="m-0 rounded-[12px] bg-[#f7f4f5] p-3 text-[15px] text-[#45474c]" data-testid="legal-summary-note">{lp(lang, SUMMARY_NOTE)}</p> : null}
      <div className="grid gap-4" lang={lang === "en" ? undefined : "en"} data-testid="legal-full">
        {lang !== "en" ? <h2 className="m-0 mt-2 text-[19px] font-bold leading-snug text-[#1f1f22]">{lt("en", "fullText")}</h2> : null}
        {t.sections.map((s) => (
          <section key={s.id} className="grid gap-1.5" aria-labelledby={`legal-${doc}-${s.id}`} data-testid="legal-section">
            {lang !== "en" ? (
              <h3 id={`legal-${doc}-${s.id}`} className="m-0 text-[18px] font-bold leading-snug text-[#1f1f22]">{s.h}</h3>
            ) : (
              <h2 id={`legal-${doc}-${s.id}`} className="m-0 text-[18px] font-bold leading-snug text-[#1f1f22]">{s.h}</h2>
            )}
            {s.p.map((p, i) => <p key={i} className="m-0">{p}</p>)}
          </section>
        ))}
      </div>
      <div className="mt-2 grid gap-1 border-t border-[#e4dfe1] pt-4 text-[15px]">
        <span className="text-[#5f6166]">{lt(lang, "alsoRead")}:</span>
        <ul className="m-0 flex list-none flex-wrap gap-x-4 p-0">
          {others.map((o) => (
            <li key={o}>
              {onOther ? (
                <button type="button" onClick={() => onOther(o)} className={LINK} data-testid={`legal-open-${o}`}>{lt(lang, o)}</button>
              ) : (
                <a href={legalHref(o)} className={LINK} data-testid={`legal-open-${o}`}>{lt(lang, o)}</a>
              )}
            </li>
          ))}
        </ul>
      </div>
    </article>
  );
}

/** The six policy links, as a small navigation (sign-in screens, the doctor and clinic forms, the home page footer). */
export function LegalLinks({ lang, testId = "legal-links", className = "" }: { lang: Lang; testId?: string; className?: string }) {
  return (
    <nav aria-label={lt(lang, "legalHeading")} className={`flex flex-wrap items-center justify-center gap-x-4 gap-y-0 text-[15px] ${className}`} data-testid={testId}>
      {LEGAL_DOCS.map((d) => (
        <a key={d} href={legalHref(d)} className={`${LINK} px-1`} data-testid={`${testId}-${d}`}>{lt(lang, d)}</a>
      ))}
    </nav>
  );
}

/** The public page of one policy: the white bar with the MedBridge wordmark, the language, Back to home, the text and
 * the footer with the six links and the one safety line. */
export function LegalPage({ doc, lang, onLang, home = "#top" }: { doc: LegalDoc; lang: Lang; onLang: (l: Lang) => void; home?: string }) {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    h1.current?.focus({ preventScroll: true });
    document.title = `MedBridge: ${lp("en", LEGAL[doc].title)}`;
  }, [doc]);
  return (
    <div className="min-h-screen bg-white text-[#1f1f22]" lang={lang === "en" ? undefined : lang} data-testid="legal-page" data-doc={doc}>
      <header className="border-b border-[#ece7e9] bg-white">
        <div className="mx-auto flex min-h-[68px] max-w-[1200px] items-center gap-3 px-4 py-2 md:px-8">
          <a href={home} className="flex min-h-11 items-center rounded-[10px] outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2" data-testid="landing-brand" aria-label="MedBridge home">
            <BrandWordmark />
          </a>
          <label className="ml-auto inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#d9d2d5] bg-white pl-3 pr-1 text-[#45474c] focus-within:ring-2 focus-within:ring-[#800020]">
            <DsIcon name="globe" size={18} />
            <select className="min-h-11 cursor-pointer appearance-none rounded-full bg-transparent pr-3 text-[15px] font-semibold text-[#1f1f22] outline-none" value={lang} onChange={(e) => onLang(e.target.value as Lang)} aria-label={lp(lang, ["Language", "భాష", "भाषा"])} data-testid="legal-lang">
              <option value="en">English</option>
              <option value="te">తెలుగు</option>
              <option value="hi">हिंदी</option>
            </select>
          </label>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[760px] px-4 pb-12 pt-6 md:px-7 md:pt-10">
        <a href={home} className="-ml-1 mb-3 inline-flex min-h-11 items-center gap-1 rounded-[8px] px-1 text-[15px] font-semibold text-[#800020] outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" data-testid="legal-back">
          <DsIcon name="chevl" size={22} />
          {lt(lang, "backHome")}
        </a>
        <h1 ref={h1} tabIndex={-1} className="m-0 mb-4 text-[28px] font-bold leading-tight tracking-[-0.01em] text-[#1f1f22] outline-none md:text-[34px]" data-testid="legal-title">{lp(lang, LEGAL[doc].title)}</h1>
        <LegalArticle doc={doc} lang={lang} />
      </main>
      <footer className="border-t border-[#ece7e9] bg-[#faf8f8]">
        <div className="mx-auto grid max-w-[1200px] gap-3 px-4 py-6 md:px-8">
          <LegalLinks lang={lang} testId="legal-footer" className="justify-start" />
          <p className="m-0 text-[14px] text-[#5f6166]" data-testid="legal-footer-safety">{publicSafetyLine(lang)}</p>
        </div>
      </footer>
    </div>
  );
}
