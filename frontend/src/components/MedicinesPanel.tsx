import { useState } from "react";
import type { Backend, Lang, MedicinesResult, MedicineView, SourceItem } from "../lib/types";
import { btnGhost, btnPrimary, ErrorBox, inputCls, Loading, SectionTitle } from "./common";
import { ui } from "./ui-strings";

const QUICK = ["metformin", "atorvastatin", "amlodipine", "losartan", "aspirin", "levothyroxine"];

function Items({ title, items }: { title: string; items?: SourceItem[] }) {
  if (!items?.length) return null;
  return (
    <div className="mt-4">
      <h4 className="text-[15.5px] font-semibold text-ink">{title}</h4>
      <ul className="mt-1.5 space-y-2">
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

function MedicineCard({ m, lang }: { m: MedicineView; lang: Lang }) {
  return (
    <article className="rounded-[14px] border border-line bg-white p-5" data-testid="medicine-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-[19px] font-semibold capitalize text-ink">{m.name}</h3>
        <p className="text-[13px] text-muted">
          {m.origin === "live" ? "Looked up live just now" : m.origin.startsWith("cache") ? `Saved copy from ${m.fetched_at?.slice(0, 10)} (${m.origin})` : m.origin}
        </p>
      </div>
      {!m.found ? <p className="mt-2 text-[15.5px] text-ink">{m.message ?? "Not found in RxNorm or the FDA label database. Please check the spelling."}</p> : null}
      {m.ingredients?.length ? (
        <p className="mt-2 text-[15.5px] text-ink">
          <span className="font-semibold">{ui("ingredients", lang)}: </span>
          {m.ingredients.map((i) => i.text).join(", ")}
          {m.rxcui ? <span className="text-muted"> · RxNorm {m.rxcui}</span> : null}
        </p>
      ) : null}
      {m.brands?.length ? <p className="mt-1 text-[14px] text-muted">Brand names in RxNorm (US): {m.brands.slice(0, 6).join(", ")}</p> : null}
      {m.label_missing ? <p className="mt-3 rounded-md bg-panel px-3 py-2 text-[15px] text-ink">{m.label_missing}</p> : null}
      <Items title={ui("uses", lang)} items={m.sections.uses} />
      <Items title={ui("side_effects", lang)} items={m.sections.side_effects} />
      <Items title={ui("warnings", lang)} items={m.sections.warnings} />
      {m.label ? (
        <p className="mt-3 text-[13.5px] text-muted">
          FDA label used: {m.label.generic_name}
          {m.label.manufacturer ? `, ${m.label.manufacturer}` : ""}, effective {m.label.effective_time}. Labels from different makers can differ.
        </p>
      ) : null}
      {m.hidden_dose_sentences ? <p className="mt-2 text-[13.5px] text-muted">{m.hidden_dose_sentences} label sentences with dose details were hidden.</p> : null}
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

  const add = (n: string) => {
    const v = n.trim().toLowerCase();
    if (v && !names.includes(v) && names.length < 6) setNames([...names, v]);
    setDraft("");
  };
  const lookUp = async () => {
    setBusy(true);
    setError(null);
    try {
      setRes(await backend.medicines(names, lang));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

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
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Selected medicines">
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
      <button type="button" className={`${btnPrimary} mt-4`} onClick={() => void lookUp()} disabled={busy || !names.length} data-testid="lookup">
        {ui("look_up", lang)}
      </button>
      <div className="mt-6 space-y-5">
        {busy ? <Loading text="RxNav · openFDA · MedlinePlus…" /> : null}
        {error ? <ErrorBox message={error} lang={lang} /> : null}
        {res && !busy ? (
          <>
            {res.interactions.length ? (
              <article className="rounded-[14px] border border-line bg-white p-5" data-testid="interactions">
                <h3 className="text-[18px] font-semibold text-ink">{ui("interactions", lang)}</h3>
                <p className="mt-1 text-[14px] text-muted">
                  This shows what each official FDA label says about the other medicine or its drug group. It is not a complete interaction check. NLM retired the RxNav interaction service in 2024.
                </p>
                <ul className="mt-3 space-y-3">
                  {res.interactions.map((p) => (
                    <li key={`${p.a}-${p.b}`} className="border-t border-line pt-3">
                      <p className="text-[16px] font-semibold capitalize text-ink">
                        {p.a} + {p.b}
                      </p>
                      {!p.mentioned ? <p className="text-[15px] text-muted">{ui("no_mentions", lang)}</p> : null}
                      {[...p.a_label_mentions_b.map((m) => ({ ...m, owner: p.a })), ...p.b_label_mentions_a.map((m) => ({ ...m, owner: p.b }))].map((m, i) => (
                        <p key={i} className="mt-1.5 text-[15px] leading-[1.6] text-ink">
                          <span className="font-medium capitalize">{m.owner} label</span> ({m.section}, mentions “{m.matched}”): {m.text ?? <em className="text-muted">sentence hidden because it mentions doses</em>}{" "}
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
