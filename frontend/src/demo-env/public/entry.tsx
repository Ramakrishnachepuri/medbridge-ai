// Entry of the public demo (build:public-demo, index.html via src/build/publicDemo.ts). Demo only.
import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-telugu/600.css";
import "@fontsource/noto-sans-devanagari/400.css";
import "@fontsource/noto-sans-devanagari/600.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../../index.css";
import { applySaasBrand } from "../../app/lib/brandName";
import PublicDemoApp from "./PublicDemoApp";

applySaasBrand();
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <PublicDemoApp />
  </StrictMode>,
);
