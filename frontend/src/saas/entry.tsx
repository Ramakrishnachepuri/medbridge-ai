// Shared bootstrap for the four workspace entry points. Each HTML file sets data-workspace.
import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-devanagari/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applySaasBrand, SAAS_BRANDED } from "../app/lib/brandName";
import { saasTitle } from "./shell/copy";
import "../index.css";
import { ReviewBanner } from "./ReviewBanner";
import { SaasStringsProvider } from "./strings";
import { type Ws, WORKSPACES, WS_LABEL } from "./types";
import WorkspaceApp from "./WorkspaceApp";
import { preloadWorkspace } from "./workspaceParts";
import { OfflineBanner } from "./offline/OfflineBanner";
import { TopStack } from "./offline/TopStack";
import { registerShellWorker } from "./offline/register";
import { guardWorkspacePage } from "./shell/historyGuard";

const el = document.getElementById("root")!;
const ws = (el.dataset.workspace ?? "patient") as Ws;
applySaasBrand();
if (SAAS_BRANDED) document.title = saasTitle(WORKSPACES.includes(ws) ? `${WS_LABEL[ws]} workspace` : undefined); // BRAND-01: no "Powered by" in the title
if (WORKSPACES.includes(ws)) void preloadWorkspace(ws); // UAT P1: this page's own screens (lazyPart.tsx), fetched alongside sign-in
registerShellWorker(); // M9 WP-O: the app shell opens offline (static files only, never /api/)
guardWorkspacePage(); // M17 UAT-07: Back to a public page signs out; a page restored from the back/forward cache loads again
if (__REVIEW_ENV__ && WORKSPACES.includes(ws)) document.title = `MedBridge review: ${WS_LABEL[ws]} workspace`;
// The kit's language and strings (SaaS provider: never opens IndexedDB, unlike the v1 AppProvider).
createRoot(el).render(
  <StrictMode>
    <SaasStringsProvider>
      <TopStack>
        {__REVIEW_ENV__ ? <ReviewBanner /> : null}
        <OfflineBanner />
      </TopStack>
      {WORKSPACES.includes(ws) ? <WorkspaceApp ws={ws} /> : <p>Unknown workspace.</p>}
    </SaasStringsProvider>
  </StrictMode>,
);
