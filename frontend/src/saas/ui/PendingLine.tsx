// UAT 2026-12-19 (owner item 2): the "Working on it" line of ui/pendingSubmit.ts. After WAKING_MS it says
// why it may take long: the review API runs on a free host that sleeps after 15 minutes without use, and
// its first answer after that waits for the server to start (measured in SCHED-REPORT.md). Only words: the
// request itself is not repeated or cut short.
import { useEffect, useState } from "react";
import { pendingText } from "./pendingSubmit";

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
