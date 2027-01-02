// The review copies of the six policies (docs/legal/*-DRAFT.md) are made from legalText.ts, so the owner's and
// counsel's review reads exactly what the screens show. Regenerate: cd frontend && npx jiti scripts/legal-drafts.ts
// (legal.test.ts fails when a copy is out of date).
import type { Lang } from "../shell/i18n";
import { DRAFT_STATUS, LEGAL, LEGAL_HASH, LEGAL_VERSION, type LegalDoc, SUMMARY_NOTE, UPDATED, lp } from "./legalText";

const SUMMARIES: readonly [Lang, string][] = [["te", "Telugu summary (AI-written, needs a native speaker's review)"], ["hi", "Hindi summary (AI-written, needs a native speaker's review)"]];

/** The review copy of one policy: the English text, then the Telugu and Hindi summaries, with the review notice on top. */
export function legalMarkdown(doc: LegalDoc): string {
  const t = LEGAL[doc];
  const name = lp("en", t.title);
  const out: string[] = [
    `# ${name}: DRAFT for owner and legal counsel review`,
    "",
    `Version ${LEGAL_VERSION}. Source of truth: \`frontend/src/saas/legal/legalText.ts\` (this file is generated from it by \`frontend/scripts/legal-drafts.ts\`; \`legal.test.ts\` fails when it is out of date).`,
    "",
    "**Review notice:**",
    "",
    "* This is a plain-language draft written by the MedBridge team with AI help. It is not legal advice and has not been reviewed by a lawyer. Counsel must review it before MedBridge is offered commercially (owner decision D4). Until then every policy page shows \"Draft under legal review\".",
    "* It makes no claim that MedBridge meets any law, standard or certification. Each sentence about the product describes how MedBridge behaves today; counsel should check each one against the build that goes live.",
    "* Items marked [OWNER TO FILL: ...] need details only the owner can give; items marked [COUNSEL TO CONFIRM: ...] need a legal decision. The full list is in uat-prod/ws2/POLICIES-FOR-COUNSEL.md.",
    "* The Telugu and Hindi summaries were written with AI help and must be checked by a native speaker; the English text is the reference.",
    `* Shown in the app at \`welcome.html${LEGAL_HASH[doc]}\`, linked from the footer of the home page, every sign-in screen and the doctor and clinic forms.`,
    "",
    "## English (reference)",
    "",
    `### ${name}`,
    "",
    `${lp("en", DRAFT_STATUS)}. ${lp("en", UPDATED)}`,
    "",
    lp("en", t.summary),
    "",
  ];
  for (const s of t.sections) {
    out.push(`#### ${s.h}`, "");
    for (const p of s.p) out.push(p, "");
  }
  for (const [lang, label] of SUMMARIES) {
    out.push(`## ${label}`, "", `### ${lp(lang, t.title)}`, "", `${lp(lang, DRAFT_STATUS)}. ${lp(lang, UPDATED)}`, "", lp(lang, t.summary), "", `> ${lp(lang, SUMMARY_NOTE)}`, "");
  }
  return `${out.join("\n").trimEnd()}\n`;
}

export const LEGAL_DRAFT_FILE: Readonly<Record<LegalDoc, string>> = {
  terms: "docs/legal/TERMS-DRAFT.md",
  privacy: "docs/legal/PRIVACY-DRAFT.md",
  refund: "docs/legal/REFUND-DRAFT.md",
  contact: "docs/legal/CONTACT-DRAFT.md",
  grievance: "docs/legal/GRIEVANCE-DRAFT.md",
  deletion: "docs/legal/DATA-DELETION-DRAFT.md",
};
