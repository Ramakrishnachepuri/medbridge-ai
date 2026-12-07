import "@fontsource-variable/inter";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import LandingHeader from "./components/LandingHeader";
import MedBridgeApp from "./components/MedBridgeApp";
import { ApiBackend } from "./lib/api";
import "./index.css";

const demo = import.meta.env.VITE_DEMO === "1";
const backend = demo ? new (await import("./demo/backend")).DemoBackend() : new ApiBackend();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <main className="mx-auto w-full max-w-[1100px] px-4 py-6 md:px-8 md:py-10">
      {demo ? <LandingHeader /> : null}
      <MedBridgeApp backend={backend} compact={demo} />
      <footer className="mt-16 border-t border-line pt-4 text-[13.5px] text-muted">
        Independent portfolio project by Ramakrishna Chepuri. Synthetic data only. Health information from MedlinePlus (U.S. National Library of Medicine), openFDA, RxNorm and DailyMed. Not medical advice. No HIPAA compliance or clinical validation is claimed.
      </footer>
    </main>
  </StrictMode>,
);
