// M10 batch, track RX: the prescription PDF the patient (or a family member who may see prescriptions) can
// view, download and print, with a QR code for the public check; the "what the patient was told" chip for the
// doctor. The PDF is built on this device from the signed record the server returned, plus the opaque,
// server-signed check code (GET /prescriptions/{id}/verification). Nothing is uploaded. Demo watermark stays.
import { useCallback, useEffect, useState } from "react";
import type { Lang } from "../shell/i18n";
import { Button } from "../ds";
import { bQuiet } from "./brand";
import { Icon } from "./Icon";
import { fetchCheckCode, rxFileName, rxPdfBytes } from "./rxPdf";
import { reasonWord, rt, statusTone, statusWord } from "./rxText";
import type { ClinicalApi, Rx, RxNotifyStatus } from "./types";

const btn = `${bQuiet} min-h-11 text-[15px]`;

function blobUrl(bytes: Uint8Array): string {
  return URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
}

/** Withdrawn or replaced prescriptions say so next to the item (never a raw status code). */
export function RxStateNote({ status, reason, lang }: { status: string; reason?: string | null; lang: Lang }) {
  if (status !== "revoked" && status !== "superseded") return null;
  const why = status === "revoked" ? reasonWord(lang, reason) : null; // M10 final (0043): the reason the doctor chose
  return (
    <p className="mt-1 text-[14px] font-semibold text-brand-600" data-testid="rx-state">
      {rt(lang, status === "revoked" ? "withdrawn" : "replaced")}
      {why ? <span className="block font-normal" data-testid="rx-withdraw-reason">{rt(lang, "withdrawReason")}: {why}</span> : null}
    </p>
  );
}

export function RxPdfButtons({ api, tenant, rx, name, lang }: { api: ClinicalApi; tenant: string; rx: Rx; name: string; lang: Lang }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const run = async (what: "view" | "download" | "print") => {
    setErr(false);
    setBusy(true);
    try {
      const url = blobUrl(await rxPdfBytes(api, tenant, rx, name, window.location.origin));
      if (what === "download") {
        const a = document.createElement("a");
        a.href = url;
        a.download = rxFileName(rx);
        a.click();
      } else if (what === "view") {
        window.open(url, "_blank", "noopener");
      } else {
        // Print: the PDF in a hidden frame, then the browser's own print dialog (no library, nothing uploaded)
        const f = document.createElement("iframe");
        f.className = "sr-only";
        f.title = rt(lang, "print");
        f.setAttribute("aria-hidden", "true");
        f.dataset.testid = "rx-print-frame";
        f.onload = () => {
          try {
            f.contentWindow?.focus();
            f.contentWindow?.print();
          } catch {
            window.open(url, "_blank", "noopener"); // a browser that cannot print a framed PDF opens it instead
          }
        };
        f.src = url;
        document.body.appendChild(f);
        setTimeout(() => f.remove(), 60_000);
      }
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-2 grid gap-1" data-testid="rx-docs">
      <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} disabled={busy} onClick={() => void run("view")} data-testid="rx-view"><Icon name="note" size={16} /> {rt(lang, "view")}</button>
        <button type="button" className={btn} disabled={busy} onClick={() => void run("download")} data-testid="rx-download"><Icon name="download" size={16} /> {rt(lang, "pdf")}</button>
        <button type="button" className={btn} disabled={busy} onClick={() => void run("print")} data-testid="rx-print"><Icon name="qr" size={16} /> {rt(lang, "print")}</button>
      </div>
      <p className="text-[14px] text-muted">{busy ? rt(lang, "pdfBusy") : rt(lang, "pdfNote")}</p>
      {err ? <p className="text-[14px] text-danger" role="alert" data-testid="rx-docs-error">{rt(lang, "pdfFail")}</p> : null}
    </div>
  );
}

const TONE = {
  good: "border-[#1d6b3a] bg-[#e8f4ec] text-[#1d6b3a]",
  bad: "border-[#800020] bg-[#fbe7ec] text-[#800020]",
  quiet: "border-[#d6cfd2] bg-[#f0eeef] text-[#4a474b]",
};

