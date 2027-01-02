// M9 parity #4 (v1.1.1 Layout footer): the short disclaimer and the emergency line at the foot of every
// workspace page, in the workspace language.
// * Patient and family: the numbers of the confirmed country (the person's choice on this device, else the
//   patient profile rule); not known: no number, only "local emergency services".
// * M16 UAT-02 (owner, 2026-12-24) replaces the next point: every workspace shows the country the person
//   confirmed on this device (a suggestion from the edge or the time zone is never used until confirmed);
//   none confirmed: no number, and the picker below the line asks. useServiceCountry is kept for the API only.
// * (before M16) UAT 2026-12-19 (owner item 5): doctor, clinic admin and platform admin: the configured service country
//   of MedBridge (GET /emergency/service, SAAS_SERVICE_COUNTRY, India by default), never a choice stored on
//   this device (a patient's Ask choice, or the frozen app's language-based suggestion, on a shared
//   browser) and never the language. While it loads, and on the in-browser demo, it is India: every clinic
//   on MedBridge is in India.
import { useEffect, useState } from "react";
import { confirmedCountry, useCountryChoice } from "../shell/prefs";
import { CountryPicker } from "./CountryPicker";
import { useProfileCountry } from "./hooks";
import { EDUCATIONAL, emergencyEdu } from "./emergency";
import { useSafetyNoticeClaimed } from "./safetyNoticeClaim";
import type { Lang, PatientApi } from "./types";

export const DEFAULT_SERVICE_COUNTRY = "IN";

/** The staff workspaces' country: the server's configured service country, else India. */
export function useServiceCountry(load?: () => Promise<string | null>): { country: string; source: "service" | "default" } {
  const [st, setSt] = useState<{ country: string; source: "service" | "default" }>({ country: DEFAULT_SERVICE_COUNTRY, source: "default" });
  useEffect(() => {
    let live = true;
    if (!load) return;
    load().then(
      (c) => live && c && setSt({ country: c, source: "service" }),
      () => undefined, // unreachable server (asleep, offline): India stays
    );
    return () => {
      live = false;
    };
  }, [load]);
  return st;
}

/** UX review (owner section 13): the short "educational only" disclaimer is for the people who read health
 * information (patient and family). Doctor, clinic admin and platform admin see the emergency line alone: the
 * full wording is in the pilot notice and the Terms, and each AI draft for a doctor keeps its own line. */
function Line({ lang, country, source, disclaimer = true }: { lang: Lang; country: string | null; source: string; disclaimer?: boolean }) {
  return (
    <p className="m-0 text-[14px] leading-[1.5] text-muted" role="note" data-testid="ws-footer-safety" data-country={country ?? "unknown"} data-source={source}>
      {disclaimer ? <><span data-testid="ws-footer-disclaimer">{EDUCATIONAL[lang]}</span> </> : null}<span className="font-semibold text-brand-600" data-testid="ws-footer-emergency">{emergencyEdu(country, lang)}</span>
    </p>
  );
}

/** M16 UAT-02: the edge's suggested country (GET /emergency/detect), asked once per page; null when none. */
export function useDetectedCountry(load?: () => Promise<string | null>): string | null {
  const [c, setC] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!load) return;
    load().then(
      (x) => live && setC(x),
      () => undefined, // not reachable: the browser time zone hint, else the person chooses
    );
    return () => {
      live = false;
    };
  }, [load]);
  return c;
}

function PersonFooter({ api, lang, profiles, detect }: { api?: PatientApi; lang: Lang; profiles?: number; detect?: () => Promise<string | null> }) {
  const choice = useCountryChoice();
  const { country: profileCountry } = useProfileCountry(api, profiles);
  const detected = useDetectedCountry(detect);
  const country = confirmedCountry(choice, profileCountry);
  // rc2: a report screen draws its own results notice (ReportSafety); the footer line is then not drawn again
  const claimed = useSafetyNoticeClaimed();
  return (
    <div className="grid gap-1.5">
      {claimed ? null : <Line lang={lang} country={country} source="person" />}
      <CountryPicker lang={lang} choice={choice} profileCountry={profileCountry} detected={detected} id="ws-footer-" />
    </div>
  );
}

/** M16 UAT-02 (owner, 2026-12-24; replaces the UAT 2026-12-19 service-country line): doctor, clinic admin and
 * platform admin also see the numbers of the country the person confirmed on this device, never India or any
 * other country by default; with none confirmed, no number and the picker asks. */
function StaffFooter({ lang, detect }: { lang: Lang; detect?: () => Promise<string | null> }) {
  const choice = useCountryChoice();
  const detected = useDetectedCountry(detect);
  const country = confirmedCountry(choice, null);
  return (
    <div className="grid gap-1.5">
      <Line lang={lang} country={country} source={country ? "person" : "unknown"} disclaimer={false} />
      <CountryPicker lang={lang} choice={choice} profileCountry={null} detected={detected} id="ws-footer-" />
    </div>
  );
}

/** `profiles`: how many profiles the person has; the patient line is read again when it changes. `detect`: the
 * edge suggestion (SaasClient.detectCountry), absent on the in-browser demo (time zone hint only). */
export function SafetyFooter({ api, lang, staff = false, profiles, detect }: { api?: PatientApi; lang: Lang; staff?: boolean; serviceCountry?: () => Promise<string | null>; profiles?: number; detect?: () => Promise<string | null> }) {
  return staff ? <StaffFooter lang={lang} detect={detect} /> : <PersonFooter api={api} lang={lang} profiles={profiles} detect={detect} />;
}
