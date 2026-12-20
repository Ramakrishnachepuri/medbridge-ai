// UAT 2026-12-19 (owner item 2): the "Working on it" line of ui/pendingSubmit.ts. After WAKING_MS it says
// why it may take long: the review API runs on a free host that sleeps after 15 minutes without use, and
// its first answer after that waits for the server to start (measured in SCHED-REPORT.md). Only words: the
// request itself is not repeated or cut short.
import { useEffect, useState } from "react";
import { pendingText, waitText } from "./pendingSubmit";

export const WAKING_MS = 5000;
export const WAKING_TEXT = {
  en: "Still working. The server may be waking up after a quiet spell; this can take up to a minute.",
  te: "ఇంకా పని జరుగుతోంది. కొంతసేపు వాడకపోవడంతో సర్వర్ మళ్లీ మొదలవుతూ ఉండవచ్చు; దీనికి ఒక నిమిషం వరకు పట్టవచ్చు.",
  hi: "अभी काम चल रहा है। कुछ देर इस्तेमाल न होने से सर्वर फिर से शुरू हो रहा हो सकता है; इसमें एक मिनट तक लग सकता है।",
} as const;

export function PendingLine({ lang, testId }: { lang: string; testId: string }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSlow(true), WAKING_MS);
    return () => clearTimeout(t);
  }, []);
  const l = lang === "te" || lang === "hi" ? lang : "en";
  return (
    <p className="m-0 text-[15px] text-[#5f6166]" role="status" aria-live="polite" data-testid={testId} data-slow={slow ? "true" : undefined}>
      {slow ? WAKING_TEXT[l] : pendingText(l)}
    </p>
  );
}

export function Spinner() {
  return <span aria-hidden="true" className="inline-block h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none" />;
}

/**
 * A button that shows it is working (spinner, "Please wait" or `waitLabel`, aria-busy) and is off while any
 * action of its screen runs (`pending` from usePending in ui/pendingSubmit.ts). Used by the doctor visit.
 */
export function PendButton({ k, pending, lang, className, onClick, disabled, testId, children, waitLabel, type = "button" }: { k: string; pending: string | null; lang: string; className: string; onClick?: () => void; disabled?: boolean; testId?: string; children: React.ReactNode; waitLabel?: string; type?: "button" | "submit" }) {
  const mine = pending === k;
  return (
    <button type={type} className={className} disabled={disabled || pending !== null} aria-busy={mine || undefined} onClick={onClick} data-testid={testId} data-pending={mine ? "1" : undefined}>
      {mine ? <span className="inline-flex items-center gap-2"><Spinner />{waitLabel ?? waitText(lang)}</span> : children}
    </button>
  );
}
