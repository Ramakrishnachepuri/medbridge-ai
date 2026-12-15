// M9 parity #4 (v1.1.1 Layout footer): the short disclaimer and the emergency line at the foot of every
// workspace page, in the workspace language. The numbers are those of the confirmed country (the person's
// choice on this device, else the patient profile rule); not known: no number, only "local emergency services".
import { useEmergencyCountry } from "./hooks";
import { EDUCATIONAL, emergencyEdu } from "./emergency";
import type { Lang, PatientApi } from "./types";

export function SafetyFooter({ api, lang }: { api?: PatientApi; lang: Lang }) {
  const country = useEmergencyCountry(api);
  return (
    <p className="m-0 text-[14px] leading-[1.5] text-muted" role="note" data-testid="ws-footer-safety" data-country={country ?? "unknown"}>
      <span data-testid="ws-footer-disclaimer">{EDUCATIONAL[lang]}</span> <span className="font-semibold text-brand-600" data-testid="ws-footer-emergency">{emergencyEdu(country, lang)}</span>
    </p>
  );
}
