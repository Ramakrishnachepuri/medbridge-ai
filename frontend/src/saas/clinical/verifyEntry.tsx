// M10 batch, track RX: the public prescription check as its own small page, mounted by the production root entry
// (src/main.tsx) when the site root is opened with #v=<code> (the QR code on a prescription PDF). The review root
// (signin-entry.tsx) draws the same VerifyPage. No sign-in, nothing stored.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { VerifyPage } from "./VerifyPage";

export const VERIFY_TITLE = "MedBridge: Check a prescription";

export function mountVerifyPage(el: HTMLElement, code: string, base?: string): void {
  document.title = VERIFY_TITLE;
  createRoot(el).render(
    <StrictMode>
      <VerifyPage code={code} base={base} />
    </StrictMode>,
  );
}
