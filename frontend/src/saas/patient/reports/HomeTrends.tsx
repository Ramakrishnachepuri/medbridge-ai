// M9 parity (design gap, patient Home): the "Recent health trends" card with the person's real results over
// time once two or more saved reports have the same test (the same trends as My health records, built
// from the same saved values on this device). Until then the plain sentence of the card.
import { useEffect, useMemo, useState } from "react";
import TrendChart from "../../../app/ui/TrendChart";
import { bQuiet } from "../../clinical/brand";
import { td } from "../../shell/dashText";
import type { Lang, PatientApi, Report } from "../types";
import { fmtDate, homeTrends, trendSentences } from "./logic";

export function HomeTrends({ api, pid, lang, onOpen }: { api: PatientApi; pid: string; lang: Lang; onOpen: () => void }) {
  const [reports, setReports] = useState<Report[] | null>(null);
  useEffect(() => {
    let live = true;
    setReports(null);
    api.records(pid).then((r) => live && setReports(r.reports ?? []), () => live && setReports([]));
    return () => {
      live = false;
    };
  }, [api, pid]);
  const trends = useMemo(() => (reports ? homeTrends(reports) : []), [reports]);
  const [key, setKey] = useState("");
  if (!reports) return <p className="m-0 text-[15px] text-muted" data-testid="pa-trends-loading">{td(lang, "trendsLoading")}</p>;
  const cur = trends.find((t) => t.key === key) ?? trends[0];
  if (!cur) return <p className="m-0 text-[15px] text-muted" data-testid="pa-trends-empty">{td(lang, "trendsEmpty")}</p>;
  const fd = (d: string) => fmtDate(d, lang);
  const lines = trendSentences(cur, lang).slice(0, 2);
  return (
    <div className="grid gap-2" data-testid="pa-home-trend" data-key={cur.key} data-points={cur.points.length}>
      {trends.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="group" aria-label={td(lang, "trendsTitle")}>
          {trends.slice(0, 4).map((t) => (
            <button key={t.key} type="button" aria-pressed={t.key === cur.key} className={`min-h-11 rounded-full border px-3 text-[14px] font-semibold ${t.key === cur.key ? "border-brand-600 bg-brand-600 text-white" : "border-brand-200 bg-white text-ink hover:border-brand-600"}`} onClick={() => setKey(t.key)} data-testid="pa-home-trend-pick">
              {t.name}
            </button>
          ))}
        </div>
      ) : null}
      <p className="m-0 text-[16px] font-semibold" data-testid="pa-home-trend-name">{cur.name} <span className="font-normal text-muted">({cur.unit || "-"})</span></p>
      <TrendChart points={cur.points} fmtDate={fd} label={`${cur.name}: ${cur.points.map((p) => `${fd(p.date)} ${p.value} ${cur.unit}`).join("; ")}`} />
      <div className="grid gap-1 text-[15px] leading-[1.5]" data-testid="pa-home-trend-text">
        {lines.map((s) => <p key={s} className="m-0">{s}</p>)}
      </div>
      <button type="button" className={`${bQuiet} justify-self-start`} onClick={onOpen} data-testid="pa-home-trend-open">{td(lang, "trendsOpen")}</button>
    </div>
  );
}
