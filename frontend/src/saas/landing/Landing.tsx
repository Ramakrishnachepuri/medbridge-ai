// M9 public landing page (owner design direction, 14 Dec 2026; welcome.html). Top navigation, hero
// with a drawn laptop and phone (SVG shapes only: no photos, no pictures of people), four audience
// cards, a short section per audience, Pricing as a clearly marked placeholder (no prices exist yet:
// owner decision), About and a footer. EN / TE / HI. Sign in opens the sign-in page of this build.
import { useEffect, useRef, useState } from "react";
import { ShellIcon, type ShellIconName } from "../shell/icons";
import { type Lang } from "../shell/i18n";
import { rememberLang, storedLang } from "../shell/prefs";
import { Waves } from "../shell/ui";
import { type LandingKey, landingLinks, tl } from "./landingText";

function Logo() {
  return (
    <a href="#top" className="flex items-center gap-2.5" data-testid="landing-brand">
      <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-[0_8px_18px_-10px_rgba(128,0,32,0.9)]">
        <ShellIcon name="heartPulse" size={26} />
      </span>
      <span className="flex flex-col leading-tight">
        <span className="text-[22px] font-bold tracking-[-0.01em] text-brand-600">MedBridge</span>
      </span>
    </a>
  );
}

/** Laptop and phone with a simplified MedBridge dashboard, drawn with shapes. */
function Devices({ label }: { label: string }) {
  return (
    <svg viewBox="0 0 520 360" className="h-auto w-full drop-shadow-[0_30px_40px_rgba(90,0,22,0.35)]" role="img" aria-label={label}>
      <rect x="40" y="20" width="380" height="240" rx="16" fill="#1f1a1c" />
      <rect x="52" y="32" width="356" height="216" rx="8" fill="#ffffff" />
      <rect x="52" y="32" width="70" height="216" rx="8" fill="#800020" />
      {[0, 1, 2, 3, 4].map((i) => <rect key={i} x="62" y={58 + i * 22} width={i ? 46 : 50} height="10" rx="5" fill={i ? "#ffffff" : "#ffffff"} opacity={i ? 0.55 : 1} />)}
      <rect x="134" y="44" width="120" height="12" rx="6" fill="#1f1a1c" opacity="0.85" />
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <rect x={134 + i * 66} y="68" width="58" height="42" rx="8" fill="#f5ebed" />
          <rect x={142 + i * 66} y="78" width="22" height="6" rx="3" fill="#800020" opacity="0.6" />
          <rect x={142 + i * 66} y="90" width="30" height="10" rx="4" fill="#800020" />
        </g>
      ))}
      <rect x="134" y="120" width="160" height="116" rx="10" fill="#faf5f6" stroke="#e6ccd2" />
      <path d="M146 210 L174 190 L202 198 L230 170 L258 178 L282 150" fill="none" stroke="#800020" strokeWidth="3" strokeLinecap="round" />
      <path d="M146 222 L174 214 L202 216 L230 206 L258 210 L282 198" fill="none" stroke="#d98ca0" strokeWidth="3" strokeLinecap="round" />
      <rect x="302" y="120" width="94" height="116" rx="10" fill="#faf5f6" stroke="#e6ccd2" />
      {[0, 1, 2].map((i) => <rect key={i} x="312" y={134 + i * 30} width="74" height="20" rx="6" fill="#ffffff" stroke="#e6ccd2" />)}
      <path d="M10 262 H450 L430 280 H30Z" fill="#cfc6c9" />
      <rect x="390" y="110" width="118" height="236" rx="22" fill="#1f1a1c" />
      <rect x="398" y="120" width="102" height="216" rx="16" fill="#ffffff" />
      <rect x="398" y="120" width="102" height="34" rx="16" fill="#800020" />
      <rect x="414" y="133" width="50" height="8" rx="4" fill="#ffffff" />
      {[0, 1, 2, 3].map((i) => <rect key={i} x={408 + (i % 2) * 46} y={166 + Math.floor(i / 2) * 50} width="40" height="42" rx="10" fill="#f5ebed" />)}
      <path d="M418 185h20M428 175v20" stroke="#800020" strokeWidth="3" strokeLinecap="round" />
      <rect x="408" y="270" width="86" height="34" rx="10" fill="#faf5f6" stroke="#e6ccd2" />
      <rect x="398" y="310" width="102" height="26" fill="#ffffff" />
      {[0, 1, 2, 3].map((i) => <circle key={i} cx={414 + i * 24} cy="322" r="5" fill={i ? "#cfc6c9" : "#800020"} />)}
    </svg>
  );
}

const AUDIENCES: [LandingKey, LandingKey, ShellIconName, string][] = [
  ["patients", "patientsLine", "users", "patients"],
  ["doctors", "doctorsLine", "stethoscope", "doctors"],
  ["clinics", "clinicsLine", "clinic", "clinics"],
  ["family", "familyLine", "globe", "family"],
];

