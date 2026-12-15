// M9 WP-O: on a sign-in page opened offline, a general health question can still be asked: the answer
// comes from the built-in library with red-flag emergency guidance (offlineAsk.ts). Nobody is signed in,
// so only a country this device confirmed names emergency numbers; otherwise "contact your local
// emergency services". Nothing is stored or sent.
import { useState } from "react";
import { EDUCATIONAL, emergencyEdu } from "../patient/emergency";
import { tp } from "../patient/i18n";
import { offlineCountry, offlineLibraryAnswer, type OfflineAskAnswer } from "./offlineAsk";
import { type Lang, ot } from "./offlineText";
import { useDocLang, useOnline } from "./online";

export function OfflineAnswerView({ a, lang }: { a: OfflineAskAnswer; lang: Lang }) {
  return (
    <div className={`grid gap-2 rounded-[12px] p-3 ${a.kind === "emergency" ? "border-2 border-danger bg-danger-soft" : "border border-brand-200"}`} data-testid="offline-ask-answer" data-kind={a.kind}>
      <span className="text-[14px] font-semibold text-brand-600" data-testid="offline-ask-chip">{ot(lang, "offlineChip")}</span>
      <p className="m-0 whitespace-pre-line text-[16px]" data-testid="offline-ask-text">{a.answer}</p>
      {a.citations.length ? (
        <ol className="m-0 grid gap-1 pl-5 text-[14px]" data-testid="offline-ask-citations">
          {a.citations.map((c) => (
            <li key={c.n}>[{c.n}] {c.title}{c.section ? `, ${c.section}` : ""}{c.url.startsWith("https://medlineplus.gov/") ? " (MedlinePlus)" : ""}</li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

export function OfflineAskPanel({ lang: fixed }: { lang?: Lang }) {
  const doc = useDocLang();
  const lang = fixed ?? doc;
  const online = useOnline();
  const [q, setQ] = useState("");
  const [a, setA] = useState<OfflineAskAnswer | null>(null);
  if (online) return null;
  const country = offlineCountry(undefined, null);
  return (
    <section className="mx-auto my-4 grid w-full max-w-[640px] gap-3 rounded-[16px] border border-brand-200 bg-white p-4" data-testid="offline-ask" aria-labelledby="offline-ask-title">
      <h2 id="offline-ask-title" className="m-0 text-[20px] font-semibold text-ink">{ot(lang, "askTitle")}</h2>
      <p className="m-0 text-[15px]" data-testid="offline-ask-emergency-line">{EDUCATIONAL[lang]} {emergencyEdu(country, lang)}</p>
      <form
        className="grid gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setA(offlineLibraryAnswer(q, lang, country));
        }}
      >
        <label className="grid gap-1 text-[15px] font-semibold">
          {ot(lang, "askLabel")}
          <textarea className="min-h-24 rounded-[12px] border border-brand-200 px-3 py-2 font-normal" maxLength={500} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tp(lang, "askExample")} data-testid="offline-ask-input" />
        </label>
        <button type="submit" className="inline-flex min-h-11 items-center justify-self-start rounded-[12px] bg-brand-600 px-4 text-[16px] font-semibold text-white hover:bg-brand-700 disabled:opacity-60" disabled={q.trim().length < 2} data-testid="offline-ask-submit">{ot(lang, "askButton")}</button>
      </form>
      {a ? <OfflineAnswerView a={a} lang={lang} /> : null}
    </section>
  );
}
