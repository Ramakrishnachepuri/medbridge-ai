// Entry of the review site's common sign-in page (build:review only). vite.config.ts points the
// review build's index.html (the site root) here instead of the patient app shell, so every other
// build keeps index.html as it is and never contains this page.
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
import { registerShellWorker } from "./offline/register";

// M10 track RX: the QR code on a prescription PDF opens the site root with #v=<code>: the public check, no sign-in
const verifyCode = verifyCodeOfPage();
applySaasBrand();
document.title = verifyCode ? "MedBridge: Check a prescription" : "MedBridge review: Sign in";
registerShellWorker(); // M9 WP-O
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SaasStringsProvider>
      <ReviewBanner />
      <OfflineBanner />
      {/* M9 WP-O: signing in needs the internet; offline, a general question from the built-in library. UAT M1
          to M3 (2026-12-18): CommonSignIn puts that gate around its sign-in screens only, so the workspace it
          opens after sign-in behaves offline exactly as on /patient.html (each tab's own gate). */}
      {verifyCode ? <VerifyPage code={verifyCode} /> : <CommonSignIn />}
    </SaasStringsProvider>
  </StrictMode>,
);
