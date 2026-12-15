// M9 reports: results over time (v1 Timeline): one chart per test across the saved reports, the range
// printed on each report as a band, safe unit conversion only, and plain sentences about the change.
import { useMemo, useState } from "react";
import { catalog } from "../../../demo/parse";
import { tr, type Key } from "../../../app/i18n/strings";
import TrendChart from "../../../app/ui/TrendChart";
import { input } from "../../clinical/brand";
import type { Lang, Report } from "../types";
import { fmtDate, trendSentences, trendsOf } from "./logic";
import { rt } from "./text";

export function ReportTrends({ reports, lang }: { reports: Report[]; lang: Lang }) {
  const trends = useMemo(() => trendsOf(reports).filter((t) => t.points.length > 0), [reports]);
  // the test with the most results first, so the chart shows a line as soon as there are two reports
  const order = useMemo(() => [...trends].sort((a, b) => b.points.length - a.points.length), [trends]);
  const [key, setKey] = useState<string>("");
  const cur = order.find((t) => t.key === key) ?? order[0];
  const fd = (d: string) => fmtDate(d, lang);
  return (
    <section className="grid gap-3 rounded-[12px] border border-brand-200 p-3" data-testid="pa-trends">
      <h3 className="m-0 text-[17px] font-semibold text-brand-600">{rt(lang, "trends")}</h3>
      {!cur ? (
        <p className="m-0 text-muted" data-testid="pa-trends-empty">{rt(lang, "trendsEmpty")}</p>
      ) : (
        <>
          <label className="grid max-w-[420px] gap-1 text-[15px] font-semibold">
            {rt(lang, "chooseTest")}
            <select className={input} value={cur.key} onChange={(e) => setKey(e.target.value)} data-testid="pa-trend-test">
              {order.map((t) => (
                <option key={t.key} value={t.key}>{`${t.name} (${t.points.length})`}</option>
              ))}
            </select>
          </label>
          <div data-testid="pa-trend" data-key={cur.key}>
            <p className="m-0 text-[16px] font-semibold">
              {cur.name} <span className="font-normal text-muted">({cur.unit || "-"}) · {tr(`cat_${cur.category}` as Key, lang)}</span>
            </p>
            {cur.testId && catalog()[cur.testId] ? <p className="m-0 text-[15px] text-muted">{catalog()[cur.testId].about[lang] ?? catalog()[cur.testId].about.en}</p> : null}
            <TrendChart points={cur.points} fmtDate={fd} label={`${cur.name}: ${cur.points.map((p) => `${fd(p.date)} ${p.value} ${cur.unit}`).join("; ")}`} />
            <div className="grid gap-1 text-[15px] leading-[1.55]" data-testid="pa-trend-text">
              {trendSentences(cur, lang).map((s) => <p key={s} className="m-0">{s}</p>)}
              {cur.points.some((p) => p.converted) ? <p className="m-0 text-muted">{tr("tl_converted", lang, { unit: cur.unit })}</p> : null}
              {cur.skippedUnreadable ? <p className="m-0 text-[#6b4600]">{tr("tl_skipped_unreadable", lang, { n: cur.skippedUnreadable })}</p> : null}
              {cur.skippedUnits.map((s) => <p key={s.unit} className="m-0 text-[#6b4600]">{tr("tl_skipped_units", lang, { n: s.count, unit: s.unit, target: cur.unit })}</p>)}
              {cur.sameDateConflicts.length ? <p className="m-0 text-[#6b4600]">{tr("tl_conflict", lang, { dates: cur.sameDateConflicts.map(fd).join(", ") })}</p> : null}
              <p className="m-0 text-[14px] text-muted">{tr("tl_band", lang)}</p>
            </div>
          </div>
        </>
      )}
    </section>
  );
}
