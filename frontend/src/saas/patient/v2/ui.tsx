// M10 Phase 2b: small parts of the redesigned patient screens, built from the design system (ds/). A tab
// keeps a stack of screens (list > detail > step); each screen has its own title, a back arrow on every
// subpage, and opens at the top of the page with focus on its title (as a tab change does, FUNC-05).
import { DsIcon, type DsIconName, FOCUS, ROW } from "../../ds";
import { dsT } from "../../ds/dsText";
import type { Lang } from "../../shell/i18n";

/** A screen: the title (h1, the page's one heading), the back arrow on subpages, one action on the right. */
export function Screen({ title, lead, onBack, action, children, lang, testId, tab }: { title: string; lead?: string; onBack?: () => void; action?: React.ReactNode; children: React.ReactNode; lang: Lang; testId: string; tab?: string }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-0" data-testid={testId} data-open-tab={tab}>
      <div className="mb-3.5 flex items-center gap-1.5">
        {onBack ? (
          <button type="button" onClick={onBack} aria-label={dsT(lang, "back")} className={`-ml-2 inline-grid h-11 w-11 shrink-0 place-items-center rounded-full text-[#1f1f22] hover:bg-[#f8edf0] ${FOCUS}`} data-testid="pa-back">
            <DsIcon name="chevl" size={26} />
          </button>
        ) : null}
        <h1 id="ws-page-title" tabIndex={-1} className="m-0 min-w-0 flex-1 text-[23px] font-bold leading-tight text-[#1f1f22] outline-none md:text-[26px]" data-testid="page-title">{title}</h1>
        {action ? <div className="shrink-0">{action}</div> : null}
      </div>
      {lead ? <p className="-mt-2 mb-4 text-[15px] text-[#5f6166] md:text-[16px]" data-testid="page-purpose">{lead}</p> : null}
      {children}
    </div>
  );
}

/** A narrow column for forms and detail pages on wide screens (the mockups' .narrow). */
export function Narrow({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`grid w-full max-w-[640px] gap-0 ${className}`}>{children}</div>;
}

/** Label and value pairs (the mockups' .kv), for a visit or a booking to check. */
export function KV({ rows, testId }: { rows: { k: string; label: string; value: React.ReactNode }[]; testId?: string }) {
  return (
    <dl className="m-0 grid rounded-[12px] border border-[#e4dfe1] bg-white" data-testid={testId}>
      {rows.map((r, i) => (
        <div key={r.k} className={`grid grid-cols-[minmax(6.5rem,auto)_minmax(0,1fr)] gap-3 px-3.5 py-3 text-[15px] ${i ? "border-t border-[#efeaec]" : ""}`} data-testid={`pa-kv-${r.k}`}>
          <dt className="text-[#5f6166]">{r.label}</dt>
          <dd className="m-0 font-semibold text-[#1f1f22]">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * A row with its own button on the right (Book, Rebook, Stop): the row's main part opens the item when
 * `onOpen` is given; the right button is a separate control (never a button inside a button).
 */
export function ActionRow({ title, sub, icon, lead, end, onOpen, dim, testId, data }: { title: React.ReactNode; sub?: React.ReactNode; icon?: DsIconName; lead?: React.ReactNode; end?: React.ReactNode; onOpen?: () => void; dim?: boolean; testId?: string; data?: Record<string, string> }) {
  const body = (
    <>
      {lead ?? (icon ? <span className="text-[#800020]"><DsIcon name={icon} /></span> : null)}
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-semibold leading-snug">{title}</span>
        {sub ? <span className="mt-0.5 block text-[14px] leading-snug text-[#5f6166]">{sub}</span> : null}
      </span>
      {onOpen && !end ? <span className="text-[#5f6166]"><DsIcon name="chevr" size={22} /></span> : null}
    </>
  );
  return (
    <div className={`${ROW} ${dim ? "opacity-60" : ""} !gap-2 !py-2.5`} data-testid={testId} {...Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [`data-${k}`, v]))}>
      {onOpen ? (
        <button type="button" onClick={onOpen} className={`-my-1 flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-[10px] text-left ${FOCUS}`} data-testid={testId ? `${testId}-open` : undefined}>
          {body}
        </button>
      ) : (
        <span className="flex min-h-11 min-w-0 flex-1 items-center gap-3">{body}</span>
      )}
      {end ? <span className="flex shrink-0 items-center gap-2">{end}</span> : null}
    </div>
  );
}

/** A heading inside a screen (the mockups' h2). */
export function H2({ children, action, id }: { children: React.ReactNode; action?: React.ReactNode; id?: string }) {
  return (
    <div className="mb-2.5 mt-6 flex items-baseline justify-between gap-2.5 first:mt-0">
      <h2 id={id} className="m-0 text-[18px] font-bold leading-tight text-[#1f1f22]">{children}</h2>
      {action}
    </div>
  );
}

/** A hint line under a part (the mockups' .hint). */
export function Hint({ children, className = "", testId }: { children: React.ReactNode; className?: string; testId?: string }) {
  return <p className={`mb-0 mt-2 text-[13.5px] text-[#5f6166] ${className}`} data-testid={testId}>{children}</p>;
}

/** An on/off switch row (what a family member can see). */
export function SwitchRow({ label, on, onChange, testId }: { label: string; on: boolean; onChange: (v: boolean) => void; testId?: string }) {
  return (
    <label className={`${ROW} cursor-pointer`}>
      <span className="min-w-0 flex-1 text-[16px] font-semibold">{label}</span>
      <input type="checkbox" role="switch" className="peer sr-only" checked={on} onChange={(e) => onChange(e.target.checked)} data-testid={testId} />
      <span aria-hidden="true" className={`relative inline-block h-7 w-12 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#800020] peer-focus-visible:ring-offset-2 ${on ? "bg-[#800020]" : "bg-[#cfc8ca]"}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-[left] ${on ? "left-6" : "left-1"}`} />
      </span>
    </label>
  );
}

/**
 * A small label (the design system's Tag colours) that may wrap onto a second line, so a long label
 * ("Checked test doctor (not a real doctor)", a Telugu or Hindi status) never makes a phone screen wider
 * than itself next to a Book button.
 */
export function Badge({ children, kind = "plain" }: { children: React.ReactNode; kind?: "plain" | "brand" | "ok" | "warn" }) {
  const k = { plain: "bg-[#f0eeef] text-[#4a474b]", brand: "bg-[#fbe7ec] text-[#800020]", ok: "bg-[#e8f4ec] text-[#1d6b3a]", warn: "bg-[#fff4e0] text-[#8a5300]" }[kind];
  return <span className={`inline-block max-w-full rounded-[10px] px-2 py-0.5 align-[1px] text-[12.5px] font-semibold [overflow-wrap:anywhere] ${k}`}>{children}</span>;
}
