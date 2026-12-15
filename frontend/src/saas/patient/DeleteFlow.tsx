// M9 restore WP-D: the one confirm step every delete goes through (parts of a person's records, one
// person, all my personal data, or the whole account). Before anything happens the person reads, in
// plain words, what is deleted, what is kept and why; then confirms it is them (a code from their
// authenticator app or a new code to their email; on the practice site the code is shown on screen)
// and types the word. The server and the database check both again. Nothing is deleted on cancel.
import { useContext, useEffect, useRef, useState } from "react";
import { bDanger, bPrimary, bQuiet, card } from "../clinical/brand";
import { errText, RestoreCtx } from "./restoreParts";
import { type DeleteWhat, deleteText } from "./deleteText";
import { rt } from "./restoreText";
import { DELETE_WORDS, type ReauthStart, type RetentionView } from "./restoreTypes";
import type { Lang } from "./types";

export function DeleteFlow({ what, name, lang, onCancel, onDone, testId = "dr-confirm" }: { what: DeleteWhat; name: string; lang: Lang; onCancel: () => void; onDone: (word: string) => Promise<void>; testId?: string }) {
  const api = useContext(RestoreCtx)!;
  const [keep, setKeep] = useState<RetentionView | null>(null);
  const [start, setStart] = useState<ReauthStart | null>(null);
  const [code, setCode] = useState("");
  const [ok, setOk] = useState(false);
  const [word, setWord] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
    let live = true;
    api.retention().then(
      (k) => live && setKeep(k),
      () => live && setKeep(null),
    );
    return () => {
      live = false;
    };
  }, [api]);
  const t = deleteText(lang, what, name, keep);
  const shown = DELETE_WORDS[lang];
  const typed = word.trim();
  const wordOk = (Object.values(DELETE_WORDS) as string[]).includes(typed);
  const title = what.kind === "items" ? rt(lang, "dr_items_h", { name }) : what.kind === "person" ? rt(lang, "dr_delete_person_h", { name }) : what.kind === "all" ? rt(lang, "dr_all_h") : rt(lang, "dr_close_h");
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
    } catch (x) {
      setErr(errText(x));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/40 p-3" onKeyDown={(e) => e.key === "Escape" && onCancel()}>
      <div role="alertdialog" aria-modal="true" aria-label={title} className={`${card} grid max-w-[560px] gap-3`} data-testid={testId}>
        <h3 className="m-0 text-[18px] font-semibold">{title}</h3>
        <section className="grid gap-1" data-testid="dr-c-deleted">
          <h4 className="m-0 text-[16px] font-semibold">{rt(lang, "dr_c_deleted_h")}</h4>
          <ul className="m-0 grid gap-1 pl-5 text-[15px]">
            {t.deleted.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
        </section>
        <section className="grid gap-1" data-testid="dr-c-kept">
          <h4 className="m-0 text-[16px] font-semibold">{rt(lang, "dr_c_kept_h")}</h4>
          <ul className="m-0 grid gap-1 pl-5 text-[15px]">
            {t.kept.map((x) => (
              <li key={x}>{x}</li>
            ))}
          </ul>
          <p className="m-0 text-[14px] text-muted">{rt(lang, "dr_not_legal")}</p>
        </section>
        <p className="m-0 font-semibold">{rt(lang, "dr_c_undo")}</p>
        <section className="grid gap-2" data-testid="dr-reauth">
          <h4 className="m-0 text-[16px] font-semibold">{rt(lang, "dr_c_who")}</h4>
          {ok ? (
            <p className="m-0 text-[15px] text-[#1d6b3a]" data-testid="dr-reauth-ok">{rt(lang, "dr_c_ok")}</p>
          ) : !start ? (
            <button type="button" className={`${bQuiet} justify-self-start`} disabled={busy} onClick={() => void run(async () => setStart(await api.reauthStart()))} data-testid="dr-reauth-send">{rt(lang, "dr_c_send")}</button>
          ) : (
            <>
              <p className="m-0 text-[15px]">{rt(lang, start.method === "authenticator" ? "dr_c_code_app" : "dr_c_code_email")}</p>
              {/* Security rule: the code is shown on screen only in the in-browser demo (PGlite) build; the bundler drops this from review and production builds and check-bundle fails if it is there. */}
              {__DEMO_ENV__ && start.demo_code ? <p className="m-0 text-[15px]" data-testid="dr-reauth-demo-code">{rt(lang, "dr_c_demo_code", { code: start.demo_code })}</p> : null}
              <label className="grid gap-1 text-[15px]">
                {rt(lang, "dr_c_code")}
                <input className="min-h-11 max-w-[200px] rounded-[10px] border border-brand-200 px-2" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} data-testid="dr-reauth-code" />
              </label>
              <button type="button" className={`${bQuiet} justify-self-start`} disabled={busy || code.trim().length < 6} onClick={() => void run(async () => (await api.reauthVerify(start.challenge_id ?? "", code), setOk(true)))} data-testid="dr-reauth-check">{rt(lang, "dr_c_check")}</button>
            </>
          )}
        </section>
        <label className="grid gap-1 text-[15px] font-semibold">
          {rt(lang, "dr_c_type", { word: shown })}
          <input className="min-h-11 max-w-[260px] rounded-[10px] border border-brand-200 px-2 font-normal" value={word} onChange={(e) => setWord(e.target.value)} autoComplete="off" data-testid="dr-word" />
        </label>
        {err ? <p role="alert" className="m-0 text-[15px] text-[#b42318]" data-testid="dr-confirm-err">{err}</p> : null}
        <div className="flex flex-wrap gap-2">
          <button ref={first} type="button" className={bQuiet} onClick={onCancel} data-testid={`${testId}-no`}>{rt(lang, "dr_c_cancel")}</button>
          <button type="button" className={ok && wordOk ? bDanger : bPrimary} disabled={!ok || !wordOk || busy} onClick={() => void run(() => onDone(typed))} data-testid={`${testId}-yes`}>{rt(lang, "dr_c_yes")}</button>
        </div>
      </div>
    </div>
  );
}
