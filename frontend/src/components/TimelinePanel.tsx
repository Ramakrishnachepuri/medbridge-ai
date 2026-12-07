import { useEffect, useMemo, useState } from "react";
import type { Backend, Lang, Series, Timeline } from "../lib/types";
import { ErrorBox, FlagBadge, Loading, SectionTitle } from "./common";
import { ui } from "./ui-strings";

const MEMBERS = [
  { id: "arjun", label: "Arjun (self)" },
  { id: "sita", label: "Sita (mother)" },
  { id: "venkat", label: "Venkat (father)" },
];

export function TrendChart({ s }: { s: Series }) {
  const W = 640,
    H = 260,
    pad = { l: 52, r: 48, t: 16, b: 40 };
  const pts = s.points;
  const vals = pts.flatMap((p) => [p.value, p.low ?? p.value, p.high ?? p.value]);
  let min = Math.min(...vals),
    max = Math.max(...vals);
  const span = max - min || Math.abs(max) || 1;
  min -= span * 0.25;
  max += span * 0.25;
  if (min < 0 && Math.min(...pts.map((p) => p.value)) >= 0) min = 0;
  const x = (i: number) => pad.l + (pts.length === 1 ? (W - pad.l - pad.r) / 2 : (i / (pts.length - 1)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const line = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  // reference band: one polygon following each report's own range
  const top = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.high ?? max).toFixed(1)}`);
  const bottom = pts.map((p, i) => `${x(i).toFixed(1)},${y(p.low ?? min).toFixed(1)}`).reverse();
  const band = pts.length > 1 ? `${top.join(" ")} ${bottom.join(" ")}` : null;
  const ticks = [min, (min + max) / 2, max];
  const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2));
  const desc = pts.map((p) => `${p.date}: ${p.value} ${p.unit} (${p.flag}, range ${p.range ?? "none"})`).join("; ");
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`${s.name} over time. ${desc}`} data-testid="trend-chart">
        {ticks.map((tk) => (
          <g key={tk}>
            <line x1={pad.l} x2={W - pad.r} y1={y(tk)} y2={y(tk)} stroke="#e5e5e7" />
            <text x={pad.l - 8} y={y(tk) + 4} textAnchor="end" fontSize="12" fill="#626975">
              {fmt(tk)}
            </text>
          </g>
        ))}
        {band ? <polygon points={band} fill="#873b46" opacity="0.1" data-testid="ref-band" /> : null}
        {pts.map((p, i) =>
          p.high !== null ? <line key={`h${i}`} x1={x(i) - 14} x2={x(i) + 14} y1={y(p.high)} y2={y(p.high)} stroke="#873b46" strokeDasharray="3 3" opacity="0.7" /> : null,
        )}
        {pts.map((p, i) =>
          p.low !== null ? <line key={`l${i}`} x1={x(i) - 14} x2={x(i) + 14} y1={y(p.low)} y2={y(p.low)} stroke="#873b46" strokeDasharray="3 3" opacity="0.7" /> : null,
        )}
        <path d={line} fill="none" stroke="#1d1d1f" strokeWidth="2.5" />
        {pts.map((p, i) => (
          <g key={p.date}>
            <circle cx={x(i)} cy={y(p.value)} r="6" fill={p.flag === "high" ? "#873b46" : p.flag === "low" ? "#1f4e79" : "#fff"} stroke="#1d1d1f" strokeWidth="2" />
            <text x={x(i)} y={y(p.value) - 12} textAnchor="middle" fontSize="13" fontWeight="600" fill="#1d1d1f" stroke="#fff" strokeWidth="4" paintOrder="stroke">
              {p.value}
            </text>
            <text x={x(i)} y={H - 14} textAnchor="middle" fontSize="12" fill="#626975">
              {p.date}
            </text>
          </g>
        ))}
      </svg>
    </figure>
  );
}

export default function TimelinePanel({ backend, lang, member, setMember }: { backend: Backend; lang: Lang; member: string; setMember: (m: string) => void }) {
  const [data, setData] = useState<Timeline | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [test, setTest] = useState<string>("");

  useEffect(() => {
    let live = true;
    setData(null);
    setError(null);
    backend
      .timeline(member)
      .then((d) => {
        if (!live) return;
        setData(d);
        const multi = d.series.filter((s) => s.points.length > 1);
        const firstOut = multi.find((s) => s.points.some((p) => p.flag !== "normal")) ?? multi[0];
        setTest(firstOut?.test_id ?? firstOut?.name ?? "");
      })
      .catch((e) => live && setError((e as Error).message));
    return () => {
      live = false;
    };
  }, [backend, member]);

  const series = useMemo(() => data?.series.find((s) => (s.test_id ?? s.name) === test), [data, test]);

  return (
    <section aria-labelledby="tl-title">
      <SectionTitle id="tl-title">{ui("tab_timeline", lang)}</SectionTitle>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <label className="text-[15px] text-ink">
          {ui("person", lang)}
          <select className="mt-1 block min-h-12 w-full rounded-[12px] border border-ink/25 bg-white px-3 text-[16px]" value={member} onChange={(e) => setMember(e.target.value)} data-testid="member-select">
            {MEMBERS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[15px] text-ink">
          {ui("choose_test", lang)}
          <select className="mt-1 block min-h-12 w-full rounded-[12px] border border-ink/25 bg-white px-3 text-[16px]" value={test} onChange={(e) => setTest(e.target.value)} data-testid="test-select">
            {data?.series.map((s) => (
              <option key={s.test_id ?? s.name} value={s.test_id ?? s.name}>
                {s.name} ({s.points.length})
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="mt-5">
        {error ? <ErrorBox message={error} lang={lang} /> : null}
        {!data && !error ? <Loading text={ui("reading", lang)} /> : null}
        {series ? (
          <div className="rounded-[14px] border border-line bg-white p-4 md:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[18px] font-semibold text-ink">
                {series.name} <span className="text-[15px] font-normal text-muted">({series.unit})</span>
              </h3>
              <FlagBadge flag={series.latest_flag} lang={lang} />
            </div>
            <TrendChart s={series} />
            <p className="text-[14px] text-muted">
              {ui("band_note", lang)}
              {series.change_pct != null ? ` Change from first to latest: ${series.change && series.change > 0 ? "+" : ""}${series.change} ${series.unit} (${series.change_pct > 0 ? "+" : ""}${series.change_pct}%).` : ""}
              {!series.ranges_consistent ? " The labs used different ranges on different dates." : ""}
            </p>
            <table className="mt-3 w-full text-left text-[15px]">
              <caption className="sr-only">{series.name} values</caption>
              <thead>
                <tr className="border-b border-line text-muted">
                  <th className="py-2 font-medium">Date</th>
                  <th className="py-2 font-medium">{ui("result", lang)}</th>
                  <th className="py-2 font-medium">{ui("report_range", lang)}</th>
                  <th className="py-2 font-medium">{ui("status", lang)}</th>
                </tr>
              </thead>
              <tbody>
                {series.points.map((p) => (
                  <tr key={p.date} className="border-b border-line last:border-0">
                    <td className="py-2 tabular-nums">{p.date}</td>
                    <td className="py-2 tabular-nums">
                      {p.value} {p.unit}
                    </td>
                    <td className="py-2 tabular-nums">{p.range ?? "-"}</td>
                    <td className="py-2">
                      <FlagBadge flag={p.flag} lang={lang} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>
    </section>
  );
}
