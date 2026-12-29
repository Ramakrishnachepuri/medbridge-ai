// M10 Phase 2b, p-home (owner decision O1): six tiles (a seventh, Which Doctor, when P5.2 is on) that each open one task, then three short rows:
// the next visit, the newest report and today's medicines. Everything shown is read from the person's own
// records; a new account shows the empty lines, never sample data.
import { useContext, useEffect, useState } from "react";
import { InitialsAvatar, Note, Row, SectionHeader, SummaryRow, Tile, Tiles } from "../../ds";
import { greeting, td } from "../../shell/dashText";
import { deviceZone } from "../../shell/zone";
import { modeText, pt } from "../ptText";
import { DeviceRecordsNotice } from "../../legacy/DeviceRecords";
import { RestoreCtx } from "../restoreParts";
import { fmtDate } from "../reports/logic";
import { istText, localText } from "../logic";
import type { MedicineRow } from "../restoreTypes";
import type { Lang, PatientApi, PatientHome, PatientTab, Records } from "../types";
import { errText } from "../hooks";
import { latestReport, medicinesToday } from "./logic";
import { Screen } from "./ui";
import { vt } from "./text";
import { wt } from "../whichDoctor/text";
import { vat } from "../voiceAssistant/text";

export function HomeScreen({ api, pid, lang, onNav, onVisit }: { api: PatientApi; pid: string; lang: Lang; onNav: (t: PatientTab, sub?: string) => void; onVisit: (id: string) => void }) {
  const restore = useContext(RestoreCtx);
  const [h, setH] = useState<PatientHome | null>(null);
  const [rec, setRec] = useState<Records | null>(null);
  const [meds, setMeds] = useState<MedicineRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  // P5.2: the Which Doctor tile only when the server offers it (GET /auth/options which_doctor); never a 404 probe
  const [wd, setWd] = useState(false);
  const [va, setVa] = useState(false); // P5.V: the Voice Health Assistant tile, the same way (auth/options voice_assistant)
  useEffect(() => {
    let live = true;
    api.whichDoctorAvailable?.().then((on) => live && setWd(on), () => undefined);
    api.voiceAvailable?.().then((on) => live && setVa(on), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  useEffect(() => {
    let live = true;
    setErr(null);
    api.home(pid).then((x) => live && setH(x), (e: unknown) => live && setErr(errText(e)));
    api.records(pid).then((x) => live && setRec(x), () => live && setRec(null));
    if (restore) restore.medicines(pid).then((x) => live && setMeds(x.items), () => live && setMeds([]));
    return () => {
      live = false;
    };
  }, [api, pid, restore]);
  // M9-TZ kept: the greeting follows the person's own clock ("Good morning, Asha"; the mockup's "Hello")
  const [now] = useState(() => Date.now());
  const first = (h?.name ?? "").replace(/\s*\(.*?\)/g, "").trim().split(/\s+/)[0] ?? "";
  const n = h?.next_appointment ?? null;
  const last = latestReport(rec?.reports ?? null);
  const today = meds ? medicinesToday(meds) : null;
  const tiles = (
    <Tiles testId="pa-tiles">
      <Tile icon="steth" label={vt(lang, "tileBook")} onClick={() => onNav("bookings", "book")} testId="pa-quick-book" />
      {wd ? <Tile icon="search" label={wt(lang, "tile")} onClick={() => onNav("home", "which-doctor")} testId="pa-tile-which-doctor" /> : null}
      {va ? <Tile icon="mic" label={vat(lang, "tile")} onClick={() => onNav("home", "voice")} testId="pa-tile-voice" /> : null}
      <Tile icon="upload" label={vt(lang, "tileUpload")} onClick={() => onNav("records", "upload")} testId="pa-quick-report" />
      <Tile icon="chat" label={vt(lang, "tileAsk")} onClick={() => onNav("ask")} testId="pa-tile-ask" />
      <Tile icon="pill" label={vt(lang, "tileMeds")} onClick={() => onNav("records", "medicines")} testId="pa-quick-medicines" />
      <Tile icon="folderheart" label={vt(lang, "tileRecords")} onClick={() => onNav("records")} testId="pa-tile-records" />
      <Tile icon="users" label={vt(lang, "tileFamily")} onClick={() => onNav("sharing")} testId="pa-quick-share" />
    </Tiles>
  );
  return (
    <Screen title={greeting(lang, first, now, deviceZone())} lead={vt(lang, "helloLead")} lang={lang} testId="pa-home">
      <p className="sr-only" data-testid="pa-name">{h?.name ?? ""}</p>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] xl:gap-8">
        <div>{tiles}</div>
        <div className="grid content-start gap-0" data-testid="pa-summary">
          {err ? <p className="m-0 rounded-[12px] bg-[#fbeaea] p-3 text-[15px] text-[#a3262a]" role="alert" data-testid="pa-error">{err}</p> : null}
          <SummaryRow
            heading={vt(lang, "upcoming")}
            testId="pa-next"
            loading={!h && !err}
            empty={h && !n ? vt(lang, "noUpcoming") : undefined}
            title={n ? n.doctor_name : h ? "" : td(lang, "loading")}
            sub={
              n ? (
                <>
                  {istText(n.starts_at)} {td(lang, "indiaTime")} · {modeText(lang, n.mode)}
                  {localText(n.starts_at) ? <span className="block" data-testid="pa-local-time">{td(lang, "yourTime")} {localText(n.starts_at)}</span> : null}
                </>
              ) : undefined
            }
            lead={n ? <InitialsAvatar name={n.doctor_name} /> : undefined}
            onClick={n ? () => onVisit(n.id) : undefined}
          />
          <SummaryRow
            heading={vt(lang, "recentReports")}
            action={last ? vt(lang, "viewAll") : undefined}
            onAction={() => onNav("records", "reports")}
            testId="pa-recent"
            loading={!rec && !err}
            empty={rec && !last ? vt(lang, "noReports") : undefined}
            title={last ? (last.report.lab_name ? vt(lang, "bloodTest", { lab: last.report.lab_name }) : vt(lang, "report")) : td(lang, "loading")}
            sub={last ? `${fmtDate(last.report.report_date, lang)} · ${last.outside === 0 ? vt(lang, "allIn") : last.outside === 1 ? vt(lang, "outsideOne") : vt(lang, "outside", { n: last.outside })}` : undefined}
            icon="file"
            onClick={last ? () => onNav("records", "reports") : undefined}
          />
          {restore ? (
            <SummaryRow
              heading={vt(lang, "medsToday")}
              testId="pa-meds-today"
              empty={today && today.count === 0 ? vt(lang, "noMeds") : undefined}
              title={today ? (today.next ? vt(lang, "nextAt", { t: today.next }) : vt(lang, "noMoreToday")) : td(lang, "loading")}
              sub={today ? (today.count === 1 ? vt(lang, "medsOne") : vt(lang, "medsN", { n: today.count })) : undefined}
              icon="pill"
              onClick={() => onNav("records", "medicines")}
            />
          ) : null}
          {h && (h.emergency_waiting ?? 0) > 0 ? (
            <div className="mt-6">
              <SectionHeader title={td(lang, "emergencyAccess")} />
              <Row icon="alert" title={pt(lang, "emWaitingHome")} onClick={() => onNav("privacy", "emergency")} testId="pa-tile-emergency-waiting" />
            </div>
          ) : h && (h.emergency_notices ?? 0) > 0 ? (
            <div className="mt-6">
              <SectionHeader title={td(lang, "emergencyAccess")} />
              <Row icon="alert" title={vt(lang, "emergencyUsed")} onClick={() => onNav("privacy", "emergency")} testId="pa-tile-emergency" />
            </div>
          ) : null}
          <DeviceRecordsNotice lang={lang} onOpen={() => onNav("privacy", "device")} />
          {h && !h.in_india ? <div className="mt-6"><Note testId="pa-not-in-india">{td(lang, "notInIndia")}</Note></div> : null}
        </div>
      </div>
    </Screen>
  );
}
