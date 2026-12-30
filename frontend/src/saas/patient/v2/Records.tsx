// M10 Phase 2b, Records (p-records and its rows, owner decision O5): six rows, each its own short screen:
// Reports (p-reports, p-report), Results over time (p-trend), My medicines (p-medicines and its parts),
// Health Passport (p-passport, initials only, O6), Prepare for doctor visit (p-prep), Notes and care plan
// (p-notes). Upload report (p-upload, p-upload-review, p-upload-duplicate) opens from Reports and from Home;
// on a computer it offers the camera where the browser has one and the file picker always (O4). The parts
// are the restored features (M9) unchanged: reading on the device, checking every value, the database rules.
// P5.L: a seventh row, My Health Records library, only on the HTTP client (api.library) and only when the server
// serves it (GET /patient/{pid}/storage answers; 404 while SAAS_FLAG_RECORDS_LIBRARY is off). The demo keeps six.
import { useCallback, useContext, useState } from "react";
import { Button, EmptyState, Row, Rows } from "../../ds";
import { PatientCare } from "../../clinical/PatientCare";
import type { ClinicalApi } from "../../clinical/types";
import type { Lang } from "../../shell/i18n";
import { useLoad } from "../hooks";
import { istText } from "../logic";
import { MedicinesSlot } from "../MedicinesSection";
import { HistorySection } from "../HistorySection";
import { pt } from "../ptText";
import { ReportsPanel } from "../reports/ReportsPanel";
import { reportPrefill, setWdPrefill } from "../whichDoctor/fromReport";
import { RestoreCtx } from "../restoreParts";
import type { PatientApi, PatientTab, Records, Report } from "../types";
import { VisitPrepSection } from "../VisitPrepSection";
import { RecordsLibrary } from "../../records/Library";
import type { FolderKey } from "../../records/api";
import { useLibraryServed } from "../../records/served";
import { canOf } from "../../records/logic";
import { FOLDER_NAMES, rt } from "../../records/text";
import { vt } from "./text";
import { H2, Screen } from "./ui";
import { useStack } from "./useStack";

/** Screen ids keep the Phase 1 sub-tab ids (rec-tab-<id>), so Home and every link open the same place. */
export type RecScreen = "list" | "reports" | "upload" | "trend" | "medicines" | "passport" | "visit" | "care" | "library";
const SUBS: readonly RecScreen[] = ["reports", "upload", "trend", "medicines", "passport", "visit", "care", "library"];


