// M10 Phase 2a (AUTH-REPORT section 9 item 1): the page Google sends a doctor back to after "Connect Google
// Calendar" (SAAS_GCAL_REDIRECT_URI = <site>/gcal/callback/). It reads `code` and `state` from the address,
// takes them out of the address bar and history at once, and hands them to
// POST /api/v2/integrations/google-calendar/callback with the doctor's own session (the server checks the
// single-use state, the doctor role and the authenticator). The code is never logged or kept.
import { useEffect, useRef, useState } from "react";
import { HttpClient } from "../http";
import { pageLang } from "../networkError";
import { ApiError } from "../types";
import { BrandMark, LoadingState, Note, SuccessState } from "../ds/components";
import { BTN } from "../ds/tokens";
import { at, type AuthKey } from "./authText";
import { callbackParams, doctorTenant } from "./gcalParams";

export function GcalCallback({ client = new HttpClient(), search = window.location.search }: { client?: Pick<HttpClient, "resume" | "me" | "request" | "mfaState">; search?: string }) {
  const lang = pageLang();
  const [result, setResult] = useState<AuthKey | "working">("working");
  const once = useRef(false);
  useEffect(() => {
    if (once.current) return;
    once.current = true;
    const params = callbackParams(search);
    // the code leaves the address bar and the history entry before anything else happens
    window.history.replaceState(null, "", window.location.pathname);
    (async () => {
      if (!params) return setResult("gcalFailed");
      if ("error" in params) return setResult("gcalDenied");
      try {
        if (!(await client.resume()) || client.mfaState !== "done") return setResult("gcalSignIn");
        const tenant = doctorTenant(await client.me());
        if (!tenant) return setResult("gcalSignIn");
        await client.request("POST", "/integrations/google-calendar/callback", { code: params.code, state: params.state }, tenant);
        setResult("gcalOk");
      } catch (e) {
        setResult(e instanceof ApiError && (e.status === 401 || e.status === 403) ? "gcalSignIn" : "gcalFailed");
      }
    })();
  }, [client, search]);
  return (
    <main className="min-h-screen bg-white md:bg-[#faf7f8] md:py-10" data-testid="gcal-callback">
      <div className="mx-auto grid w-full max-w-[460px] justify-items-center gap-4 px-5 pb-10 pt-7 text-center md:rounded-[18px] md:border md:border-[#e4dfe1] md:bg-white md:px-9 md:py-8">
        <BrandMark size={60} />
        <h1 className="m-0 text-[22px] font-bold">{at(lang, "gcalTitle")}</h1>
        {result === "working" ? <LoadingState text={at(lang, "gcalWorking")} testId="gcal-working" /> : result === "gcalOk" ? <SuccessState title={at(lang, "gcalTitle")} text={at(lang, "gcalOk")} testId="gcal-ok" /> : <div className="w-full text-left" role="alert" data-testid="gcal-result"><Note icon={result === "gcalDenied" ? "info" : "alert"}>{at(lang, result)}</Note></div>}
        {result !== "working" ? <a href="/" className={`${BTN.secondary} w-full`} data-testid="gcal-back">{at(lang, "gcalBack")}</a> : null}
      </div>
    </main>
  );
}
