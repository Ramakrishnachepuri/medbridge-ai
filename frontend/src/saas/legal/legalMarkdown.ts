// M10 final: the review copies of the Terms of Use and the Privacy Notice (docs/legal/TERMS-DRAFT.md and
// PRIVACY-DRAFT.md) are made from legalText.ts, so the owner's legal review reads exactly what the screens show.
// Regenerate: cd frontend && npx jiti scripts/legal-drafts.ts (legal.test.ts fails when a copy is out of date).
import type { Lang } from "../shell/i18n";
import { LEGAL, LEGAL_VERSION, type LegalDoc, lp } from "./legalText";

const LANGS: readonly [Lang, string][] = [["en", "English (reference)"], ["te", "Telugu (AI-written draft, needs a human translator)"], ["hi", "Hindi (AI-written draft, needs a human translator)"]];

/** The review copy of one document in the three languages, with the review notice on top (docs only, never on screen). */
export function legalMarkdown(doc: LegalDoc): string {
  const t = LEGAL[doc];
  const name = lp("en", t.title);
  const out: string[] = [
    `# ${name}: DRAFT for owner and legal counsel review`,
    "",
    `Version ${LEGAL_VERSION}. Source of truth: \`frontend/src/saas/legal/legalText.ts\` (this file is generated from it by \`frontend/scripts/legal-drafts.ts\`; \`legal.test.ts\` fails when it is out of date).`,
    "",
    "**Review notice (this file only; the app shows none of it):**",
    "",
    "* This is a plain-language draft written for the MedBridge preview. It is not legal advice and has not been reviewed by a lawyer. Counsel must review it before MedBridge is opened to real patients or to the public.",
    "* It makes no claim that MedBridge meets any law, standard or certification. Each sentence describes how the app behaves today; counsel should check each one against the build that goes live.",
    "* The Telugu and Hindi texts were written with AI help and must be checked by a human translator before real patient use.",
    "* Open points for the owner and counsel: the legal name and address of the operator, a contact address for questions and complaints (the text now points people to their clinic or the person who invited them), the governing law and place of disputes, any age rule for own accounts, where data is hosted, a list of service providers, and retention periods for clinical records.",
    "* Shown in the app at `welcome.html#terms` and `welcome.html#privacy`, linked from the landing page footer, every sign-in screen, and Profile (patient and family).",
    "",
  ];
  for (const [lang, label] of LANGS) {
    out.push(`## ${label}`, "", `### ${lp(lang, t.title)}`, "", lp(lang, t.updated), "", lp(lang, t.intro), "", `> ${lp(lang, t.preview)}`, "");
    for (const s of t.sections) {
      out.push(`#### ${lp(lang, s.h)}`, "");
      for (const p of s.p) out.push(lp(lang, p), "");
    }
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export const LEGAL_DRAFT_FILE: Readonly<Record<LegalDoc, string>> = { terms: "docs/legal/TERMS-DRAFT.md", privacy: "docs/legal/PRIVACY-DRAFT.md" };
