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
import { viewerCountry } from "./emergency";
import { ReportSafety, SavedReports } from "./SavedReports";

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

/** The viewer's confirmed country for emergency numbers (same rule as Ask MedBridge); none until known. */
function useViewerCountry(api: PatientApi): string | null {
  const [c, setC] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api.profiles().then((p) => live && setC(viewerCountry(p)), () => live && setC(null));
    return () => {
      live = false;
    };
  }, [api]);
  return c;
}

export function ReportsPanel({ api, pid, lang, reports, canEdit, onChanged }: { api: PatientApi; pid: string; lang: Lang; reports: Report[]; canEdit: boolean; onChanged: () => void }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const person = usePerson(api, pid);
  const country = useViewerCountry(api);
  const done = (msg: string) => {
    setDraft(null);
    setOk(msg);
    onChanged();
  };
  return (
    <div className="grid gap-3" data-testid="pa-reports-panel">
      {ok ? <p className="m-0 rounded-[10px] bg-[#eaf5ef] p-2 text-[15px] text-[#245a3f]" role="status" data-testid="pa-reports-ok">{ok}</p> : null}
      {canEdit && !draft ? <ReportUpload lang={lang} onDraft={(d) => (setOk(null), setDraft(d))} onTypeInstead={() => setDraft(manualDraft())} /> : null}
      {canEdit && draft ? <ReportReview api={api} pid={pid} lang={lang} draft={draft} saved={reports} onSaved={done} onCancel={() => setDraft(null)} /> : null}
      {reports.length ? <SavedReports api={api} lang={lang} reports={reports} person={person} country={country} canEdit={canEdit} onChanged={(m) => (setOk(m), onChanged())} /> : null}
      <ReportTrends reports={reports} lang={lang} />
      <ReportSafety lang={lang} country={country} />
    </div>
  );
}
