import { useState } from "react";
import type { AssistantAnswer, Backend, Lang, ReportAnalysis } from "../lib/types";
import { t } from "../demo/i18n";
import { btnGhost, btnPrimary, ErrorBox, inputCls, Loading, MachineNote, SectionTitle } from "./common";
import { ui, uif } from "./ui-strings";
import { SpeakButton, VoiceInput } from "./voice";

type Turn = { id: number; q: string; answer?: AssistantAnswer; error?: string };

function renderWithCitations(text: string, prefix: string, lang: Lang) {
  const parts = text.split(/(\[\d+\])/g);
  return parts.map((p, i) => {
    const m = /^\[(\d+)\]$/.exec(p);
    return m ? (
      <a key={i} href={`#${prefix}cite-${m[1]}`} className="mx-0.5 align-super text-[12px] font-semibold text-accent no-underline hover:underline" aria-label={`${ui("sources", lang)} ${m[1]}`}>
        [{m[1]}]
      </a>
    ) : (
      <span key={i}>{p}</span>
    );
  });
}

export function AnswerCard({ a, lang, idPrefix }: { a: AssistantAnswer; lang: Lang; idPrefix: string }) {
  const urgent = a.kind === "emergency";
  // The language the answer text is actually in, so voice output picks the matching voice.
  const textLang: Lang = a.answer_lang ?? (a.machine_translated || a.kind !== "answer" ? lang : "en");
  return (
    <article data-testid="answer" data-kind={a.kind} className={`rounded-[14px] border p-5 md:p-6 ${urgent ? "border-accent bg-accent-soft" : "border-line bg-white"}`} aria-live="polite">
      {urgent ? (
        <div role="alert" data-testid="emergency" className="text-[17px] leading-[1.6] text-ink md:text-[18px]">
          <p className="text-[19px] font-semibold text-accent">⚠ {t("emergency_title", lang)}</p>
          <p className="mt-2 font-medium">{t("emergency_body", lang)}</p>
          <p className="mt-3 flex flex-wrap gap-2">
            <a href="tel:911" className={btnPrimary} data-testid="call-911">
              {ui("call_911", lang)}
            </a>
            <a href="tel:112" className={btnPrimary} data-testid="call-112">
              {ui("call_112", lang)}
            </a>
            <a href="tel:108" className={btnGhost}>
              {ui("call_108", lang)}
            </a>
            <a href="tel:988" className={btnGhost}>
              {ui("call_988", lang)}
            </a>
            <a href="tel:14416" className={btnGhost}>
              {ui("call_14416", lang)}
            </a>
          </p>
        </div>
      ) : (
        <div className="whitespace-pre-line text-[16px] leading-[1.7] text-ink md:text-[17px]" lang={textLang} data-testid="answer-text">
          {renderWithCitations(a.answer, idPrefix, lang)}
        </div>
      )}
      <MachineNote lang={a.machine_translated && textLang !== "en" ? lang : "en"} />
      {a.recorded ? (
        <p className="mt-3 text-[13.5px] text-muted" data-testid="recorded-label">
          {ui("recorded_label", lang)}: {a.recorded.model} ({a.recorded.provider}), {a.recorded.at.slice(0, 10)}. {textLang !== "en" ? `${uif("recorded_translated", lang, { model: a.recorded.model })} ` : ""}
          {ui("recorded_note", lang)}
        </p>
      ) : null}
      {a.origin === "topic" && a.topic ? (
        <p className="mt-3 text-[13.5px] text-muted" data-testid="topic-label">
          {uif("topic_label", lang, { alias: a.topic.alias })} {ui("recorded_note", lang)}
        </p>
      ) : null}
      {a.kind !== "emergency" ? (
        <div className="mt-4">
          <SpeakButton text={a.answer} lang={textLang} />
        </div>
      ) : null}
      {a.citations.length ? (
        <div className="mt-5 border-t border-line pt-4">
          <h3 className="text-[15px] font-semibold text-ink">{ui("sources", lang)}</h3>
          <ol className="mt-2 space-y-2">
            {a.citations.map((c) => (
              <li key={c.n} id={`${idPrefix}cite-${c.n}`} className="text-[15px] leading-[1.5]">
                <span className="font-semibold text-accent">[{c.n}]</span>{" "}
                <a href={c.url} target="_blank" rel="noopener noreferrer" className="text-ink underline decoration-ink/30 underline-offset-2 hover:text-accent" data-testid="citation">
                  {c.title}
                </a>
                {c.section ? <span className="text-muted">, {c.section}</span> : null}
                <span className="block text-[13px] text-muted">{ui("medlineplus_credit", lang)}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {a.removed.length ? (
        <details className="mt-4 text-[14.5px]">
          <summary className="cursor-pointer text-muted">
            {ui("removed_claims", lang)} ({a.removed.length})
          </summary>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
            {a.removed.map((s, i) => (
              <li key={i}>
                <s>{s.text}</s>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {a.steps.length ? (
        <details className="mt-3 text-[14.5px]" data-testid="steps">
          <summary className="cursor-pointer text-muted">{ui("how_answered", lang)}</summary>
          <ol className="mt-2 space-y-1.5">
            {a.steps.map((s, i) => (
              <li key={i} className="grid grid-cols-[92px_1fr] gap-2">
                <span className="font-medium text-ink">{s.node}</span>
                <span className="text-muted">
                  {s.detail}
                  {s.ms ? ` · ${s.ms} ms` : ""}
                </span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      <p className="mt-4 text-[13.5px] text-muted">{a.disclaimer}</p>
    </article>
  );
}

export default function Assistant({ backend, lang, report }: { backend: Backend; lang: Lang; report: ReportAnalysis | null }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);

  const ask = async (question: string) => {
    const text = question.trim();
    if (text.length < 2 || busy) return;
    const id = Date.now();
    setTurns((ts) => [{ id, q: text }, ...ts]);
    setQ("");
    setBusy(true);
    try {
      const answer = await backend.ask(text, lang, report?.values ?? null);
      setTurns((ts) => ts.map((x) => (x.id === id ? { ...x, answer } : x)));
    } catch (e) {
      setTurns((ts) => ts.map((x) => (x.id === id ? { ...x, error: (e as Error).message } : x)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="ask-title">
      <SectionTitle id="ask-title">{ui("tab_assistant", lang)}</SectionTitle>
      {report ? (
        <p className="mt-2 rounded-md bg-panel px-3 py-2 text-[14.5px] text-ink" data-testid="report-linked">
          {ui("report_linked", lang)}
        </p>
      ) : null}
      <form
        className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(q);
        }}
      >
        <label htmlFor="mb-question" className="sr-only">
          {ui("ask_placeholder", lang)}
        </label>
        <input id="mb-question" data-testid="question-input" className={inputCls} value={q} maxLength={1000} onChange={(e) => setQ(e.target.value)} placeholder={ui("ask_placeholder", lang)} autoComplete="off" />
        <div className="flex gap-2">
          <button type="submit" className={btnPrimary} disabled={busy || q.trim().length < 2}>
            {ui("ask_button", lang)}
          </button>
          <VoiceInput lang={lang} onText={(text) => void ask(text)} />
        </div>
      </form>
      <div className="mt-4">
        <p className="text-[14px] text-muted">{ui("try_these", lang)}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {backend.suggestions(lang).map((s) => (
            <button key={s} type="button" className={btnGhost} onClick={() => void ask(s)} disabled={busy} data-testid="suggestion">
              {s}
            </button>
          ))}
        </div>
      </div>
      <div className="mt-6 space-y-6">
        {turns.map((turn) => (
          <div key={turn.id} data-testid="turn">
            <p className="mb-2 text-[15px] font-medium text-ink">
              <span className="text-muted">{ui("question_prefix", lang)} </span>
              {turn.q}
            </p>
            {turn.answer ? <AnswerCard a={turn.answer} lang={lang} idPrefix={`t${turn.id}-`} /> : turn.error ? <ErrorBox message={turn.error} lang={lang} /> : <Loading text={ui("thinking", lang)} />}
          </div>
        ))}
      </div>
    </section>
  );
}
