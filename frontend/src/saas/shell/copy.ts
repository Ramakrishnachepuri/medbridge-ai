// M7 copy rules: words that must never reach a user-facing screen (owner rule, 13 Dec addendum), the
// raw-id and code patterns, and the checker used by the unit tests (every string table) and the e2e
// copy scan (every rendered workspace page in English, Telugu and Hindi). English text lives in
// i18n.ts with Telugu and Hindi.
export { pick, SHELL_TEXT, SOLO_TEXT, TAB_TEXT, TIP_TEXT, WS_TEXT } from "./i18n";

// M10 Phase 1 (BRAND-01, owner 2026-12-16): "MedBridge" alone is the product brand; no "Powered by" line.
export const BRAND = { name: "MedBridge" } as const;
/** The words no SaaS screen, title or file may show any more (BRAND-01), in English, Telugu and Hindi spellings. */
export const RETIRED_TAGLINE = /powered by\s*rsprs|rsprs\s*ai\s*(ద్వారా|द्वारा)|rsprs ai తయారు|rsprs ai ने बनाया|built by rsprs/i;
/** The page title of a SaaS page: the product name, without the retired tagline (src/app sets its own). */
export function saasTitle(page?: string): string {
  return page ? `MedBridge: ${page}` : "MedBridge";
}

/** Banned words and patterns, each with a short name for reports. */
export const BANNED: readonly { name: string; re: RegExp }[] = Object.freeze([
  { name: "tenant", re: /\btenants?\b/i },
  { name: "scope", re: /\bscopes?\b/i },
  { name: "RLS", re: /\bRLS\b/ },
  { name: "row-level", re: /row[- ]level/i },
  { name: "break-glass", re: /break[- ]?glass/i },
  { name: "adapter", re: /\badapters?\b/i },
  { name: "mock", re: /\bmock\b/i },
  { name: "uuid", re: /\buuid\b/i },
  { name: "CSV", re: /\bCSV\b/ },
  { name: "PGlite/PostgreSQL", re: /\bPGlite\b|\bPostgreSQL\b/i },
  { name: "entitlement", re: /\bentitlements?\b/i },
  { name: "feature flag", re: /\bfeature flags?\b/i },
  { name: "audit code", re: /\baudit (?:chain|code)\b/i },
  { name: "hash", re: /\b(?:signature )?hash\b|SHA-?256/i },
  { name: "TPG", re: /\bTPG\b/ },
  { name: "FAISS", re: /\bFAISS\b/ },
  { name: "LLM", re: /\bLLM\b|\bgroq\b/i },
  { name: "HIPAA", re: /\bHIPAA\b/i },
  { name: "DPDP", re: /\bDPDP\b/i },
  { name: "ABDM", re: /\bABDM\b/i },
  { name: "compliance", re: /\bcompliant\b|\bcompliance\b/i },
  { name: "em dash", re: /\u2014/ },
  { name: "raw id", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i },
  { name: "code word", re: /\b[a-z]+(?:_[a-z0-9]+)+\b/ },
  { name: "dotted key", re: /\b(?:adapter|scribe|abdm|ai|flag|payments?|messaging|email|feature)\.[a-z_]+\b/ },
  { name: "ISO date", re: /\b\d{4}-\d{2}-\d{2}\b/ },
  { name: "seconds in a time", re: /\b\d{1,2}:\d{2}:\d{2}\b/ },
]);
/** The same list as plain patterns (phase 1 name). */
export const BANNED_TERMS: readonly RegExp[] = Object.freeze(BANNED.map((b) => b.re));

/** The banned patterns a piece of copy contains (empty when it is clean). */
export function copyProblems(text: string): string[] {
  return BANNED.filter((b) => b.re.test(text)).map((b) => b.name);
}
