// Small shared pieces for the M9 restored sections (kept apart from PatientWorkspace.tsx).
import { createContext, useCallback, useEffect, useRef, useState } from "react";
import { bDanger, bQuiet, card } from "../clinical/brand";
import { ApiError } from "../types";
import { REVEAL_MARGIN, useReveal } from "../ui/reveal";
import type { RestoreApi } from "./restoreTypes";

/** The restored-features client, provided once by WorkspaceView so a slot in another module needs no new props. */
export const RestoreCtx = createContext<RestoreApi | null>(null);

export const errText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Something went wrong. Please try again.");

export function Box({ title, children, testId, right }: { title: string; children: React.ReactNode; testId: string; right?: React.ReactNode }) {
  return (
    <section className={`${card} grid gap-3`} data-testid={testId}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-[18px] font-semibold text-brand-600">{title}</h2>
        {right}
      </div>
      {children}
    </section>
  );
}

/** A result line of the restored sections; M10 Phase 1 (FUNC-11): it scrolls into view and takes focus when it appears (ui/reveal.tsx). */
export function Msg({ ok, err }: { ok?: string | null; err?: string | null }) {
  const errRef = useReveal<HTMLParagraphElement>(err || null);
  const okRef = useReveal<HTMLParagraphElement>(err ? null : ok || null);
  return (
    <>
      {err ? <p ref={errRef} tabIndex={-1} className={`m-0 rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger outline-none ${REVEAL_MARGIN}`} role="alert" data-testid="rs-error">{err}</p> : null}
      {ok ? <p ref={okRef} tabIndex={-1} className={`m-0 rounded-[10px] bg-[#eaf5ef] p-2 text-[15px] text-[#245a3f] outline-none ${REVEAL_MARGIN}`} role="status" data-testid="rs-ok">{ok}</p> : null}
    </>
  );
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): [T | null, string | null, () => void] {
  const [v, setV] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setErr(null);
    load().then(
      (x) => live && setV(x),
      (e) => live && setErr(errText(e)),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return [v, err, useCallback(() => setN((x) => x + 1), [])];
}

/** A yes/no question in a focus-trapped alert dialog (Escape or Cancel closes it). */
export function ConfirmDialog({ open, message, yes, no, danger = true, onYes, onNo, testId = "rs-confirm" }: { open: boolean; message: string; yes: string; no: string; danger?: boolean; onYes: () => void; onNo: () => void; testId?: string }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) first.current?.focus();
  }, [open]);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-3" onKeyDown={(e) => e.key === "Escape" && onNo()}>
      <div role="alertdialog" aria-modal="true" aria-label={message} className={`${card} grid max-w-[480px] gap-3`} data-testid={testId}>
        <p className="m-0 text-[16px]">{message}</p>
        <div className="flex flex-wrap gap-2">
          <button ref={first} type="button" className={bQuiet} onClick={onNo} data-testid={`${testId}-no`}>{no}</button>
          <button type="button" className={danger ? bDanger : bQuiet} onClick={onYes} data-testid={`${testId}-yes`}>{yes}</button>
        </div>
      </div>
    </div>
  );
}

/** Saves text as a file the person downloads (nothing is uploaded). */
export function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
