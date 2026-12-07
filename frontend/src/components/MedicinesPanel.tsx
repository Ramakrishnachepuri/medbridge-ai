import { useRef, useState } from "react";
import type { Backend, Lang, MedicinesResult, MedicineView, SourceItem } from "../lib/types";
import { btnGhost, btnPrimary, ErrorBox, inputCls, Loading, SectionTitle } from "./common";
import { ui, uif } from "./ui-strings";

const QUICK = ["metformin", "atorvastatin", "amlodipine", "losartan", "aspirin", "levothyroxine"];

/** Marks text that comes straight from an English FDA label when another language is selected. */
function EnglishTag({ lang }: { lang: Lang }) {
  if (lang === "en") return null;
  return (
    <span className="ml-2 inline-block rounded bg-panel px-1.5 py-0.5 align-middle text-[12px] font-normal text-muted" data-testid="fda-english">
      {ui("fda_english", lang)}
    </span>
  );
}

function Items({ title, items, lang }: { title: string; items?: SourceItem[]; lang: Lang }) {
  if (!items?.length) return null;
  return (
    <div className="mt-4">
      <h4 className="text-[15.5px] font-semibold text-ink">
        {title}
        <EnglishTag lang={lang} />
      </h4>
      <ul className="mt-1.5 space-y-2" lang="en">
        {items.map((it, i) => (
          <li key={i} className="text-[15.5px] leading-[1.6] text-ink">
            {it.text}{" "}
            <a href={it.url} target="_blank" rel="noopener noreferrer" className="whitespace-nowrap text-[13.5px] text-accent underline underline-offset-2" data-testid="med-source">
              {it.source}
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

function originText(m: MedicineView, lang: Lang) {
  if (m.origin === "live") return ui("med_live", lang);
  if (m.origin.startsWith("cache")) return uif("med_cached", lang, { date: /\d{4}-\d{2}-\d{2}/.exec(m.fetched_at ?? "")?.[0] ?? "" });
  return "";
}

function MedicineCard({ m, lang }: { m: MedicineView; lang: Lang }) {
  return (
    <article className="rounded-[14px] border border-line bg-white p-5" data-testid="medicine-card" data-origin={m.origin}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[19px] font-semibold capitalize text-ink">{m.name}</h3>
        <p className="text-[13px] text-muted" data-testid="medicine-origin">
          {originText(m, lang)}
        </p>
      </div>
      {!m.found ? <p className="mt-2 text-[15.5px] text-ink">{m.origin === "missing" ? ui("med_missing", lang) : ui("med_not_found", lang)}</p> : null}
      {m.ingredients?.length ? (
        <p className="mt-2 text-[15.5px] text-ink">
          <span className="font-semibold">{ui("ingredients", lang)}: </span>
          <span lang="en">{m.ingredients.map((i) => i.text).join(", ")}</span>
          {m.rxcui ? <span className="text-muted"> · RxNorm {m.rxcui}</span> : null}
        </p>
      ) : null}
      {m.brands?.length ? (
        <p className="mt-1 text-[14px] text-muted">
          {ui("med_brands", lang)}: <span lang="en">{m.brands.slice(0, 6).join(", ")}</span>
        </p>
      ) : null}
      {m.label_missing ? <p className="mt-3 rounded-md bg-panel px-3 py-2 text-[15px] text-ink">{ui("med_label_missing", lang)}</p> : null}
      <Items title={ui("uses", lang)} items={m.sections.uses} lang={lang} />
      <Items title={ui("side_effects", lang)} items={m.sections.side_effects} lang={lang} />
      <Items title={ui("warnings", lang)} items={m.sections.warnings} lang={lang} />
      {m.label ? (
        <p className="mt-3 text-[13.5px] text-muted">
          {uif("med_label_used", lang, { name: [m.label.generic_name, m.label.manufacturer].filter(Boolean).join(", "), date: m.label.effective_time })}
        </p>
      ) : null}
      {m.hidden_dose_sentences ? <p className="mt-2 text-[13.5px] text-muted">{uif("med_hidden_dose", lang, { n: m.hidden_dose_sentences })}</p> : null}
      {m.sources.length ? (
        <div className="mt-4 border-t border-line pt-3">
          <h4 className="text-[14.5px] font-semibold text-ink">{ui("sources", lang)}</h4>
          <ul className="mt-1 space-y-1">
            {m.sources.map((s) => (
              <li key={s.url} className="text-[14px]">
                <a href={s.url} target="_blank" rel="noopener noreferrer" className="break-all text-accent underline underline-offset-2">
                  {s.name}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </article>
  );
}

export default function MedicinesPanel({ backend, lang, initial }: { backend: Backend; lang: Lang; initial?: string[] }) {
  const [names, setNames] = useState<string[]>(initial ?? ["metformin", "levothyroxine"]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [res, setRes] = useState<MedicinesResult | null>(null);
  const run = useRef(0);

  const add = (n: string) => {
    const v = n.trim().toLowerCase();
    if (v && !names.includes(v) && names.length < 6) setNames([...names, v]);
    setDraft("");
  };
  const lookUp = async () => {
    // A name typed in the box but not yet added is looked up too.
    const pending = draft.trim().toLowerCase();
    const list = pending && !names.includes(pending) ? [...names, pending].slice(0, 6) : names;
    if (list !== names) {
      setNames(list);
      setDraft("");
    }
    if (!list.length) return;
    const id = ++run.current;
    setBusy(true);
    setError(null);
    setRes(null);
    try {
      const out = await backend.medicines(list, lang);
      if (id === run.current) setRes(out);
    } catch (e) {
      if (id === run.current) setError((e as Error).message || String(e));
    } finally {
      if (id === run.current) setBusy(false);
    }
  };
  const cached = res?.medicines.filter((m) => m.origin !== "live") ?? [];

  return (
    <section aria-labelledby="med-title">
      <SectionTitle id="med-title">{ui("med_title", lang)}</SectionTitle>
      <p className="mt-2 rounded-[10px] bg-panel px-4 py-3 text-[15px] text-ink">{ui("no_dosing", lang)}</p>
      {lang !== "en" ? <p className="mt-2 text-[14px] text-muted">{ui("english_source", lang)}</p> : null}
      <form
        className="mt-4 flex flex-col gap-2 sm:flex-row"
        onSubmit={(e) => {
          e.preventDefault();
          add(draft);
        }}
      >
        <label htmlFor="mb-med" className="sr-only">
          {ui("med_placeholder", lang)}
        </label>
        <input id="mb-med" data-testid="medicine-input" className={inputCls} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={ui("med_placeholder", lang)} maxLength={60} />
        <button type="submit" className={btnGhost} disabled={!draft.trim()}>
          {ui("add", lang)}
        </button>
      </form>
      <div className="mt-3 flex flex-wrap gap-2" aria-label={ui("selected_medicines", lang)}>
        {names.map((n) => (
          <button key={n} type="button" onClick={() => setNames(names.filter((x) => x !== n))} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-accent px-4 text-[15px] font-medium text-white" aria-label={`${ui("remove", lang)} ${n}`}>
            {n} <span aria-hidden>×</span>
          </button>
        ))}
        {QUICK.filter((q) => !names.includes(q)).map((q) => (
          <button key={q} type="button" onClick={() => add(q)} className={btnGhost}>
            + {q}
          </button>
        ))}
      </div>
      <button type="button" className={`${btnPrimary} mt-4`} onClick={() => void lookUp()} disabled={busy || (!names.length && !draft.trim())} aria-busy={busy} data-testid="lookup">
        {ui("look_up", lang)}
      </button>
      <div className="mt-6 space-y-5" aria-live="polite">
        {busy ? (
          <div data-testid="med-loading">
            <Loading text={ui("med_loading", lang)} />
          </div>
        ) : null}
        {error ? (
          <div data-testid="med-error">
            <ErrorBox message={ui("med_error", lang)} lang={lang} />
            <p className="mt-2 text-[13px] text-muted" lang="en">
              {error}
            </p>
          </div>
        ) : null}
        {res && !busy ? (
          <>
            {cached.length ? (
              <p role="status" className="rounded-[10px] border border-accent/40 bg-accent-soft px-4 py-3 text-[15px] text-ink" data-testid="med-cached-note">
                {uif("med_cached_note", lang, { names: cached.map((m) => m.name).join(", ") })}
              </p>
            ) : null}
            {res.interactions.length ? (
              <article className="rounded-[14px] border border-line bg-white p-5" data-testid="interactions">
                <h3 className="text-[18px] font-semibold text-ink">
                  {ui("interactions", lang)}
                  <EnglishTag lang={lang} />
                </h3>
                <p className="mt-1 text-[14px] text-muted">{ui("med_interactions_note", lang)}</p>
                <ul className="mt-3 space-y-3">
                  {res.interactions.map((p) => (
                    <li key={`${p.a}-${p.b}`} className="border-t border-line pt-3">
                      <p className="text-[16px] font-semibold capitalize text-ink">
                        {p.a} + {p.b}
                      </p>
                      {!p.mentioned ? <p className="text-[15px] text-muted">{ui("no_mentions", lang)}</p> : null}
                      {[...p.a_label_mentions_b.map((m) => ({ ...m, owner: p.a })), ...p.b_label_mentions_a.map((m) => ({ ...m, owner: p.b }))].map((m, i) => (
                        <p key={i} className="mt-1.5 text-[15px] leading-[1.6] text-ink">
                          <span className="font-medium capitalize">{uif("med_label_of", lang, { name: m.owner })}</span> ({m.section}, {ui("med_mentions", lang)} “{m.matched}”):{" "}
                          {m.text ? <span lang="en">{m.text}</span> : <em className="text-muted">{ui("med_dose_hidden_sentence", lang)}</em>}{" "}
                          <a href={m.url} target="_blank" rel="noopener noreferrer" className="text-[13.5px] text-accent underline underline-offset-2">
                            FDA label
                          </a>
                        </p>
                      ))}
                    </li>
                  ))}
                </ul>
              </article>
            ) : null}
            {res.medicines.map((m) => (
              <MedicineCard key={m.name} m={m} lang={lang} />
            ))}
          </>
        ) : null}
      </div>
    </section>
  );
}
