// P5.L: whether the records library is served for this person (the HTTP client only, and the server answers
// GET /patient/{pid}/storage; it answers 404 while SAAS_FLAG_RECORDS_LIBRARY is off, or for a person not shared).
import { useEffect, useState } from "react";
import type { PatientApi } from "../patient/types";

/** P5.L: true once the library answers for this person (false: not served, flag off, or not this client). */
export function useLibraryServed(api: PatientApi, pid: string, enabled = true): boolean {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    let live = true;
    setOk(false);
    if (api.library && enabled) api.library.storage(pid).then(() => live && setOk(true), () => undefined);
    return () => {
      live = false;
    };
  }, [api, pid, enabled]);
  return ok;
}
