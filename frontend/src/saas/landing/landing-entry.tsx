// Entry of the public landing page (welcome.html, M9). No sign-in, no data: words and drawings only.
import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-devanagari/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../index.css";
import Landing from "./Landing";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Landing review={__REVIEW_ENV__} />
  </StrictMode>,
);
