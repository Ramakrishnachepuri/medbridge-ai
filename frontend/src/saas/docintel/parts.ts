// wire-docs: the reading screen is its own lazily loaded chunk (lazyPart.tsx, the UAT P1 pattern), so the records
// library and every other workspace page carry none of its code until a record's details are opened on a server that
// serves it. deviceRead.ts (pdf.js, tesseract.js) is a further chunk loaded only when a reading starts.
import { group, part } from "../lazyPart";

const docReadsG = group(() => import("./DocReads"));
export const DocReadsPart = part(docReadsG, "DocReads");
