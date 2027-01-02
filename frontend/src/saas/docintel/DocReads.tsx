// wire-docs: reading a stored record, inside its details sheet in My Health Records (records/Library.tsx). Shown only
// when the server serves it (GET /auth/options: document_analysis, medicine_reads). The text is read on this device,
// the server finds the type itself (no category to pick), and the screen shows every value with the page and line it
// came from, keeps a value it could not read empty and marked, says charts are never interpreted, explains short forms,
// compares with earlier stored results, and for a prescription or a medicine photo lists the medicines to check and
// add. Uncertain readings are never shown as confirmed, and the urgency is shown as given (never lowered).
// Earlier readings of the same record are listed so they can be opened again (11.2).
import { DocResult } from "./medical/DocResult";
import { useEffect, useState } from "react";
import { Button, Checkbox, LoadingState, Note, SectionHeader, Tag, TextField } from "../ds";
import type { Lang } from "../shell/i18n";
import { canAdd, fieldText, initialAnswer, type ItemAnswer, reasonKey, refusedKey, SHOWN_FIELDS, stillToCheck, warningKeys } from "../patient/medReadLogic";
import { mrt, type MrtKey } from "../patient/medReadText";
import type { DocIntelApi, MedicineReading, ReadRow, Reading, ReportReading, Served } from "./api";
import { changeText, confidencePct, errorKey, reportSpeech, isHandwritten, isUnclear, offerFor, sourceText, statusKey, urgencyKey, urgencyOf, valueText } from "./logic";
import { dit, docTypeName } from "./text";
import { SpeakButton } from "../voice/voice";
import { NotApproved } from "../tester/Tester";

export interface DocReadsProps {
  intel: DocIntelApi;
  doc: { id: string; folder_key: string | null; source_kind: string | null; scan_status: string };
  lang: Lang;
  /** may add readings and confirm (owner, guardian, or a family member with manage_records) */
  manage: boolean;
  content: () => Promise<Blob>;
  onOpenOriginal: () => void;
}

