// M10-LEGACY: "Records on this device" in the patient workspace (Privacy > Records on this device, and a
// notice on Home). Shown only when the first MedBridge app (v1.1.1) left records on this device. Order of
// the screen (owner rules, 2026-12-15 12:30): what was found and that it is safe; 1. save the v1.1.1 backup
// file (export first); 2. optional, explicit consent: pick the person on the device, tick what to add, agree,
// then add in small parts through the same checked import as a backup file (pt_import). An interrupted add
// keeps what was added, leaves the device untouched, and Try again (or a later visit) adds only the rest:
// every item keeps its device id ("v1:<id>", as in a v1.1.1 backup file), so nothing is added twice. Nothing
// here writes to, upgrades or deletes the v1.1.1 database (v1Device.ts).
import { useContext, useEffect, useState, useSyncExternalStore } from "react";
import { Button, Checkbox, Note } from "../ds";
import type { Lang } from "../shell/i18n";
import { type BackupPerson, type ImportMedicine, type ImportReport, type ParsedBackup, parseBackup } from "../patient/importParse";
import { RestoreCtx } from "../patient/restoreParts";
import { fmtDate } from "../patient/reports/logic";
import { saveFile } from "../patient/v2/logic";
import { H2, Hint } from "../patient/v2/ui";
import { lt } from "./legacyText";
import { backupFileName, batches, detectV1Device, readV1Backup, type V1Detect } from "./v1Device";

// ---------------------------------------------------------------- detection, once per page load
let found: V1Detect | null = null;
let running: Promise<void> | null = null;
const subs = new Set<() => void>();
function runDetect(): void {
  if (running) return;
  running = detectV1Device().then(
    (d) => {
      found = d;
      subs.forEach((f) => f());
    },
    () => undefined,
  );
}
/** What is on this device (null until counted). Counting starts the first time a signed-in patient screen asks. */
export function useV1Device(): V1Detect | null {
  useEffect(runDetect, []);
  return useSyncExternalStore(
    (f) => (subs.add(f), () => void subs.delete(f)),
    () => found,
    () => null,
  );
}
/** True when there are v1.1.1 people (with or without reports) on this device to offer. */
export const hasV1Records = (d: V1Detect | null) => !!d && d.kind === "populated" && d.people > 0;
/** Tests only: forget the result of this page load. */
export function resetV1DetectForTests(): void {
  found = null;
  running = null;
}

/** Home: one notice, only when there is something to offer. */
export function DeviceRecordsNotice({ lang, onOpen }: { lang: Lang; onOpen: () => void }) {
  const d = useV1Device();
  if (!hasV1Records(d)) return null;
  return (
    <div className="mt-6" data-testid="lg-home-notice">
      <Note icon="device">
        <p className="m-0 font-semibold">{lt(lang, "homeTitle")}</p>
        <p className="m-0 mt-1">{lt(lang, "homeLine")}</p>
        <div className="mt-2">
          <Button kind="secondary" small onClick={onOpen} testId="lg-home-open">{lt(lang, "homeOpen")}</Button>
        </div>
      </Note>
    </div>
  );
}

type Run = { parts: { reports: ImportReport[]; medicines: ImportMedicine[] }[]; next: number; r: number; m: number; s: number };

