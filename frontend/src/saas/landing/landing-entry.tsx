// Entry of the public landing page (welcome.html, M9; and, in the production build, the site root index.html:
// owner decision D1 of 2026-12-20). No sign-in, no data: words and drawings only. At the production root the QR
// address of a prescription (/#v=<code>) still opens the public prescription check (lazy chunk, as before).
import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-devanagari/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../index.css";
import { verifyCodeOfPage } from "../clinical/verifyCode";
import Landing from "./Landing";
import { HttpClient } from "../http";
import { guardPublicPage } from "../shell/historyGuard";

const root = document.getElementById("root")!;
const rxCode = __ROOT_LANDING__ ? verifyCodeOfPage() : null;
if (rxCode) {
  void import("../clinical/verifyEntry").then((m) => m.mountVerifyPage(root, rxCode));
} else {
  // M17 UAT-07: reached with Back or Forward from a workspace in this tab: sign out first (shell/historyGuard.ts)
  void guardPublicPage(() => new HttpClient().signOut()).finally(() =>
    createRoot(root).render(
      <StrictMode>
        <Landing review={__REVIEW_ENV__} root={__ROOT_LANDING__} />
      </StrictMode>,
    ),
  );
}
