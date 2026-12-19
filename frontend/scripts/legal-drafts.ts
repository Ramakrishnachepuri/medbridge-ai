// M10 final: writes the owner's legal review copies (docs/legal/TERMS-DRAFT.md, PRIVACY-DRAFT.md) from the texts
// the app shows (src/saas/legal/legalText.ts). Run: npx jiti scripts/legal-drafts.ts
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { LEGAL_DRAFT_FILE, legalMarkdown } from "../src/saas/legal/legalMarkdown";
import { LEGAL_DOCS } from "../src/saas/legal/legalText";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
for (const doc of LEGAL_DOCS) {
  const file = path.join(root, LEGAL_DRAFT_FILE[doc]);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, legalMarkdown(doc));
  console.log(`wrote ${LEGAL_DRAFT_FILE[doc]}`);
}
