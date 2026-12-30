// saas-int integration (P5.4 Home hooks): Upload Prescription and Scan Medicine show on Home only when the server
// serves them (GET /auth/options says medicine_reads, SAAS_FLAG_MEDICINE_READS, off by default and pinned off in
// production, and records_library, where the files are kept). Each opens My Health Records on its own standard
// folder, where the person adds the prescription or the medicine photo. Message a Doctor opens its own tab, and
// My Credits and Subscription (P5.C, shown only while the server has credits on) opens its own tab.
import { useEffect, useState } from "react";
import type { PatientApi, PatientTab } from "../types";
import type { ModuleId } from "./modules";

/** Where a module whose screen is outside Home opens: a tab and its sub screen, or null when it has none here. */
export function moduleRoute(id: ModuleId): [PatientTab, string?] | null {
  if (id === "messages") return ["messages"];
  if (id === "credits") return ["credits"];
  if (id === "upload_prescription") return ["records", "library:printed_prescriptions"];
  if (id === "scan_medicine") return ["records", "library:medicine_photos"];
  return null;
}

/** True once the server says medicine reads and the records library are both served (HTTP client only). */
export function useMedicineReads(api: PatientApi): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    setOn(false);
    if (api.library && api.medicineReadsAvailable) api.medicineReadsAvailable().then((x) => live && setOn(x), () => undefined);
    return () => {
      live = false;
    };
  }, [api]);
  return on;
}
