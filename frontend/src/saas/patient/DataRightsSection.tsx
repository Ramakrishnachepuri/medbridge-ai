// M9 restore WP-D (rows 37 to 39) on the Privacy tab: load a backup file (read on this phone, the person
// ticks what to add, then the database checks every value again), delete the selected person, and delete
// all my data. Before deciding, the person reads what a delete keeps in this environment (the owner's
// setting, doctor-signed records kept by default). The database (0021) decides who may do it: only the
// person, or the one who looks after a family profile. Draft rules until the owner decides; no legal claim.
import { useContext, useEffect, useState } from "react";
import { bDanger, bPrimary, bQuiet } from "../clinical/brand";
import { fmtDate } from "./reports/logic";
import { type BackupPerson, ImportInvalid, type ParsedBackup, parseBackup, payloadFor } from "./importParse";
import { Box, ConfirmDialog, errText, Msg, RestoreCtx } from "./restoreParts";
import { RT, type RKey, rt, v1 } from "./restoreText";
import type { EraseResult } from "./restoreTypes";
import type { Lang } from "./types";

const MAX_FILE = 5_000_000;

/** "Kept: ..." in plain words, from the kinds of record a delete kept. */
function keptText(lang: Lang, kept: EraseResult["kept"]): string {
  const list = kept.filter((k) => `dr_k_${k}` in RT).map((k) => rt(lang, `dr_k_${k}` as RKey)).join(", ");
  return list ? rt(lang, "dr_kept_list", { list }) : "";
}

