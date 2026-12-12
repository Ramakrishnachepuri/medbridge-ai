// Shared bootstrap for the four workspace entry points. Each HTML file sets data-workspace.
import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-devanagari/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppProvider } from "../app/state";
import "../index.css";
import { type Ws, WORKSPACES } from "./types";
import WorkspaceApp from "./WorkspaceApp";

const el = document.getElementById("root")!;
const ws = (el.dataset.workspace ?? "patient") as Ws;
// AppProvider supplies the shared design system context (language, strings) used by the kit.
createRoot(el).render(
  <StrictMode>
    <AppProvider>{WORKSPACES.includes(ws) ? <WorkspaceApp ws={ws} /> : <p>Unknown workspace.</p>}</AppProvider>
  </StrictMode>,
);
