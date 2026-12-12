// Screen switch for the v2 prototype routes (#/consult, #/dashboard/doctor, ...).
import { lazy, Suspense } from "react";
import type { Route } from "../lib/router";
import { Notice } from "../ui/kit";
import { Checkout, ConsultSearch, DoctorBook, Visit } from "./pages/Consult";
import { Dashboard } from "./pages/Dashboards";
import { Global } from "./pages/Global";
import { Account, Notifications, WhatsReal } from "./pages/Misc";
import { CareJourney, FamilyConnect, Labs, MyMedicines, Passport, Voice } from "./pages/Modules";
import { Inbox, RxView } from "./pages/Rx";

// Demo-only: the M1 SaaS workspaces on the in-browser PostgreSQL (PGlite). Removed from non-demo builds.
const DemoWorkspace = __DEMO_ENV__ ? lazy(() => import("../../demo-env/DemoWorkspace")) : null;

export default function ProtoRoutes({ r }: { r: Extract<Route, { name: "proto" }> }) {
  const [a, b] = r.sub;
  const nf = <Notice kind="error">This page does not exist.</Notice>;
  switch (r.page) {
    case "consult":
      if (!a) return <ConsultSearch params={r.params} />;
      if (a === "doctor" && b) return <DoctorBook key={`${b}-${r.params.followup ?? ""}`} id={b} params={r.params} />;
      if (a === "pay" && b) return <Checkout id={b} />;
      if (a === "visit" && b) return <Visit id={b} />;
      return nf;
    case "rx":
      return a ? <RxView id={a} params={r.params} /> : nf;
    case "inbox":
      return <Inbox />;
    case "my-medicines":
      return <MyMedicines />;
    case "care-journey":
      return <CareJourney />;
    case "passport":
      return <Passport />;
    case "labs":
      return <Labs />;
    case "family-connect":
      return <FamilyConnect />;
    case "voice":
      return <Voice />;
    case "global":
      return <Global />;
    case "w":
      return DemoWorkspace ? (
        <Suspense fallback={<p data-testid="ws-loading">Loading…</p>}>
          <DemoWorkspace key={a ?? ""} ws={a ?? ""} />
        </Suspense>
      ) : (
        nf
      );
    case "dashboard":
      if (!__DEMO_ENV__) return nf;
      return <Dashboard key={a ?? ""} role={a ?? ""} params={r.params} />;
    case "whats-real":
    case "about":
      return <WhatsReal />;
    case "notifications":
      return <Notifications />;
    case "account":
      return <Account />;
    default:
      return nf;
  }
}
