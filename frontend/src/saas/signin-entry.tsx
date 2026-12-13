// Entry of the review site's common sign-in page (build:review only). vite.config.ts points the
// review build's index.html (the site root) here instead of the patient app shell, so every other
// build keeps index.html as it is and never contains this page.
import "@fontsource-variable/inter";
import "@fontsource/noto-sans-telugu/400.css";
import "@fontsource/noto-sans-devanagari/400.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { applySaasBrand } from "../app/lib/brandName";
import { AppProvider } from "../app/state";
import "../index.css";
import CommonSignIn from "./CommonSignIn";
import { ReviewBanner } from "./ReviewBanner";

applySaasBrand();
document.title = "MedBridge review: Sign in";
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <AppProvider>
      <ReviewBanner />
      <CommonSignIn />
    </AppProvider>
  </StrictMode>,
);
