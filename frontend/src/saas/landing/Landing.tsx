// M9 public landing page (welcome.html), redrawn in M10 Phase 2a in the style of the approved redesign
// (owner decision O7): the burgundy top bar with "MedBridge" alone, white page, rows, cards and tiles of the
// design system, a drawn phone showing the patient Home (shapes only: no photos, no pictures of people),
// a short section per audience, Pricing as a clearly marked placeholder (no prices exist yet), About and a
// footer with the safety line. EN / TE / HI. Sign in opens the sign-in page of this build; the review build
// is by invitation, so it never offers Get started (FUNC-22).
import { useEffect, useRef, useState } from "react";
import { ShellIcon } from "../shell/icons";
import { type Lang } from "../shell/i18n";
import { confirmedCountry, rememberLang, storedLang, useCountryChoice } from "../shell/prefs";
import { emergencyEdu } from "../patient/emergency";
import { DsIcon } from "../ds/components";
import { type DsIconName } from "../ds/iconPaths";
import { BTN } from "../ds/tokens";
import { type LandingKey, landingLinks, tl, WORKSPACE_LINKS } from "./landingText";
import { type LegalDoc, legalFromHash } from "../legal/legalText";
import { LegalLinks, LegalPage } from "../legal/LegalView";

function Logo({ light = false }: { light?: boolean }) {
  return (
    <a href="#top" className={`flex min-h-11 items-center gap-[9px] rounded-[8px] ${light ? "text-white" : "text-[#800020]"}`} data-testid="landing-brand">
      <DsIcon name="logo" size={30} stroke={1.9} />
      <span className="text-[20px] font-bold leading-tight">MedBridge</span>
    </a>
  );
}

/** A phone showing the redesigned patient Home (top bar, six tiles, bottom bar), drawn with shapes. */
function PhonePreview({ label }: { label: string }) {
  const tiles = [0, 1, 2, 3, 4, 5];
  return (
    <svg viewBox="0 0 300 560" className="mx-auto h-auto w-full max-w-[300px]" role="img" aria-label={label} data-testid="landing-phone">
      <rect x="6" y="6" width="288" height="548" rx="40" fill="#1f1f22" />
      <rect x="18" y="18" width="264" height="524" rx="30" fill="#ffffff" />
      <path d="M18 48a30 30 0 0 1 30-30h204a30 30 0 0 1 30 30v40H18z" fill="#800020" />
      <path d="M44 62c0 0-8-4.8-8-11a4.4 4.4 0 0 1 8-2.6A4.4 4.4 0 0 1 52 51c0 6.2-8 11-8 11z" fill="none" stroke="#ffffff" strokeWidth="2" />
      <rect x="60" y="48" width="70" height="10" rx="5" fill="#ffffff" />
      <circle cx="256" cy="54" r="11" fill="#ffffff" />
      <rect x="36" y="108" width="120" height="14" rx="7" fill="#1f1f22" />
      <rect x="36" y="130" width="160" height="9" rx="4.5" fill="#5f6166" opacity="0.6" />
      {tiles.map((i) => {
        const x = 36 + (i % 3) * 78;
        const y = 156 + Math.floor(i / 3) * 92;
        return (
          <g key={i}>
            <rect x={x} y={y} width="70" height="82" rx="12" fill="#ffffff" stroke="#e4dfe1" strokeWidth="1.5" />
            <rect x={x + 19} y={y + 14} width="32" height="32" rx="9" fill="#f8edf0" />
            <circle cx={x + 35} cy={y + 30} r="7" fill="none" stroke="#800020" strokeWidth="2" />
            <rect x={x + 12} y={y + 58} width="46" height="8" rx="4" fill="#1f1f22" opacity="0.75" />
          </g>
        );
      })}
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <rect x="36" y={354 + i * 50} width="228" height="42" rx="10" fill="#ffffff" stroke="#e4dfe1" strokeWidth="1.5" />
          <circle cx="56" cy={375 + i * 50} r="10" fill={i ? "#f8edf0" : "#800020"} />
          <rect x="74" y={366 + i * 50} width="110" height="8" rx="4" fill="#1f1f22" opacity="0.75" />
          <rect x="74" y={379 + i * 50} width="80" height="6" rx="3" fill="#5f6166" opacity="0.5" />
        </g>
      ))}
      <rect x="18" y="500" width="264" height="1.5" fill="#e4dfe1" />
      {[0, 1, 2, 3, 4].map((i) => <rect key={i} x={38 + i * 50} y="512" width="24" height="16" rx="5" fill={i ? "#cfc8ca" : "#800020"} />)}
    </svg>
  );
}

