// The local provider: everything runs in the browser. Wraps the browser engine from v1
// (safety checks, MedlinePlus topic retrieval, medicine lookups against RxNav/openFDA/MedlinePlus).
import { DemoBackend } from "../../demo/backend";

let inst: DemoBackend | null = null;
export const localEngine = () => (inst ??= new DemoBackend());
