// M9 reports: choose a PDF, a photo or a screenshot, or take a photo with the phone camera, then read it
// on this device with the v1 reader (pdf.js text layer, or tesseract.js OCR served from this site). The
// file never leaves the device; the reader hands back a draft for the person to check.
import { useRef, useState } from "react";
import { catalog } from "../../../demo/parse";
import { DEMO_BASE } from "../../../demo/data";
import { tr, type Key } from "../../../app/i18n/strings";
import { ExtractError, extractFile, plausibility, type Draft } from "../../../app/lib/extract";
import { bQuiet, bSecondary } from "../../clinical/brand";
import { DsIcon } from "../../ds/components";
import { safeFetch } from "../../networkError";
import { ApiError } from "../../types";
import type { Lang } from "../types";
import { canUseCamera } from "./camera";
import { CameraCapture } from "./CameraCapture";
import { SAMPLE_REPORTS, sampleLabel, tidyDraftRows } from "./logic";
import { rt } from "./text";
import { MadeUpOnly } from "../../tester/Tester";

const SHOW_SAMPLES = __DEMO_ENV__ || __REVIEW_ENV__;

/** WS3 (D1): the profile sex as the reader's "M" or "F" (any other answer, or none: not used). */
export const readerSex = (sex: string | null | undefined): "M" | "F" | null => (sex === "female" ? "F" : sex === "male" ? "M" : null);

type DocIntel = typeof import("../../docintel/medical/lazy");
type Shown = { mod: DocIntel; doc: import("../../docintel/medical/types").MedDoc; lab: Draft | null };

