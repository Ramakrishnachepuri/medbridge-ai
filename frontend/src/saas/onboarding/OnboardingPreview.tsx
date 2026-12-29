// M13 item 6: a read-only look at the doctor or clinic workspace with sample data, for an applicant before approval.
// The rows are the synthetic people of the demo seed (db/seed: Asha, Ravi and Meena, all marked synthetic); they are
// fixed in the page, so nothing is read from or written to the server and no clinical record exists for them.
// There is no button that acts: the preview only shows how a day looks.
import type { Lang } from "../shell/i18n";
import { Button, Note } from "../ds/components";
import type { OnboardKind } from "./api";
import { onbT, type OnbKey } from "./onbText";

type Row = { time: string; who: string; reason: OnbKey; state: OnbKey };
const DAY: Row[] = [
  { time: "09:30", who: "Asha (synthetic)", reason: "pvReasonSugar", state: "pvSeen" },
  { time: "10:15", who: "Ravi (synthetic)", reason: "pvReasonHeadache", state: "pvCheckedIn" },
  { time: "11:00", who: "Meena (synthetic)", reason: "pvReasonFollow", state: "pvWaiting" },
];
const HOURS: { who: string; days: OnbKey[]; time: [string, string] }[] = [
  { who: "Dr One Synthetic", days: ["mon", "wed", "fri"], time: ["09:00", "13:00"] },
  { who: "Dr Two Synthetic", days: ["tue", "thu", "sat"], time: ["14:00", "18:00"] },
];

export function OnboardingPreview({ kind, lang, onClose, emailCode = false }: { kind: OnboardKind; lang: Lang; onClose: () => void; emailCode?: boolean }) {
  const t = (k: OnbKey) => onbT(k, lang);
  return (
    <section className="grid gap-3 rounded-[12px] border border-dashed border-[#c99aa7] bg-[#fbf6f7] p-3.5" data-testid="onb-preview" data-kind={kind} aria-label={t("previewTitle")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-full bg-white px-2.5 py-0.5 text-[14px] font-semibold text-[#800020]" data-testid="onb-preview-sample">{t("pvSample")}</span>
        <Button kind="secondary" small onClick={onClose} testId="onb-preview-close">{t("pvClose")}</Button>
      </div>
      <h3 className="m-0 text-[17px] font-semibold text-[#1f1f22]">{t(kind === "doctor" ? "pvToday" : "pvQueue")}</h3>
      <ul className="m-0 grid list-none gap-1.5 p-0">
        {DAY.map((r, i) => (
          <li key={r.who} className="grid grid-cols-[56px_1fr_auto] items-center gap-2 rounded-[10px] border border-[#e4dfe1] bg-white px-3 py-2 text-[15px]" data-testid={`onb-preview-row-${i}`}>
            <span className="font-semibold text-[#1f1f22]">{r.time}</span>
            <span className="min-w-0">
              <span className="block text-[#1f1f22]">{r.who}</span>
              <span className="block text-[14px] text-[#5f6166]">{t(r.reason)} · {t("pvInClinic")}</span>
            </span>
            <span className={r.state === "pvSeen" ? "font-semibold text-[#1d6b3a]" : "text-[#5f6166]"}>{t(r.state)}</span>
          </li>
        ))}
      </ul>
      {kind === "clinic" ? (
        <>
          <h3 className="m-0 text-[17px] font-semibold text-[#1f1f22]">{t("pvHours")}</h3>
          <ul className="m-0 grid list-none gap-1.5 p-0">
            {HOURS.map((h) => (
              <li key={h.who} className="flex flex-wrap justify-between gap-2 rounded-[10px] border border-[#e4dfe1] bg-white px-3 py-2 text-[15px]">
                <span className="text-[#1f1f22]">{h.who}</span>
                <span className="text-[#5f6166]">{h.days.map((d) => t(d)).join(", ")}: {onbT("pvSpan", lang, { a: h.time[0], b: h.time[1] })}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Note>{t(emailCode ? "pvNotePilot" : "pvNote")}</Note>
    </section>
  );
}