/** Privacy > Records on this device. */
export function DeviceRecords({ pid, name, lang }: { pid: string; name: string; lang: Lang }) {
  const api = useContext(RestoreCtx);
  const d = useV1Device();
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [okLine, setOkLine] = useState<string | null>(null);
  const [parsed, setParsed] = useState<ParsedBackup | null>(null);
  const [who, setWho] = useState(0);
  const [reports, setReports] = useState<Set<string>>(new Set());
  const [meds, setMeds] = useState<Set<string>>(new Set());
  const [agree, setAgree] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false);
  const [stopped, setStopped] = useState(false);
  if (!d) return <p className="m-0 text-[15px]" data-testid="lg-checking">…</p>;
  if (!hasV1Records(d)) return <p className="m-0 text-[15px]" data-testid="lg-none">{lt(lang, "nothing")}</p>;

  const pick = (p: ParsedBackup, i: number) => {
    const person: BackupPerson | undefined = p.people[i];
    setWho(i);
    setReports(new Set(person?.reports.map((r) => r.legacy_id ?? "") ?? []));
    setMeds(new Set(person?.medicines.map((m) => m.legacy_id ?? "") ?? []));
    setAgree(false);
  };
  const download = async () => {
    setErr(null);
    setOkLine(null);
    try {
      const b = await readV1Backup();
      saveFile(backupFileName(new Date(b.exportedAt)), JSON.stringify(b), "application/json");
      setSaved(true);
      setOkLine(lt(lang, "downloaded"));
    } catch {
      setErr(lt(lang, "readFailed"));
    }
  };
  const choose = async () => {
    setErr(null);
    setOkLine(null);
    try {
      const p = parseBackup(JSON.stringify(await readV1Backup()));
      setParsed(p);
      setRun(null);
      setStopped(false);
      pick(p, 0);
    } catch {
      setErr(lt(lang, "readFailed"));
    }
  };
  const go = async (start: Run) => {
    if (!api) return;
    setBusy(true);
    setStopped(false);
    setErr(null);
    let cur = start;
    setRun(cur);
    for (let i = cur.next; i < cur.parts.length; i++) {
      try {
        const res = await api.importRecords(pid, { format: "v1_backup", ...cur.parts[i] });
        cur = { ...cur, next: i + 1, r: cur.r + res.reports, m: cur.m + res.medicines, s: cur.s + res.skipped };
        setRun(cur);
      } catch {
        setStopped(true);
        setBusy(false);
        return;
      }
    }
    setBusy(false);
    setParsed(null);
    setRun(null);
    setOkLine(lt(lang, "done", { r: cur.r, m: cur.m, s: cur.s, name }));
  };
  const person = parsed?.people[who];
  const n = reports.size + meds.size;
  const toggle = (set: Set<string>, id: string, put: (s: Set<string>) => void) => {
    const s = new Set(set);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    put(s);
  };
  const doneCount = run ? run.parts.slice(0, run.next).reduce((a, p) => a + p.reports.length + p.medicines.length, 0) : 0;
  const total = run ? run.parts.reduce((a, p) => a + p.reports.length + p.medicines.length, 0) : 0;

  return (
    <div className="grid gap-3" data-testid="lg-device">
      <Note icon="device" testId="lg-found">
        <p className="m-0">{lt(lang, "found", { p: d.people, r: d.reports, m: d.medicines })}</p>
        <p className="m-0 mt-1 font-semibold">{lt(lang, "safe")}</p>
      </Note>
      <section className="grid gap-2" data-testid="lg-step-export">
        <H2>{lt(lang, "step1")}</H2>
        <p className="m-0 text-[15px]">{lt(lang, "step1Line")}</p>
        <Button full icon="download" onClick={() => void download()} testId="lg-download">{lt(lang, "download")}</Button>
      </section>
      <section className="grid gap-2" data-testid="lg-step-import">
        <H2>{lt(lang, "step2")}</H2>
        <p className="m-0 text-[15px]">{lt(lang, "step2Line")}</p>
        {!saved ? <Hint testId="lg-save-first">{lt(lang, "saveFirst")}</Hint> : null}
        {api && !parsed ? <Button kind="secondary" full icon="upload" disabled={!saved} onClick={() => void choose()} testId="lg-choose">{lt(lang, "start")}</Button> : null}
        {parsed && person ? (
          <div className="grid gap-2 rounded-[12px] border border-[#e4dfe1] p-3" data-testid="lg-confirm">
            {parsed.people.length > 1 ? (
              <label className="grid gap-1 text-[15px]">
                {lt(lang, "whose", { name })}
                <select className="min-h-11 rounded-[10px] border border-[#e4dfe1] px-2" value={who} disabled={busy || !!run} onChange={(e) => pick(parsed, Number(e.target.value))} data-testid="lg-person">
                  {parsed.people.map((p, i) => (
                    <option key={p.key} value={i}>{p.name}</option>
                  ))}
                </select>
              </label>
            ) : null}
            {person.reports.length + person.medicines.length === 0 ? (
              <p className="m-0" data-testid="lg-person-empty">{lt(lang, "nothing")}</p>
            ) : (
              <div>
                {person.reports.map((r) => (
                  <Checkbox key={r.legacy_id} checked={reports.has(r.legacy_id ?? "")} onChange={() => !run && toggle(reports, r.legacy_id ?? "", setReports)} testId="lg-report">
                    {lt(lang, "report", { date: fmtDate(r.report_date, lang), lab: r.lab_name ? `, ${r.lab_name}` : "", n: r.values.length })}
                  </Checkbox>
                ))}
                {person.medicines.map((m) => (
                  <Checkbox key={m.legacy_id} checked={meds.has(m.legacy_id ?? "")} onChange={() => !run && toggle(meds, m.legacy_id ?? "", setMeds)} testId="lg-med">
                    {lt(lang, "medicine", { name: [m.name, m.strength].filter(Boolean).join(" ") })}
                  </Checkbox>
                ))}
              </div>
            )}
            {parsed.notAdded > 0 ? <Hint testId="lg-not-added">{lt(lang, "notAdded", { n: parsed.notAdded })}</Hint> : null}
            <Checkbox checked={agree} onChange={(v) => !run && setAgree(v)} testId="lg-consent">{lt(lang, "consent", { name })}</Checkbox>
            {run ? <p className="m-0 text-[15px]" role="status" data-testid="lg-progress">{lt(lang, "adding", { d: doneCount, t: total })}</p> : null}
            {stopped && run ? (
              <p className="m-0 rounded-[10px] bg-[#fdecee] p-2 text-[15px] text-[#8a1c2b]" role="alert" data-testid="lg-stopped">{lt(lang, "stopped", { d: doneCount, t: total })}</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button kind="ghost" disabled={busy} onClick={() => (setParsed(null), setRun(null), setStopped(false))} testId="lg-cancel">{lt(lang, "cancel")}</Button>
              {stopped && run ? (
                <Button busy={busy} onClick={() => void go(run)} testId="lg-retry">{lt(lang, "retry")}</Button>
              ) : (
                <Button
                  busy={busy}
                  disabled={!agree || n === 0 || !!run}
                  onClick={() => void go({ parts: batches(person.reports.filter((r) => reports.has(r.legacy_id ?? "")), person.medicines.filter((m) => meds.has(m.legacy_id ?? ""))), next: 0, r: 0, m: 0, s: 0 })}
                  testId="lg-add"
                >
                  {lt(lang, "add", { n })}
                </Button>
              )}
            </div>
          </div>
        ) : null}
      </section>
      {err ? <p className="m-0 rounded-[10px] bg-[#fdecee] p-2 text-[15px] text-[#8a1c2b]" role="alert" data-testid="lg-error">{err}</p> : null}
      {okLine ? <p className="m-0 rounded-[10px] bg-[#eaf5ef] p-2 text-[15px] text-[#245a3f]" role="status" data-testid="lg-ok">{okLine}</p> : null}
      <Hint testId="lg-keep">{lt(lang, "keepNote")}</Hint>
      <section className="grid gap-2" data-testid="lg-open-v1-step">
        <p className="m-0 text-[15px]">{lt(lang, "openV1Line")}</p>
        <a href={`${import.meta.env.BASE_URL}records/`} className="inline-flex min-h-11 items-center justify-center rounded-[12px] border-[1.5px] border-[#800020] bg-white px-4 text-[16px] font-semibold text-[#800020] hover:bg-[#f8edf0]" data-testid="lg-open-v1">{lt(lang, "openV1")}</a>
      </section>
    </div>
  );
}
