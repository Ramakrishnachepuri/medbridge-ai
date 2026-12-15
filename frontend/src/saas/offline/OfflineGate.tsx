// M9 WP-O: page content that needs the network. Offline, every button, field and picker inside is
// disabled natively (<fieldset disabled>) with a notice: nothing can be booked, changed, deleted,
// shared or prescribed, and nothing is queued for later. The fieldset is always there (display:
// contents), so going offline never redraws the page or loses what is on screen. Back online, content
// that was disabled is drawn again so it loads fresh data from the API.
import { useEffect, useRef, useState } from "react";
import { type Lang, ot } from "./offlineText";
import { useDocLang, useOnline } from "./online";

export function OfflineGate({ allow = false, lang: fixed, notice, children, testId = "offline-gate" }: { allow?: boolean; lang?: Lang; notice?: "page" | "signin"; children?: React.ReactNode; testId?: string }) {
  const doc = useDocLang();
  const lang = fixed ?? doc;
  const online = useOnline();
  const off = !online && !allow;
  const gated = useRef(false);
  const [epoch, setEpoch] = useState(0);
  useEffect(() => {
    if (off) gated.current = true;
    else if (online && gated.current) {
      gated.current = false;
      setEpoch((n) => n + 1);
    }
  }, [off, online]);
  return (
    <>
      {off ? (
        <p role="status" className="m-0 rounded-[12px] border border-brand-200 bg-brand-50 px-4 py-3 text-[16px] text-ink" data-testid={`${testId}-notice`}>
          {ot(lang, notice === "signin" ? "signInNeedsNetwork" : "needsNetwork")}
        </p>
      ) : null}
      <fieldset key={epoch} disabled={off} aria-disabled={off || undefined} className="contents" data-testid={testId} data-offline={off ? "1" : "0"}>
        {children}
      </fieldset>
    </>
  );
}
