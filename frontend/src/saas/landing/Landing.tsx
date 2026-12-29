// M9 public landing page (welcome.html), redrawn in M10 Phase 2a in the style of the approved redesign
// (owner decision O7): the burgundy top bar with "MedBridge" alone, white page, rows, cards and tiles of the
// design system, a short section per audience, About and a footer with the safety line. M13 (owner 2026-12-23):
// the phone preview of the patient Home and the Pricing "Coming soon" card are gone; the hero tells how one
// family's care moves (three made-up people, initials only), each audience is a plain row with its lead and
// points, and a trust section says what protects records today (no compliance claims). EN / TE / HI. M12 (owner 2026-12-22): one Sign in to the common sign-in page (it
// finds the person's role and opens their workspace), Work with Us for doctors and Partner with Us for clinics
// (their forms at #work-with-us and #partner-with-us), each audience said once: the repeated audience cards and
// the list of five workspace links are gone. P2 (owner-approved assessment 2026-12-28, sections 2 and 9): Sign in only in
// the header, one Get started in the hero (the role chooser), three journey cards (patient sign-up, doctor and clinic
// applications), and a status line that asks the server whether new accounts are open (no fixed "invitation only").
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ShellIcon } from "../shell/icons";
import { type Lang } from "../shell/i18n";
import { rememberLang, storedLang } from "../shell/prefs";
import { DsIcon, InitialsAvatar } from "../ds/components";
import { type DsIconName } from "../ds/iconPaths";
import { BTN } from "../ds/tokens";
import { type LandingKey, landingLinks, landingNav, tl } from "./landingText";
import { ApplyForm } from "./ApplyForm";
import { APPLY_HASH, type ApplyKind, applyFromHash } from "./applyText";
import { type LegalDoc, legalFromHash } from "../legal/legalText";
import { LegalLinks, LegalPage } from "../legal/LegalView";
import { type PublicOptions, type RegStatus, readOptionsAwake, statusOf } from "./status";

function Logo({ light = false }: { light?: boolean }) {
  return (
    <a href="#top" className={`flex min-h-11 items-center gap-[9px] rounded-[8px] max-[359px]:gap-1.5 ${light ? "text-white" : "text-[#800020]"}`} data-testid="landing-brand">
      <DsIcon name="logo" size={30} stroke={1.9} />
      <span className="text-[20px] font-bold leading-tight max-[359px]:text-[18px]">MedBridge</span>
    </a>
  );
}

