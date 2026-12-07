import { useEffect, useState } from "react";
import type { Backend, Dashboard, Lang } from "../lib/types";
import { btnGhost, ErrorBox, FlagBadge, Loading, SectionTitle } from "./common";
import { ui } from "./ui-strings";

export default function FamilyPanel({ backend, lang, open }: { backend: Backend; lang: Lang; open: (memberId: string, tab: "timeline" | "doctor" | "medicines") => void }) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    backend
      .family()
      .then(setData)
      .catch((e) => setError((e as Error).message));
  }, [backend]);

  return (
    <section aria-labelledby="fam-title">
      <SectionTitle id="fam-title">{ui("family_title", lang)}</SectionTitle>
      <p className="mt-1 text-[15px] text-muted">{ui("fictional", lang)}</p>
      {error ? <ErrorBox message={error} lang={lang} /> : null}
      {!data && !error ? <Loading text={ui("reading", lang)} /> : null}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        {data?.members.map((m) => (
          <article key={m.id} className="flex flex-col rounded-[14px] border border-line bg-white p-5" data-testid="member-card">
            <h3 className="text-[19px] font-semibold text-ink">{m.name}</h3>
            <p className="text-[15px] text-muted">
              {m.relation} · {m.age} · {m.sex}
            </p>
            <p className="mt-3 text-[14.5px] text-ink">
              {ui("latest_report", lang)}: <span className="tabular-nums">{m.latest_date}</span> ({m.reports.length} reports)
            </p>
            <div className="mt-3">
              <p className="text-[14.5px] font-semibold text-ink">{m.attention.length ? ui("needs_attention", lang) : ui("all_in_range", lang)}</p>
              <ul className="mt-1.5 space-y-1.5">
                {m.attention.map((a) => (
                  <li key={a.test} className="flex flex-wrap items-center justify-between gap-2 text-[15px]">
                    <span>
                      {a.test}: <span className="font-semibold tabular-nums">{a.value}</span> {a.unit} <span className="text-muted">({a.range})</span>
                    </span>
                    <FlagBadge flag={a.flag} lang={lang} />
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-3">
              <p className="text-[14.5px] font-semibold text-ink">{ui("tab_medicines", lang)}</p>
              <ul className="mt-1 text-[15px] text-ink">
                {m.medicines.map((x) => (
                  <li key={x.name}>
                    {x.label} <span className="text-[13.5px] text-muted">· {x.note}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-auto flex flex-wrap gap-2 pt-4">
              <button type="button" className={btnGhost} onClick={() => open(m.id, "timeline")}>
                {ui("view_timeline", lang)}
              </button>
              <button type="button" className={btnGhost} onClick={() => open(m.id, "medicines")}>
                {ui("tab_medicines", lang)}
              </button>
              <button type="button" className={btnGhost} onClick={() => open(m.id, "doctor")}>
                {ui("make_questions", lang)}
              </button>
            </div>
          </article>
        ))}
      </div>
      {data ? <p className="mt-4 text-[13.5px] text-muted">{data.note}</p> : null}
    </section>
  );
}
