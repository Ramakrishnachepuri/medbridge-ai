// M10 Phase 2b, p-home (owner decision O1), P5.3 (8.1, 8.2): the ten modules in the owner's order (modules.ts), each
// shown only when it is served, then three short rows: the next visit, the newest report and today's medicines. The
// Ask MedBridge and My family tiles are gone: Ask is a menu item and Family opens from Profile, so a tile for either
// was a second way to the same place (owner s2: no duplicate navigation). A Larger text switch sits above the modules. Everything shown is read from the person's own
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
import { type ModuleId, moduleLabel, visibleModules } from "./modules";
import { TextSizeControl } from "../../shell/textSize";

export interface HomeModuleHooks {
  /** P5.4: Upload Prescription is served. */
  prescription?: boolean;
  /** P5.4: Scan Medicine is served. */
  scanMedicine?: boolean;
  /** MD: Message a Doctor is served (the same prop name as on saas-mad). */
  messaging?: boolean;
  /** P5.C: My Credits and Subscription is served (the same prop name as on saas-p5-c). */
  credits?: boolean;
  /** Opens a module whose screen lives on another branch (wired at integration). */
  onOpen?: (id: ModuleId) => void;
}

export function HomeScreen({ api, pid, lang, onNav, onVisit, prescription = false, scanMedicine = false, messaging = false, credits = false, onOpen }: { api: PatientApi; pid: string; lang: Lang; onNav: (t: PatientTab, sub?: string) => void; onVisit: (id: string) => void } & HomeModuleHooks) {
  const restore = useContext(RestoreCtx);
  const [h, setH] = useState<PatientHome | null>(null);
  const [rec, setRec] = useState<Records | null>(null);
  const [meds, setMeds] = useState<MedicineRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [recErr, setRecErr] = useState(false);
  const [tries, setTries] = useState(0); // UAT QA D1: Try again re-reads Home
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
    setH(null);
    setRecErr(false);
    api.home(pid).then((x) => live && setH(x), (e: unknown) => live && setErr(errText(e)));
    api.records(pid).then((x) => live && setRec(x), () => live && (setRec(null), setRecErr(true)));
    if (restore) restore.medicines(pid).then((x) => live && setMeds(x.items), () => live && setMeds([]));
    return () => {
      live = false;
    };
  }, [api, pid, restore, tries]);
  // M9-TZ kept: the greeting follows the person's own clock ("Good morning, Asha"; the mockup's "Hello")
  const [now] = useState(() => Date.now());
  const first = (h?.name ?? "").replace(/\s*\(.*?\)/g, "").trim().split(/\s+/)[0] ?? "";
  const n = h?.next_appointment ?? null;
  const last = latestReport(rec?.reports ?? null);
  const today = meds ? medicinesToday(meds) : null;
  const go: Record<ModuleId, () => void> = {
    upload_report: () => onNav("records", "upload"),
    upload_prescription: () => onOpen?.("upload_prescription"),
    scan_medicine: () => onOpen?.("scan_medicine"),
    records: () => onNav("records"),
    which_doctor: () => onNav("home", "which-doctor"),
    voice: () => onNav("home", "voice"),
    messages: () => onOpen?.("messages"),
    medicines: () => onNav("records", "medicines"),
    book: () => onNav("bookings", "book"),
    credits: () => onOpen?.("credits"),
  };
  // a module on another branch shows only with its hook on and a way to open it, so a tile never does nothing
  const shown = visibleModules({ which_doctor: wd, voice: va, upload_prescription: prescription && !!onOpen, scan_medicine: scanMedicine && !!onOpen, messages: messaging && !!onOpen, credits: credits && !!onOpen });
  const tiles = (
    <>
      <div className="mb-3 [@media(max-height:699px)_and_(min-width:360px)]:mb-2">
        <TextSizeControl lang={lang} testId="pa-text-size" compactShort />
      </div>
      <Tiles testId="pa-tiles">
        {shown.map((m) => <Tile key={m.id} icon={m.icon} label={moduleLabel(m, lang)} onClick={go[m.id]} testId={m.testId} />)}
      </Tiles>
    </>
  );
  return (
    <Screen title={greeting(lang, first, now, deviceZone())} lead={vt(lang, "helloLead")} lang={lang} testId="pa-home">
      <p className="sr-only" data-testid="pa-name">{h?.name ?? ""}</p>
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)] xl:gap-8">
        <div>{tiles}</div>
        <div className="grid content-start gap-0" data-testid="pa-summary">
          {err || recErr ? (
            <div className="mb-3 rounded-[12px] bg-[#fbeaea] p-3" data-testid="pa-error-box">
              <p className="m-0 text-[15px] text-[#a3262a]" role="alert" data-testid="pa-error">{err ?? vt(lang, "homeUnavailable")}</p>
              <button type="button" onClick={() => setTries((n) => n + 1)} className="mt-2 inline-flex min-h-11 items-center rounded-full border border-[#800020] bg-white px-4 text-[15px] font-semibold text-[#800020]" data-testid="pa-retry">
                {vt(lang, "homeRetry")}
              </button>
            </div>
          ) : null}
          <SummaryRow
            heading={vt(lang, "upcoming")}
            testId="pa-next"
            loading={!h && !err}
            empty={h && !n ? vt(lang, "noUpcoming") : !h && err ? vt(lang, "homeUnavailable") : undefined}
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
            loading={!rec && !err && !recErr}
            empty={rec && !last ? vt(lang, "noReports") : !rec && (err || recErr) ? vt(lang, "homeUnavailable") : undefined}
            title={last ? (last.report.lab_name ? vt(lang, "bloodTest", { lab: last.report.lab_name }) : vt(lang, "report")) : td(lang, "loading")}
            sub={last ? `${fmtDate(last.report.report_date, lang)} · ${last.outside === 0 ? vt(lang, "allIn") : last.outside === 1 ? vt(lang, "outsideOne") : vt(lang, "outside", { n: last.outside })}` : undefined}
            icon="file"
            onClick={last ? () => onNav("records", "reports") : undefined}
          />
          {restore ? (
            <SummaryRow
              heading={vt(lang, "medsToday")}
              testId="pa-meds-today"
              // owner item 6 (as for the two rows above): not pressable while today's medicines are on their way
              // (CI #547 crawl pressed the "Loading." placeholder just as it turned into the real row)
              loading={!today}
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
