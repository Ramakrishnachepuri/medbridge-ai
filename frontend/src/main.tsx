import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-telugu/600.css";
import "@fontsource/noto-sans-devanagari/400.css";
import "@fontsource/noto-sans-devanagari/600.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./app/App";
import { AppProvider } from "./app/state";
import "./index.css";
import { applySaasBrand } from "./app/lib/brandName";
import { verifyCodeOfPage } from "./saas/clinical/verifyCode";

applySaasBrand();

// M10 track RX: the QR code on a prescription PDF opens the site root with #v=<code>. In a build with a
// backend (not the static demo) that is the public check page (src/saas), loaded only then; else the app.
const rxVerifyCode = import.meta.env.VITE_DEMO === "1" ? null : verifyCodeOfPage();
if (rxVerifyCode) {
  void import("./saas/clinical/verifyEntry").then((m) => m.mountVerifyPage(document.getElementById("root")!, rxVerifyCode));
} else {
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <AppProvider>
        <App />
      </AppProvider>
    </StrictMode>,
  );
}
