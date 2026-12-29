// P5.5 connected history on My health records: one timeline of reports, signed prescriptions, medicines and
// visits (newest first), how clearly read results changed over time, and where each medicine came from.
// Shown only while the server turns it on (GET /auth/options connected_history, SAAS_FLAG_CONNECTED_HISTORY);
// the demo client has no history and shows nothing. Read only. Words: historyText.ts (EN/TE/HI); dates as
// plain words; every button is at least 44 px tall. An area the reader may not see is named as not shared.
import { useState } from "react";
import { bQuiet } from "../clinical/brand";
import { useLoad } from "./hooks";
import { Section } from "./parts";
import { ht } from "./historyText";
import { detailText, kindText, notSharedText, plainDay, sourceText, trendLines } from "./historyLogic";
import type { ConnectedHistory, Lang, PatientApi } from "./types";

type Tab = "timeline" | "trends" | "medicines";
const PAGE = 12;
const tabBtn = "inline-flex min-h-11 items-center rounded-[12px] border px-3 text-[15px] font-semibold";

/** The section, or nothing while the feature is off (or the client cannot serve it). `version` reloads it. */
export function HistorySection({ api, pid, lang, family = false, version }: { api: PatientApi; pid: string; lang: Lang; family?: boolean; version?: unknown }) {
  const hist = api.history;
  const [on] = useLoad<boolean>(() => (hist ? hist.available() : Promise.resolve(false)), [api]);
  if (!hist || on !== true) return null;
  return <HistoryBody get={() => hist.get(pid)} pid={pid} lang={lang} family={family} version={version} />;
}

function HistoryBody({ get, pid, lang, family, version }: { get: () => Promise<ConnectedHistory>; pid: string; lang: Lang; family: boolean; version?: unknown }) {
  const [h, err] = useLoad<ConnectedHistory>(get, [pid, version]);
  const [tab, setTab] = useState<Tab>("timeline");
  const [shown, setShown] = useState(PAGE);
  const title = ht(lang, family ? "title_family" : "title");
  if (!h)
    return (
      <Section title={title} icon="timeline" testId="pa-story">
        <p className={err ? "m-0 text-danger" : "m-0 text-muted"} role={err ? "alert" : undefined} data-testid={err ? "pa-story-failed" : "pa-story-loading"}>
          {ht(lang, err ? "failed" : "loading")}
        </p>
      </Section>
    );
  const notShared = notSharedText(h, lang);
  const aiNote = ht(lang, "ai_note");
  const tabs: Tab[] = ["timeline", "trends", "medicines"];
  return (
    <Section title={title} icon="timeline" testId="pa-story">
      <p className="m-0 text-[15px]">{ht(lang, "intro")}</p>
      {notShared ? <p className="m-0 rounded-[10px] bg-brand-50 p-2 text-[15px] text-muted" data-testid="pa-story-not-shared">{notShared}</p> : null}
      <div className="flex flex-wrap gap-2" role="group" aria-label={title}>
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            className={`${tabBtn} ${tab === t ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 bg-white text-ink"}`}
            onClick={() => setTab(t)}
            data-testid={`pa-story-tab-${t}`}
          >
            {ht(lang, t === "timeline" ? "tab_timeline" : t === "trends" ? "tab_trends" : "tab_medicines")}
          </button>
        ))}
      </div>
      {tab === "timeline" ? (
        h.events.length === 0 ? (
          <p className="m-0 text-muted" data-testid="pa-story-empty">{ht(lang, "empty")}</p>
        ) : (
          <>
            <ol className="m-0 grid list-none gap-2 p-0" data-testid="pa-story-events">
              {h.events.slice(0, shown).map((e, i) => (
                <li key={`${e.kind}-${e.id ?? i}-${e.date}`} className="rounded-[12px] border border-brand-200 p-3" data-testid="pa-story-event" data-kind={e.kind}>
                  <p className="m-0 text-[14px] text-muted">{plainDay(e.date, lang)}</p>
                  <p className="m-0 font-semibold">{kindText(e, lang)}</p>
                  {detailText(e, lang) ? <p className="m-0 text-[15px]">{detailText(e, lang)}</p> : null}
                  <p className="m-0 text-[14px] text-muted" data-testid="pa-story-source">{sourceText(e.source, lang)}</p>
                </li>
              ))}
            </ol>
            {h.events.length > shown ? (
              <button type="button" className={bQuiet} onClick={() => setShown(shown + PAGE)} data-testid="pa-story-more">
                {ht(lang, "show_more")}
              </button>
            ) : null}
          </>
        )
      ) : null}
      {tab === "trends" ? (
        h.trends === null ? null : h.trends.length === 0 ? (
          <p className="m-0 text-muted" data-testid="pa-story-no-trends">{ht(lang, "no_trends")}</p>
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0" data-testid="pa-story-trends">
            {h.trends.map((t) => (
              <li key={`${t.test_id ?? t.name}-${t.unit}`} className="rounded-[12px] border border-brand-200 p-3" data-testid="pa-story-trend">
                <p className="m-0 font-semibold">{t.name}</p>
                {trendLines(t, lang).map((line, i) => (
                  <p key={i} className={i === 0 ? "m-0 text-[15px] font-semibold" : "m-0 text-[15px]"}>{line}</p>
                ))}
                <ul className="m-0 mt-1 grid list-none gap-0.5 p-0 text-[14px] text-muted">
                  {[...t.points].reverse().map((p, i) => (
                    <li key={`${p.date}-${i}`}>
                      {plainDay(p.date, lang)}: {p.value_text} {t.unit}
                      {p.corrected ? `, ${ht(lang, "corrected")}` : ""}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )
      ) : null}
      {tab === "medicines" ? (
        h.medicines === null ? null : h.medicines.length === 0 ? (
          <p className="m-0 text-muted" data-testid="pa-story-no-medicines">{ht(lang, "no_medicines")}</p>
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0" data-testid="pa-story-medicines">
            {h.medicines.map((m, i) => (
              <li key={m.id ?? i} className="rounded-[12px] border border-brand-200 p-3" data-testid="pa-story-medicine" data-source={m.source}>
                <p className="m-0 font-semibold">{m.name}</p>
                {m.schedule ? <p className="m-0 text-[15px]">{m.schedule}</p> : null}
                <p className="m-0 text-[14px] text-muted">{m.start_on ? ht(lang, "since", { date: plainDay(m.start_on, lang) }) : ht(lang, "no_start")}</p>
                <p className="m-0 text-[14px] text-muted" data-testid="pa-story-source">{sourceText(m.source, lang)}</p>
              </li>
            ))}
          </ul>
        )
      ) : null}
      <p className="m-0 text-[14px] text-muted" data-testid="pa-story-note">{ht(lang, "note")}</p>
      {aiNote ? <p className="m-0 text-[13px] text-muted" data-testid="pa-story-ai-note">{aiNote}</p> : null}
    </Section>
  );
}
