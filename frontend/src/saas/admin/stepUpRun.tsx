// Runs a change that may need a fresh authenticator code: a "step_up_required" answer opens the authenticator
// dialog, then runs the same change once more (P4.1 registration card, P4.2 record lifecycle).
import { useCallback, useState } from "react";
import { StepUpDialog } from "../clinical/DoctorClinical";
import { ApiError } from "../types";
import type { Lang } from "./i18n";

export type StepApi = Parameters<typeof StepUpDialog>[0]["api"];
export const errText = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

export function useStepUpRun(stepApi: StepApi | undefined, lang: Lang) {
  const [retry, setRetry] = useState<null | (() => Promise<void>)>(null);
  const run = useCallback(
    async (f: () => Promise<void>, onErr: (m: string) => void) => {
      const guarded = async () => {
        try {
          await f();
        } catch (e) {
          if (e instanceof ApiError && e.code === "step_up_required" && stepApi) setRetry(() => guarded);
          else onErr(errText(e));
        }
      };
      await guarded();
    },
    [stepApi],
  );
  const dialog =
    retry && stepApi ? (
      <StepUpDialog
        api={stepApi}
        lang={lang}
        onCancel={() => setRetry(null)}
        onDone={() => {
          const f = retry;
          setRetry(null);
          void f();
        }}
      />
    ) : null;
  return { run, dialog, asking: !!retry };
}
