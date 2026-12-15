// M9 reports: choose a PDF, a photo or a screenshot, or take a photo with the phone camera, then read it
// on this device with the v1 reader (pdf.js text layer, or tesseract.js OCR served from this site). The
// file never leaves the device; the reader hands back a draft for the person to check.
import { useRef, useState } from "react";
import { catalog } from "../../../demo/parse";
import { DEMO_BASE } from "../../../demo/data";
import { tr, type Key } from "../../../app/i18n/strings";
import { ExtractError, extractFile, plausibility, type Draft } from "../../../app/lib/extract";
import { bPrimary, bQuiet, bSecondary } from "../../clinical/brand";
import { Icon } from "../../clinical/Icon";
import { safeFetch } from "../../networkError";
import { ApiError } from "../../types";
import type { Lang } from "../types";
import { canUseCamera } from "./camera";
import { CameraCapture } from "./CameraCapture";
import { SAMPLE_REPORTS, sampleLabel } from "./logic";
import { rt } from "./text";

const SHOW_SAMPLES = __DEMO_ENV__ || __REVIEW_ENV__;

export function ReportUpload({ lang, onDraft, onTypeInstead }: { lang: Lang; onDraft: (d: Draft) => void; onTypeInstead: () => void }) {
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [cam, setCam] = useState(false);
  const pdfIn = useRef<HTMLInputElement>(null);
  const photoIn = useRef<HTMLInputElement>(null);
  const cameraIn = useRef<HTMLInputElement>(null);

  const run = async (file: File) => {
    setError(null);
    setCam(false);
    setStage(tr("stage_reading", lang));
    try {
      const d = await extractFile(file, (s, pct) => setStage(s === "ocr" ? tr("stage_ocr", lang, { pct: pct ?? 0 }) : tr(`stage_${s}` as Key, lang)));
      d.rows = plausibility(d.rows, catalog());
      onDraft(d);
    } catch (e) {
      setError(tr(e instanceof ExtractError ? (`err_${e.code}` as Key) : "err_ocr_failed", lang));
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

  return (
    <div className="grid gap-3 rounded-[12px] border border-brand-200 p-3" data-testid="rep-upload">
      <h3 className="m-0 flex items-center gap-2 text-[17px] font-semibold text-brand-600"><Icon name="clipboard" /> {rt(lang, "addTitle")}</h3>
      <p className="m-0 text-[15px]" data-testid="rep-upload-privacy">{rt(lang, "addIntro")}</p>
      <input ref={pdfIn} type="file" className="sr-only" accept="application/pdf,.pdf" onChange={pick} aria-label={rt(lang, "pdf")} data-testid="rep-file-pdf" />
      <input ref={photoIn} type="file" className="sr-only" accept="image/png,image/jpeg,image/webp" onChange={pick} aria-label={rt(lang, "photo")} data-testid="rep-file-photo" />
      {/* capture="environment" opens the back camera on iPhone and Android; desktop browsers show a file picker */}
      <input ref={cameraIn} type="file" className="sr-only" accept="image/*" capture="environment" onChange={pick} aria-label={rt(lang, "camera")} data-testid="rep-file-camera" />
      <div className="grid gap-2 sm:flex sm:flex-wrap">
        <button type="button" className={bPrimary} disabled={busy} onClick={() => pdfIn.current?.click()} data-testid="rep-choose-pdf">{rt(lang, "pdf")}</button>
        <button type="button" className={bSecondary} disabled={busy} onClick={() => cameraIn.current?.click()} data-testid="rep-take-photo">{rt(lang, "camera")}</button>
        <button type="button" className={bSecondary} disabled={busy} onClick={() => photoIn.current?.click()} data-testid="rep-choose-photo">{rt(lang, "photo")}</button>
        {canUseCamera() ? (
          <button type="button" className={bQuiet} disabled={busy} onClick={() => setCam(true)} data-testid="rep-webcam">{rt(lang, "webcam")}</button>
        ) : null}
      </div>
      <p className="m-0 text-[14px] text-muted">{rt(lang, "cameraHint")}</p>
      {cam ? <CameraCapture lang={lang} onPhoto={(f) => void run(f)} onClose={() => setCam(false)} /> : null}
      {stage ? <p className="m-0 rounded-[10px] bg-brand-50 p-2 text-[15px]" role="status" aria-live="polite" data-testid="rep-stage">{stage}</p> : null}
      {error ? (
        <div className="grid gap-2" data-testid="rep-extract-error">
          <p className="m-0 rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert">{error}</p>
          <button type="button" className={`${bQuiet} justify-self-start`} onClick={onTypeInstead} data-testid="rep-type-instead">{tr("type_instead", lang)}</button>
        </div>
      ) : null}
      {SHOW_SAMPLES ? (
        <div className="grid gap-2 border-t border-brand-100 pt-2">
          <p className="m-0 text-[14px] text-muted">{rt(lang, "samples")}</p>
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
