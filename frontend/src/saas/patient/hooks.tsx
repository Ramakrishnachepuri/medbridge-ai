// Load and action hooks of the patient and family screens (moved out of PatientWorkspace.tsx in M9).
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../types";
import { confirmedCountry, useCountryChoice } from "../shell/prefs";
import type { PatientApi } from "./types";
import { ResultLine } from "../ui/reveal";
import { whenNotPressing } from "../ui/pressHold";
import { guarded, submitGuard } from "../ui/pendingSubmit";
import { PendingLine } from "../ui/PendingLine";

export const errText = (e: unknown) => (e instanceof ApiError ? e.message : e instanceof Error ? e.message : "Something went wrong. Please try again.");

/**
 * Run an action and show what happened. M10 Phase 1 (FUNC-02, 08, 09, 11-14): the message is shown
 * where the person pressed (`at`: the key of the row or form; `here(key)` renders it there) or, with no
 * key, in `banner`; either way it scrolls into view and takes focus (ui/reveal.tsx).
 */
export function useAction(after: () => void) {
  const [res, setRes] = useState<{ ok: string | null; err: string | null; at?: string; seq: number; pending?: boolean }>({ ok: null, err: null, seq: 0 });
  // UAT 2026-12-19 (owner items 2, 6): the pressed button is held pending and the same action never runs
  // twice at once (ui/pendingSubmit.ts); "Working on it" shows where the result will appear.
  const [guard] = useState(submitGuard);
  const run = useCallback(
    async (f: () => Promise<unknown>, done?: string, at?: string) => {
      const out = await guarded(guard, at ?? "", async () => {
        setRes((r) => ({ ok: null, err: null, at, seq: r.seq, pending: true }));
        try {
          await f();
          setRes((r) => ({ ok: done ?? null, err: null, at, seq: r.seq + 1 }));
          after();
          return true;
        } catch (e) {
          setRes((r) => ({ ok: null, err: errText(e), at, seq: r.seq + 1 }));
          return false;
        }
      });
      return out.ran ? out.value : false;
    },
    [after, guard],
  );
  const line = res.pending ? (
    <PendingLine lang={typeof document === "undefined" ? "en" : document.documentElement.lang} testId="pa-pending" />
  ) : (
    <ResultLine ok={res.ok} err={res.err} seq={res.seq} okId="pa-ok" errId="pa-error" />
  );
  const banner = res.at === undefined ? line : null;
  const here = (key: string) => (res.at === key ? line : null);
  const clear = useCallback(() => setRes((r) => (r.pending ? r : { ok: null, err: null, seq: r.seq })), []);
  // M10 Phase 2a: show the result again once the reload after it has drawn (a row that moved, a box that
  // appeared above it); only when a result is shown, so a first load or a cleared line stays as it is.
  const again = useCallback(() => setRes((r) => (r.ok || r.err ? { ...r, seq: r.seq + 1 } : r)), []);
  return { run, banner, here, clear, again };
}

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]): [T | null, string | null, () => void] {
  const [v, setV] = useState<T | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    setErr(null);
    // M10 Phase 4 (CI #186): data that arrives during a press is drawn once the press ends, so a list
    // growing above a button never moves it between pointerdown and the click (ui/pressHold.ts)
    load().then(
      (x) => whenNotPressing(() => live && setV(x)),
      (e) => whenNotPressing(() => live && setErr(errText(e))),
    );
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, n]);
  return [v, err, () => setN((x) => x + 1)];
}

/** The server's profile country (emergency.country_for: "in India" at sign-up), or null; loaded once per
 * api, and again when `profiles` changes (M12 follow-up: a new patient's footer was read before the first
 * profile existed and kept "local emergency services" after the profile said in India). */
export function useProfileCountry(api: PatientApi | undefined, profiles = 0): { country: string | null; loaded: boolean } {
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
  }, [api, profiles]);
  return st;
}

/**
 * The asker's confirmed country for the emergency numbers (v1.1.1 rule): the country the person confirmed
 * on this device (M9 parity #26), else the profile rule of the server; null when not known, and then the
 * line names no number, only "local emergency services".
 */
export function useEmergencyCountry(api: PatientApi | undefined, profiles = 0): string | null {
  const choice = useCountryChoice();
  const { country } = useProfileCountry(api, profiles);
  return confirmedCountry(choice, country);
}
