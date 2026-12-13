// Responsive line chart drawn at the container's real pixel width, so labels stay readable on a
// phone. X is proportional to time. The shaded band follows each report's own printed range.
import { useEffect, useRef, useState } from "react";
import type { TrendPoint } from "../lib/labs";

const fmt = (v: number) => (Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : String(Math.round(v * 100) / 100));

export default function TrendChart({ points, label, fmtDate }: { points: TrendPoint[]; label: string; fmtDate: (d: string) => string }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(600);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(260, Math.floor(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const narrow = W < 480;
  const H = narrow ? 220 : 260;
  const pad = { l: narrow ? 48 : 60, r: narrow ? 24 : 36, t: 26, b: 44 };
  const vals = points.flatMap((p) => [p.value, p.refLow ?? p.value, p.refHigh ?? p.value]);
  let min = Math.min(...vals), max = Math.max(...vals);
  const span = max - min || Math.abs(max) || 1;
  min -= span * 0.2;
  max += span * 0.2;
  if (min < 0 && Math.min(...points.map((p) => p.value)) >= 0) min = 0;
  const times = points.map((p) => Date.parse(`${p.date}T00:00:00Z`));
  const t0 = Math.min(...times), t1 = Math.max(...times);
  const x = (i: number) => (points.length === 1 || t1 === t0 ? (pad.l + W - pad.r) / 2 : pad.l + ((times[i] - t0) / (t1 - t0)) * (W - pad.l - pad.r));
  const y = (v: number) => pad.t + (1 - (v - min) / (max - min)) * (H - pad.t - pad.b);
  const line = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.value).toFixed(1)}`).join("");
  const hasBand = points.length > 1 && points.every((p) => p.refLow !== null || p.refHigh !== null);
  const band = hasBand ? [...points.map((p, i) => `${x(i)},${y(p.refHigh ?? max)}`), ...points.map((p, i) => `${x(i)},${y(p.refLow ?? min)}`).reverse()].join(" ") : null;
  const ticks = [min, (min + max) / 2, max];
  // Label every date unless they would overlap. Telugu and Hindi dates are longer, so the gap
  // comes from the longest label (about 0.6 em per character at 15 px, plus space).
  const labelW = Math.max(...points.map((p) => fmtDate(p.date).length)) * 9 + 14;
  const minGap = labelW;
  const lx = (i: number) => Math.min(Math.max(x(i), labelW / 2), W - labelW / 2);
  const showDate = points.map(() => false);
  let last = -Infinity;
  points.forEach((_, i) => {
    if (lx(i) - last >= minGap) {
      showDate[i] = true;
      last = lx(i);
    }
  });
  // always show the newest date; drop the label before it if the two would touch
  const n = points.length - 1;
  if (!showDate[n]) {
    for (let k = n - 1; k > 0; k--) if (showDate[k] && lx(n) - lx(k) < minGap) showDate[k] = false;
    showDate[n] = lx(n) - lx(0) >= minGap || n === 0;
  }
  return (
    <div ref={box} className="w-full" data-testid="trend-chart">
      <svg width={W} height={H} role="img" aria-label={label} className="block max-w-full">
        {ticks.map((tk) => (
          <g key={tk}>
            <line x1={pad.l} x2={W - pad.r} y1={y(tk)} y2={y(tk)} stroke="#e5e5e7" />
            <text x={pad.l - 6} y={y(tk) + 5} textAnchor="end" fontSize="15" fill="#555b66">{fmt(tk)}</text>
          </g>
        ))}
        {band ? <polygon points={band} className="fill-accent" opacity="0.1" data-testid="ref-band" /> : null}
        {points.map((p, i) => (
          <g key={`r${i}`}>
            {p.refHigh !== null ? <line x1={x(i) - 12} x2={x(i) + 12} y1={y(p.refHigh)} y2={y(p.refHigh)} className="stroke-accent" strokeDasharray="3 3" /> : null}
            {p.refLow !== null ? <line x1={x(i) - 12} x2={x(i) + 12} y1={y(p.refLow)} y2={y(p.refLow)} className="stroke-accent" strokeDasharray="3 3" /> : null}
          </g>
        ))}
        {points.length > 1 ? <path d={line} fill="none" stroke="#1d1d1f" strokeWidth="2.5" /> : null}
        {points.map((p, i) => (
          <g key={`${p.date}-${i}`}>
            <circle cx={x(i)} cy={y(p.value)} r="7" fill={p.flag === "high" ? "#873b46" : p.flag === "low" ? "#e6c9ce" : "#fff"} style={p.flag === "high" ? { fill: "var(--color-accent)" } : undefined} stroke="#1d1d1f" strokeWidth="2" />
            <text x={x(i)} y={y(p.value) - 13} textAnchor="middle" fontSize="16" fontWeight="600" fill="#1d1d1f" stroke="#fff" strokeWidth="4" paintOrder="stroke" data-testid="point-label">{fmt(p.value)}</text>
            {showDate[i] ? <text x={lx(i)} y={H - 16} textAnchor="middle" fontSize="15" fill="#555b66">{fmtDate(p.date)}</text> : null}
          </g>
        ))}
      </svg>
    </div>
  );
}
