// All data files the browser demo needs, imported in one place so the demo can be copied into
// another site by changing only these paths.
import catalog from "../../../data/lab_catalog.json";
import family from "../../../data/samples/family.json";
import i18n from "../../../data/i18n.json";
import glossary from "../../../data/glossary_terms.json";
import medicineTerms from "../../../data/medicine_terms.json";
import type { I18n } from "../lib/types";

export const catalogData = catalog as unknown as { note: string; tests: { id: string; name: string; aliases: string[]; units: string[]; plausible: [number, number]; source: string; about: Record<string, string>; also_called?: string[] }[] };
export const familyData = family as {
  note: string;
  lab: string;
  members: { id: string; name: string; relation: string; age: number; sex: string; medicines: { name: string; label: string; note: string }[]; reports: { date: string; panels: (string | number)[][] }[] }[];
};
export const i18nData = i18n as unknown as I18n;
export const glossaryTerms = (glossary as { terms: Record<string, string> }).terms;
export const medicineTermsData = (medicineTerms as { terms: Record<string, string[]> }).terms;

/** Where the demo fetches static files (sample reports, cached medicines, recorded answers). */
export const DEMO_BASE = (import.meta.env.VITE_DEMO_BASE as string | undefined) ?? `${import.meta.env.BASE_URL}demo-data`;
