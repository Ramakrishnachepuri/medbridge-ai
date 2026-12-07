import { useEffect, useState } from "react";
import type { Backend, DoctorResult, Lang, ReportAnalysis } from "../lib/types";
import { btnGhost, ErrorBox, Loading, MachineNote, SectionTitle } from "./common";
import { ui } from "./ui-strings";
import { SpeakButton } from "./voice";

const WHO = [
  { id: "report", label: "" },
  { id: "arjun", label: "Arjun (self)" },
  { id: "sita", label: "Sita (mother)" },
  { id: "venkat", label: "Venkat (father)" },
];

export default function DoctorPanel({ backend, lang, report, who, setWho }: { backend: Backend; lang: Lang; report: ReportAnalysis | null; who: string; setWho: (w: string) => void }) {
  const [res, setRes] = useState<DoctorResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let live = true;
    setRes(null);
    setError(null);
    if (who === "report" && !report) return;
    setBusy(true);
    const req = who === "report" ? { values: report!.values, lang } : { member_id: who, lang };
    backend
      .doctorQuestions(req)
      .then((r) => live && setRes(r))
      .catch((e) => live && setError((e as Error).message))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [backend, who, report, lang]);

  const text = res?.questions.map((q, i) => `${i + 1}. ${q.question}`).join("\n") ?? "";

  return (
    <section aria-labelledby="doc-title">
      <SectionTitle id="doc-title">{ui("doctor_title", lang)}</SectionTitle>
      <label className="mt-4 block max-w-md text-[15px] text-ink">
        {ui("doctor_for", lang)}
        <select className="mt-1 block min-h-12 w-full rounded-[12px] border border-ink/25 bg-white px-3 text-[16px]" value={who} onChange={(e) => setWho(e.target.value)} data-testid="doctor-who">
          {WHO.map((w) => (
            <option key={w.id} value={w.id}>
              {w.id === "report" ? ui("from_open_report", lang) : w.label}
            </option>
          ))}
        </select>
      </label>
      <div className="mt-5">
        {who === "report" && !report ? <p className="text-[15.5px] text-muted">{ui("open_report_first", lang)}</p> : null}
        {busy ? <Loading text={ui("thinking", lang)} /> : null}
        {error ? <ErrorBox message={error} lang={lang} /> : null}
        {res && !busy ? (
          <div className="rounded-[14px] border border-line bg-white p-5" data-testid="doctor-questions">
            <ol className="space-y-3">
              {res.questions.map((q, i) => (
                <li key={i} className="grid grid-cols-[28px_1fr] gap-2">
                  <span className="pt-0.5 font-semibold tabular-nums text-accent">{i + 1}.</span>
                  <span>
                    <span className="block text-[16px] leading-[1.6] text-ink">{q.question}</span>
                    <span className="block text-[13.5px] text-muted">Why: {q.why}</span>
                  </span>
                </li>
              ))}
            </ol>
            <MachineNote lang={res.machine_translated ? lang : "en"} />
            <div className="mt-4 flex flex-wrap gap-2 print:hidden">
              <button
                type="button"
                className={btnGhost}
                onClick={() => {
                  void navigator.clipboard?.writeText(text).then(() => setCopied(true));
                  setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? ui("copied", lang) : ui("copy", lang)}
              </button>
              <button type="button" className={btnGhost} onClick={() => window.print()}>
                {ui("print", lang)}
              </button>
              <SpeakButton text={text} lang={lang} />
            </div>
            <p className="mt-4 text-[13.5px] text-muted">
              These questions are built only from the results and medicines shown. They are prompts for a conversation with your doctor, not advice. {res.disclaimer}
            </p>
          </div>
        ) : null}
      </div>
    </section>
  );
}