export default function Landing({ review = false, root = false }: { review?: boolean; root?: boolean }) {
  // M9 parity #3: the same remembered language as the workspaces ("en", "te" or "hi" only)
  const [lang, setLangState] = useState<Lang>(() => storedLang() ?? "en");
  const setLang = (l: Lang) => (rememberLang(l), setLangState(l));
  const links = landingLinks(review, root);
  // P2 (owner-approved assessment 2026-12-28, section 2): whether new accounts are open comes from the server (GET
  // /auth/options, public), never a fixed line; the review build has no sign-up and keeps its invitation line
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
  // M10 Phase 1 (FUNC-19): choosing a menu link closes the menu, so the section heading is not under it
  const menuRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const t = (k: LandingKey) => tl(lang, k);
  // M10 final: welcome.html#terms and #privacy open the Terms of Use and the Privacy Notice (legal/), any other
  // hash is a section of this page; Back to home (#top) returns here
  const [doc, setDoc] = useState<LegalDoc | null>(() => legalFromHash(window.location.hash));
  // M12: #work-with-us and #partner-with-us open the doctor and clinic forms (ApplyForm); Back to home is #top
  const [apply, setApply] = useState<ApplyKind | null>(() => applyFromHash(window.location.hash));
  useEffect(() => {
    const on = () => (setDoc(legalFromHash(window.location.hash)), setApply(applyFromHash(window.location.hash)));
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  // M12 nav fix: when the hash swaps the page (a form or a legal page opens, or Back to home returns), the new
  // page starts at its top (or at the section the hash names), not wherever the old page was scrolled to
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
  // M12 nav fix (owner 2026-12-22, live site): the three audience cards sit side by side in one row and the
  // page is only a little taller than a desktop window, so For Patients, For Doctors, For Clinics, Pricing and
  // About all scrolled to the same bottom position: after the first press nothing moved and the menu looked
  // broken. Each item now goes somewhere a person can see: Home to the top, For Patients to the common sign-in
  // page (Create account is there), For Doctors to Work with Us, For Clinics to Partner with Us, About to its
  // section. Pricing is not in the menu: no prices exist yet (M13: and no Pricing section).
  const nav: [LandingKey, string][] = landingNav(links.signIn, review ? links.signIn : links.patient);
  const btnP = `${BTN.primary} min-h-12`;
  const btnS = `${BTN.secondary} min-h-12`;
  // M13: each audience is one plain row (no card): its icon and title, a lead and the button on the left, its
  // points on the right (on a phone: title, points, then the button); rows are divided by a thin line
  // P2: the rows say what each audience gets; the one button per journey is in the journey cards under the hero
  const section = (id: string, title: LandingKey, lead: LandingKey, items: LandingKey[], icon: DsIconName) => (
    <section id={id} className="grid scroll-mt-24 gap-5 border-t border-[#ece6e8] py-9 first:border-t-0 max-md:gap-4 max-md:py-7 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] md:gap-x-10 md:gap-y-5 md:py-12" data-testid={`landing-${id}`}>
      <div className="grid content-start gap-3 md:col-start-1 md:row-start-1">
        <span className="text-[#800020]"><DsIcon name={icon} size={30} stroke={1.6} /></span>
        <h2 className="m-0 text-[24px] font-bold leading-tight text-[#1f1f22] md:text-[28px]">{t(title)}</h2>
        <p className="m-0 max-w-[460px] text-pretty text-[16px] leading-relaxed text-[#5f6166]">{t(lead)}</p>
      </div>
      <ul className="m-0 grid list-none content-start gap-x-8 gap-y-4 p-0 sm:grid-cols-2 md:col-start-2 md:row-span-2 md:row-start-1 md:pt-11">
        {items.map((k) => (
          <li key={k} className="text-pretty border-l-2 border-[#e9c9d2] pl-3.5 text-[16px] leading-snug text-[#1f1f22]">{t(k)}</li>
        ))}
      </ul>
    </section>
  );
  const story: [string, LandingKey, LandingKey][] = [
    ["Lakshmi Rao", "storyRole1", "storyText1"],
    ["Ravi Rao", "storyRole2", "storyText2"],
    ["Dr Meera Iyer", "storyRole3", "storyText3"],
  ];
  const trust: [DsIconName, LandingKey, LandingKey][] = [
    ["key", "trustMfaTitle", "trustMfa"],
    ["idcard", "trustDoctorTitle", "trustDoctor"],
    ["lock", "trustPrivateTitle", "trustPrivate"],
    ["note", "trustLogTitle", "trustLog"],
  ];
  // the doctor and clinic journeys open their own first step on the sign-in page once the server says it offers that
  // onboarding (with Google, as the sign-in page needs); until then, or when it does not, they open the Work with Us /
  // Partner with Us page, which handles every state itself (waking, its start button, its form or "not open")
  const proOff = !(pub?.professional_onboarding === true && pub?.google?.enabled === true);
  const journeys: [string, string, LandingKey, LandingKey, LandingKey, string][] = [
    ["patient", "P", "forPatientsTitle", "journeyPatient", "patientsCta", links.patient],
    ["doctor", "D", "forDoctorsTitle", "journeyDoctor", "doctorCta", proOff ? APPLY_HASH.doctor : links.doctor],
    ["clinic", "C", "forClinicsTitle", "journeyClinic", "clinicCta", proOff ? APPLY_HASH.clinic : links.clinic],
  ];
  if (doc) return <LegalPage doc={doc} lang={lang} onLang={setLang} />;
  if (apply) return <ApplyForm kind={apply} lang={lang} />;
  return (
    <div className="min-h-screen bg-white text-[#1f1f22]" id="top" lang={lang === "en" ? undefined : lang} data-testid="landing">
      <header className="sticky top-0 z-30">
        <div className="bg-[#800020]">
          {/* P2 (assessment section 13): no sideways scroll at 320 px; under 360 px the brand is a little smaller and the gaps tighter */}
          <div className="mx-auto flex min-h-[60px] max-w-[1240px] items-center gap-2 px-3.5 py-2 max-[359px]:gap-1.5 max-[359px]:px-2.5 md:px-6">
            <Logo light />
            <nav aria-label="MedBridge" className="ml-auto hidden items-center gap-0.5 xl:flex" data-testid="landing-nav">
              {nav.map(([k, h]) => (
                <a key={k} href={h} data-testid={`landing-nav-${k}`} className="inline-flex min-h-11 items-center rounded-[10px] px-3 text-[15px] font-semibold text-white hover:bg-white/15">{t(k)}</a>
              ))}
            </nav>
            <span className="ml-auto flex items-center gap-2 max-[359px]:gap-1.5 xl:ml-2">
              <label className="flex items-center gap-1">
                <select className="min-h-11 rounded-[12px] border border-white/70 bg-white px-2 text-[15px] font-semibold text-[#800020] max-sm:px-1" value={lang} onChange={(e) => setLang(e.target.value as Lang)} aria-label={t("language")} data-testid="landing-lang">
                  <option value="en">English</option>
                  <option value="te">తెలుగు</option>
                  <option value="hi">हिंदी</option>
                </select>
              </label>
              <a href={links.signIn} className="inline-flex min-h-11 items-center justify-center whitespace-nowrap rounded-[12px] border border-white bg-white px-4 text-[15px] font-semibold text-[#800020] hover:bg-[#f8edf0] max-sm:px-3 max-[359px]:px-2.5" data-testid="landing-signin">{t("signIn")}</a>
            </span>
          </div>
        </div>
        <details ref={menuRef} className="border-b border-[#e4dfe1] bg-white px-4 xl:hidden" data-testid="landing-menu">
          <summary className="flex min-h-11 cursor-pointer items-center gap-2 text-[15px] font-semibold text-[#800020]"><ShellIcon name="list" size={18} />{t("menu")}</summary>
          <nav aria-label="MedBridge" className="grid pb-2">
            {nav.map(([k, h]) => (
              <a key={k} href={h} onClick={() => menuRef.current?.removeAttribute("open")} data-testid={`landing-menu-${k}`} className="flex min-h-11 items-center rounded-[10px] px-2 text-[16px] font-semibold text-[#1f1f22] hover:bg-[#f8edf0]">{t(k)}</a>
            ))}
          </nav>
        </details>
        {/* O10: no AI-written notice in ordinary navigation */}
      </header>

      <main>
        <section className="border-b border-[#ece6e8] bg-gradient-to-b from-[#fbf6f7] to-white">
          <div className="mx-auto grid max-w-[1180px] items-center gap-10 px-4 pb-10 pt-7 max-md:gap-8 md:px-7 md:pb-12 md:pt-14 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)] xl:gap-14 xl:px-12 xl:pb-16">
            <div className="grid gap-4">
              <h1 className="m-0 max-w-[620px] text-balance text-[32px] font-bold leading-[1.12] text-[#1f1f22] md:text-[40px] xl:text-[46px]" data-testid="landing-title">{t("heroTitle")}</h1>
              <p className="m-0 max-w-[560px] text-[17px] leading-relaxed text-[#5f6166] md:text-[18px]">{t("heroLine")}</p>
              {/* P2 (owner section 2): one primary button. Sign in is only in the header; the review build, which has
                  no sign-up, keeps its Sign in here with the invitation line */}
              <div className="flex flex-wrap gap-2.5">
                {review ? (
                  <a href={links.signIn} className={btnP} data-testid="landing-hero-signin">{t("signIn")}</a>
                ) : (
                  <a href={links.start} className={`${btnP} min-w-[180px]`} data-testid="landing-hero-start">{t("getStarted")}</a>
                )}
              </div>
              {review ? (
                <p className="m-0 max-w-[560px] text-[15px] text-[#5f6166]" data-testid="landing-invite-only">{t("inviteOnly")}</p>
              ) : (
                <StatusLine status={status} lang={lang} />
              )}
              <p className="m-0 flex w-fit max-w-full items-start gap-2.5 text-[15px] text-[#1f1f22]" data-testid="landing-hero-note"><span className="text-[#800020]"><DsIcon name="shieldok" size={20} /></span>{t("heroNote")}</p>
            </div>
            <figure className="m-0 w-full max-w-[520px] xl:ml-auto" data-testid="landing-story">
              <figcaption className="mb-5 text-[18px] font-bold leading-snug text-[#1f1f22]">{t("storyTitle")}</figcaption>
              <ol className="relative m-0 grid list-none gap-5 p-0 md:gap-6 before:absolute before:bottom-5 before:left-5 before:top-5 before:w-px before:bg-[#e2c4cc]">
                {story.map(([name, role, text], i) => (
                  <li key={name} className="relative flex items-start gap-4" data-testid="landing-story-step">
                    <InitialsAvatar name={name} size={40} light={i !== 2} testId="landing-story-avatar" />
                    <span className="grid gap-0.5">
                      <span className="text-[16px] font-bold text-[#1f1f22]">{name}</span>
                      <span className="text-[14px] font-semibold text-[#800020]">{t(role)}</span>
                      <span className="mt-1 text-[16px] leading-relaxed text-[#45474c]">{t(text)}</span>
                    </span>
                  </li>
                ))}
              </ol>
              <p className="m-0 mt-5 pl-14 text-[14px] text-[#5f6166]" data-testid="landing-story-note">{t("storyNote")}</p>
            </figure>
          </div>
        </section>

        {review ? null : (
          <section className="border-b border-[#ece6e8] bg-[#faf7f8]" aria-labelledby="landing-journeys-title" data-testid="landing-journeys">
            <div className="mx-auto max-w-[1180px] px-4 py-8 md:px-7 md:py-10 xl:px-12">
              <h2 id="landing-journeys-title" className="m-0 mb-5 text-[22px] font-bold leading-tight text-[#1f1f22] md:text-[24px]">{t("journeysTitle")}</h2>
              <ul className="m-0 grid list-none gap-4 p-0 md:grid-cols-3">
                {journeys.map(([id, letter, title, body, cta, href]) => (
                  <li key={id} className="flex flex-col gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-5" data-testid={`landing-journey-${id}`}>
                    <span aria-hidden="true" className="grid h-10 w-10 place-items-center rounded-[10px] bg-[#f8edf0] text-[17px] font-bold text-[#800020]">{letter}</span>
                    <h3 className="m-0 text-[19px] font-bold leading-snug text-[#1f1f22]">{t(title)}</h3>
                    <p className="m-0 flex-1 text-[16px] leading-relaxed text-[#45474c]">{t(body)}</p>
                    <a href={href} className={`${btnS} w-full`} data-testid={`landing-journey-${id}-cta`}>{t(cta)}</a>
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}

        <div className="mx-auto max-w-[1180px] px-4 md:px-7 xl:px-12">
          {section("patients", "forPatientsTitle", "forPatientsLead", ["forPatients1", "forPatients2", "forPatients3", "forPatients4"], "folderheart")}
          {section("doctors", "forDoctorsTitle", "forDoctorsLead", ["forDoctors1", "forDoctors2", "forDoctors3", "forDoctors4"], "steth")}
          {section("clinics", "forClinicsTitle", "forClinicsLead", ["forClinics1", "forClinics2", "forClinics3"], "mapclinic")}
        </div>

        <section id="safety" className="scroll-mt-24 bg-[#faf5f6]" data-testid="landing-safety">
          <div className="mx-auto max-w-[1180px] px-4 py-10 md:px-7 md:py-16 xl:px-12">
            <h2 className="m-0 text-[24px] font-bold leading-tight text-[#1f1f22] md:text-[28px]">{t("trustTitle")}</h2>
            <p className="m-0 mt-3 max-w-[620px] text-[16px] leading-relaxed text-[#5f6166]">{t("trustLead")}</p>
            <ul className="m-0 mt-6 grid list-none gap-x-12 gap-y-6 p-0 md:mt-8 md:grid-cols-2 md:gap-y-8">
              {trust.map(([icon, title, text]) => (
                <li key={title} className="flex items-start gap-4" data-testid="landing-safety-item">
                  <span className="mt-0.5 shrink-0 text-[#800020]"><DsIcon name={icon} size={26} stroke={1.6} /></span>
                  <span className="grid gap-1">
                    <span className="text-[17px] font-bold text-[#1f1f22]">{t(title)}</span>
                    <span className="text-[16px] leading-relaxed text-[#45474c]">{t(text)}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        <section id="about" className="scroll-mt-24 bg-[#800020] text-white" data-testid="landing-about">
          <div className="mx-auto grid max-w-[1180px] gap-3 px-4 py-10 md:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] md:gap-10 md:px-7 md:py-14 xl:px-12">
            <h2 className="m-0 flex items-center gap-2.5 text-[24px] font-bold leading-tight md:text-[28px]"><DsIcon name="logo" size={28} stroke={1.8} />{t("aboutTitle")}</h2>
            <p className="m-0 max-w-[680px] text-[17px] leading-relaxed text-white">{t("aboutLine")}</p>
          </div>
        </section>
      </main>
      <footer className="border-t border-[#e4dfe1] bg-[#faf7f8]">
        <div className="mx-auto flex max-w-[1180px] flex-wrap items-center justify-between gap-3 px-4 py-6 md:px-7 xl:px-12">
          <Logo />
          {/* M14 (owner, 2026-12-23): no health disclaimer banner on the public landing page; health screens,
              Ask answers and medical information keep their own disclaimer and emergency line (SafetyFooter). */}
          <LegalLinks lang={lang} testId="landing-legal" className="w-full justify-start md:w-auto" />
        </div>
      </footer>
    </div>
  );
}

/** P2: the registration status line under Get started (role=status, so a screen reader hears the answer). */
function StatusLine({ status, lang }: { status: RegStatus; lang: Lang }) {
  const t = (k: LandingKey) => tl(lang, k);
  const words =
    status.state === "open" ? t("statusOpen").replace("{date}", status.until || "") :
    status.state === "public" ? t("statusPublic") :
    status.state === "invite" ? t("statusInvite") :
    status.state === "closed" ? t("statusClosed") :
    status.state === "unknown" ? t("statusUnknown") : t("statusChecking");
  const open = status.state === "open" || status.state === "public";
  return (
    <div className="grid gap-2">
      <p role="status" aria-live="polite" className={`m-0 flex w-fit max-w-full items-start gap-2 rounded-[10px] px-3 py-2 text-[15px] font-semibold ${open ? "bg-[#edf6ef] text-[#1d5e34]" : "bg-[#f7f3f4] text-[#45474c]"}`} data-testid="landing-status" data-state={status.state}>
        <span aria-hidden="true" className={`mt-[7px] inline-block h-2 w-2 shrink-0 rounded-full ${open ? "bg-[#1d6b3a]" : "bg-[#8a8589]"}`} />
        <span>{words}</span>
      </p>
      {status.state === "open" ? <p className="m-0 max-w-[560px] text-[15px] text-[#5f6166]" data-testid="landing-pilot-note">{t("pilotMadeUp")}</p> : null}
    </div>
  );
}
