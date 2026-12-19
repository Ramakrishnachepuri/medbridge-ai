// M10 batch, track RX: "Email when a new prescription is ready" (Privacy > Consents). Off by default; turning it
// on gives the email_updates consent, turning it off withdraws it (the server asks "Confirm it is you" when the
// last check is older than 5 minutes). Shown only to the person themself and only when the API serves it.
import { useEffect, useState } from "react";
import { Button, Note } from "../../ds";
import { rt } from "../../clinical/rxText";
import type { Lang } from "../../shell/i18n";
import type { PatientApi, RxEmailPref } from "../types";
import { H2 } from "./ui";

export function RxEmailSetting({ api, pid, lang }: { api: PatientApi; pid: string; lang: Lang }) {
  const [pref, setPref] = useState<RxEmailPref | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  useEffect(() => {
    let live = true;
    if (api.rxEmail)
      api.rxEmail(pid).then(
        (p) => live && setPref(p),
        () => live && setPref(null), // not the person themself, or not served: draw nothing
      );
    return () => {
      live = false;
    };
  }, [api, pid]);
  if (!api.setRxEmail || !pref) return null;
  const set = async (on: boolean) => {
    setErr(false);
    setBusy(true);
    try {
      setPref(await api.setRxEmail!(pid, on, lang));
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="mb-4 grid gap-2 rounded-[14px] border border-[#e4dfe1] bg-white p-4" data-testid="rx-email-setting" data-on={pref.on ? "1" : "0"}>
      <H2>{rt(lang, "emailTitle")}</H2>
      <p className="m-0 text-[15px]">{rt(lang, "emailLead")}</p>
      {!pref.available ? <Note testId="rx-email-unavailable">{rt(lang, "emailUnavailable")}</Note> : null}
      {pref.suppressed ? <Note testId="rx-email-bounced">{rt(lang, "emailBounced")}</Note> : null}
      <p className="m-0 text-[15px] font-semibold" data-testid="rx-email-state">{rt(lang, pref.on ? "emailOn" : "emailOffNow")}</p>
      <div>
        {pref.on ? (
          <Button kind="secondary" disabled={busy} onClick={() => void set(false)} testId="rx-email-off">{rt(lang, "turnOff")}</Button>
        ) : (
          <Button disabled={busy || !pref.available} onClick={() => void set(true)} testId="rx-email-on">{rt(lang, "turnOn")}</Button>
        )}
      </div>
      {err ? <p className="m-0 text-[14px] text-[#800020]" role="alert" data-testid="rx-email-error">{rt(lang, "emailFail")}</p> : null}
    </section>
  );
}
