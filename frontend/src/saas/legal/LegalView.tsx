// M10 final (UI track): the Terms of Use and the Privacy Notice on screen. LegalArticle is the text itself (used
// inside the patient and family Profile, under the page's own title); LegalPage is the public page on
// welcome.html#terms and #privacy (linked from the landing footer and every sign-in screen). LegalLinks is the
// pair of links under the sign-in screens and in the landing footer. Words: legalText.ts (EN, TE, HI).
import { useEffect, useRef } from "react";
import { DsIcon, Note } from "../ds";
import type { Lang } from "../shell/i18n";
import { LEGAL, type LegalDoc, legalHref, lp, lt } from "./legalText";

/** The text of one document under a heading the caller draws (h1 on the public page, the Profile screen title in the app). */
export function LegalArticle({ doc, lang, onOther, testId = `legal-${doc}` }: { doc: LegalDoc; lang: Lang; onOther?: (d: LegalDoc) => void; testId?: string }) {
  const t = LEGAL[doc];
  const other: LegalDoc = doc === "terms" ? "privacy" : "terms";
  return (
    <article className="grid min-w-0 gap-4 text-[16px] leading-relaxed text-[#1f1f22]" lang={lang === "en" ? undefined : lang} data-testid={testId} data-doc={doc}>
      <p className="m-0 text-[15px] text-[#5f6166]" data-testid="legal-updated">{lp(lang, t.updated)}</p>
      <p className="m-0 text-[17px]">{lp(lang, t.intro)}</p>
      <Note icon="info" testId="legal-preview">{lp(lang, t.preview)}</Note>
      {t.sections.map((s) => (
        <section key={s.id} className="grid gap-1.5" aria-labelledby={`legal-${doc}-${s.id}`} data-testid="legal-section">
          <h2 id={`legal-${doc}-${s.id}`} className="m-0 text-[18px] font-bold leading-snug text-[#1f1f22]">{lp(lang, s.h)}</h2>
          {s.p.map((p, i) => <p key={i} className="m-0">{lp(lang, p)}</p>)}
        </section>
      ))}
      <p className="m-0 mt-2 flex flex-wrap items-center gap-x-2 border-t border-[#e4dfe1] pt-4 text-[15px]">
        <span className="text-[#5f6166]">{lt(lang, "alsoRead")}:</span>
        {onOther ? (
          <button type="button" onClick={() => onOther(other)} className="inline-flex min-h-11 items-center rounded-[8px] font-semibold text-[#800020] underline outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" data-testid={`legal-open-${other}`}>{lt(lang, other)}</button>
        ) : (
          <a href={legalHref(other)} className="inline-flex min-h-11 items-center rounded-[8px] font-semibold text-[#800020] underline outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" data-testid={`legal-open-${other}`}>{lt(lang, other)}</a>
        )}
      </p>
    </article>
  );
}

/** The two links, as a small navigation (sign-in screens, the landing footer). */
export function LegalLinks({ lang, testId = "legal-links", className = "" }: { lang: Lang; testId?: string; className?: string }) {
  const link = "inline-flex min-h-11 items-center rounded-[8px] px-1 text-[15px] font-semibold text-[#800020] underline outline-none focus-visible:ring-2 focus-visible:ring-[#800020]";
  return (
    <nav aria-label={lt(lang, "legalHeading")} className={`flex flex-wrap items-center justify-center gap-x-4 ${className}`} data-testid={testId}>
      <a href={legalHref("terms")} className={link} data-testid={`${testId}-terms`}>{lt(lang, "terms")}</a>
      <a href={legalHref("privacy")} className={link} data-testid={`${testId}-privacy`}>{lt(lang, "privacy")}</a>
    </nav>
  );
}

/** The public page of one document: the burgundy bar with "MedBridge", the language, Back to home, then the text. */
export function LegalPage({ doc, lang, onLang, home = "#top" }: { doc: LegalDoc; lang: Lang; onLang: (l: Lang) => void; home?: string }) {
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    window.scrollTo(0, 0);
    h1.current?.focus({ preventScroll: true });
    document.title = `MedBridge: ${lp("en", LEGAL[doc].title)}`;
  }, [doc]);
  return (
    <div className="min-h-screen bg-white text-[#1f1f22]" lang={lang === "en" ? undefined : lang} data-testid="legal-page" data-doc={doc}>
      <header className="bg-[#800020]">
        <div className="mx-auto flex min-h-[60px] max-w-[1240px] items-center gap-2 px-3.5 py-2 md:px-6">
          <a href={home} className="flex min-h-11 items-center gap-[9px] rounded-[8px] text-white" data-testid="landing-brand">
            <DsIcon name="logo" size={30} stroke={1.9} />
            <span className="text-[20px] font-bold leading-tight">MedBridge</span>
          </a>
          <select className="ml-auto min-h-11 rounded-[12px] border border-white/70 bg-white px-2 text-[15px] font-semibold text-[#800020]" value={lang} onChange={(e) => onLang(e.target.value as Lang)} aria-label={lp(lang, ["Language", "భాష", "भाषा"])} data-testid="legal-lang">
            <option value="en">English</option>
            <option value="te">తెలుగు</option>
            <option value="hi">हिंदी</option>
          </select>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[760px] px-4 pb-12 pt-6 md:px-7 md:pt-10">
        <a href={home} className="-ml-1 mb-3 inline-flex min-h-11 items-center gap-1 rounded-[8px] px-1 text-[15px] font-semibold text-[#800020] outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" data-testid="legal-back">
          <DsIcon name="chevl" size={22} />
          {lt(lang, "backHome")}
        </a>
        <h1 ref={h1} tabIndex={-1} className="m-0 mb-4 text-[28px] font-bold leading-tight text-[#1f1f22] outline-none md:text-[34px]" data-testid="legal-title">{lp(lang, LEGAL[doc].title)}</h1>
        <LegalArticle doc={doc} lang={lang} />
      </main>
    </div>
  );
}
