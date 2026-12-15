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
import { ReviewBanner } from "./ReviewBanner";
import { SaasStringsProvider } from "./strings";
import { OfflineAskPanel } from "./offline/OfflineAskPanel";
import { OfflineBanner } from "./offline/OfflineBanner";
import { OfflineGate } from "./offline/OfflineGate";
import { registerShellWorker } from "./offline/register";

applySaasBrand();
document.title = "MedBridge review: Sign in";
registerShellWorker(); // M9 WP-O
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <SaasStringsProvider>
      <ReviewBanner />
      <OfflineBanner />
      {/* M9 WP-O: signing in needs the internet; offline, a general question from the built-in library */}
      <OfflineGate notice="signin" testId="signin-offline-gate">
        <CommonSignIn />
      </OfflineGate>
      <OfflineAskPanel />
    </SaasStringsProvider>
  </StrictMode>,
);
