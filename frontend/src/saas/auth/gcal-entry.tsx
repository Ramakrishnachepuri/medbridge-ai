// Entry of /gcal/callback/ (M10 Phase 2a): the Google Calendar connect return page. Nothing else runs here.
import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-devanagari/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../index.css";
import { storedLang } from "../shell/prefs";
import { GcalCallback } from "./GcalCallback";

document.documentElement.lang = storedLang() ?? "en";
document.title = "MedBridge: Google Calendar";
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <GcalCallback />
  </StrictMode>,
);