export default function Landing({ review = false }: { review?: boolean }) {
  // M9 parity #3: the same remembered language as the workspaces ("en", "te" or "hi" only)
  const [lang, setLangState] = useState<Lang>(() => storedLang() ?? "en");
  const setLang = (l: Lang) => (rememberLang(l), setLangState(l));
  const links = landingLinks(review);
  // M10 Phase 1 (FUNC-19): choosing a menu link closes the menu, so the section heading is not under it
  const menuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const t = (k: LandingKey) => tl(lang, k);
  const nav: [LandingKey, string][] = [["navHome", "#top"], ["navPatients", "#patients"], ["navDoctors", "#doctors"], ["navClinics", "#clinics"], ["navPricing", "#pricing"], ["navAbout", "#about"]];
  const btnP = "inline-flex min-h-11 items-center justify-center gap-2 rounded-[12px] bg-brand-600 px-5 text-[16px] font-semibold text-white shadow-[0_10px_20px_-12px_rgba(128,0,32,0.9)] hover:bg-brand-700";
  const btnS = "inline-flex min-h-11 items-center justify-center gap-2 rounded-[12px] border-2 border-brand-600 bg-white px-5 text-[16px] font-semibold text-brand-600 hover:bg-brand-100";
  const section = (id: string, title: LandingKey, items: LandingKey[], icon: ShellIconName) => (
    <section id={id} className="scroll-mt-36 lg:scroll-mt-24 rounded-[22px] border border-brand-200 bg-white p-5 shadow-[0_10px_28px_-20px_rgba(128,0,32,0.45)] md:p-6" data-testid={`landing-${id}`}>
      <h2 className="m-0 flex items-center gap-2 text-[22px] font-bold text-brand-600"><ShellIcon name={icon} size={24} />{t(title)}</h2>
      <ul className="m-0 mt-3 grid list-none gap-2 p-0">
        {items.map((k) => (
          <li key={k} className="flex items-start gap-2 text-[16px]"><span className="mt-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-brand-600 text-white"><ShellIcon name="check" size={13} /></span>{t(k)}</li>
        ))}
      </ul>
    </section>
  );
  return (
    <div className="min-h-screen bg-white" id="top" lang={lang === "en" ? undefined : lang} data-testid="landing">
      <header className="sticky top-0 z-30 border-b border-brand-200/70 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1280px] items-center gap-3 px-4 py-3 md:px-6">
          <Logo />
          <nav aria-label="MedBridge" className="ml-auto hidden items-center gap-1 lg:flex" data-testid="landing-nav">
            {nav.map(([k, h]) => (
              <a key={k} href={h} className="rounded-[10px] px-3 py-2 text-[15px] font-semibold text-ink hover:bg-brand-50 hover:text-brand-600">{t(k)}</a>
            ))}
          </nav>
          <span className="ml-auto flex items-center gap-2 lg:ml-2">
            <label className="flex items-center gap-1">
              <span className="sr-only">{t("language")}</span>
              <select className="min-h-11 rounded-[12px] border border-brand-200 bg-white px-2 text-[15px] font-semibold max-sm:px-1" value={lang} onChange={(e) => setLang(e.target.value as Lang)} data-testid="landing-lang">
                <option value="en">English</option>
                <option value="te">తెలుగు</option>
                <option value="hi">हिंदी</option>
              </select>
            </label>
            <a href={links.signIn} className={`${btnS} whitespace-nowrap max-sm:px-3`} data-testid="landing-signin">{t("signIn")}</a>
            {links.getStarted ? <a href={links.getStarted} className={`${btnP} max-sm:hidden`} data-testid="landing-get-started">{t("getStarted")}</a> : null}
          </span>
        </div>
        <details ref={menuRef} className="border-t border-brand-100 px-4 lg:hidden" data-testid="landing-menu">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-[15px] font-semibold text-brand-600"><ShellIcon name="list" size={18} />{t("menu")}</summary>
          <nav aria-label="MedBridge" className="grid pb-2">
            {nav.map(([k, h]) => (
              <a key={k} href={h} onClick={() => menuRef.current?.removeAttribute("open")} className="flex min-h-11 items-center rounded-[10px] px-2 text-[16px] font-semibold text-ink hover:bg-brand-50">{t(k)}</a>
            ))}
          </nav>
        </details>
        {lang !== "en" ? <p className="m-0 px-4 pb-2 text-[13px] text-muted md:px-6" data-testid="landing-ai-note">{t("aiNote")}</p> : null}
      </header>

      <main>
        <section className="relative overflow-hidden bg-gradient-to-br from-brand-50 via-white to-brand-100">
          <Waves className="pointer-events-none absolute inset-0 h-full w-full max-lg:top-auto max-lg:h-1/2 max-md:opacity-40" />
          <div className="relative mx-auto grid max-w-[1280px] items-center gap-8 px-4 pb-24 pt-10 md:px-6 md:pt-16 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] lg:pb-32">
            <div className="grid gap-5">
              {/* M9 UI-2: a little smaller and narrower (mockup), so the heading never reaches the dark wave */}
              <h1 className="m-0 max-w-[620px] text-balance text-[36px] font-bold leading-[1.08] tracking-[-0.02em] text-brand-700 sm:text-[46px] lg:text-[48px] xl:text-[52px]" data-testid="landing-title">{t("heroTitle")}</h1>
              <p className="m-0 max-w-[560px] text-[18px] leading-relaxed text-ink">{t("heroLine")}</p>
              <div className="flex flex-wrap gap-3">
                {links.getStarted ? <a href={links.getStarted} className={`${btnP} min-h-12 px-6 text-[17px]`} data-testid="landing-hero-start">{t("getStarted")}</a> : <a href={links.signIn} className={`${btnP} min-h-12 px-6 text-[17px]`} data-testid="landing-hero-signin">{t("signIn")}</a>}
                <a href="#patients" className={`${btnS} min-h-12 px-6 text-[17px]`}>{t("learnMore")}</a>
              </div>
              {links.getStarted ? null : <p className="m-0 max-w-[560px] text-[15px] text-muted" data-testid="landing-invite-only">{t("inviteOnly")}</p>}
              <p className="m-0 flex w-fit max-w-full items-center gap-2 rounded-full bg-white/90 px-3 py-1.5 text-[15px] text-muted shadow-[0_4px_14px_-10px_rgba(128,0,32,0.6)]" data-testid="landing-hero-note"><ShellIcon name="shield" size={18} className="shrink-0 text-brand-600" />{t("heroNote")}</p>
            </div>
            <div className="mx-auto w-full max-w-[560px]">
              <Devices label={t("deviceLabel")} />
            </div>
          </div>
        </section>

        <div className="relative z-10 mx-auto -mt-16 max-w-[1180px] px-4 md:px-6">
          <ul className="m-0 grid list-none grid-cols-2 gap-3 rounded-[24px] border border-brand-200 bg-white p-3 shadow-[0_24px_48px_-28px_rgba(128,0,32,0.55)] md:grid-cols-4 md:p-4" data-testid="landing-audiences">
            {AUDIENCES.map(([k, line, icon, id]) => (
              <li key={k}>
                <a href={`#${id === "family" ? "patients" : id}`} className="flex h-full flex-col items-center gap-2 rounded-[18px] p-3 text-center hover:bg-brand-50" data-testid={`landing-card-${id}`}>
                  <span className="inline-flex h-14 w-14 items-center justify-center rounded-[18px] bg-brand-100 text-brand-600"><ShellIcon name={icon} size={28} /></span>
                  <span className="text-[17px] font-bold text-brand-600">{t(k)}</span>
                  <span className="text-[14px] leading-snug text-muted">{t(line)}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>

        <div className="mx-auto grid max-w-[1180px] gap-5 px-4 py-12 md:grid-cols-3 md:px-6">
          {section("patients", "forPatientsTitle", ["forPatients1", "forPatients2", "forPatients3"], "users")}
          {section("doctors", "forDoctorsTitle", ["forDoctors1", "forDoctors2", "forDoctors3"], "stethoscope")}
          {section("clinics", "forClinicsTitle", ["forClinics1", "forClinics2", "forClinics3"], "clinic")}
        </div>

        <div className="mx-auto grid max-w-[1180px] gap-5 px-4 pb-14 md:grid-cols-2 md:px-6">
          <section id="pricing" className="scroll-mt-36 lg:scroll-mt-24 rounded-[22px] border border-dashed border-brand-500/60 bg-brand-50 p-5 md:p-6" data-testid="landing-pricing">
            <h2 className="m-0 flex flex-wrap items-center gap-2 text-[22px] font-bold text-brand-600"><ShellIcon name="wallet" size={24} />{t("pricingTitle")}<span className="rounded-full bg-white px-3 py-0.5 text-[13px] font-semibold text-brand-600 ring-1 ring-brand-200">{t("comingSoon")}</span></h2>
            <p className="m-0 mt-2 text-[16px]">{t("pricingLine")}</p>
          </section>
          <section id="about" className="scroll-mt-36 lg:scroll-mt-24 rounded-[22px] bg-gradient-to-br from-brand-600 to-brand-800 p-5 text-white md:p-6" data-testid="landing-about">
            <h2 className="m-0 flex items-center gap-2 text-[22px] font-bold"><ShellIcon name="heartPulse" size={24} />{t("aboutTitle")}</h2>
            <p className="m-0 mt-2 text-[16px] text-white">{t("aboutLine")}</p>
          </section>
        </div>
      </main>
      <footer className="border-t border-brand-200 bg-brand-50">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-3 px-4 py-6 md:px-6">
          <Logo />
          <p className="m-0 max-w-[560px] text-[14px] text-muted">{t("footerNote")}</p>
        </div>
      </footer>
    </div>
  );
}