const AUDIENCES: [LandingKey, LandingKey, DsIconName, string][] = [
  ["patients", "patientsLine", "heart", "patients"],
  ["doctors", "doctorsLine", "steth", "doctors"],
  ["clinics", "clinicsLine", "mapclinic", "clinics"],
  ["family", "familyLine", "users", "family"],
];

export default function Landing({ review = false, root = false }: { review?: boolean; root?: boolean }) {
  // M9 parity #3: the same remembered language as the workspaces ("en", "te" or "hi" only)
  const [lang, setLangState] = useState<Lang>(() => storedLang() ?? "en");
  const setLang = (l: Lang) => (rememberLang(l), setLangState(l));
  const links = landingLinks(review, root);
  const invite = root && !review;
  // M10 Phase 1 (FUNC-19): choosing a menu link closes the menu, so the section heading is not under it
  const menuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const t = (k: LandingKey) => tl(lang, k);
  // M10 final: welcome.html#terms and #privacy open the Terms of Use and the Privacy Notice (legal/), any other
  // hash is a section of this page; Back to home (#top) returns here
  const [doc, setDoc] = useState<LegalDoc | null>(() => legalFromHash(window.location.hash));
  useEffect(() => {
    const on = () => setDoc(legalFromHash(window.location.hash));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  useEffect(() => {
    if (!doc) document.title = "MedBridge: Your health, connected for life";
  }, [doc]);
  // Nobody is signed in here: only a country this device confirmed (Ask MedBridge's choice) names numbers
  const country = confirmedCountry(useCountryChoice(), null);
  const nav: [LandingKey, string][] = [["navHome", "#top"], ["navPatients", "#patients"], ["navDoctors", "#doctors"], ["navClinics", "#clinics"], ["navPricing", "#pricing"], ["navAbout", "#about"]];
  const btnP = `${BTN.primary} min-h-12`;
  const btnS = `${BTN.secondary} min-h-12`;
  const section = (id: string, title: LandingKey, items: LandingKey[], icon: DsIconName) => (
    <section id={id} className="scroll-mt-24 rounded-[14px] border border-[#e4dfe1] bg-white p-5" data-testid={`landing-${id}`}>
      <h2 className="m-0 flex items-center gap-2.5 text-[19px] font-bold text-[#1f1f22]">
        <span className="grid h-11 w-11 place-items-center rounded-[12px] bg-[#f8edf0] text-[#800020]"><DsIcon name={icon} size={24} /></span>
        {t(title)}
      </h2>
      <ul className="m-0 mt-3.5 grid list-none gap-2.5 p-0">
        {items.map((k) => (
          <li key={k} className="flex items-start gap-2.5 text-[16px] leading-snug"><span className="mt-0.5 text-[#800020]"><DsIcon name="checkc" size={20} /></span>{t(k)}</li>
        ))}
      </ul>
    </section>
  );
  if (doc) return <LegalPage doc={doc} lang={lang} onLang={setLang} />;
  return (
    <div className="min-h-screen bg-white text-[#1f1f22]" id="top" lang={lang === "en" ? undefined : lang} data-testid="landing">
      <header className="sticky top-0 z-30">
        <div className="bg-[#800020]">
          <div className="mx-auto flex min-h-[60px] max-w-[1240px] items-center gap-2 px-3.5 py-2 md:px-6">
            <Logo light />
            <nav aria-label="MedBridge" className="ml-auto hidden items-center gap-0.5 xl:flex" data-testid="landing-nav">
              {nav.map(([k, h]) => (
                <a key={k} href={h} className="inline-flex min-h-11 items-center rounded-[10px] px-3 text-[15px] font-semibold text-white hover:bg-white/15">{t(k)}</a>
              ))}
            </nav>
            <span className="ml-auto flex items-center gap-2 xl:ml-2">
              <label className="flex items-center gap-1">
                <select className="min-h-11 rounded-[12px] border border-white/70 bg-white px-2 text-[15px] font-semibold text-[#800020] max-sm:px-1" value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label={t("language")} data-testid="landing-lang">
                  <option value="en">English</option>
                  <option value="te">తెలుగు</option>
                  <option value="hi">हिंदी</option>
                </select>
              </label>
              <a href={links.signIn} className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-[12px] border border-white bg-white px-4 text-[15px] font-semibold text-[#800020] hover:bg-[#f8edf0] max-sm:px-3" data-testid="landing-signin">{t("signIn")}</a>
              {links.getStarted ? <a href={links.getStarted} className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-[12px] border border-white px-4 text-[15px] font-semibold text-white hover:bg-white/15 max-sm:hidden" data-testid="landing-get-started">{t("getStarted")}</a> : null}
            </span>
          </div>
        </div>
        <details ref={menuRef} className="border-b border-[#e4dfe1] bg-white px-4 xl:hidden" data-testid="landing-menu">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-[15px] font-semibold text-[#800020]"><ShellIcon name="list" size={18} />{t("menu")}</summary>
          <nav aria-label="MedBridge" className="grid pb-2">
            {nav.map(([k, h]) => (
              <a key={k} href={h} onClick={() => menuRef.current?.removeAttribute("open")} className="flex min-h-11 items-center rounded-[10px] px-2 text-[16px] font-semibold text-[#1f1f22] hover:bg-[#f8edf0]">{t(k)}</a>
            ))}
          </nav>
        </details>
        {/* O10: no AI-written notice in ordinary navigation */}
      </header>

      <main>
        <section className="border-b border-[#e4dfe1] bg-white">
          <div className="mx-auto grid max-w-[1180px] items-center gap-8 px-4 pb-10 pt-8 md:px-7 md:pt-12 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] xl:px-12 xl:pb-14">
            <div className="grid gap-4">
              <h1 className="m-0 max-w-[620px] text-balance text-[32px] font-bold leading-[1.12] text-[#1f1f22] md:text-[40px] xl:text-[46px]" data-testid="landing-title">{t("heroTitle")}</h1>
              <p className="m-0 max-w-[560px] text-[17px] leading-relaxed text-[#5f6166] md:text-[18px]">{t("heroLine")}</p>
              <div className="flex flex-wrap gap-2.5">
                {links.getStarted ? <a href={links.getStarted} className={btnP} data-testid="landing-hero-start">{t("getStarted")}</a> : <a href={links.signIn} className={btnP} data-testid="landing-hero-signin">{t("signIn")}</a>}
                <a href="#patients" className={btnS}>{t("learnMore")}</a>
              </div>
              {links.getStarted ? null : <p className="m-0 max-w-[560px] text-[15px] text-[#5f6166]" data-testid="landing-invite-only">{t(invite ? "inviteOnlyLive" : "inviteOnly")}</p>}
              <p className="m-0 flex w-fit max-w-full items-start gap-2.5 rounded-[12px] bg-[#faf3f5] px-3.5 py-3 text-[14.5px]" data-testid="landing-hero-note"><span className="text-[#800020]"><DsIcon name="shieldok" size={20} /></span>{t("heroNote")}</p>
            </div>
            <div className="mx-auto w-full max-w-[300px] max-xl:hidden md:max-xl:block">
              <PhonePreview label={t("deviceLabel")} />
            </div>
          </div>
        </section>

        {invite ? (
          <div className="mx-auto max-w-[1180px] px-4 pt-8 md:px-7 xl:px-12">
            <section id="signin" className="scroll-mt-24 rounded-[14px] border border-[#e4dfe1] bg-white p-5" data-testid="landing-signin-list">
              <h2 className="m-0 flex items-center gap-2.5 text-[19px] font-bold text-[#1f1f22]">
                <span className="grid h-11 w-11 place-items-center rounded-[12px] bg-[#f8edf0] text-[#800020]"><DsIcon name="shieldok" size={24} /></span>
                {t("signInTitle")}
              </h2>
              <ul className="m-0 mt-3.5 grid list-none grid-cols-1 gap-2.5 p-0 sm:grid-cols-2 lg:grid-cols-5">
                {WORKSPACE_LINKS.map((w) => (
                  <li key={w.id} className="min-w-0">
                    <a href={w.href} className={`${BTN.secondary} min-h-12 w-full`} data-testid={`landing-ws-${w.id}`}>{t(w.label)}</a>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        ) : null}

        <div className="mx-auto max-w-[1180px] px-4 pt-8 md:px-7 xl:px-12">
          <ul className="m-0 grid list-none grid-cols-2 gap-2.5 md:grid-cols-4" data-testid="landing-audiences">
            {AUDIENCES.map(([k, line, icon, id]) => (
              <li key={k} className="min-w-0">
                <a href={`#${id === "family" ? "patients" : id}`} className="flex h-full min-h-24 flex-col items-center gap-2 rounded-[14px] border border-[#e4dfe1] bg-white px-2 pb-3 pt-3.5 text-center hover:border-[#800020]" data-testid={`landing-card-${id}`}>
                  <span className="grid h-11 w-11 place-items-center rounded-[12px] bg-[#f8edf0] text-[#800020]"><DsIcon name={icon} size={26} /></span>
                  <span className="text-[16px] font-bold text-[#1f1f22]">{t(k)}</span>
                  <span className="text-[14px] leading-snug text-[#5f6166]">{t(line)}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>

        <div className="mx-auto grid max-w-[1180px] gap-3.5 px-4 py-8 md:grid-cols-3 md:px-7 xl:px-12">
          {section("patients", "forPatientsTitle", ["forPatients1", "forPatients2", "forPatients3"], "heart")}
          {section("doctors", "forDoctorsTitle", ["forDoctors1", "forDoctors2", "forDoctors3"], "steth")}
          {section("clinics", "forClinicsTitle", ["forClinics1", "forClinics2", "forClinics3"], "mapclinic")}
        </div>

        <div className="mx-auto grid max-w-[1180px] gap-3.5 px-4 pb-10 md:grid-cols-2 md:px-7 xl:px-12">
          <section id="pricing" className="scroll-mt-24 rounded-[14px] border border-dashed border-[#d3a6b2] bg-white p-5" data-testid="landing-pricing">
            <h2 className="m-0 flex flex-wrap items-center gap-2 text-[19px] font-bold">{t("pricingTitle")}<span className="inline-block rounded-[10px] bg-[#fbe7ec] px-2 py-0.5 text-[14px] font-semibold text-[#800020]">{t("comingSoon")}</span></h2>
            <p className="m-0 mt-2 text-[16px] text-[#5f6166]">{t("pricingLine")}</p>
          </section>
          <section id="about" className="scroll-mt-24 rounded-[14px] bg-[#800020] p-5 text-white" data-testid="landing-about">
            <h2 className="m-0 flex items-center gap-2 text-[19px] font-bold"><DsIcon name="logo" size={24} />{t("aboutTitle")}</h2>
            <p className="m-0 mt-2 text-[16px] text-white">{t("aboutLine")}</p>
          </section>
        </div>
      </main>
      <footer className="border-t border-[#e4dfe1] bg-[#faf7f8]">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-3 px-4 py-6 md:px-7 xl:px-12">
          <Logo />
          <p className="m-0 flex max-w-[560px] items-start gap-1.5 text-[14px] text-[#5f6166]"><span className="mt-px"><DsIcon name="info" size={16} /></span><span>{t("footerNote")} <span className="font-semibold text-[#800020]" data-testid="landing-emergency" data-country={country ?? "unknown"}>{emergencyEdu(country, lang)}</span></span></p>
          <LegalLinks lang={lang} testId="landing-legal" className="w-full justify-start md:w-auto" />
        </div>
      </footer>
    </div>
  );
}
