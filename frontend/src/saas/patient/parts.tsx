// Small shared pieces of the patient and family screens (moved out of PatientWorkspace.tsx in M9 so each
// restored feature can live in its own file): section card, chip, loading and not-shared notes (hooks in hooks.ts).
import { card } from "../clinical/brand";
import { pt } from "./ptText";
import type { Lang } from "./types";
import { Icon, type IconName } from "../clinical/Icon";


export function Section({ title, icon, children, testId, right }: { title: string; icon: IconName; children: React.ReactNode; testId: string; right?: React.ReactNode }) {
  return (
    <section className={`${card} grid gap-3`} data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[18px] font-semibold text-brand-600">
          <Icon name={icon} /> {title}
        </h2>
        {right}
      </div>
      {children}
    </section>
  );
}

export function Chip({ children, tone = "brand", testId }: { children: React.ReactNode; tone?: "brand" | "ok" | "warn" | "muted"; testId?: string }) {
  const cls = { brand: "border-brand-500 bg-brand-100 text-brand-600", ok: "border-[#2f6f4f] bg-[#eaf5ef] text-[#245a3f]", warn: "border-[#8a5a00] bg-[#fff4df] text-[#6b4600]", muted: "border-ink/20 bg-white text-muted" }[tone];
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[14px] font-semibold ${cls}`} data-testid={testId}>
      {children}
    </span>
  );
}

export function Loading({ err, lang = "en" }: { err: string | null; lang?: Lang }) {
  return err ? <p className={`${card} text-danger`} role="alert" data-testid="pa-error">{err}</p> : <p className={card}>{pt(lang, "loading")}</p>;
}

export function NotShared({ what, testId, lang = "en" }: { what: string; testId: string; lang?: Lang }) {
  return <p className="rounded-[10px] bg-brand-50 p-2 text-[15px] text-muted" data-testid={testId}>{pt(lang, "notSharedWith", { what })}</p>;
}
