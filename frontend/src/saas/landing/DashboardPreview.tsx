// M12 follow-up (owner 2026-12-22 21:56 CST): the landing hero shows a preview of the real patient Home, drawn
// with the same design-system parts the patient workspace uses (Row, InitialsAvatar, DsIcon, Tag; the Home
// tile look and its words from patient/v2/text.ts), filled with made-up data. It replaces the drawn phone of
// grey bars, which read as a page still loading. Decorative: one label for screen readers (role="img"), the
// parts inside are hidden from them, nothing in it can be pressed, and it makes no network call.
import { DsIcon, InitialsAvatar, Row, Tag } from "../ds/components";
import { type DsIconName } from "../ds/iconPaths";
import { type Lang } from "../shell/i18n";
import { td } from "../shell/dashText";
import { vt } from "../patient/v2/text";
import { tl } from "./landingText";

/** The made-up patient shown in the preview (synthetic, never a real person). */
const PREVIEW_PATIENT = { name: "Anika Rao", doctor: "Dr Meera Iyer", lab: "City Lab", family: ["Ravi Rao", "Lakshmi Rao"] } as const;

function MiniTile({ icon, label }: { icon: DsIconName; label: string }) {
  // the patient Home tile (ds Tile) at preview size, as a plain box: a preview is not a button
  return (
    <span className="flex min-h-[74px] flex-col items-center justify-center gap-1.5 rounded-[12px] border border-[#e4dfe1] bg-white px-1 py-2 text-center text-[12px] font-semibold leading-tight text-[#1f1f22]">
      <span className="grid h-8 w-8 place-items-center rounded-[10px] bg-[#f8edf0] text-[#800020]"><DsIcon name={icon} size={19} /></span>
      <span className="max-w-full break-words">{label}</span>
    </span>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return <span className="mb-1.5 mt-3 block text-[13px] font-bold text-[#1f1f22] first:mt-0">{children}</span>;
}

export function DashboardPreview({ lang }: { lang: Lang }) {
  const p = PREVIEW_PATIENT;
  return (
    <figure className="m-0 mx-auto w-full max-w-[360px]" data-testid="landing-preview">
      <div role="img" aria-label={tl(lang, "previewLabel")} data-testid="landing-preview-frame" className="overflow-hidden rounded-[22px] border border-[#e4dfe1] bg-white shadow-[0_18px_40px_-24px_rgba(128,0,32,0.45)]">
        <div aria-hidden="true">
        <div className="flex items-center gap-2 bg-[#800020] px-4 py-3 text-white">
          <DsIcon name="logo" size={22} stroke={1.9} />
          <span className="text-[15px] font-bold">MedBridge</span>
          <span className="ml-auto"><InitialsAvatar name={p.name} size={30} light testId="landing-preview-avatar" /></span>
        </div>
        <div className="grid gap-0 px-3.5 pb-4 pt-3 text-left">
          <span className="block text-[17px] font-bold leading-tight text-[#1f1f22]" data-testid="landing-preview-hello">{`${td(lang, "goodMorning")}, ${p.name.split(" ")[0]}`}</span>
          <span className="mb-3 block text-[13px] text-[#5f6166]">{vt(lang, "helloLead")}</span>
          <span className="grid grid-cols-3 gap-2" data-testid="landing-preview-tiles">
            <MiniTile icon="steth" label={vt(lang, "tileBook")} />
            <MiniTile icon="folderheart" label={vt(lang, "tileRecords")} />
            <MiniTile icon="pill" label={vt(lang, "tileMeds")} />
          </span>
          <span className="mt-3 grid gap-0 text-[14px] [&_.text-\[14px\]]:text-[12.5px] [&_.text-\[16px\]]:text-[14px]" data-testid="landing-preview-rows">
            <Heading>{vt(lang, "upcoming")}</Heading>
            <Row lead={<InitialsAvatar name={p.doctor} size={34} testId="landing-preview-doctor" />} title={p.doctor} sub={`${tl(lang, "previewVisitWhen")} · ${tl(lang, "previewVideo")}`} end={<DsIcon name="video" size={20} />} testId="landing-preview-visit" />
            <Heading>{vt(lang, "recentReports")}</Heading>
            <Row icon="flask" title={vt(lang, "bloodTest", { lab: p.lab })} sub={tl(lang, "previewReportDate")} end={<Tag kind="ok">{vt(lang, "allIn")}</Tag>} testId="landing-preview-report" />
            <Heading>{vt(lang, "medsToday")}</Heading>
            <Row icon="pill" title={vt(lang, "nextAt", { t: "8:00 pm" })} sub={vt(lang, "medsN", { n: 2 })} testId="landing-preview-meds" />
            <Heading>{vt(lang, "tileFamily")}</Heading>
            <span className="flex flex-wrap gap-2" data-testid="landing-preview-family">
              {p.family.map((f) => (
                <span key={f} className="flex items-center gap-1.5 rounded-full border border-[#e4dfe1] py-1 pl-1 pr-2.5 text-[12.5px] font-semibold text-[#1f1f22]">
                  <InitialsAvatar name={f} size={24} light testId="landing-preview-member" />
                  {f}
                </span>
              ))}
            </span>
          </span>
        </div>
        </div>
      </div>
      <figcaption className="mt-2 text-center text-[14px] text-[#5f6166]" data-testid="landing-preview-caption">{tl(lang, "previewCaption")}</figcaption>
    </figure>
  );
}
