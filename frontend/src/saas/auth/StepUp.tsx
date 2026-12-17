// M10 Phase 2a (FR-19, AUTH-REPORT section 9 item 3): "Confirm it is you". When the server refuses a
// consent change, the record export or an account change with step_up_required (the last identity check
// is older than 5 minutes), the API client asks this host; the host shows one sheet over the page
// (passkey when that is offered, otherwise a code from the authenticator app or the account's email,
// the existing /auth/reauth steps), and once the person confirms, the client repeats the refused call
// once. Cancel leaves everything as it was and the screen shows its usual "could not" line.
// Nothing is stored: the code goes to the server and is dropped.
import { useCallback, useEffect, useRef, useState } from "react";
import { pageLang } from "../networkError";
import type { ReauthStart } from "../patient/restoreTypes";
import type { AccountSecurityApi } from "../shell/accountSecurity";
import { Button, CodeField, Note, Sheet } from "../ds/components";
import { authErrorText, passkeysSupported } from "./authErrors";
import { at } from "./authText";

export interface StepUpTarget {
  setStepUp(fn: ((ctx: { method: string; path: string; tenantId?: string }) => Promise<boolean>) | null): void;
}

type Ask = { tenantId?: string; resolve: (ok: boolean) => void };

/** Draws nothing until a refused call asks. One sheet at a time; a second refusal while it is open waits for the same answer. */
export function StepUpHost({ target, security, passkeyConfirm }: { target: StepUpTarget; security: AccountSecurityApi; passkeyConfirm?: () => Promise<void> }) {
  const [ask, setAsk] = useState<Ask | null>(null);
  const waiting = useRef<Promise<boolean> | null>(null);
  useEffect(() => {
    target.setStepUp((ctx) => {
      waiting.current ??= new Promise<boolean>((resolve) => setAsk({ tenantId: ctx.tenantId, resolve })).finally(() => (waiting.current = null));
      return waiting.current;
    });
    return () => target.setStepUp(null);
  }, [target]);
  const finish = useCallback(
    (ok: boolean) => {
      ask?.resolve(ok);
      setAsk(null);
    },
    [ask],
  );
  if (!ask) return null;
  return <StepUpSheet security={security} tenantId={ask.tenantId} passkeyConfirm={passkeyConfirm && passkeysSupported() ? passkeyConfirm : undefined} onDone={() => finish(true)} onCancel={() => finish(false)} />;
}

export function StepUpSheet({ security, tenantId, passkeyConfirm, onDone, onCancel }: { security: AccountSecurityApi; tenantId?: string; passkeyConfirm?: () => Promise<void>; onDone: () => void; onCancel: () => void }) {
  const lang = pageLang();
  const [start, setStart] = useState<ReauthStart | null>(null);
  const [code, setCode] = useState("");
  const [codeErr, setCodeErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async (f: () => Promise<void>) => {
    setErr(null);
    setBusy(true);
    try {
      await f();
    } catch (e) {
      setErr(authErrorText(lang, e));
      setCode("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet title={at(lang, "stepTitle")} onClose={onCancel} lang={lang} testId="stepup-sheet">
      <p className="mb-3 mt-0 text-[15px]">{at(lang, "stepBody")}</p>
      {!start ? (
        <div className="grid gap-2.5">
          {passkeyConfirm ? (
            <Button full icon="key" busy={busy} onClick={() => void run(async () => (await passkeyConfirm(), onDone()))} testId="stepup-passkey">
              {at(lang, "stepPasskey")}
            </Button>
          ) : null}
          <Button full kind={passkeyConfirm ? "secondary" : "primary"} busy={busy} onClick={() => void run(async () => setStart(await security.reauthStart(tenantId)))} testId="stepup-code">
            {at(lang, "stepCode")}
          </Button>
        </div>
      ) : (
        <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), code.length < 6 ? (setCodeErr(true), document.querySelector<HTMLElement>('[data-testid="stepup-code-input"]')?.focus()) : void run(async () => (await security.reauthVerify(start.challenge_id ?? "", code, tenantId), onDone())))}>
          <p className="m-0 text-[15px]">{at(lang, start.method === "authenticator" ? "codeTotp" : "codeEmail")}</p>
          <CodeField label={at(lang, "code")} value={code} onChange={(v) => (setCode(v), setCodeErr(false))} lang={lang} autoFocus error={codeErr ? at(lang, "needCode") : null} testId="stepup-code-input" />
          <Button type="submit" full busy={busy} testId="stepup-check">
            {at(lang, "stepCheck")}
          </Button>
        </form>
      )}
      {err ? (
        <div className="mt-3" role="alert" data-testid="stepup-error">
          <Note icon="alert">{err}</Note>
        </div>
      ) : null}
      <div className="mt-2">
        <Button kind="ghost" full onClick={onCancel} testId="stepup-cancel">
          {at(lang, "cancel")}
        </Button>
      </div>
    </Sheet>
  );
}