export function ReportUpload({ lang, onDraft, onTypeInstead, approvals = {}, sex = null }: { lang: Lang; onDraft: (d: Draft) => void; onTypeInstead: () => void; approvals?: Record<string, boolean>; sex?: string | null }) {
  const [stage, setStage] = useState<string | null>(null);
  // WS6: a spirometry, ECG, scan report, discharge summary, pathology report, prescription or medicine pack gets its
  // structured result card (read on this device) instead of the lab review or a "no values" message
  const [shown, setShown] = useState<Shown | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cam, setCam] = useState(false);
  const pdfIn = useRef<HTMLInputElement>(null);
  const photoIn = useRef<HTMLInputElement>(null);
  const cameraIn = useRef<HTMLInputElement>(null);

  const run = async (file: File) => {
    setError(null);
    setCam(false);
    setStage(tr("stage_reading", lang));
    setShown(null);
    try {
      // WS3 (D1): a page that prints no sex is read with the sex in this person's profile (ranges printed per sex)
      const d = await extractFile(file, (s, pct) => setStage(s === "ocr" ? tr("stage_ocr", lang, { pct: pct ?? 0 }) : tr(`stage_${s}` as Key, lang)), { sex: readerSex(sex) });
      d.rows = tidyDraftRows(plausibility(d.rows, catalog()), { reportDate: d.date || null, picture: d.method === "ocr" || d.method === "pdf-ocr" });
      const mod = await import("../../docintel/medical/lazy");
      const r = mod.routeUpload(d.text, d.rows.length, { source: d.method === "pdf-text" ? "pdf-text" : "ocr", ocrConfidence: d.ocrConfidence, uncertainLines: d.uncertain });
      if (r.kind === "doc") setShown({ mod, doc: r.doc, lab: r.alsoLab ? d : null });
      else onDraft(d);
    } catch (e) {
      // a file with no blood test values: its own reader (spirometry, ECG, scan, discharge, prescription, other);
      // only a file with no readable text at all says what is read and what is not
      const read = e instanceof ExtractError && e.code === "no_values" ? e.read : undefined;
      const mod = read ? await import("../../docintel/medical/lazy").catch(() => null) : null;
      const r = mod && read ? mod.routeUpload(read.text, 0, { source: read.method === "pdf-text" ? "pdf-text" : "ocr", ocrConfidence: read.ocrConfidence, uncertainLines: read.uncertain }) : null;
      if (mod && r?.kind === "doc") setShown({ mod, doc: r.doc, lab: null });
      else setError(e instanceof ExtractError && e.code === "no_values" ? rt(lang, "noValuesHelp") : tr(e instanceof ExtractError ? (`err_${e.code}` as Key) : "err_ocr_failed", lang));
    } finally {
      setStage(null);
    }
  };
  const sample = async (name: string) => {
    setError(null);
    setStage(tr("stage_reading", lang));
    try {
      const r = await safeFetch(`${DEMO_BASE}/reports/${name}`, {});
      if (!r.ok) throw new Error(String(r.status));
      await run(new File([await r.blob()], name, { type: name.endsWith(".png") ? "image/png" : "application/pdf" }));
    } catch (e) {
      setStage(null);
      // no connection: the same plain words as every other SaaS screen (networkError.ts)
      setError(e instanceof ApiError && e.code === "network" ? e.message : tr("error_generic", lang));
    }
  };
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) void run(f);
  };
  const busy = !!stage;

  // M10 Phase 2b (p-upload, O4): one drop area, Upload file (PDF or image) and Take photo. Take photo opens
  // the phone's camera; on a computer with a camera the live camera opens, and without one (or when the
  // site turns cameras off) the photo file picker opens instead, so a photo can always be added.
  const fine = typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(pointer: fine)").matches;
  const webcam = fine && canUseCamera();
  if (shown) {
    const { DocResult, explain } = shown.mod;
    return (
      <div className="grid gap-3" data-testid="rep-upload">
        <DocResult doc={shown.doc} exp={explain(shown.doc, lang, approvals)} lang={lang} where="device" onStartAgain={() => setShown(null)} onAsLab={shown.lab ? () => onDraft(shown.lab!) : undefined} />
      </div>
    );
  }
  return (
    <div className="grid gap-3" data-testid="rep-upload">
      <h2 className="sr-only">{rt(lang, "addTitle")}</h2>
      <MadeUpOnly lang={lang} />
      <input ref={pdfIn} type="file" className="sr-only" accept="application/pdf,.pdf,image/png,image/jpeg,image/webp" onChange={pick} aria-label={rt(lang, "pdf")} data-testid="rep-file-pdf" />
      <input ref={photoIn} type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={pick} aria-label={rt(lang, "photo")} data-testid="rep-file-photo" />
      {/* capture="environment" opens the back camera on iPhone and Android; desktop browsers show a file picker */}
      <input ref={cameraIn} type="file" className="sr-only" accept="image/*" capture="environment" onChange={pick} aria-label={rt(lang, "camera")} data-testid="rep-file-camera" />
      <button type="button" disabled={busy} onClick={() => pdfIn.current?.click()} className="grid min-h-32 place-items-center gap-1 rounded-[14px] border-2 border-dashed border-[#d6cfd2] bg-[#fdfbfc] p-4 text-center hover:border-[#800020] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" data-testid="rep-drop">
        <span className="text-[#800020]"><DsIcon name="upload" size={40} /></span>
        <span className="text-[17px] font-semibold">{rt(lang, "dropTitle")}</span>
        <span className="text-[14px] text-muted">{rt(lang, "dropTypes")}</span>
      </button>
      <div className="grid grid-cols-2 gap-2.5">
        <button type="button" className={bSecondary} disabled={busy} onClick={() => pdfIn.current?.click()} data-testid="rep-choose-pdf">{rt(lang, "uploadFile")}</button>
        <button type="button" className={bSecondary} disabled={busy} onClick={() => (webcam ? setCam(true) : cameraIn.current?.click())} data-testid="rep-take-photo" data-camera={webcam ? "live" : "file"}>{rt(lang, "takePhoto")}</button>
      </div>
      <p className="m-0 text-[14px] text-muted" data-testid="rep-upload-privacy">{rt(lang, "addIntro")}</p>
      {cam ? <CameraCapture lang={lang} onPhoto={(f) => void run(f)} onClose={() => setCam(false)} /> : null}
      {cam ? <button type="button" className={`${bQuiet} justify-self-start`} onClick={() => (setCam(false), photoIn.current?.click())} data-testid="rep-choose-photo">{rt(lang, "photo")}</button> : null}
      {stage ? <p className="m-0 rounded-[10px] bg-brand-50 p-2 text-[15px]" role="status" aria-live="polite" data-testid="rep-stage">{stage}</p> : null}
      {error ? (
        <div className="grid gap-2" data-testid="rep-extract-error">
          <p className="m-0 rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert">{error}</p>
        </div>
      ) : null}
      <div className="flex items-start gap-2.5 rounded-[12px] bg-[#faf3f5] px-3.5 py-3 text-[14.5px]">
        <span className="mt-px text-[#800020]"><DsIcon name="camera" size={20} /></span>
        <span><b>{rt(lang, "tipsTitle")}</b><br />{rt(lang, "tipsBody")}</span>
      </div>
      <button type="button" className="flex min-h-14 w-full items-center gap-3 rounded-[12px] border border-[#e4dfe1] bg-white px-3.5 py-3 text-left text-[16px] font-semibold hover:border-[#800020] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#800020]" onClick={onTypeInstead} data-testid="rep-type-instead">
        <span className="text-[#800020]"><DsIcon name="edit" /></span>
        <span className="flex-1">{tr("type_instead", lang)}</span>
      </button>
      {SHOW_SAMPLES ? (
        <div className="grid gap-2 rounded-[12px] border border-[#e4dfe1] p-3" data-testid="rep-samples">
          <p className="m-0 text-[15px] font-semibold">{rt(lang, "samples")}</p>
          <p className="m-0 text-[14px] text-muted">{rt(lang, "samplesNote")}</p>
          <div className="flex flex-wrap gap-2">
            {SAMPLE_REPORTS.map((s) => (
              <button key={s} type="button" className={bQuiet} disabled={busy} onClick={() => void sample(s)} data-testid={`rep-sample-${s}`}>{sampleLabel(s, lang)}</button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
