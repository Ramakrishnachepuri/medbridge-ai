// The public MedBridge home page (welcome.html; the site root index.html in the production build, owner decision D1 of
// 2026-12-20). WS2 (owner UAT 2026-12-31 item 1, the 15:32 CST approval, the 15:41 CST brief and the 17:33 CST choice
// of option A): a simple, premium commercial home page in one layout:
//   a photo hero (Indian patients and doctors; heroPhoto.ts, candidate 1 until the owner picks) with a real phone screen,
//   then how it works, See MedBridge in action (option B's real product screens), the audiences and what protects
//   records.
// One Sign in (header) and one Get started (hero); one small dismissible pilot notice until 2027-01-26 12:00 CST (D3),
// then only an owner-approved availability line; the language chosen from a listbox in each language's own script; the
// six policy links (draft under legal review) and the one safety line in the footer; every menu item goes to a section
// that exists, and the doctor and clinic buttons go where the server allows (the sign-in page's own first step, else the
// Work with Us / Partner with Us pages, which stay reachable at #work-with-us and #partner-with-us). Real product
// screens are captured from the local demo environment (made-up data only); the photographs are licensed for free
// commercial use (uat-prod/ws2/IMAGE-LICENSES.md), self-hosted under public/home in AVIF and WebP. EN / TE / HI.
// Design rules (17:33 CST refinement): spacing on an 8 px scale, one type scale (TYPE below), buttons 48 px (44 px in
// the header), every icon the same 1.75 px stroke (HomeArt.tsx).
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Lang, pick } from "../shell/i18n";
import { rememberLang, storedLang } from "../shell/prefs";
import { type LandingKey, landingLinks, landingNav, tl } from "./landingText";
import { ApplyForm } from "./ApplyForm";
import { APPLY_HASH, type ApplyKind, applyFromHash } from "./applyText";
import { type LegalDoc, legalFromHash } from "../legal/legalText";
import { LegalLinks, LegalPage } from "../legal/LegalView";
import { type PublicOptions, type RegStatus, readOptionsAwake, statusOf } from "./status";
import { BrandWordmark, HomeIcon, type HomeIconName } from "./HomeArt";
import { COMMERCIAL_NOTICE_DRAFT, availabilityNotice, readDismissed, writeDismissed } from "./homeOptions";
import { HERO_CANDIDATES, HERO_PHOTO, HERO_TALL_WIDTHS, HERO_WIDE_WIDTHS, type HeroId, secondPhoto } from "./heroPhoto";
import { LanguageMenu } from "./LanguageMenu";
import { publicSafetyLine } from "../safety/safetyText";

