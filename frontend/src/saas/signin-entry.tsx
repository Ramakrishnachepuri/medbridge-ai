// Entry of the common sign-in page. The review build's site root (index.html) points here; since M12 every
// multi-page build also has it at /signin.html (the landing page's Sign in): one page for every role, which
// finds the person's roles and opens their workspace (a chooser only for several roles).
import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-devanagari/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applySaasBrand } from "../app/lib/brandName";
import "../index.css";
import CommonSignIn from "./CommonSignIn";
import { VerifyPage } from "./clinical/VerifyPage";
import { verifyCodeOfPage } from "./clinical/verifyCode";
import { ReviewBanner } from "./ReviewBanner";
import { SaasStringsProvider } from "./strings";
import { OfflineBanner } from "./offline/OfflineBanner";
import { TopStack } from "./offline/TopStack";
import { registerShellWorker } from "./offline/register";
import { HttpClient } from "./http";
import { guardPublicPage } from "./shell/historyGuard";

// M10 track RX: the QR code on a prescription PDF opens the site root with #v=<code>: the public check, no sign-in
const verifyCode = verifyCodeOfPage();
applySaasBrand();
document.title = verifyCode ? "MedBridge: Check a prescription" : __REVIEW_ENV__ ? "MedBridge review: Sign in" : "MedBridge: Sign in";
registerShellWorker(); // M9 WP-O
// M17 UAT-07: reached with Back or Forward from a workspace in this tab: sign out before the sign-in page draws,
// so it never opens that workspace again from the old session (shell/historyGuard.ts). The prescription check
// (#v=) is public and is not guarded.
const draw = () =>
  createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SaasStringsProvider>
      <TopStack>
        {__REVIEW_ENV__ ? <ReviewBanner /> : null}
        <OfflineBanner />
      </TopStack>
      {/* M9 WP-O: signing in needs the internet; offline, a general question from the built-in library. UAT M1
          to M3 (2026-12-18): CommonSignIn puts that gate around its sign-in screens only, so the workspace it
          opens after sign-in behaves offline exactly as on /patient.html (each tab's own gate). */}
      {verifyCode ? <VerifyPage code={verifyCode} /> : <CommonSignIn />}
    </SaasStringsProvider>
  </StrictMode>,
);
if (verifyCode) draw();
else void guardPublicPage(() => new HttpClient().signOut()).finally(draw);
