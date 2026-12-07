import { useEffect, useRef, useState } from "react";
import { t } from "../demo/i18n";
import type { Backend, Lang, ReportAnalysis } from "../lib/types";
import { btnGhost, btnPrimary, ErrorBox, FlagBadge, Loading, MachineNote, SectionTitle } from "./common";
import { ui } from "./ui-strings";
import { SpeakButton } from "./voice";

const sampleLabel = (name: string) => {
  const [who, ...rest] = name.replace(/\.(pdf|png)$/, "").split("-");
  if (who === "quality") return "Sample with planted errors (PDF)";
  const kind = name.endsWith(".png") ? "phone photo, PNG" : "PDF";
  return `${who[0].toUpperCase()}${who.slice(1)} Rao, ${rest.join("-")} (${kind})`;
};

export default function ReportPanel({
  backend,
  lang,
  report,
  setReport,
  goTo,
}: {
  backend: Backend;
  lang: Lang;
  report: ReportAnalysis | null;
  setReport: (r: ReportAnalysis | null) => void;
  goTo: (tab: "assistant" | "doctor") => void;
}) {
  const [samples, setSamples] = useState<{ name: string; kb: number }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const lastFile = useRef<File | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    backend.samples().then(setSamples).catch(() => setSamples([]));
  }, [backend]);

  const run = async (file: File) => {
    setBusy(true);
    setError(null);
    setFileName(file.name);
    lastFile.current = file;
    try {
      setReport(await backend.analyzeFile(file, lang));
    } catch (e) {
      setReport(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // re-explain in the new language when the language changes
  useEffect(() => {
    if (report && report.lang !== lang && lastFile.current) void run(lastFile.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  const openSample = async (name: string) => {
    setBusy(true);
    setError(null);
    try {
      await run(await backend.sampleFile(name));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <section aria-labelledby="report-title">
      <SectionTitle id="report-title">{ui("upload_title", lang)}</SectionTitle>
      <p className="mt-2 rounded-[10px] border border-accent/30 bg-accent-soft px-4 py-3 text-[15px] text-ink" data-testid="upload-warning">
        {t("upload_warning", lang)}
      </p>
      <div
        className="mt-4 rounded-[14px] border-2 border-dashed border-ink/20 bg-white p-5 text-center md:p-8"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const f = e.dataTransfer.files?.[0];
          if (f) void run(f);
        }}
      >
        <input
          ref={inputRef}
          id="mb-file"
          data-testid="file-input"
          type="file"
          accept="application/pdf,image/png,image/jpeg"
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void run(f);
            e.target.value = "";
          }}
        />
        <label htmlFor="mb-file" className={`${btnPrimary} cursor-pointer`}>
          {ui("choose_file", lang)}
        </label>
        <p className="mt-2 text-[14px] text-muted">PDF, PNG, JPEG · max 8 MB</p>
      </div>
      <div className="mt-4">
        <p className="text-[14px] text-muted">{ui("or_sample", lang)}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {samples.map((s) => (
            <button key={s.name} type="button" className={btnGhost} onClick={() => void openSample(s.name)} disabled={busy} data-testid={`sample-${s.name}`}>
              {sampleLabel(s.name)}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-6">
        {busy ? <Loading text={ui("reading", lang)} /> : null}
        {error ? <ErrorBox message={error} lang={lang} /> : null}
        {report && !busy ? <ReportResult report={report} lang={lang} fileName={fileName} goTo={goTo} /> : null}
      </div>
    </section>
  );
}

function ReportResult({ report, lang, fileName, goTo }: { report: ReportAnalysis; lang: Lang; fileName: string | null; goTo: (tab: "assistant" | "doctor") => void }) {
  const r = report;
  const method = r.method === "ocr" ? `OCR (Tesseract)${r.ocr_confidence ? `, confidence ${r.ocr_confidence.toFixed(0)} of 100` : ""}` : r.method === "pdf-text" ? "PDF text layer" : "pasted text";
  return (
    <div data-testid="report-result">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h3 className="text-[18px] font-semibold text-ink">{ui("results", lang)}</h3>
        <p className="text-[14px] text-muted">
          {[fileName, r.meta.patient, r.meta.report_date, `read with ${method}`].filter(Boolean).join(" · ")}
          {r.meta.synthetic ? " · synthetic sample" : ""}
        </p>
      </div>
      <p className="mt-2 flex flex-wrap gap-2 text-[14.5px]" data-testid="summary">
        <span>
          {r.summary.high} <FlagBadge flag="high" lang={lang} />
        </span>
        <span>
          {r.summary.low} <FlagBadge flag="low" lang={lang} />
        </span>
        <span>
          {r.summary.normal} <FlagBadge flag="normal" lang={lang} />
        </span>
        {r.summary.unknown ? (
          <span>
            {r.summary.unknown} <FlagBadge flag="unknown" lang={lang} />
          </span>
        ) : null}
      </p>
      <MachineNote lang={r.machine_translated ? lang : "en"} />

      <ul className="mt-4 space-y-3" data-testid="values">
        {r.values.map((v, i) => {
          const ex = r.explanations[i];
          return (
            <li key={`${v.name}-${i}`} className="rounded-[12px] border border-line bg-white p-4" data-testid="value-row">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[17px] font-semibold text-ink">{v.name}</p>
                <FlagBadge flag={v.flag} lang={lang} />
              </div>
              <p className="mt-1 text-[16px] tabular-nums text-ink">
                <span className="font-semibold">{v.value_text}</span> {v.unit}
                <span className="text-muted">
                  {" "}
                  · {ui("report_range", lang)}: {v.ref ? v.ref.text : "-"}
                </span>
              </p>
              {ex ? (
                <>
                  <p className="mt-2 text-[15.5px] leading-[1.6] text-ink">{ex.text}</p>
                  {ex.about ? (
                    <p className="mt-2 text-[15px] leading-[1.6] text-muted">
                      <span className="font-medium text-ink">{ui("what_it_is", lang)}: </span>
                      {ex.about}{" "}
                      {ex.source_url ? (
                        <a href={ex.source_url} target="_blank" rel="noopener noreferrer" className="text-accent underline underline-offset-2">
                          MedlinePlus
                        </a>
                      ) : null}
                    </p>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ul>

      <div className="mt-5 rounded-[12px] border border-line bg-white p-4" data-testid="issues">
        <h4 className="text-[16px] font-semibold text-ink">{ui("checks", lang)}</h4>
        {r.issues.length ? (
          <ul className="mt-2 space-y-1.5">
            {r.issues.map((x, i) => (
              <li key={i} className="flex gap-2 text-[15px]" data-testid={`issue-${x.code}`}>
                <span aria-hidden className={x.level === "error" ? "text-accent" : "text-muted"}>
                  {x.level === "error" ? "✕" : "!"}
                </span>
                <span>{x.message}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-[15px] text-muted">{ui("checks_ok", lang)}</p>
        )}
      </div>

      <div className="mt-5 flex flex-wrap gap-2">
        <button type="button" className={btnPrimary} onClick={() => goTo("assistant")}>
          {ui("ask_about_report", lang)}
        </button>
        <button type="button" className={btnGhost} onClick={() => goTo("doctor")}>
          {ui("make_questions", lang)}
        </button>
        <SpeakButton lang={lang} text={r.explanations.filter((e) => e.flag === "high" || e.flag === "low").map((e) => e.text).join(" ") || t("verdict_normal", lang)} />
      </div>
    </div>
  );
}
