// M9 parity #4 (v1.1.1 Layout footer): the short disclaimer and the emergency line at the foot of every
// workspace page, in the workspace language.
// * Patient and family: the numbers of the confirmed country (the person's choice on this device, else the
//   patient profile rule); not known: no number, only "local emergency services".
// * UAT 2026-12-19 (owner item 5): doctor, clinic admin and platform admin: the configured service country
//   of MedBridge (GET /emergency/service, SAAS_SERVICE_COUNTRY, India by default), never a choice stored on
//   this device (a patient's Ask choice, or the frozen app's language-based suggestion, on a shared
//   browser) and never the language. While it loads, and on the in-browser demo, it is India: every clinic
//   on MedBridge is in India.
import { useEffect, useState } from "react";
import { useEmergencyCountry } from "./hooks";
import { EDUCATIONAL, emergencyEdu } from "./emergency";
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

function Line({ lang, country, source }: { lang: Lang; country: string | null; source: string }) {
  return (
    <p className="m-0 text-[14px] leading-[1.5] text-muted" role="note" data-testid="ws-footer-safety" data-country={country ?? "unknown"} data-source={source}>
      <span data-testid="ws-footer-disclaimer">{EDUCATIONAL[lang]}</span> <span className="font-semibold text-brand-600" data-testid="ws-footer-emergency">{emergencyEdu(country, lang)}</span>
    </p>
  );
}

function PersonFooter({ api, lang, profiles }: { api?: PatientApi; lang: Lang; profiles?: number }) {
  const country = useEmergencyCountry(api, profiles);
  return <Line lang={lang} country={country} source="person" />;
}

function StaffFooter({ lang, serviceCountry }: { lang: Lang; serviceCountry?: () => Promise<string | null> }) {
  const { country, source } = useServiceCountry(serviceCountry);
  return <Line lang={lang} country={country} source={source} />;
}

/** `profiles`: how many profiles the person has; the patient line is read again when it changes (a new
 * patient's first profile, in India by default, gives the same 112 or 108 line every other patient sees). */
export function SafetyFooter({ api, lang, staff = false, serviceCountry, profiles }: { api?: PatientApi; lang: Lang; staff?: boolean; serviceCountry?: () => Promise<string | null>; profiles?: number }) {
  return staff ? <StaffFooter lang={lang} serviceCountry={serviceCountry} /> : <PersonFooter api={api} lang={lang} profiles={profiles} />;
}
