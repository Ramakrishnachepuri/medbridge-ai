// M9 WP-O: the offline banner (EN / TE / HI) at the top of every SaaS page, the "back online" line,
// and the "update ready" line when a new version of the app shell is waiting.
import { useEffect, useRef, useState } from "react";
import { type Lang, ot } from "./offlineText";
import { useDocLang, useOnline } from "./online";
import { applyUpdate, useUpdateReady } from "./register";

export function OfflineBanner({ lang: fixed }: { lang?: Lang }) {
  const doc = useDocLang();
  const lang = fixed ?? doc;
  const online = useOnline();
  const update = useUpdateReady();
  const was = useRef(online);
  const [back, setBack] = useState(false);
  useEffect(() => {
    if (!was.current && online) setBack(true);
    if (!online) setBack(false);
    was.current = online;
  }, [online]);
  const btn = "inline-flex min-h-11 items-center rounded-[12px] border-2 border-white px-3 text-[15px] font-semibold text-white hover:bg-white/10";
  return (
    <div className="sticky top-0 z-40" data-testid="offline-region">
      {!online ? (
        <div role="status" aria-live="polite" className="bg-brand-600 px-4 py-2 text-white" data-testid="offline-banner" data-lang={lang} lang={lang === "en" ? undefined : lang}>
          <p className="m-0 text-[16px] font-semibold">{ot(lang, "title")}</p>
          <p className="m-0 text-[15px] leading-[1.5]" data-testid="offline-banner-body">{ot(lang, "body")}</p>
          {lang !== "en" ? <p className="m-0 text-[13px] opacity-90" data-testid="offline-ai-note">{ot(lang, "aiNote")}</p> : null}
        </div>
      ) : null}
      {online && back ? (
        <div role="status" aria-live="polite" className="flex flex-wrap items-center gap-2 bg-[#eaf5ef] px-4 py-2 text-[15px] text-[#245a3f]" data-testid="online-again">
          <span className="flex-1">{ot(lang, "back")}</span>
          <button type="button" className="min-h-11 rounded-[12px] border border-[#245a3f]/40 bg-white px-3 font-semibold" onClick={() => setBack(false)} data-testid="online-again-close">{ot(lang, "dismiss")}</button>
        </div>
      ) : null}
      {update ? (
        <div role="status" className="flex flex-wrap items-center gap-2 bg-brand-700 px-4 py-2 text-[15px] text-white" data-testid="update-ready">
          <span className="flex-1">{ot(lang, "updateReady")}</span>
          <button type="button" className={btn} onClick={applyUpdate} data-testid="update-reload">{ot(lang, "updateButton")}</button>
        </div>
      ) : null}
    </div>
  );
}