export function RecordsTab({ api, clinical, tenant, pid, name, lang, initial, onNav, focusRx }: { api: PatientApi; clinical?: ClinicalApi; tenant: string; pid: string; name: string; lang: Lang; initial?: string; onNav: (t: PatientTab, sub?: string) => void; focusRx?: string }) {
  // P5.4 (integration): "library:<folder>" opens the library on that standard folder (Upload Prescription, Scan Medicine)
  const [initSub, initFolder] = (initial ?? "").split(":", 2);
  const want = SUBS.includes(initSub as RecScreen) && (clinical || initSub !== "passport") && (api.library || initSub !== "library") ? (initSub as RecScreen) : null;
  const startFolder = want === "library" && initFolder && initFolder in FOLDER_NAMES ? (initFolder as FolderKey) : undefined;
  // Upload from Home opens over Reports, so Back goes to the list of reports
  const nav = useStack<RecScreen>(want === "upload" ? ["list", "reports", "upload"] : want ? ["list", want] : ["list"]);
  // wire-ux 5.7: a saved report's "Which doctor to consult?" opens Which Doctor with its out-of-range values filled in
  const toWhichDoctor = useCallback((rep: Report) => {
    setWdPrefill(reportPrefill(lang, pid, rep));
    onNav("home", "which-doctor");
  }, [lang, pid, onNav]);
  const [flash, setFlash] = useState<{ msg: string; n: number } | null>(null);
  const [rec, err, reload] = useLoad<Records>(() => api.records(pid), [api, pid]);
  const restore = useContext(RestoreCtx);
  const served = useLibraryServed(api, pid);
  const s = nav.top;
  const back = nav.back;
  const sub = (id: RecScreen, title: string, body: React.ReactNode, action?: React.ReactNode) => (
    <Screen title={title} onBack={back} action={action} lang={lang} testId={`pa-rec-${id}`} tab="records">
      <div className="grid gap-4" data-testid="pa-records">{body}</div>
    </Screen>
  );
  const loading = !rec ? <p className="m-0" role={err ? "alert" : "status"} data-testid={err ? "pa-error" : undefined}>{err ?? pt(lang, "loading")}</p> : null;
  if (s === "list") {
    const rows: [RecScreen, Parameters<typeof Row>[0]["icon"], string, string][] = [
      ["reports", "file", vt(lang, "rReports"), vt(lang, "rReportsSub")],
      ["trend", "chart", vt(lang, "rTrend"), vt(lang, "rTrendSub")],
      ...(restore ? [["medicines", "pill", vt(lang, "rMeds"), vt(lang, "rMedsSub")] as [RecScreen, "pill", string, string]] : []),
      ...(clinical ? [["passport", "idcard", vt(lang, "rPassport"), vt(lang, "rPassportSub")] as [RecScreen, "idcard", string, string]] : []),
      ["visit", "clip", vt(lang, "rPrep"), vt(lang, "rPrepSub")],
      // always offered: the signed prescriptions are listed here even where the care plan part is not served
      ["care", "note", vt(lang, "rNotes"), vt(lang, "rNotesSub")],
      ...(served ? [["library", "folderheart", rt(lang, "rowTitle"), rt(lang, "rowSub")] as [RecScreen, "folderheart", string, string]] : []),
    ];
    return (
      <Screen title={vt(lang, "recordsTitle")} lang={lang} testId="pa-records-hub" tab="records">
        <div className="max-w-[760px]">
          <Rows label={vt(lang, "recordsTitle")}>
            {rows.map(([id, icon, title, subText]) => <Row key={id} icon={icon} title={title} sub={subText} onClick={() => nav.push(id)} testId={`rec-tab-${id}`} />)}
          </Rows>
        </div>
      </Screen>
    );
  }
  if (s === "reports")
    // a report saved on the Upload screen comes back here with its message (pa-reports-ok), brought into view
    return sub(
      "reports",
      vt(lang, "rReports"),
      loading ??
        (rec!.reports === null ? (
          <p className="m-0" data-testid="pa-reports-not-shared">{pt(lang, "notSharedWith", { what: vt(lang, "rReports") })}</p>
        ) : (
          <>
            {rec!.reports.length === 0 ? <EmptyState icon="file" text={pt(lang, "noReportsOwn")} action={vt(lang, "uploadTitle")} onAction={() => nav.push("upload")} testId="pa-reports-empty" /> : null}
            <ReportsPanel key={flash?.n ?? 0} api={api} pid={pid} lang={lang} reports={rec!.reports} canEdit onChanged={reload} part="list" flash={flash?.msg} onWhichDoctor={toWhichDoctor} />
          </>
        )),
      rec?.reports ? <Button small icon="upload" onClick={() => nav.push("upload")} testId="pa-reports-upload">{vt(lang, "upload")}</Button> : undefined,
    );
  if (s === "upload")
    return sub(
      "upload",
      vt(lang, "uploadTitle"),
      loading ?? (
        <div className="max-w-[640px]">
          <ReportsPanel api={api} pid={pid} lang={lang} reports={rec!.reports ?? []} canEdit onChanged={reload} part="upload" onSaved={(msg) => (setFlash((f) => ({ msg, n: (f?.n ?? 0) + 1 })), nav.reset(["list", "reports"]))} />
        </div>
      ),
    );
  if (s === "library" && api.library)
    return sub(
      "library",
      rt(lang, "title"),
      <RecordsLibrary
        api={api.library}
        pid={pid}
        startFolder={startFolder}
        lang={lang}
        can={canOf(rec?.relation === "family" ? "family" : "owner", rec?.my_scopes ?? [])}
        directory={async () => (await api.directory()).items}
      />,
    );
  if (s === "trend")
    // P5.5: the connected history under the results (HistorySection renders nothing unless the server turns it on)
    return sub(
      "trend",
      vt(lang, "rTrend"),
      loading ?? (
        <>
          <ReportsPanel api={api} pid={pid} lang={lang} reports={rec!.reports ?? []} canEdit={false} onChanged={reload} part="trend" />
          <HistorySection api={api} pid={pid} lang={lang} version={rec} />
        </>
      ),
    );
  if (s === "medicines") return sub("medicines", vt(lang, "rMeds"), <div className="max-w-[760px]"><MedicinesSlot pid={pid} lang={lang} /></div>);
  if (s === "passport" && clinical) return sub("passport", vt(lang, "rPassport"), <div className="max-w-[760px]"><PatientCare key="passport" api={clinical} tenant={tenant} pid={pid} name={name} view="passport" lang={lang} /></div>);
  if (s === "visit") return sub("visit", vt(lang, "rPrep"), <div className="max-w-[760px]"><VisitPrepSection api={api} pid={pid} lang={lang} name={name} onAddReport={() => nav.push("upload")} /></div>);
  if (s === "care")
    return sub(
      "care",
      vt(lang, "rNotes"),
      <div className="grid max-w-[760px] gap-4">
        {clinical ? <PatientCare key="care" api={clinical} tenant={tenant} pid={pid} name={name} view="care" lang={lang} focusRx={focusRx} /> : null}
        {loading}
        {rec?.prescriptions === null ? <p className="m-0" data-testid="pa-rx-not-shared">{pt(lang, "notSharedWith", { what: vt(lang, "prescriptions") })}</p> : null}
        {rec?.prescriptions ? (
          // prescriptions always have their place under Notes and care plan (M5 and M7 inventory), empty or not
          <section data-testid="pa-rx">
            <H2>{vt(lang, "prescriptions")}</H2>
            {rec.prescriptions.length ? (
              <Rows>
                {rec.prescriptions.map((x) => <Row key={x.id} icon="rx" title={pt(lang, x.items === 1 ? "rxSigned" : "rxSignedMany", { doctor: x.doctor_name, reg: x.registration, when: istText(x.signed_at), n: x.items })} testId="pa-rx-row" end={null} />)}
              </Rows>
            ) : (
              <p className="m-0 text-muted">{pt(lang, "noRx")}</p>
            )}
          </section>
        ) : null}
      </div>,
    );
  void onNav;
  return null;
}
