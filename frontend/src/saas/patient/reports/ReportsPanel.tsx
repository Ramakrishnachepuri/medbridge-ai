// M9 reports (UAT-03, v1 parity) in My health records: add a report from a PDF, a photo, a screenshot or
// the camera (read on this device), check and correct every value, save, see results over time, and a
// plain explanation of each value in English, Telugu or Hindi with the safety lines. Kept in its own
// files so other restored features can be added to the records screen without touching these.
import { useEffect, useState } from "react";
import type { Draft } from "../../../app/lib/extract";
import { manualDraft } from "../../../app/lib/extract";
import type { Lang, PatientApi, Report } from "../types";
import { ReportReview } from "./ReportReview";
import { ReportTrends } from "./ReportTrends";
import { ReportUpload } from "./ReportUpload";
import { useEmergencyCountry } from "../hooks";
import { ReportSafety, SavedReports } from "./SavedReports";
import { REVEAL_MARGIN, ResultLine, useRevealOnMount } from "../../ui/reveal";

type Person = { name: string; sex: "female" | "male" | "other" | null };

/** The person's name and sex for the explanations (sex-specific ranges); never sent anywhere. */
function usePerson(api: PatientApi, pid: string): Person {
  const [p, setP] = useState<Person>({ name: "", sex: null });
  useEffect(() => {
    let live = true;
    (async () => {
      const own = (await api.profiles().catch(() => [])).find((x) => x.id === pid);
      if (own) return { name: own.name, sex: (own.sex as Person["sex"]) ?? null };
      const fam = (await api.people().catch(() => [])).find((x) => x.patient_id === pid);
      return { name: fam?.name ?? "", sex: null };
    })().then((x) => live && setP(x));
    return () => {
      live = false;
    };
  }, [api, pid]);
  return p;
}

/** M10 Phase 1 (FUNC-04 pattern): Home's "Add a report" opens My health records at this box, brought into view once. */
function UploadBox({ focus, children }: { focus: boolean; children: React.ReactNode }) {
  const ref = useRevealOnMount<HTMLDivElement>({ focus: false, block: "start" });
  return focus ? (
    <div ref={ref} className={REVEAL_MARGIN}>
      {children}
    </div>
  ) : (
    <>{children}</>
  );
}

/** M10 Phase 2b (O5): which part a screen shows; "all" is the one-page view the family workspace keeps. */
export type ReportsPart = "all" | "list" | "upload" | "trend";

export function ReportsPanel({ api, pid, lang, reports, canEdit, onChanged, focusUpload = false, part = "all", flash, onSaved, onCancelled, onWhichDoctor }: { api: PatientApi; pid: string; lang: Lang; reports: Report[]; canEdit: boolean; onChanged: () => void; focusUpload?: boolean; part?: ReportsPart; flash?: string; onSaved?: (msg: string) => void; onCancelled?: () => void; onWhichDoctor?: (rep: Report) => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  // wire-ux 5.7: each saved report offers Which Doctor only when the server serves it (GET /auth/options which_doctor)
  const [wd, setWd] = useState(false);
  useEffect(() => {
    if (!onWhichDoctor || !api.whichDoctorAvailable) return;
    let live = true;
    api.whichDoctorAvailable().then((on) => live && setWd(on), () => undefined);
    return () => {
      live = false;
    };
  }, [api, onWhichDoctor]);
  // M10 Phase 1 (FUNC-08): the result is shown where it happened (a corrected value: at that value;
  // otherwise at the top of this panel, next to where the review was) and brought into view.
  // M10 Phase 2b: a report saved on the Upload screen opens the list of reports with its message (flash)
  const [res, setRes] = useState<{ msg: string; at?: string; seq: number } | null>(flash ? { msg: flash, seq: 1 } : null);
  const setOk = (msg: string | null, at?: string) => setRes((r) => (msg ? { msg, at, seq: (r?.seq ?? 0) + 1 } : null));
  const line = res ? <ResultLine ok={res.msg} seq={res.seq} okId="pa-reports-ok" errId="pa-reports-error" /> : null;
  const here = (at: string) => (res?.at === at ? line : null);
  const person = usePerson(api, pid);
  // WS6 CA-1: the areas whose explanations this account may see (asked once; none until the answer comes)
  const [approvals, setApprovals] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!api.clinicalApprovals) return;
    let live = true;
    api.clinicalApprovals().then((a) => live && setApprovals(a), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  const country = useEmergencyCountry(api); // the same confirmed country as Ask MedBridge (GET emergency, emergency.country_for)
  const done = (msg: string) => {
    if (onSaved) return (onChanged(), onSaved(msg));
    setDraft(null);
    setOk(msg);
    onChanged();
  };
  return (
    <div className="grid gap-3" data-testid="pa-reports-panel">
      {res && res.at === undefined ? line : null}
      {canEdit && !draft && (part === "all" || part === "upload") ? (
        <UploadBox focus={focusUpload}>
          <ReportUpload lang={lang} sex={person.sex} approvals={approvals} onDraft={(d) => (setOk(null), setDraft(d))} onTypeInstead={() => setDraft(manualDraft())} />
        </UploadBox>
      ) : null}
      {canEdit && draft && (part === "all" || part === "upload") ? <ReportReview api={api} pid={pid} lang={lang} draft={draft} saved={reports} approvals={approvals} onSaved={done} onCancel={() => (onCancelled ? onCancelled() : setDraft(null))} /> : null}
      {reports.length && (part === "all" || part === "list") ? <SavedReports api={api} lang={lang} reports={reports} person={person} canEdit={canEdit} onChanged={(m, at) => (setOk(m, at), onChanged())} here={here} onWhichDoctor={wd ? onWhichDoctor : undefined} /> : null}
      {part === "all" || part === "trend" ? <ReportTrends reports={reports} lang={lang} /> : null}
      {/* WS2 (N1.4, owner decision; rc2 integration): exactly one safety notice on the results screen, at its foot */}
      <ReportSafety lang={lang} country={country} />
    </div>
  );
}