/** The line with the check code printed under the QR code of the PDF (nothing when there is no code). */
export function RxCheckCodeLine({ code, lang }: { code: string | null; lang: Lang }) {
  if (!code) return null;
  return (
    <p className="m-0 break-all text-[14px]">
      {rt(lang, "checkCode")} <code data-testid="rx-check-code">{code}</code>
    </p>
  );
}

/** Doctor: the check code printed under the QR code of the PDF (the same code the patient's PDF carries). */
export function RxCheckCode({ api, tenant, rid, lang }: { api: ClinicalApi; tenant: string; rid: string; lang: Lang }) {
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void fetchCheckCode(api, tenant, rid).then((c) => live && setCode(c));
    return () => {
      live = false;
    };
  }, [api, tenant, rid]);
  return <RxCheckCodeLine code={code} lang={lang} />;
}

/** Doctor: download the PDF from the prescriptions list (the same generator as the patient's PDF). */
export function RxListPdfButton({ api, tenant, rx, name, label, lang }: { api: ClinicalApi; tenant: string; rx: Rx; name: string; label: string; lang: Lang }) {
  const [err, setErr] = useState(false);
  return (
    <span className="grid gap-1">
      <Button kind="secondary" small icon="download" testId="rx-list-pdf" onClick={() => {
        setErr(false);
        void downloadRxPdf(api, tenant, rx, name).catch(() => setErr(true));
      }}>{label}</Button>
      {err ? <span className="text-[14px] text-danger" role="alert" data-testid="rx-docs-error">{rt(lang, "pdfFail")}</span> : null}
    </span>
  );
}

/** Builds the PDF (rxPdfBytes: check code when the server serves one) and saves it; returns the bytes. */
export async function downloadRxPdf(api: ClinicalApi, tenant: string, rx: Rx, name: string): Promise<Uint8Array> {
  const bytes = await rxPdfBytes(api, tenant, rx, name, window.location.origin);
  const url = blobUrl(bytes);
  const a = document.createElement("a");
  a.href = url;
  a.download = rxFileName(rx);
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return bytes;
}

/** Doctor: what the patient was told about this signed prescription (in MedBridge, email status). */
export function RxNotifyChip({ api, tenant, rid, lang }: { api: ClinicalApi; tenant: string; rid: string; lang: Lang }) {
  const [st, setSt] = useState<RxNotifyStatus | null>(null);
  const [err, setErr] = useState(false);
  const load = useCallback(async () => {
    if (!api.rxNotifyStatus) return;
    setErr(false);
    try {
      setSt(await api.rxNotifyStatus(tenant, rid));
    } catch {
      setErr(true);
    }
  }, [api, tenant, rid]);
  useEffect(() => {
    void load();
  }, [load]);
  if (!api.rxNotifyStatus) return null;
  const email = st ? statusWord(lang, "email", st.email) : null;
  const inApp = st ? statusWord(lang, "in_app", st.in_app) : null;
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="rx-notify">
      <span className="text-[14px] font-semibold">{rt(lang, "told")}:</span>
      {inApp ? <span className={`inline-flex min-h-8 items-center rounded-full border px-3 text-[14px] ${TONE.good}`} data-testid="rx-notify-inapp">{inApp}</span> : null}
      {email ? (
        <span className={`inline-flex min-h-8 items-center rounded-full border px-3 text-[14px] ${TONE[statusTone(st?.email)]}`} data-testid="rx-notify-email" data-status={st?.email ?? ""}>
          {email}
        </span>
      ) : null}
      {err ? <span className="text-[14px] text-danger" role="alert">{rt(lang, "statusFail")}</span> : null}
      <button type="button" className={`${bQuiet} min-h-11 text-[14px]`} onClick={() => void load()} data-testid="rx-notify-refresh">{rt(lang, "checkAgain")}</button>
    </div>
  );
}