function ImportBlock({ pid, name, lang }: { pid: string; name: string; lang: Lang }) {
  const api = useContext(RestoreCtx)!;
  const [parsed, setParsed] = useState<ParsedBackup | null>(null);
  const [who, setWho] = useState(0);
  const [reports, setReports] = useState<Set<string>>(new Set());
  const [meds, setMeds] = useState<Set<string>>(new Set());
  const [ok, setOk] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = (p: ParsedBackup, i: number) => {
    const person: BackupPerson | undefined = p.people[i];
    setWho(i);
    setReports(new Set(person?.reports.map((r) => r.legacy_id ?? "") ?? []));
    setMeds(new Set(person?.medicines.map((m) => m.legacy_id ?? "") ?? []));
  };
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    setOk(null);
    setErr(null);
    setParsed(null);
    if (!f) return;
    try {
      if (f.size > MAX_FILE) throw new ImportInvalid();
      const p = parseBackup(await f.text());
      setParsed(p);
      pick(p, 0);
    } catch {
      setErr(v1(lang, "import_invalid"));
    }
  };
  const person = parsed?.people[who];
  const n = reports.size + meds.size;
  const toggle = (set: Set<string>, id: string, put: (s: Set<string>) => void) => {
    const s = new Set(set);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    put(s);
  };
  return (
    <section className="grid gap-2" data-testid="dr-import">
      <h3 className="m-0 text-[16px] font-semibold">{v1(lang, "import_data")}</h3>
      <p className="m-0 text-[15px]">{rt(lang, "dr_import_note")}</p>
      <label className={`${bQuiet} cursor-pointer justify-self-start`}>
        {v1(lang, "import_data")}
        <input type="file" accept=".json,application/json,application/fhir+json" className="sr-only" onChange={(e) => void onFile(e)} data-testid="dr-import-file" />
      </label>
      <Msg ok={ok} err={err} />
      {parsed && person ? (
        <div className="grid gap-2 rounded-[12px] border border-brand-200 p-3" data-testid="dr-import-confirm">
          {parsed.people.length > 1 ? (
            <label className="grid gap-1 text-[15px]">
              {rt(lang, "dr_import_person", { name })}
              <select className="min-h-11 rounded-[10px] border border-brand-200 px-2" value={who} onChange={(e) => pick(parsed, Number(e.target.value))} data-testid="dr-import-person">
                {parsed.people.map((p, i) => (
                  <option key={p.key} value={i}>{p.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          {person.reports.length + person.medicines.length === 0 ? (
            <p className="m-0" data-testid="dr-import-empty">{rt(lang, "dr_import_none")}</p>
          ) : (
            <>
              <p className="m-0 font-semibold">{rt(lang, "dr_import_tick", { name })}</p>
              <ul className="m-0 grid list-none gap-1 p-0">
                {person.reports.map((r) => (
                  <li key={r.legacy_id}>
                    <label className="flex min-h-11 items-center gap-2">
                      <input type="checkbox" className="h-5 w-5" checked={reports.has(r.legacy_id ?? "")} onChange={() => toggle(reports, r.legacy_id ?? "", setReports)} data-testid="dr-import-report" />
                      {rt(lang, "dr_import_report", { date: fmtDate(r.report_date, lang), lab: r.lab_name ? `, ${r.lab_name}` : "", n: r.values.length })}
                    </label>
                  </li>
                ))}
                {person.medicines.map((m) => (
                  <li key={m.legacy_id}>
                    <label className="flex min-h-11 items-center gap-2">
                      <input type="checkbox" className="h-5 w-5" checked={meds.has(m.legacy_id ?? "")} onChange={() => toggle(meds, m.legacy_id ?? "", setMeds)} data-testid="dr-import-med" />
                      {[rt(lang, "meds_title"), [m.name, m.strength].filter(Boolean).join(" ")].join(": ")}
                    </label>
                  </li>
                ))}
              </ul>
            </>
          )}
          {parsed.notAdded > 0 ? <p className="m-0 text-[14px] text-muted" data-testid="dr-import-not-added">{rt(lang, "dr_import_not_added", { n: parsed.notAdded })}</p> : null}
          <span className="flex flex-wrap gap-2">
            <button type="button" className={bQuiet} onClick={() => setParsed(null)} data-testid="dr-import-cancel">{v1(lang, "cancel")}</button>
            <button
              type="button"
              className={bPrimary}
              disabled={n === 0 || busy}
              onClick={async () => {
                setBusy(true);
                setErr(null);
                try {
                  const res = await api.importRecords(pid, payloadFor(parsed.format, person, reports, meds));
                  setParsed(null);
                  setOk(rt(lang, "dr_import_done", { r: res.reports, m: res.medicines, s: res.skipped, name }));
                } catch (x) {
                  setErr(errText(x));
                } finally {
                  setBusy(false);
                }
              }}
              data-testid="dr-import-add"
            >
              {rt(lang, "dr_import_add", { n })}
            </button>
          </span>
        </div>
      ) : null}
    </section>
  );
}

/** Privacy tab: what a delete keeps, load a backup file, delete this person, delete all my data. */
export function DataRightsSection({ pid, name, lang, onChanged }: { pid: string; name: string; lang: Lang; onChanged: (notice: string, all: boolean) => void }) {
  const api = useContext(RestoreCtx);
  const [keep, setKeep] = useState<boolean | null>(null);
  const [ask, setAsk] = useState<"person" | "all" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    api?.keepSigned().then(
      (k) => live && setKeep(k),
      () => live && setKeep(true),
    );
    return () => {
      live = false;
    };
  }, [api]);
  if (!api) return null;
  return (
    <Box title={rt(lang, "dr_title")} testId="dr-section">
      <p className="m-0 text-[15px]">{rt(lang, "dr_intro")}</p>
      <ImportBlock key={pid} pid={pid} name={name} lang={lang} />
      <section className="grid gap-1 rounded-[12px] bg-[#f6f8fb] p-3" data-testid="dr-kept">
        <h3 className="m-0 text-[16px] font-semibold">{rt(lang, "dr_kept_h")}</h3>
        {keep !== null ? <p className="m-0 text-[15px]" data-testid="dr-kept-signed">{rt(lang, keep ? "dr_kept_signed" : "dr_kept_not_signed")}</p> : null}
        <p className="m-0 text-[15px]">{rt(lang, "dr_kept_always")}</p>
        <p className="m-0 text-[15px]">{rt(lang, "dr_account_stays")}</p>
        <p className="m-0 text-[14px] text-muted" data-testid="dr-draft">{rt(lang, "dr_draft_rule")}</p>
      </section>
      <Msg err={err} />
      <section className="grid gap-2" data-testid="dr-delete-person-block">
        <h3 className="m-0 text-[16px] font-semibold">{rt(lang, "dr_delete_person_h", { name })}</h3>
        <p className="m-0 text-[15px]">{rt(lang, "dr_delete_person_note", { name })}</p>
        <button type="button" className={`${bDanger} justify-self-start`} onClick={() => (setErr(null), setAsk("person"))} data-testid="dr-delete-person">{rt(lang, "dr_delete_person_h", { name })}</button>
      </section>
      <section className="grid gap-2" data-testid="dr-delete-all-block">
        <h3 className="m-0 text-[16px] font-semibold">{v1(lang, "clear_all")}</h3>
        <p className="m-0 text-[15px]">{rt(lang, "dr_delete_all_note")}</p>
        <button type="button" className={`${bDanger} justify-self-start`} onClick={() => (setErr(null), setAsk("all"))} data-testid="dr-delete-all">{v1(lang, "clear_all")}</button>
      </section>
      {lang !== "en" ? <p className="m-0 text-[13px] text-muted">{rt(lang, "lang_note")}</p> : null}
      <ConfirmDialog
        open={ask !== null}
        message={ask === "all" ? rt(lang, "dr_delete_all_q") : v1(lang, "delete_person_q", { name })}
        yes={v1(lang, "yes_delete")}
        no={v1(lang, "cancel")}
        onNo={() => setAsk(null)}
        onYes={async () => {
          const what = ask;
          setAsk(null);
          try {
            if (what === "all") {
              const res = await api.eraseAll();
              onChanged([rt(lang, "dr_all_done"), keptText(lang, [...new Set(res.flatMap((r) => r.kept))])].filter(Boolean).join(" "), true);
            } else {
              const res = await api.erasePerson(pid);
              onChanged([v1(lang, "person_deleted", { name }), keptText(lang, res.kept)].filter(Boolean).join(" "), false);
            }
          } catch (x) {
            setErr(errText(x));
          }
        }}
        testId="dr-confirm"
      />
    </Box>
  );
}