const newKey = () => `dr-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;

export function DocReads({ intel, doc, lang, manage, content, onOpenOriginal }: DocReadsProps) {
  const [served, setServed] = useState<Served | null>(null);
  const [rows, setRows] = useState<ReadRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  const [unread, setUnread] = useState<{ read: number; total: number } | null>(null);
  useEffect(() => {
    let live = true;
    intel.served().then((s) => {
      if (!live) return;
      setServed(s);
      if (s.analysis || s.medicines) intel.reads(doc.id).then((r) => live && setRows(r), () => undefined);
    });
    return () => {
      live = false;
    };
  }, [intel, doc.id]);
  if (!served || (!served.analysis && !served.medicines) || doc.scan_status !== "clean") return null;
  const offer = offerFor(doc.folder_key, doc.source_kind);
  const can = offer === "medicines" ? served.medicines : served.analysis;

  const start = async () => {
    setBusy(true);
    setErr(null);
    setReading(null);
    setUnread(null);
    try {
      const blob = await content();
      const { readOnDevice } = await import("./deviceRead");
      const t = await readOnDevice(blob);
      setUnread(t.pagesNotRead); // 1.4: never a silent stop at a page limit
      if (!t.pages.some((p) => p.trim())) {
        setErr(dit(lang, "noText"));
        return;
      }
      const body = { pages: t.pages, uncertain: t.uncertain, engine: t.engine, language: lang, ...(isHandwritten(doc.folder_key, doc.source_kind) ? { handwritten: true } : {}) };
      const r = offer === "medicines" ? await intel.readMedicines(doc.id, body, newKey()) : await intel.analyse(doc.id, body, newKey());
      setReading(r);
      intel.reads(doc.id).then(setRows, () => undefined);
    } catch (e) {
      const code = (e as { code?: string }).code;
      setErr(code === "handwriting_off" ? mrt(lang, "handwriting_off") : dit(lang, errorKey(code)));
    } finally {
      setBusy(false);
    }
  };
  const open = async (row: ReadRow) => {
    setErr(null);
    try {
      setReading(row.kind === "report" ? await intel.report(row.id, lang) : await intel.medicines(row.id));
    } catch (e) {
      setErr(dit(lang, errorKey((e as { code?: string }).code)));
    }
  };

  return (
    <section className="grid gap-2" data-testid="dr-section" aria-labelledby="dr-title">
      <SectionHeader id="dr-title" title={dit(lang, "section")} />
      {lang !== "en" ? <p className="m-0 text-[13px] text-[#5f6166]" data-testid="dr-lang-note">{dit(lang, "langNote")}</p> : null}
      {manage && can ? (
        <div>
          <Button small icon="search" busy={busy} onClick={() => void start()} testId="dr-start">
            {offer === "medicines" ? dit(lang, "readMedicines") : dit(lang, "readReport")}
          </Button>
        </div>
      ) : null}
      {busy ? <LoadingState text={dit(lang, "reading")} lang={lang} testId="dr-busy" /> : null}
      {unread ? <div role="status"><Note icon="info" testId="dr-pages-not-read">{dit(lang, "pagesNotRead", { ...unread, next: unread.read + 1 })}</Note></div> : null}
      {err ? <div role="alert"><Note icon="info" testId="dr-error">{err}</Note></div> : null}
      {reading ? (
        reading.kind === "report" ? (
          <ReportView r={reading} lang={lang} manage={manage} onConfirm={async () => { await intel.confirmReport(reading.id); setReading({ ...reading, confirmed_at: new Date().toISOString() }); }} />
        ) : (
          <MedicineView r={reading} lang={lang} manage={manage} onOpenOriginal={onOpenOriginal} onConfirm={(a) => intel.confirmMedicines(reading.id, a)} />
        )
      ) : null}
      {rows.length ? (
        <div className="grid gap-1" data-testid="dr-earlier">
          <h3 className="m-0 text-[15px] font-semibold">{dit(lang, "earlierReads")}</h3>
          <ul className="m-0 grid list-none gap-1 p-0">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 text-[15px]" data-testid="dr-earlier-row">
                <span>{dit(lang, r.kind === "report" ? "kind_report" : r.kind === "prescription" ? "kind_prescription" : "kind_medicine")}</span>
                <span className="text-[#5f6166]">{r.created_at.slice(0, 10)}</span>
                {r.confirmed_at ? <Tag kind="ok">{dit(lang, "confirmed")}</Tag> : null}
                {r.status !== "failed" ? <Button small kind="secondary" onClick={() => void open(r)} testId="dr-earlier-open">{dit(lang, "openReading")}</Button> : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function ReportView({ r, lang, manage, onConfirm }: { r: ReportReading; lang: Lang; manage: boolean; onConfirm: () => Promise<void> }) {
  const [done, setDone] = useState(Boolean(r.confirmed_at));
  if (r.status === "failed") {
    const pic = r.failure_code === "not_a_written_report";
    return <Note icon="info" testId={pic ? "dr-picture" : "dr-failed"}>{dit(lang, pic ? "picture" : "failed")}</Note>;
  }
  const tier = urgencyOf(r);
  const uk = urgencyKey(tier);
  const ms = r.measurements ?? [];
  return (
    <div className="grid gap-3" data-testid="dr-report">
      <NotApproved lang={lang} />
      {uk === "emergency" ? <div role="alert"><Note alert icon="shield" testId="dr-emergency">{dit(lang, "emergency")}</Note></div> : null}
      {r.type ? (
        <p className="m-0 text-[15px]" data-testid="dr-type">
          <span className="font-semibold">{dit(lang, "typeFound")}:</span> {docTypeName(r.type.type, r.type.label, lang)} <span className="text-[#5f6166]">({dit(lang, "sure")} {confidencePct(r.type.confidence)})</span>
          {r.type.type === "other" ? <span className="block text-[14px] text-[#5f6166]" data-testid="dr-type-other">{dit(lang, "typeOther")}</span> : null}
          {r.type.type === "other" || r.type.confidence < 0.6 ? <span className="mt-1 block rounded-[10px] bg-[#fff4d6] p-2 text-[14.5px] text-[#6b4e00]" data-testid="dr-type-unsure">{dit(lang, "typeUnsureLine")}</span> : null}
        </p>
      ) : null}
      {uk && uk !== "emergency" ? <p className="m-0 text-[15px] font-semibold" data-testid="dr-urgency">{dit(lang, uk)}</p> : null}
      {/* 8.5: read the result aloud (on-device voice only, the existing SpeakButton) */}
      <div><SpeakButton text={reportSpeech(lang, r)} lang={lang} testId="dr-speak" /></div>
      {/* WS6: a document that is not a lab report shows its structured reading (the same card as the upload screen) */}
      {r.docintel && r.docintel.type !== "lab" && r.docintel_explain ? <DocResult doc={r.docintel} exp={r.docintel_explain} lang={lang} where="library" /> : null}
      <div>
        <h3 className="m-0 mb-1 text-[15px] font-semibold">{dit(lang, "values")}</h3>
        <ul className="m-0 grid list-none gap-1.5 p-0" data-testid="dr-values">
          {ms.map((m, i) => (
            <li key={i} className={`rounded-[10px] px-3 py-2 text-[15px] ${isUnclear(m) ? "border-2 border-[#8a5300] bg-[#fff4e0]" : "bg-[#faf3f5]"}`} data-testid={isUnclear(m) ? "dr-value-unclear" : "dr-value"}>
              <span className="font-semibold">{m.name}</span>{" "}
              {isUnclear(m) ? <Tag kind="warn">{dit(lang, "unclear")}</Tag> : <><span data-testid="dr-value-text">{valueText(m)}</span> <Tag kind={m.status === "normal" ? "ok" : m.status === "low" || m.status === "high" || m.status === "abnormal" ? "brand" : "plain"}>{dit(lang, statusKey(m.status))}</Tag></>}
              {m.range_text ? <span className="text-[#5f6166]"> ({m.range_text})</span> : null}
              {m.source_line ? <span className="mt-0.5 block break-words text-[13.5px] text-[#5f6166]" data-testid="dr-source">{sourceText(lang, m)}</span> : null}
            </li>
          ))}
        </ul>
      </div>
      {(r.unclear ?? []).length ? (
        <div data-testid="dr-unclear">
          <h3 className="m-0 mb-1 text-[15px] font-semibold">{dit(lang, "unclearTitle")}</h3>
          <ul className="m-0 grid gap-1 pl-5 text-[14.5px]">{(r.unclear ?? []).map((u, i) => <li key={i}>{u}</li>)}</ul>
        </div>
      ) : null}
      <div data-testid="dr-charts">
        <h3 className="m-0 mb-1 text-[15px] font-semibold">{dit(lang, "chartsTitle")}</h3>
        <p className="m-0 text-[14.5px]">{r.chart_note}</p>
      </div>
      {(r.abbreviations ?? []).length ? (
        <div data-testid="dr-abbr">
          <h3 className="m-0 mb-1 text-[15px] font-semibold">{dit(lang, "abbrTitle")}</h3>
          <dl className="m-0 grid gap-1 text-[14.5px]">
            {(r.abbreviations ?? []).map((a) => (
              <div key={a.surface}>
                {/* a dt/dd group holds only dt and dd (axe definition-list): the colon sits inside the dt, no loose text */}
                <dt className="inline font-semibold">{a.surface}:</dt>
                <dd className="ml-1 inline">{a.meaning[lang] ?? a.meaning.en}</dd>
              </div>
            ))}
          </dl>
        </div>
      ) : null}
      <div data-testid="dr-compare">
        <h3 className="m-0 mb-1 text-[15px] font-semibold">{dit(lang, "compareTitle")}</h3>
        {(r.comparison ?? []).length ? (
          <ul className="m-0 grid gap-1 pl-5 text-[14.5px]">{(r.comparison ?? []).map((c, i) => <li key={i} data-testid="dr-change">{changeText(lang, c)}</li>)}</ul>
        ) : (
          <p className="m-0 text-[14.5px]" data-testid="dr-compare-none">{dit(lang, "compareNone")}</p>
        )}
      </div>
      {r.answers ? (
        <div data-testid="dr-answers">
          <h3 className="m-0 mb-1 text-[15px] font-semibold">{dit(lang, "explain")}</h3>
          <Note icon="info">{dit(lang, "draft")}</Note>
          {r.answers.a2_what_it_says?.text ? <p className="mb-0 mt-2 text-[15px]">{r.answers.a2_what_it_says.text}</p> : null}
          {r.answers.a12_next_steps?.items?.length ? <ul className="mb-0 mt-2 grid gap-1 pl-5 text-[15px]">{r.answers.a12_next_steps.items.map((s, i) => <li key={i}>{s}</li>)}</ul> : null}
        </div>
      ) : r.answers_note ? (
        <Note icon="info" testId="dr-awaiting">{dit(lang, "awaitingReview")}</Note>
      ) : null}
      {manage ? (
        done ? <p className="m-0 text-[15px] font-semibold text-[#1d6b3a]" role="status" data-testid="dr-checked-done">{dit(lang, "checkedDone")}</p> : <div><Button small kind="secondary" onClick={() => void onConfirm().then(() => setDone(true))} testId="dr-checked">{dit(lang, "checked")}</Button></div>
      ) : null}
    </div>
  );
}

function MedicineView({ r, lang, manage, onOpenOriginal, onConfirm }: { r: MedicineReading; lang: Lang; manage: boolean; onOpenOriginal: () => void; onConfirm: (a: ItemAnswer[]) => Promise<{ count: number }> }) {
  const items = r.read?.items ?? [];
  const [answers, setAnswers] = useState<ItemAnswer[]>(() => items.map((it, i) => initialAnswer(it, i)));
  const [added, setAdded] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const set = (i: number, patch: Partial<ItemAnswer>) => setAnswers((xs) => xs.map((a, j) => (j === i ? { ...a, ...patch } : a)));
  const refused = refusedKey(r.read?.refused ?? (r.status === "failed" ? r.failure_code ?? "refused" : null));
  return (
    <div className="grid gap-3" data-testid="dr-medicines">
      <p className="m-0 text-[15px]">{mrt(lang, "intro")}</p>
      {items.length ? <div><SpeakButton text={[mrt(lang, "intro"), ...items.map((it) => fieldText(it.fields.name)).filter(Boolean)].join(" ")} lang={lang} testId="dr-med-speak" /></div> : null}
      <div><Button small kind="secondary" icon="eye" onClick={onOpenOriginal} testId="dr-original">{dit(lang, "original")}</Button></div>
      {refused ? <Note icon="info" testId="dr-med-refused">{mrt(lang, refused)}</Note> : null}
      {warningKeys(r.read?.warnings ?? []).map((k) => <Note key={k} icon="info" testId={`dr-warn-${k}`}>{mrt(lang, k)}</Note>)}
      {items.map((it, i) => {
        const a = answers[i];
        const todo = stillToCheck(it, a);
        return (
          <fieldset key={i} className="m-0 grid gap-1.5 rounded-[12px] border border-[#e4dfe1] p-3" data-testid="dr-med-item">
            <legend className="px-1 text-[13.5px] text-[#5f6166]">{sourceText(lang, { source_page: it.page, source_line: it.source_line })}</legend>
            {manage ? <Checkbox checked={a.ticked} onChange={(v) => set(i, { ticked: v })} testId={`dr-med-tick-${i}`}>{mrt(lang, "add_ticked")}</Checkbox> : null}
            <ul className="m-0 grid list-none gap-1 p-0">
              {SHOWN_FIELDS.filter((k) => it.fields[k] && (it.fields[k].status !== "missing" || k === "name")).map((k) => {
                const f = it.fields[k];
                const unclear = f.status !== "read";
                return (
                  <li key={k} className={`rounded-[8px] px-2 py-1 text-[15px] ${unclear ? "border-2 border-[#8a5300] bg-[#fff4e0]" : ""}`} data-testid={unclear ? "dr-field-unclear" : "dr-field"}>
                    <span className="font-semibold">{mrt(lang, `f_${k}` as MrtKey)}:</span>{" "}
                    {unclear ? (
                      <>
                        <Tag kind="warn">{mrt(lang, "unclear_box")}</Tag>
                        {f.as_read ? <span className="block text-[13.5px]">{mrt(lang, "as_read")}: {f.as_read}</span> : null}
                        {f.reason ? <span className="block text-[13.5px] text-[#5f6166]">{mrt(lang, reasonKey(f.reason))}</span> : null}
                        {manage ? (
                          <Checkbox
                            checked={a.confirmed_fields.includes(k)}
                            onChange={(v) => set(i, { confirmed_fields: v ? [...new Set([...a.confirmed_fields, k])] : a.confirmed_fields.filter((x) => x !== k) })}
                            testId={`dr-med-check-${i}-${k}`}
                          >
                            {mrt(lang, "i_checked")}
                          </Checkbox>
                        ) : null}
                      </>
                    ) : (
                      <span>{fieldText(f)}</span>
                    )}
                  </li>
                );
              })}
            </ul>
            {manage && a.ticked ? (
              <>
                <TextField label={dit(lang, "medName")} value={a.name} maxLength={120} onChange={(e) => set(i, { name: e.target.value })} lang={lang} testId={`dr-med-name-${i}`} />
                <TextField label={dit(lang, "times")} type="time" value={a.times[0] ?? ""} onChange={(e) => set(i, { times: e.target.value ? [e.target.value] : [] })} lang={lang} optional testId={`dr-med-time-${i}`} />
                {todo.length ? <p className="m-0 text-[14px] text-[#8a5300]" data-testid={`dr-med-todo-${i}`}>{mrt(lang, "check_first")}</p> : null}
              </>
            ) : null}
          </fieldset>
        );
      })}
      {manage && items.length ? (
        <div>
          <Button
            small
            disabled={!canAdd(items, answers)}
            onClick={() =>
              void onConfirm(answers).then(
                (x) => (setAdded(x.count), setErr(null)),
                () => setErr(mrt(lang, "check_first")),
              )
            }
            testId="dr-med-add"
          >
            {mrt(lang, "add_ticked")}
          </Button>
        </div>
      ) : null}
      {added !== null ? <p className="m-0 text-[15px] font-semibold text-[#1d6b3a]" role="status" data-testid="dr-med-added">{mrt(lang, "added")} {mrt(lang, "photo_kept")}</p> : null}
      {err ? <div role="alert"><Note icon="info" testId="dr-med-error">{err}</Note></div> : null}
    </div>
  );
}
