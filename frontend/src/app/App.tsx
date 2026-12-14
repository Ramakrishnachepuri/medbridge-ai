import { lazy, Suspense, useEffect } from "react";
import { navigate, useRoute, type Route } from "./lib/router";
import Family from "./pages/Family";
import Home from "./pages/Home";
import Privacy from "./pages/Privacy";
import ProfileForm from "./pages/ProfileForm";
import Welcome from "./pages/Welcome";
import { useApp } from "./state";
import Layout from "./ui/Layout";
import { Notice, Spinner } from "./ui/kit";
import { setProtoNamespace } from "./proto/store";

const Reports = lazy(() => import("./pages/Reports"));
const ReportNew = lazy(() => import("./pages/ReportNew"));
const ReportDetail = lazy(() => import("./pages/ReportDetail"));
const Timeline = lazy(() => import("./pages/Timeline"));
const DataPage = lazy(() => import("./pages/DataPage"));
const Medicines = lazy(() => import("./pages/Medicines"));
const Ask = lazy(() => import("./pages/Ask"));
const Doctor = lazy(() => import("./pages/Doctor"));
const ProtoRoutes = lazy(() => import("./proto/Routes"));

const OPEN: Route["name"][] = ["welcome", "privacy"];

// Pages that show one person's data start fresh when the selected person changes (key = person id),
// so nothing typed or picked for one person (a medicine being edited, symptoms for the doctor visit,
// selected reports, filters) carries over to the next. Ask keeps its own per-person handling (it
// must keep a request in flight for the person who asked); ReportDetail selects the report's owner.
function page(r: Route, pid: string) {
  switch (r.name) {
    case "welcome": return <Welcome />;
    case "onboarding": return null; // handled in App (shown only while there is no profile yet)
    case "home": return <Home key={pid} />;
    case "family": return <Family />;
    case "profile-new": return <ProfileForm />;
    case "profile-edit": return <ProfileForm id={r.id} />;
    case "reports": return <Reports key={pid} />;
    case "report-new": return <ReportNew method={r.method} />;
    case "report": return <ReportDetail id={r.id} />;
    case "timeline": return <Timeline key={pid} />;
    case "medicines": return <Medicines key={pid} />;
    case "ask": return <Ask />;
    case "doctor": return <Doctor key={pid} />;
    case "privacy": return <Privacy />;
    case "data": return <DataPage />;
    case "proto": return <ProtoRoutes key={`${r.page}/${r.sub.join("/")}?${new URLSearchParams(r.params)}|${pid}`} r={r} />;
    default: return null;
  }
}

export default function App() {
  const route = useRoute();
  const { mode, ready, profiles, t, storageError, active } = useApp();
  // the prototype's simulated records are kept apart for personal and demo mode, like real data
  setProtoNamespace(mode ?? "personal");
  const needsMode = !mode && !OPEN.includes(route.name);
  useEffect(() => {
    if (needsMode) navigate("/welcome", true);
  }, [needsMode]);
  // The "Who is this for?" form appears only once: during onboarding, before the first profile
  // exists. Any page asked for before then goes to #/start, which remembers where the person was
  // heading and goes straight there once the profile is saved. Adding more people later uses
  // Family > Add a person (#/family/new).
  const needsProfile = mode === "personal" && ready && !profiles.length;
  const toOnboarding = needsProfile && !OPEN.includes(route.name) && route.name !== "data" && route.name !== "onboarding";
  const leaveOnboarding = route.name === "onboarding" && !!mode && ready && !needsProfile;
  const here = location.hash.replace(/^#/, "") || "/";
  useEffect(() => {
    if (toOnboarding) navigate(`/start?next=${encodeURIComponent(route.name === "profile-new" ? "/" : here)}`, true);
  }, [toOnboarding, here, route.name]);
  useEffect(() => {
    if (leaveOnboarding && route.name === "onboarding") navigate(route.next, true);
  }, [leaveOnboarding, route]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [route]);

  let body: React.ReactNode;
  if (needsMode) body = null;
  else if (route.name === "not-found") body = <Notice kind="error">{t("not_found_page")}</Notice>;
  else if (mode && !ready && !OPEN.includes(route.name)) body = <Spinner label={t("loading")} />;
  else if (toOnboarding || leaveOnboarding) body = null;
  else if (route.name === "onboarding") body = mode === "personal" ? <ProfileForm next={route.next} /> : null;
  else body = page(route, active?.id ?? "none");

  // M7 (tracker #14): the demo workspaces draw their own MedBridge shell, so the patient app's outer
  // header, navigation and "Showing for" chip are not drawn around them (demo environment only).
  if (__DEMO_ENV__ && route.name === "proto" && route.page === "w")
    return <Suspense fallback={<Spinner label={t("loading")} />}>{body}</Suspense>;
  return (
    <Layout bare={route.name === "welcome" || route.name === "onboarding" || toOnboarding} route={route}>
      {storageError ? <Notice kind="warning">{t("storage_unavailable")}</Notice> : null}
      <Suspense fallback={<Spinner label={t("loading")} />}>{body}</Suspense>
    </Layout>
  );
}
