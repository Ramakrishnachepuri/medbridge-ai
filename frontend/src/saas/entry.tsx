// Shared bootstrap for the four workspace entry points. Each HTML file sets data-workspace.
import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-devanagari/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applySaasBrand } from "../app/lib/brandName";
import { AppProvider } from "../app/state";
import "../index.css";
import { ReviewBanner } from "./ReviewBanner";
import { type Ws, WORKSPACES, WS_LABEL } from "./types";
import WorkspaceApp from "./WorkspaceApp";
import { OfflineBanner } from "./offline/OfflineBanner";
import { registerShellWorker } from "./offline/register";

const el = document.getElementById("root")!;
const ws = (el.dataset.workspace ?? "patient") as Ws;
applySaasBrand();
registerShellWorker(); // M9 WP-O: the app shell opens offline (static files only, never /api/)
if (__REVIEW_ENV__ && WORKSPACES.includes(ws)) document.title = `MedBridge review: ${WS_LABEL[ws]} workspace`;
// AppProvider supplies the shared design system context (language, strings) used by the kit.
createRoot(el).render(
  <StrictMode>
    <AppProvider>
      {__REVIEW_ENV__ ? <ReviewBanner /> : null}
      <OfflineBanner />
      {WORKSPACES.includes(ws) ? <WorkspaceApp ws={ws} /> : <p>Unknown workspace.</p>}
    </AppProvider>
  </StrictMode>,
);
