// WS6: the structured result card for a medical document that is not a blood or urine test (spirometry, ECG, scan
// report, discharge summary, pathology, prescription, medicine pack, other). Used by the upload screen (read on the
// device) and by the records library (read by the server). Order: the urgent-care line first when red-flag words are
// printed (never gated), then the type, the values as printed with their own units and reference values (anything
// not read for sure is marked "Check on paper" and shown as printed), the sections, the medicines as written, the
// factual explanations, and the interpretive layer only when the area is approved for this account (CA-1).
import { bQuiet, bSecondary } from "../../clinical/brand";
import type { Explanation } from "./explain";
import { sectionSure, type Field, type Lang, type MedDoc, type SpiroCol, type SpiroRow } from "./types";
import { label, typeLabel, ui } from "./uiText";
import { NotApproved } from "../../tester/Tester";

const COL_ORDER: SpiroCol[] = ["pre", "pred", "pctPred", "lln", "uln", "z", "post", "pctPredPost", "zPost", "pctChg"];

function Check({ lang }: { lang: Lang }) {
  return (
    <span className="ml-1 inline-block rounded-[6px] bg-[#fff4d6] px-1.5 py-0.5 text-[12.5px] font-semibold text-[#6b4e00]" data-testid="di-check">
      {ui(lang, "check")}
    </span>
  );
}

function FieldRow({ f, lang }: { f: Field; lang: Lang }) {
  if (f.status === "missing") return null;
  return (
    <div className="grid grid-cols-[minmax(8rem,40%)_1fr] gap-2 border-b border-[#eee7ea] py-1.5 text-[15px] last:border-0" data-testid={`di-field-${f.key}`} data-status={f.status}>
      <span className="text-muted">{label(f.key, lang)}</span>
      <span>
        {f.status === "uncertain" ? (f.line ?? f.value) : `${f.value}${f.unit && f.unit !== "years" ? ` ${f.unit}` : ""}`}
        {f.status === "uncertain" ? <Check lang={lang} /> : null}
      </span>
    </div>
  );
}

