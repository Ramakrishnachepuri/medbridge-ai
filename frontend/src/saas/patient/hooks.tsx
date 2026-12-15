// Load and action hooks of the patient and family screens (moved out of PatientWorkspace.tsx in M9).
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../types";
import { confirmedCountry, useCountryChoice } from "../shell/prefs";
import type { PatientApi } from "./types";

export const errText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Something went wrong. Please try again.");

export function useAction(after: () => void) {
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const run = useCallback(
    async (f: () => Promise<unknown>, done?: string) => {
      setErr(null);
      setOk(null);
      try {
        await f();
        if (done) setOk(done);
        after();
        return true;
      } catch (e) {
        setErr(errText(e));
        return false;
      }
    },
    [after],
  );
  const banner = (
    <>
      {err ? <p className="rounded-[10px] bg-danger-soft p-2 text-[15px] text-danger" role="alert" data-testid="pa-error">{err}</p> : null}
      {ok ? <p className="rounded-[10px] bg-[#eaf5ef] p-2 text-[15px] text-[#245a3f]" role="status" data-testid="pa-ok">{ok}</p> : null}
    </>
  );
  return { run, banner };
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
  return [v, err, () => setN((x) => x + 1)];
}

/** The server's profile country (emergency.country_for: "in India" at sign-up), or null; loaded once. */
export function useProfileCountry(api: PatientApi | undefined): { country: string | null; loaded: boolean } {
  const [st, setSt] = useState<{ country: string | null; loaded: boolean }>({ country: null, loaded: false });
  useEffect(() => {
    let live = true;
    setSt({ country: null, loaded: false }); // another person's API: nothing of the previous one is kept
    if (!api) return;
    api.emergency().then(
      (e) => live && setSt({ country: e.country, loaded: true }),
      () => live && setSt({ country: null, loaded: true }),
    );
    return () => {
      live = false;
    };
  }, [api]);
  return st;
}

/**
 * The asker's confirmed country for the emergency numbers (v1.1.1 rule): the country the person confirmed
 * on this device (M9 parity #26), else the profile rule of the server; null when not known, and then the
 * line names no number, only "local emergency services".
 */
export function useEmergencyCountry(api: PatientApi | undefined): string | null {
  const choice = useCountryChoice();
  const { country } = useProfileCountry(api);
  return confirmedCountry(choice, country);
}
