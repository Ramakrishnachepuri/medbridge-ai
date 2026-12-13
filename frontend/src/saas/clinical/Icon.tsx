// One consistent inline-SVG icon set for the M2 screens, written for MedBridge in a single style
// (24 px grid, 2 px round strokes, no fill). No icon font, no external requests.
const P: Record<string, string> = {
  dashboard: "M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z",
  users: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8",
  stethoscope: "M5 3v6a5 5 0 0 0 10 0V3M10 14v2a5 5 0 0 0 10 0v-3M20 13a2 2 0 1 0 0-4 2 2 0 0 0 0 4M5 3h2M13 3h2",
  note: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h6",
  pill: "M10.5 20.5a5 5 0 0 1-7-7l6-6a5 5 0 0 1 7 7zM8.5 8.5l7 7",
  calendar: "M4 5h16v16H4zM16 3v4M8 3v4M4 10h16",
  sparkle: "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8z",
  mic: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3M19 11a7 7 0 0 1-14 0M12 18v3",
  stop: "M7 7h10v10H7z",
  shield: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4",
  bell: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a2 2 0 0 0 3.4 0",
  search: "M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16M21 21l-4.3-4.3",
  clipboard: "M9 4h6v3H9zM9 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3M8 12h8M8 16h5",
  activity: "M22 12h-4l-3 8-6-16-3 8H2",
  check: "M20 6L9 17l-5-5",
  alert: "M12 3l10 18H2zM12 10v4M12 17.5v.5",
  download: "M12 3v12M7 10l5 5 5-5M5 21h14",
  qr: "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM18 18h3v3h-3zM18 14h3M14 18v3",
  timeline: "M12 3v18M12 7h6M12 12H6M12 17h5",
  book: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5zM4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5",
  heartPulse: "M19.5 13.5L12 21l-7.5-7.5A5 5 0 0 1 12 6a5 5 0 0 1 7.5 7.5M3.5 12h4l2-3 3 6 2-3h6",
};
export type IconName = keyof typeof P;
export function Icon({ name, size = 20, className = "", label }: { name: IconName; size?: number; className?: string; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden={label ? undefined : true} role={label ? "img" : undefined} aria-label={label}>
      <path d={P[name]} />
    </svg>
  );
}
export function BrandMark({ inverted = false }: { inverted?: boolean }) {
  return (
    <span className="flex items-center gap-2" data-testid="mb-brand">
      <span className={inverted ? "text-white" : "text-brand-600"}>
        <Icon name="heartPulse" size={30} />
      </span>
      <span className="flex flex-col leading-tight">
        <span className={`text-[19px] font-bold tracking-tight ${inverted ? "text-white" : "text-brand-600"}`}>MedBridge</span>
        <span className={`text-[12px] font-medium ${inverted ? "text-white/85" : "text-muted"}`}>Powered by RSPRS AI</span>
      </span>
    </span>
  );
}
export function Initials({ name }: { name: string }) {
  const ini = name.replace(/\(.*?\)/g, "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
  return (
    <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[15px] font-bold text-brand-600" aria-hidden="true">
      {ini}
    </span>
  );
}