const BASE = (import.meta.env?.BASE_URL as string | undefined) ?? "/";
const img = (f: string) => `${BASE.endsWith("/") ? BASE : `${BASE}/`}home/${f}`;
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-[#800020] focus-visible:ring-offset-2";
const EASE = "transition-[background-color,border-color,color,box-shadow,transform] duration-200 ease-out motion-reduce:transition-none motion-reduce:transform-none";
/** One type scale for the page: display, section title, card title, lead, body, small. */
const TYPE = {
  display: "text-[36px] leading-[1.1] md:text-[48px] xl:text-[56px] font-bold tracking-[-0.025em]",
  h2: "text-[28px] leading-[1.2] md:text-[36px] font-bold tracking-[-0.02em]",
  h3: "text-[20px] leading-[1.3] font-bold",
  lead: "text-[18px] leading-[1.6]",
  body: "text-[16px] leading-[1.6]",
  small: "text-[14px] leading-[1.5]",
} as const;
/** Buttons: the one primary (Get started) and the quieter ones are 48 px tall; the header Sign in is 44 px. 12 px radius. */
const BTN_PRIMARY = `inline-flex min-h-12 items-center justify-center gap-2 rounded-[12px] bg-[#800020] px-6 text-[16px] font-semibold text-white shadow-[0_1px_2px_rgba(80,0,20,0.25)] hover:bg-[#6a001a] hover:shadow-[0_8px_16px_-8px_rgba(128,0,32,0.55)] active:translate-y-px ${EASE} ${FOCUS}`;
const BTN_QUIET = `inline-flex min-h-12 items-center justify-center gap-2 rounded-[12px] border border-[#d9d2d5] bg-white px-6 text-[16px] font-semibold text-[#1f1f22] hover:border-[#800020] hover:text-[#800020] ${EASE} ${FOCUS}`;
const BTN_HEADER = `inline-flex min-h-11 items-center justify-center gap-2 whitespace-nowrap rounded-[12px] border border-[#800020] bg-white px-4 text-[16px] font-semibold text-[#800020] hover:bg-[#800020] hover:text-white ${EASE} ${FOCUS}`;
const WRAP = "mx-auto w-full max-w-[1200px] px-4 md:px-8";
const SECTION = "py-16 md:py-24";

type Shot = { name: string; widths: number[]; w: number; h: number };
const SHOT = {
  patient: { name: "app-patient", widths: [640, 1280], w: 1280, h: 560 },
  doctor: { name: "app-doctor", widths: [640, 1280], w: 1280, h: 560 },
  phone: { name: "app-patient-phone", widths: [390, 780], w: 780, h: 1300 },
} satisfies Record<string, Shot>;

/** A self-hosted product screen in AVIF and WebP at several sizes; lazy unless it is the first thing on screen. */
function Picture({ shot, alt, sizes, eager = false, className = "", testId }: { shot: Shot; alt: string; sizes: string; eager?: boolean; className?: string; testId?: string }) {
  const set = (ext: string) => shot.widths.map((w) => `${img(`${shot.name}-${w}.${ext}`)} ${w}w`).join(", ");
  const mid = shot.widths[Math.min(1, shot.widths.length - 1)];
  return (
    <picture>
      <source type="image/avif" srcSet={set("avif")} sizes={sizes} />
      <source type="image/webp" srcSet={set("webp")} sizes={sizes} />
      <img src={img(`${shot.name}-${mid}.webp`)} alt={alt} width={shot.w} height={shot.h} loading={eager ? "eager" : "lazy"} decoding={eager ? "sync" : "async"} {...(eager ? { fetchPriority: "high" as const } : {})} className={`block h-auto w-full ${className}`} data-testid={testId} />
    </picture>
  );
}

/** A photograph from heroPhoto.ts: 16:9 from 768 px up (tablet and desktop), 4:5 on phones; or always 16:9 (wideOnly). */
function Photo({ id, lang, sizes, eager = false, wideOnly = false, className = "", testId }: { id: HeroId; lang: Lang; sizes: string; eager?: boolean; wideOnly?: boolean; className?: string; testId?: string }) {
  const set = (shape: "wide" | "tall", ext: string) => (shape === "wide" ? HERO_WIDE_WIDTHS : HERO_TALL_WIDTHS).map((w) => `${img(`hero-${id}-${shape}-${w}.${ext}`)} ${w}w`).join(", ");
  const wideMedia = wideOnly ? undefined : "(min-width: 768px)";
  return (
    <picture data-photo={id}>
      <source media={wideMedia} type="image/avif" srcSet={set("wide", "avif")} sizes={sizes} />
      <source media={wideMedia} type="image/webp" srcSet={set("wide", "webp")} sizes={sizes} />
      {wideOnly ? null : <source type="image/avif" srcSet={set("tall", "avif")} sizes="92vw" />}
      {wideOnly ? null : <source type="image/webp" srcSet={set("tall", "webp")} sizes="92vw" />}
      <img
        src={img(`hero-${id}-wide-800.webp`)}
        alt={pick(HERO_CANDIDATES[id].alt, lang)}
        width={1280}
        height={720}
        loading={eager ? "eager" : "lazy"}
        decoding={eager ? "sync" : "async"}
        {...(eager ? { fetchPriority: "high" as const } : {})}
        className={`block w-full object-cover ${wideOnly ? "aspect-video" : "aspect-[4/5] md:aspect-video"} ${className}`}
        data-testid={testId}
      />
    </picture>
  );
}

/** A product screen in a quiet browser frame (desktop) or a phone frame. */
function ScreenFrame({ kind, shot, alt, eager = false, testId }: { kind: "desktop" | "phone"; shot: Shot; alt: string; eager?: boolean; testId?: string }) {
  if (kind === "phone") {
    return (
      <div className="rounded-[32px] border border-[#e2dcdf] bg-[#1f1f22] p-2 shadow-[0_24px_48px_-24px_rgba(31,31,34,0.45)]">
        <div className="overflow-hidden rounded-[24px] bg-white">
          <Picture shot={shot} alt={alt} sizes="(min-width: 1024px) 208px, 176px" eager={eager} testId={testId} />
        </div>
      </div>
    );
  }
  return (
    <div className="overflow-hidden rounded-[16px] border border-[#e2dcdf] bg-white shadow-[0_32px_64px_-32px_rgba(31,31,34,0.35)]">
      <div className="flex h-8 items-center gap-2 border-b border-[#eee9eb] bg-[#f7f5f6] px-4" aria-hidden="true">
        <span className="h-2 w-2 rounded-full bg-[#dcd5d8]" /><span className="h-2 w-2 rounded-full bg-[#dcd5d8]" /><span className="h-2 w-2 rounded-full bg-[#dcd5d8]" />
      </div>
      <Picture shot={shot} alt={alt} sizes="(min-width: 1024px) 960px, 92vw" eager={eager} testId={testId} />
    </div>
  );
}

export default function Landing({ review = false, root = false }: { review?: boolean; root?: boolean }) {
  // M9 parity #3: the same remembered language as the workspaces ("en", "te" or "hi" only)
  const [lang, setLangState] = useState<Lang>(() => storedLang() ?? "en");
  const setLang = (l: Lang) => (rememberLang(l), setLangState(l));
  const links = landingLinks(review, root);
  // P2 (decision 6): whether new accounts are open comes from the server (GET /auth/options, public); the same call wakes
  // the free API before the person presses Get started or Sign in. WS2: the line shows only when accounts are not open.
  const [status, setStatus] = useState<RegStatus>({ state: "checking" });
  const [pub, setPub] = useState<PublicOptions | null | undefined>(undefined);
  useEffect(() => {
    if (review) return;
    let live = true;
    readOptionsAwake(() => live).then(
      (o: PublicOptions | null) => live && (setPub(o), setStatus(statusOf(o))),
      () => live && setStatus({ state: "unknown" }),
    );
    return () => {
      live = false;
    };
  }, [review]);
  const [notice, setNotice] = useState(() => (review ? null : availabilityNotice(Date.now(), readDismissed())));
  const menuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const t = (k: LandingKey) => tl(lang, k);
  // welcome.html#terms (and the other policy hashes) open a policy; #work-with-us and #partner-with-us open the doctor
  // and clinic forms; any other hash is a section of this page; Back to home (#top) returns here
  const [doc, setDoc] = useState<LegalDoc | null>(() => legalFromHash(window.location.hash));
  const [apply, setApply] = useState<ApplyKind | null>(() => applyFromHash(window.location.hash));
  useEffect(() => {
    const on = () => (setDoc(legalFromHash(window.location.hash)), setApply(applyFromHash(window.location.hash)));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // M12 nav fix: when the hash swaps the page, the new page starts at its top (or at the section the hash names)
  const first = useRef(true);
  useLayoutEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const id = window.location.hash.slice(1);
    const el = !doc && !apply && id && id !== "top" ? document.getElementById(id) : null;
    if (el) el.scrollIntoView();
    else window.scrollTo(0, 0);
  }, [doc, apply]);
  useEffect(() => {
    if (!doc && !apply) document.title = "MedBridge: Your health, connected for life";
  }, [doc, apply]);
  const nav = landingNav();
  // the doctor and clinic journeys open their own first step on the sign-in page once the server says it offers that
  // onboarding (with Google, as the sign-in page needs); until then, or when it does not, the Work with Us / Partner
  // with Us page, which handles every state itself (waking, its start button, its form or "not open")
  const proOff = !(pub?.professional_onboarding === true && pub?.google?.enabled === true);
  const doctorHref = proOff ? APPLY_HASH.doctor : links.doctor;
  const clinicHref = proOff ? APPLY_HASH.clinic : links.clinic;
  if (doc) return <LegalPage doc={doc} lang={lang} onLang={setLang} />;
  if (apply) return <ApplyForm kind={apply} lang={lang} />;

  const dismiss = () => (writeDismissed(), setNotice(null));
  const points: LandingKey[] = ["point1", "point2", "point3"];
  const steps: [HomeIconName, LandingKey, LandingKey][] = [
    ["account", "step1Title", "step1"],
    ["report", "step2Title", "step2"],
    ["share", "step3Title", "step3"],
  ];
  const trust: [HomeIconName, LandingKey, LandingKey][] = [
    ["shieldkey", "trustMfaTitle", "trustMfa"],
    ["badge", "trustDoctorTitle", "trustDoctor"],
    ["lock", "trustPrivateTitle", "trustPrivate"],
    ["log", "trustLogTitle", "trustLog"],
  ];
  const sectionHead = (id: string, title: LandingKey, lead?: LandingKey) => (
    <>
      <h2 id={id} className={`m-0 ${TYPE.h2} text-[#1f1f22]`}>{t(title)}</h2>
      {lead ? <p className={`m-0 mt-4 max-w-[600px] ${TYPE.lead} text-[#4a4c51]`}>{t(lead)}</p> : null}
    </>
  );
  const audience = (id: "patients" | "doctors" | "clinics", icon: HomeIconName, title: LandingKey, lead: LandingKey, items: LandingKey[], cta: LandingKey, href: string, journey: string) => (
    <section id={id} aria-labelledby={`landing-${id}-title`} className="flex scroll-mt-32 flex-col gap-4 rounded-[24px] border border-[#ebe5e7] bg-white p-6 md:p-8" data-testid={`landing-${id}`}>
      <span className="grid h-12 w-12 place-items-center rounded-[12px] bg-[#f8eef1] text-[#800020]"><HomeIcon name={icon} size={24} /></span>
      <h3 id={`landing-${id}-title`} className={`m-0 ${TYPE.h3} text-[#1f1f22]`}>{t(title)}</h3>
      <p className={`m-0 ${TYPE.body} text-[#4a4c51]`}>{t(lead)}</p>
      <ul className="m-0 grid list-none gap-2 p-0">
        {items.map((k) => (
          <li key={k} className={`flex items-start gap-2 ${TYPE.body} text-[#1f1f22]`}><span className="mt-1 text-[#800020]"><HomeIcon name="check" size={16} /></span>{t(k)}</li>
        ))}
      </ul>
      {review ? null : (
        <a href={href} className={`${BTN_QUIET} mt-auto w-full`} data-testid={`landing-journey-${journey}-cta`}>{t(cta)}<HomeIcon name="arrow" size={20} /></a>
      )}
    </section>
  );
  const noticeText = notice === "pilot" ? t("pilotNotice") : notice === "commercial" ? pick(COMMERCIAL_NOTICE_DRAFT, lang) : "";

  return (
    <div className="min-h-screen bg-white text-[#1f1f22]" id="top" lang={lang === "en" ? undefined : lang} data-testid="landing">
      {notice ? (
        <div className="bg-[#f8eef1] text-[#5c0018]" role="region" aria-label={noticeText} data-testid="landing-pilot-notice" data-notice={notice}>
          <div className={`${WRAP} flex items-center gap-4 py-1`}>
            <p className={`m-0 flex-1 ${TYPE.small} font-medium`}>{noticeText}</p>
            {notice === "pilot" ? (
              <button type="button" onClick={dismiss} aria-label={t("dismiss")} className={`grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#5c0018] hover:bg-white/70 ${EASE} ${FOCUS}`} data-testid="landing-pilot-dismiss"><HomeIcon name="close" size={20} /></button>
            ) : null}
          </div>
        </div>
      ) : null}
      <header className="sticky top-0 z-30 border-b border-[#ece7e9] bg-white/95 backdrop-blur supports-[backdrop-filter]:bg-white/85">
        <div className={`${WRAP} flex min-h-[72px] items-center gap-4 py-2 max-sm:gap-2 max-[359px]:px-2`}>
          <a href="#top" className={`flex min-h-11 items-center rounded-[8px] ${FOCUS}`} aria-label={t("homeLabel")} data-testid="landing-brand"><BrandWordmark size={32} compact /></a>
          <nav aria-label="MedBridge" className="ml-8 hidden items-center gap-1 lg:flex" data-testid="landing-nav">
            {nav.map(([k, h]) => (
              <a key={k} href={h} data-testid={`landing-nav-${k}`} className={`inline-flex min-h-11 items-center rounded-[8px] px-4 text-[16px] font-medium text-[#3a3c40] hover:bg-[#f7f2f4] hover:text-[#800020] ${EASE} ${FOCUS}`}>{t(k)}</a>
            ))}
          </nav>
          <span className="ml-auto flex items-center gap-2 max-[359px]:gap-1">
            <LanguageMenu lang={lang} onChange={setLang} label={t("language")} />
            <a href={links.signIn} className={`${BTN_HEADER} max-sm:px-3 max-[359px]:px-2`} data-testid="landing-signin">{t("signIn")}</a>
          </span>
        </div>
        <details ref={menuRef} className="border-t border-[#f0ebed] bg-white px-4 lg:hidden" data-testid="landing-menu">
          <summary className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-[8px] text-[16px] font-semibold text-[#800020] ${FOCUS}`}><HomeIcon name="menu" size={20} />{t("menu")}</summary>
          <nav aria-label="MedBridge" className="grid pb-2">
            {nav.map(([k, h]) => (
              <a key={k} href={h} onClick={() => menuRef.current?.removeAttribute("open")} data-testid={`landing-menu-${k}`} className={`flex min-h-12 items-center rounded-[8px] px-2 text-[16px] font-semibold text-[#1f1f22] hover:bg-[#f7f2f4] ${FOCUS}`}>{t(k)}</a>
            ))}
          </nav>
        </details>
      </header>

      <main>
        <section className="overflow-hidden bg-[linear-gradient(180deg,#fbf6f7_0%,#ffffff_100%)]" data-testid="landing-hero">
          <div className={`${WRAP} grid items-center gap-12 pb-16 pt-10 md:pt-16 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:gap-16 lg:pb-24`}>
            <div className="grid gap-6">
              <p className={`m-0 inline-flex w-fit items-center gap-2 rounded-full border border-[#ecd7dc] bg-white px-4 py-1 ${TYPE.small} font-semibold text-[#800020]`} data-testid="landing-eyebrow">
                <HomeIcon name="steth" size={16} />{t("eyebrow")}
              </p>
              <h1 className={`m-0 max-w-[640px] text-balance ${TYPE.display} text-[#1f1f22]`} data-testid="landing-title">{t("heroTitle")}</h1>
              <p className={`m-0 max-w-[560px] text-pretty ${TYPE.lead} text-[#4a4c51]`}>{t("heroLine")}</p>
              <div className="flex flex-wrap items-center gap-4">
                {review ? (
                  <a href={links.signIn} className={BTN_PRIMARY} data-testid="landing-hero-signin">{t("signIn")}</a>
                ) : (
                  <a href={links.start} className={`${BTN_PRIMARY} min-w-[176px]`} data-testid="landing-hero-start">{t("getStarted")}<HomeIcon name="arrow" size={20} /></a>
                )}
                <a href="#how" className={BTN_QUIET} data-testid="landing-hero-how">{t("seeHow")}</a>
              </div>
              {review ? <p className={`m-0 max-w-[560px] ${TYPE.body} text-[#4a4c51]`} data-testid="landing-invite-only">{t("inviteOnly")}</p> : <StatusLine status={status} lang={lang} />}
              <ul className={`m-0 flex list-none flex-wrap gap-x-6 gap-y-2 p-0 ${TYPE.small} text-[#3a3c40]`} data-testid="landing-points">
                {points.map((k) => (
                  <li key={k} className="inline-flex items-center gap-2"><span className="grid h-6 w-6 place-items-center rounded-full bg-[#f3e4e8] text-[#800020]"><HomeIcon name="check" size={16} /></span>{t(k)}</li>
                ))}
              </ul>
            </div>
            <figure className="relative m-0 w-full" data-testid="landing-hero-media">
              <div className="overflow-hidden rounded-[24px] shadow-[0_32px_64px_-32px_rgba(80,0,20,0.45)]">
                <Photo id={HERO_PHOTO} lang={lang} sizes="(min-width: 1024px) 640px, 92vw" eager testId="landing-photo-hero" />
              </div>
              <div className="absolute -bottom-8 -left-6 hidden w-[176px] md:block lg:-left-12 lg:w-[192px]">
                <ScreenFrame kind="phone" shot={SHOT.phone} alt={t("shotPhone")} />
              </div>
            </figure>
          </div>
        </section>

        <section id="how" aria-labelledby="landing-how-title" className="scroll-mt-32 border-y border-[#f0ebed] bg-white" data-testid="landing-how">
          <div className={`${WRAP} ${SECTION}`}>
            {sectionHead("landing-how-title", "howTitle", "howLead")}
            <ol className="m-0 mt-12 grid list-none gap-6 p-0 md:grid-cols-3 md:gap-8">
              {steps.map(([icon, title, body], i) => (
                <li key={title} className="grid content-start gap-4 rounded-[24px] bg-[#faf7f8] p-6 md:p-8" data-testid="landing-step">
                  <span className="flex items-center gap-4">
                    <span className="grid h-12 w-12 place-items-center rounded-[12px] bg-white text-[#800020] shadow-[0_1px_2px_rgba(31,31,34,0.08)]"><HomeIcon name={icon} size={24} /></span>
                    <span className={`${TYPE.small} font-semibold uppercase tracking-[0.08em] text-[#800020]`}>{t("step")} {i + 1}</span>
                  </span>
                  <h3 className={`m-0 ${TYPE.h3} text-[#1f1f22]`}>{t(title)}</h3>
                  <p className={`m-0 ${TYPE.body} text-[#4a4c51]`}>{t(body)}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* WS2 (owner 17:33 CST): option B's real product screens, as a section further down option A */}
        <section id="in-action" aria-labelledby="landing-screens-title" className="scroll-mt-32 bg-[#faf7f8]" data-testid="landing-screens">
          <div className={`${WRAP} ${SECTION}`}>
            {sectionHead("landing-screens-title", "screensTitle", "screensLead")}
            <div className="mt-12 grid gap-16">
              <figure className="relative m-0 mx-auto grid w-full max-w-[960px] gap-4">
                <ScreenFrame kind="desktop" shot={SHOT.patient} alt={t("shotPatient")} testId="landing-shot-patient" />
                <div className="absolute -bottom-8 right-4 hidden w-[176px] md:block lg:-right-8 lg:w-[192px]">
                  <ScreenFrame kind="phone" shot={SHOT.phone} alt={t("shotPhone")} testId="landing-shot-phone" />
                </div>
                <figcaption className={`${TYPE.small} text-[#4a4c51] md:pr-56`}>{t("shotPatient")}</figcaption>
              </figure>
              <figure className="m-0 mx-auto grid w-full max-w-[960px] gap-4">
                <ScreenFrame kind="desktop" shot={SHOT.doctor} alt={t("shotDoctor")} testId="landing-shot-doctor" />
                <figcaption className={`${TYPE.small} text-[#4a4c51]`}>{t("shotDoctor")}</figcaption>
              </figure>
            </div>
          </div>
        </section>

        <section aria-labelledby="landing-audience-title" className="bg-white" data-testid="landing-audience">
          <div className={`${WRAP} ${SECTION}`}>
            {sectionHead("landing-audience-title", "audienceTitle")}
            <div className="mt-12 grid items-stretch gap-6 lg:grid-cols-2 lg:gap-8">
              <div className="overflow-hidden rounded-[24px]">
                <Photo id={secondPhoto(HERO_PHOTO)} lang={lang} sizes="(min-width: 1024px) 560px, 92vw" wideOnly className="lg:h-full" testId="landing-photo-second" />
              </div>
              {audience("patients", "family", "forPatientsTitle", "forPatientsLead", ["forPatients1", "forPatients2", "forPatients4"], "patientsCta", links.patient, "patient")}
            </div>
            <div className="mt-6 grid gap-6 md:grid-cols-2 lg:mt-8 lg:gap-8">
              {audience("doctors", "steth", "forDoctorsTitle", "forDoctorsLead", ["forDoctors1", "forDoctors3", "forDoctors4"], "doctorCta", doctorHref, "doctor")}
              {audience("clinics", "clinic", "forClinicsTitle", "forClinicsLead", ["forClinics1", "forClinics2", "forClinics3"], "clinicCta", clinicHref, "clinic")}
            </div>
          </div>
        </section>

        <section id="safety" aria-labelledby="landing-trust-title" className="scroll-mt-32 bg-[#faf7f8]" data-testid="landing-safety">
          <div className={`${WRAP} ${SECTION}`}>
            {sectionHead("landing-trust-title", "trustTitle", "trustLead")}
            <ul className="m-0 mt-12 grid list-none gap-6 p-0 md:grid-cols-2">
              {trust.map(([icon, title, text]) => (
                <li key={title} className="flex items-start gap-4 rounded-[24px] border border-[#ebe5e7] bg-white p-6" data-testid="landing-safety-item">
                  <span className="grid h-12 w-12 shrink-0 place-items-center rounded-[12px] bg-[#f8eef1] text-[#800020]"><HomeIcon name={icon} size={24} /></span>
                  <span className="grid gap-2">
                    <span className={`${TYPE.h3} text-[#1f1f22]`}>{t(title)}</span>
                    <span className={`${TYPE.body} text-[#4a4c51]`}>{t(text)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#ece7e9] bg-white" data-testid="landing-footer">
        <div className={`${WRAP} grid gap-6 py-12`}>
          <span className="grid gap-2">
            <a href="#top" className={`flex min-h-11 w-fit items-center rounded-[8px] ${FOCUS}`} aria-label={t("homeLabel")} data-testid="landing-brand"><BrandWordmark size={28} /></a>
            <span className={`${TYPE.body} text-[#4a4c51]`}>{t("footerLine")}</span>
          </span>
          <div className="grid gap-2 border-t border-[#f0ebed] pt-6">
            <p className={`m-0 ${TYPE.small} font-semibold text-[#5f6166]`} data-testid="landing-policies-draft">{t("policiesDraft")}</p>
            <LegalLinks lang={lang} testId="landing-legal" className="justify-start" />
          </div>
          {/* WS2 (N1.4): the home page's one safety line */}
          <p className={`m-0 ${TYPE.small} text-[#5f6166]`} role="note" data-testid="landing-footer-safety">{publicSafetyLine(lang)}</p>
        </div>
      </footer>
    </div>
  );
}

/** P2: whether new accounts are open (role=status, so a screen reader hears the answer). WS2: shown only when they are
 * not open (by invitation, closed, or the check failed); while open or still checking it stays for screen readers only. */
function StatusLine({ status, lang }: { status: RegStatus; lang: Lang }) {
  const t = (k: LandingKey) => tl(lang, k);
  const words =
    status.state === "open" ? t("statusOpen").replace("{date}", status.until || "") :
    status.state === "public" ? t("statusPublic") :
    status.state === "invite" ? t("statusInvite") :
    status.state === "closed" ? t("statusClosed") :
    status.state === "unknown" ? t("statusUnknown") : t("statusChecking");
  const quiet = status.state === "open" || status.state === "public" || status.state === "checking";
  return (
    <p role="status" aria-live="polite" className={quiet ? "sr-only" : "m-0 w-fit max-w-full rounded-[8px] bg-[#f5f2f3] px-4 py-2 text-[16px] font-medium text-[#3a3c40]"} data-testid="landing-status" data-state={status.state}>
      {words}
    </p>
  );
}
