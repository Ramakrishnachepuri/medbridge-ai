// P5.3 (8.5, 8.6): the Next steps block and the read-aloud button of the patient result screens (resultsText.ts
// says which screens and why on-device voices only). No em or en dashes.
import type { Lang } from "../../shell/i18n";
import { SpeakButton } from "../../voice/voice";
import { rst } from "./resultsText";

/** A Next steps heading and its lines (8.6). */
export function NextSteps({ lang, items, testId }: { lang: Lang; items: readonly string[]; testId: string }) {
  if (!items.length) return null;
  return (
    <section className="grid gap-1 text-left" data-testid={testId}>
      <h2 className="m-0 text-[17px] font-bold text-[#1f1f22]">{rst(lang, "next")}</h2>
      <ul className="m-0 grid list-disc gap-1 pl-5 text-[15px] text-[#1f1f22]">
        {items.map((s) => <li key={s}>{s}</li>)}
      </ul>
    </section>
  );
}

/** The read-aloud button of a result screen (8.5): on-device voices only (voice/voice.tsx). */
export function ReadResult({ lang, text, testId }: { lang: Lang; text: string; testId: string }) {
  return <SpeakButton text={text} lang={lang} testId={testId} />;
}