function SpiroTable({ rows, lang }: { rows: SpiroRow[]; lang: Lang }) {
  const cols = COL_ORDER.filter((c) => rows.some((r) => r.status === "read" && (r.printed?.[c] ?? r.values[c]) !== undefined));
  return (
    // a phone can scroll the table sideways: the region takes keyboard focus so it can be scrolled without a pointer (axe scrollable-region-focusable)
    <div className="overflow-x-auto rounded-[6px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-500" data-testid="di-spiro" role="region" aria-label={ui(lang, "results")} tabIndex={0}>
      <table className="w-full border-collapse text-[14.5px]">
        <caption className="sr-only">{ui(lang, "results")}</caption>
        <thead>
          <tr className="text-left text-muted">
            <th scope="col" className="py-1 pr-2 font-semibold">{ui(lang, "measure")}</th>
            {cols.map((c) => (
              <th key={c} scope="col" className="px-2 py-1 font-semibold">{label(c, lang)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.param} className="border-t border-[#eee7ea]" data-testid={`di-spiro-${r.param}`} data-status={r.status}>
              <th scope="row" className="py-1.5 pr-2 text-left font-semibold">
                {r.label}
                {r.unit ? <span className="font-normal text-muted"> ({r.unit})</span> : null}
              </th>
              {r.status === "read" ? (
                cols.map((c) => <td key={c} className="px-2 py-1.5">{r.printed?.[c] ?? r.values[c] ?? ""}</td>)
              ) : (
                <td colSpan={Math.max(1, cols.length)} className="px-2 py-1.5">
                  <span className="font-mono text-[13px]">{r.line}</span>
                  <Check lang={lang} />
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export interface DocResultProps {
  doc: MedDoc;
  exp: Explanation;
  lang: Lang;
  where: "device" | "library";
  onStartAgain?: () => void;
  onAsLab?: () => void;
}

export function DocResult({ doc, exp, lang, where, onStartAgain, onAsLab }: DocResultProps) {
  const anyUncertain = doc.sections.some((s) => !sectionSure(s)) || doc.fields.some((f) => f.status === "uncertain") || doc.spirometry.some((r) => r.status === "uncertain") || doc.items.some((i) => i.status === "uncertain");
  const shownFields = doc.fields.filter((f) => f.status !== "missing" && !(doc.type === "ecg" && (f.key === "sex" || f.key === "age")));
  return (
    <section className="grid gap-3 rounded-[14px] border border-[#e4dfe1] bg-white p-3.5" data-testid="di-result" data-type={doc.type} aria-labelledby="di-title">
      <NotApproved lang={lang} />
      {exp.emergency ? (
        <div className="grid gap-1 rounded-[12px] border-2 border-danger bg-danger-soft p-3 text-danger" role="alert" data-testid="di-emergency">
          <b className="text-[16px]">{ui(lang, "emergencyTitle")}</b>
          <span className="text-[15px]">{exp.emergency.message}</span>
          <span className="text-[13.5px]">{exp.emergency.matched.map((m) => `"${m}"`).join(", ")}</span>
        </div>
      ) : null}
      <div className="grid gap-0.5">
        <h3 id="di-title" className="m-0 text-[18px] font-semibold">{ui(lang, "title")}</h3>
        <p className="m-0 text-[15px]" data-testid="di-type">
          <span className="text-muted">{ui(lang, "typeLabel")}: </span>
          <b>{typeLabel(doc.type, lang)}</b>
          {doc.modality ? ` (${doc.modality})` : ""}
          <span className="text-muted"> · {doc.typeConfidence >= 0.6 ? ui(lang, "sure") : ui(lang, "unsureType")}</span>
        </p>
        {doc.title ? <p className="m-0 text-[14px] text-muted">{doc.title}</p> : null}
      </div>
      {doc.type === "other_medical" ? <p className="m-0 text-[14.5px]" data-testid="di-other-help">{ui(lang, "otherHelp")}</p> : null}
      {doc.possibleLab ? (
        doc.possibleLab.critical ? (
          <div role="alert" className="m-0 rounded-[10px] border-2 border-[#8a5a00] bg-[#fff4df] p-2 text-[15px] text-[#6b4600]" data-testid="di-possible-lab" data-level={doc.possibleLab.critical}>
            {ui(lang, "possibleLabCritical")}
          </div>
        ) : (
          <p className="m-0 rounded-[10px] bg-[#fff4df] p-2 text-[15px] text-[#6b4600]" data-testid="di-possible-lab" data-level="none">
            {ui(lang, "possibleLab")}
          </p>
        )
      ) : null}
      {doc.quality?.poorPhoto || doc.quality?.typeUnsure ? (
        <div className="grid gap-1 rounded-[10px] bg-[#fff4d6] p-2 text-[14.5px] text-[#6b4e00]" data-testid="di-quality" data-poor={doc.quality.poorPhoto ? "1" : "0"} data-type-unsure={doc.quality.typeUnsure ? "1" : "0"}>
          {doc.quality.poorPhoto ? <span data-testid="di-poor-photo">{ui(lang, "poorPhoto")}</span> : null}
          {doc.quality.typeUnsure ? <span data-testid="di-type-unsure">{ui(lang, "typeUnsureLine")}</span> : null}
          {doc.quality.fromPicture ? <span data-testid="di-retake">{ui(lang, "retakeTip")}</span> : null}
        </div>
      ) : null}
      {doc.spirometry.length || shownFields.length ? <p className="m-0 text-[14px] text-muted">{ui(lang, "asPrinted")}</p> : null}
      {doc.spirometry.length ? <SpiroTable rows={doc.spirometry} lang={lang} /> : null}
      {shownFields.length ? (
        <div className="grid" data-testid="di-fields">
          {shownFields.map((f) => (
            <FieldRow key={f.key} f={f} lang={lang} />
          ))}
        </div>
      ) : null}
      {doc.items.length ? (
        <div className="grid gap-2" data-testid="di-items">
          <h4 className="m-0 text-[16px] font-semibold">{ui(lang, "medicines")}</h4>
          {doc.handwritten ? <p className="m-0 rounded-[10px] bg-[#fff4d6] p-2 text-[14.5px] text-[#6b4e00]" data-testid="di-handwritten">{ui(lang, "handwritten")}</p> : null}
          <ul className="m-0 grid list-none gap-2 p-0">
            {doc.items.map((it, i) => (
              <li key={i} className="rounded-[10px] border border-[#eee7ea] p-2 text-[15px]" data-testid="di-item" data-status={it.status}>
                {it.status === "uncertain" ? (
                  <>
                    <span className="font-mono text-[13.5px]">{it.line}</span>
                    <Check lang={lang} />
                  </>
                ) : (
                  <>
                    <b>{[it.form, it.name].filter(Boolean).join(" ")}</b>
                    {it.strength ? ` ${it.strength}` : ""}
                    <div className="text-[14px] text-muted">
                      {[it.frequency && `${label("frequency", lang)}: ${it.frequency}`, it.duration && `${label("duration", lang)}: ${it.duration}`, it.instructions && `${label("instructions", lang)}: ${it.instructions}`].filter(Boolean).join(" · ")}
                    </div>
                  </>
                )}
              </li>
            ))}
          </ul>
          <p className="m-0 text-[14px] text-muted">{ui(lang, "noDose")}</p>
        </div>
      ) : null}
      {doc.sections.length ? (
        <div className="grid gap-2" data-testid="di-sections">
          <h4 className="m-0 text-[16px] font-semibold">{doc.type === "other_medical" ? ui(lang, "otherText") : ui(lang, "sections")}</h4>
          {doc.sections.map((s, i) => (
            <div key={`${s.key}-${i}`} className="grid gap-0.5" data-testid={`di-section-${s.key}`} data-status={sectionSure(s) ? "read" : "uncertain"}>
              <b className="text-[15px]">
                {s.key === "section" ? s.heading || label("section", lang) : label(s.key, lang)}
                {sectionSure(s) ? null : <span className="ml-2 rounded-full bg-[#fff4d6] px-2 py-0.5 text-[13.5px] font-semibold text-[#6b4e00]" data-testid="di-section-check">{ui(lang, "check")}</span>}
              </b>
              <p className="m-0 whitespace-pre-line text-[15px]">{s.text}</p>
            </div>
          ))}
        </div>
      ) : null}
      {anyUncertain ? <p className="m-0 text-[14px]" data-testid="di-check-help">{ui(lang, "checkHelp")}</p> : null}
      {exp.interpretive ? (
        <div className="grid gap-1.5 rounded-[12px] bg-brand-50 p-3" data-testid="di-interp">
          <h4 className="m-0 text-[16px] font-semibold">{ui(lang, "explanation")}</h4>
          {exp.interpretive.lines.map((l, i) => (
            <p key={i} className="m-0 text-[15px]">{l}</p>
          ))}
          {exp.interpretive.quoted.length ? (
            <blockquote className="m-0 border-l-4 border-brand-200 pl-2 text-[15px]" data-testid="di-quoted">
              <span className="text-[13.5px] text-muted">{ui(lang, "quoted")}</span>
              {exp.interpretive.quoted.map((q, i) => (
                <p key={i} className="m-0 whitespace-pre-line">{q}</p>
              ))}
            </blockquote>
          ) : null}
          {exp.interpretive.specialist ? <p className="m-0 text-[15px]" data-testid="di-specialist">{exp.interpretive.specialist}</p> : null}
          {exp.interpretive.next ? <p className="m-0 text-[15px]" data-testid="di-next">{exp.interpretive.next}</p> : null}
          {exp.interpretive.urgency ? <p className="m-0 text-[15px] font-semibold" data-testid="di-urgency">{exp.interpretive.urgency}</p> : null}
        </div>
      ) : exp.awaitingReview ? (
        <p className="m-0 rounded-[10px] bg-[#f4f1f2] p-2 text-[14.5px]" data-testid="di-awaiting">{ui(lang, "awaiting")}</p>
      ) : null}
      {exp.facts.length ? (
        <details className="rounded-[10px] border border-[#eee7ea] p-2" data-testid="di-facts">
          <summary className="cursor-pointer text-[15px] font-semibold">{ui(lang, "meaning")}</summary>
          <dl className="m-0 mt-2 grid gap-1.5">
            {exp.facts.map((f) => (
              <div key={f.key}>
                <dt className="text-[14.5px] font-semibold">{label(f.key, lang) === f.key ? f.key : label(f.key, lang)}</dt>
                <dd className="m-0 text-[14.5px]">{f.text}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
      <p className="m-0 text-[13.5px] text-muted" data-testid="di-draft">
        {ui(lang, "draft")} {ui(lang, "langNote")}
      </p>
      {where === "device" ? <p className="m-0 text-[13.5px] text-muted">{ui(lang, "device")}</p> : null}
      {onStartAgain || onAsLab ? (
        <div className="flex flex-wrap gap-2">
          {onAsLab ? <button type="button" className={bQuiet} onClick={onAsLab} data-testid="di-as-lab">{ui(lang, "asLab")}</button> : null}
          {onStartAgain ? <button type="button" className={bSecondary} onClick={onStartAgain} data-testid="di-start-again">{ui(lang, "startAgain")}</button> : null}
        </div>
      ) : null}
    </section>
  );
}
