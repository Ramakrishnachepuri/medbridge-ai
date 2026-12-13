// One shell, four workspaces (M1): header with the RSPRS AI branding and a workspace chip,
// tenant picker and role-aware nav, then the workspace home. Data comes from a SaasClient, so the
// same screens run against the FastAPI API or, in the demo, the in-browser PostgreSQL.
import { useCallback, useEffect, useMemo, useState } from "react";
import { PRODUCT_NAME } from "../app/lib/brandName";
import { LogoTile } from "../app/proto/ui";
import { btnQuiet, btnSecondary, Notice, Spinner } from "../app/ui/kit";
import { AdminOverview, AdminSection, MyInvitations } from "./admin/AdminWorkspace";
import { type AdminTab, adminTabs } from "./admin/nav";
import { type Lang as AdminLang, ta } from "./admin/i18n";
import type { Overview } from "./admin/types";
import { DoctorClinical } from "./clinical/DoctorClinical";
import { PatientCare } from "./clinical/PatientCare";
import { type AdminSection as SignInSection, tenantForSection } from "./signinRoutes";
import { tp } from "./patient/i18n";
import { AskView, BookingsView, ConsentsView, FamilyPeopleView, HistoryView, PatientHomeView, RecordsView, SharingView } from "./patient/PatientWorkspace";
import { type Lang as PatientLang, PATIENT_TABS, type PatientTab } from "./patient/types";
import { type AccessEvent, type Area, type AreaResult, type Consent, type Me, PURPOSE_LABEL, SCOPE_LABEL, type SaasClient, type WorkspaceHome, type Ws, WS_LABEL, WS_ROLES } from "./types";

type Tab = { id: string; label: string };
const ROLE_LABEL: Record<string, string> = {
  patient: "Patient", family_member: "Family member", doctor: "Doctor", tenant_admin: "Admin", platform_admin: "Platform admin",
  front_desk: "Front desk", doctor_assistant: "Assistant", billing_admin: "Billing", platform_support: "Support", auditor: "Auditor",
};

/** Nav items depend on the workspace AND the roles held in the chosen tenant. */
export function navFor(ws: Ws, roles: string[], clinical = false, adminExtra: AdminTab[] = [], patientOn = false, plang: PatientLang = "en"): Tab[] {
  if (ws === "patient" && patientOn) {
    // M5: the full patient workspace (only when the server offers the patient API)
    const t: Tab[] = PATIENT_TABS.map((id) => ({ id, label: tp(plang, id === "history" ? "history" : id) }));
    if (clinical) t.push({ id: "passport", label: "Health Passport" }, { id: "care", label: "My Care Journey" });
    return t;
  }
  if (ws === "family" && patientOn) return [{ id: "home", label: tp(plang, "home") }, { id: "people", label: tp(plang, "people") }];
  const t: Tab[] = [{ id: "home", label: "Home" }];
  if (ws === "patient") t.push({ id: "consents", label: "Consents" }, { id: "history", label: "Access history" });
  if (ws === "patient" && clinical) t.push({ id: "passport", label: "Health Passport" }, { id: "care", label: "My Care Journey" });
  if (ws === "family") t.push({ id: "people", label: "People I care for" });
  if (ws === "doctor") t.push({ id: "patients", label: "My patients" });
  if (ws === "doctor" && clinical && roles.includes("doctor")) t.push({ id: "clinical", label: "Clinical workspace" });
  if (ws === "admin") {
    if (roles.some((r) => ["tenant_admin", "platform_admin", "front_desk", "doctor_assistant", "billing_admin"].includes(r))) t.push({ id: "appointments", label: "Appointments" });
    if (roles.includes("tenant_admin") || roles.includes("platform_admin")) t.push({ id: "members", label: "Members" });
    t.push(...adminExtra); // M4 sections, only when the server offers the admin API
  }
  return t;
}

export function NoAccess({ ws, client }: { ws: string; client?: SaasClient }) {
  return (
    <div className="grid gap-3" data-testid="ws-no-access">
      <Notice kind="warning">You have no access to the {WS_LABEL[ws as Ws] ?? ws} workspace. If you think this is wrong, ask your clinic admin.</Notice>
      {client?.admin ? <MyInvitations api={client.admin} onAccepted={() => window.location.reload()} /> : null}
    </div>
  );
}

function Chips({ items }: { items: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {items.map((s) => (
        <span key={s} className="rounded-full bg-accent-soft px-2 py-0.5 text-[13px] font-semibold text-accent">{SCOPE_LABEL[s] ?? s}</span>
      ))}
    </span>
  );
}

function Panel({ title, children, testId }: { title: string; children: React.ReactNode; testId?: string }) {
  return (
    <section className="rounded-[14px] border border-line bg-white p-4" data-testid={testId}>
      <h2 className="mb-3 text-[18px] font-semibold text-ink">{title}</h2>
      {children}
    </section>
  );
}

function AreaButton({ client, pid, area, tenant }: { client: SaasClient; pid: string; area: Area; tenant: string }) {
  const [res, setRes] = useState<AreaResult | null>(null);
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" className={btnQuiet} onClick={async () => setRes(await client.readArea(pid, area, tenant))} data-testid={`open-${area}-${pid.slice(-4)}`}>
        {area === "reports" ? "Reports" : area === "medicines" ? "Medicines" : "Appointments"}
      </button>
      {res ? (
        <span className="text-[15px]" data-testid={`result-${area}-${pid.slice(-4)}`}>
          {res.status === 200 ? `${res.items.length} item${res.items.length === 1 ? "" : "s"}` : res.status === 403 ? "No access to this part" : "Not available to you"}
        </span>
      ) : null}
    </span>
  );
}

export function WorkspaceView({ client, me, ws, healthToolsHref, onSignOut, extraHeader, section }: { client: SaasClient; me: Me; ws: Ws; healthToolsHref?: string; onSignOut?: () => void; extraHeader?: React.ReactNode; section?: SignInSection }) {
  const tenants = useMemo(() => {
    const seen = new Map<string, { id: string; name: string; roles: string[] }>();
    for (const m of me.memberships) {
      if (!WS_ROLES[ws].includes(m.role)) continue;
      const e = seen.get(m.tenant_id) ?? { id: m.tenant_id, name: m.tenant_name, roles: [] };
      e.roles.push(m.role);
      seen.set(m.tenant_id, e);
    }
    return [...seen.values()];
  }, [me, ws]);
  // admin.html serves clinic and platform admins: a fixed section picks the organisation it opens on.
  const [tenant, setTenant] = useState(() => tenantForSection(tenants, ws === "admin" ? section : undefined));
  const [tab, setTab] = useState("home");
  const [home, setHome] = useState<WorkspaceHome | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [consents, setConsents] = useState<Consent[] | null>(null);
  const [history, setHistory] = useState<AccessEvent[] | null>(null);
  const [careFor, setCareFor] = useState<string | null>(null);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [alang, setAlang] = useState<AdminLang>("en");
  const [ptOn, setPtOn] = useState(false);
  const [plang, setPlang] = useState<PatientLang>("en");

  const load = useCallback(async () => {
    if (!tenant) return;
    setErr(null);
    try {
      const h = await client.home(ws, tenant);
      setHome(h);
      if (ws === "admin" && client.admin) {
        // M4: the admin sections appear only when this server offers the admin API
        setOverview(await client.admin.overview(tenant).catch(() => null));
      }
      if ((ws === "patient" || ws === "family") && client.patient) {
        // M5: the patient and family sections appear only when this server offers the patient API
        const probe = ws === "patient" ? client.patient.profiles() : client.patient.people();
        setPtOn(await probe.then(() => true, () => false));
      }
      if (ws === "patient" && h.profiles?.[0]) {
        setConsents(await client.consents(h.profiles[0].id));
        setHistory(await client.accessHistory(h.profiles[0].id));
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Something went wrong.");
    }
  }, [client, ws, tenant]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!me.workspaces.includes(ws) || tenants.length === 0) return <NoAccess ws={ws} client={client} />;
  const roles = home?.roles ?? tenants.find((t) => t.id === tenant)?.roles ?? [];
  const adminOn = ws === "admin" && Boolean(client.admin) && overview !== null && overview.tenant.id === tenant;
  const nav = navFor(ws, roles, Boolean(client.clinical), adminOn && overview ? adminTabs(roles, overview.platform, alang) : [], ptOn, plang);
  const pid = home?.profiles?.[0]?.id;

  return (
    <div className="grid gap-4" data-testid={`ws-${ws}`}>
      <header className="rounded-[16px] border border-line bg-white" data-testid="ws-header">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <LogoTile />
            <span className="flex min-w-0 flex-col leading-tight">
              <span className="text-[19px] font-semibold text-accent" data-testid="ws-brand">{PRODUCT_NAME}</span>
              <span className="text-[13px] font-medium text-muted">Powered by RSPRS AI</span>
            </span>
            <span className="rounded-full bg-accent px-3 py-1 text-[13px] font-semibold text-white" data-testid="ws-chip">{WS_LABEL[ws]}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[15px]">
            <span data-testid="ws-user">{me.display_name}</span>
            {tenants.length > 1 ? (
              <label className="flex items-center gap-1">
                <span className="text-muted">Organisation</span>
                <select className="min-h-11 rounded-[10px] border border-ink/35 bg-white px-2" value={tenant} onChange={(e) => (setTenant(e.target.value), setTab("home"), setOverview(null))} data-testid="ws-tenant">
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>{t.name}</option>
                  ))}
                </select>
              </label>
            ) : (
              <span className="text-muted" data-testid="ws-tenant-name">{tenants[0].name}</span>
            )}
            {onSignOut ? (
              <button type="button" className={btnQuiet} onClick={onSignOut} data-testid="ws-signout">Sign out</button>
            ) : null}
          </div>
        </div>
        {extraHeader}
        <nav aria-label={`${WS_LABEL[ws]} workspace`} className="flex flex-wrap gap-1 border-t border-line px-3 py-2" data-testid="ws-nav">
          {nav.map((n) => (
            <button key={n.id} type="button" aria-current={tab === n.id ? "page" : undefined} onClick={() => setTab(n.id)} className={`min-h-11 rounded-[10px] px-3 text-[15px] font-semibold ${tab === n.id ? "bg-accent text-white" : "text-ink hover:bg-accent-soft"}`} data-testid={`ws-nav-${n.id}`}>
              {n.label}
            </button>
          ))}
        </nav>
      </header>
      <p className="text-[14px] text-muted" data-testid="ws-roles">Signed in as {roles.map((r) => ROLE_LABEL[r] ?? r).join(", ")}</p>
      {err ? <Notice kind="error">{err}</Notice> : null}
      {!home && !err ? <Spinner label="Loading your workspace" /> : null}
      {home && (ws === "patient" || ws === "family") && ptOn ? (
        <div className="flex flex-wrap items-center gap-2 text-[15px]" data-testid="pa-bar">
          <label className="flex items-center gap-1">
            <span className="text-muted">Language</span>
            <select className="min-h-11 rounded-[10px] border border-ink/35 bg-white px-2" value={plang} onChange={(e) => setPlang(e.target.value as PatientLang)} data-testid="pa-lang">
              <option value="en">English</option>
              <option value="te">తెలుగు</option>
              <option value="hi">हिंदी</option>
            </select>
          </label>
          {plang !== "en" ? <span className="text-[13px] text-muted" data-testid="pa-lang-note">{tp(plang, "langNote")}</span> : null}
        </div>
      ) : null}
      {home && ws === "patient" && ptOn && client.patient && pid ? (
        <>
          {tab === "home" ? <PatientHomeView api={client.patient} pid={pid} lang={plang} onNav={(t: PatientTab) => setTab(t)} /> : null}
          {tab === "records" ? <RecordsView api={client.patient} pid={pid} lang={plang} /> : null}
          {tab === "bookings" ? <BookingsView api={client.patient} pid={pid} lang={plang} /> : null}
          {tab === "ask" ? <AskView api={client.patient} lang={plang} /> : null}
          {tab === "sharing" ? <SharingView api={client.patient} pid={pid} lang={plang} /> : null}
          {tab === "consents" ? <ConsentsView api={client.patient} pid={pid} lang={plang} /> : null}
          {tab === "history" ? <HistoryView api={client.patient} pid={pid} lang={plang} /> : null}
          {(tab === "passport" || tab === "care") && client.clinical ? (
            <PatientCare key={tab} api={client.clinical} tenant={tenant} pid={pid} name={home?.profiles?.[0]?.name ?? ""} view={tab} />
          ) : null}
          {healthToolsHref && tab === "home" ? (
            <a className={`${btnSecondary} justify-self-start`} href={healthToolsHref} data-testid="ws-health-tools">Open health tools on this phone (reports by photo or PDF, medicine reminders)</a>
          ) : null}
        </>
      ) : null}
      {home && ws === "patient" && !ptOn ? (
        <>
          {tab === "home" ? (
            <Panel title="Your health profile" testId="ws-patient-home">
              {home.profiles?.length ? <p className="text-[16px]">{home.profiles.map((p) => p.name).join(", ")}</p> : <p>No profile yet.</p>}
              <p className="mt-1 text-[15px] text-muted">{home.active_consents ?? 0} active consents.</p>
              {healthToolsHref ? (
                <a className={`${btnSecondary} mt-3`} href={healthToolsHref} data-testid="ws-health-tools">Open Ask AI, reports and medicines</a>
              ) : null}
            </Panel>
          ) : null}
          {tab === "consents" ? (
            <Panel title="Consents" testId="ws-consents">
              <ul className="grid gap-2">
                {(consents ?? []).map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[10px] border border-line p-3" data-testid="consent-row">
                    <span className="grid gap-1">
                      <span className="font-semibold">{PURPOSE_LABEL[c.purpose] ?? c.purpose}</span>
                      {c.scopes.length ? <Chips items={c.scopes} /> : null}
                      <span className="text-[13px] text-muted">Notice {c.notice_version}, given {new Date(c.given_at).toLocaleDateString("en-IN")}{c.withdrawn_at ? ", withdrawn" : ""}</span>
                    </span>
                    {!c.withdrawn_at && pid ? (
                      <button type="button" className={btnQuiet} onClick={async () => (await client.withdrawConsent(c.id), await load())} data-testid={`withdraw-${c.id.slice(-4)}`}>Withdraw</button>
                    ) : (
                      <span className="text-[14px] font-semibold text-muted">Withdrawn</span>
                    )}
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-[14px] text-muted">Withdrawing works straight away: anyone who relied on that consent loses access.</p>
            </Panel>
          ) : null}
          {(tab === "passport" || tab === "care") && client.clinical && pid ? (
            <PatientCare key={tab} api={client.clinical} tenant={tenant} pid={pid} name={home?.profiles?.[0]?.name ?? ""} view={tab} />
          ) : null}
          {tab === "history" ? (
            <Panel title="Who looked at your information" testId="ws-history">
              {history?.filter((h) => !h.by_me).length ? (
                <ul className="grid gap-1 text-[15px]">
                  {history.filter((h) => !h.by_me).map((h, i) => (
                    <li key={i} data-testid="history-row">{new Date(h.occurred_at).toLocaleString("en-IN")}: {h.action} by {h.actor_roles ?? "system"} ({h.outcome})</li>
                  ))}
                </ul>
              ) : (
                <p>No one else has opened your records yet.</p>
              )}
            </Panel>
          ) : null}
        </>
      ) : null}
      {home && ws === "family" && ptOn && client.patient ? (
        <FamilyPeopleView
          api={client.patient}
          lang={plang}
          careButton={(p) =>
            client.clinical ? (
              <button type="button" className={btnQuiet} onClick={() => setCareFor(careFor === p.patient_id ? null : p.patient_id)} data-testid={`family-care-${p.patient_id.slice(-4)}`}>
                Care plan and summary
              </button>
            ) : null
          }
          below={(p) => (careFor === p.patient_id && client.clinical ? <PatientCare api={client.clinical} tenant={tenant} pid={p.patient_id} name={p.name ?? p.relationship} view="care" family /> : null)}
        />
      ) : null}
      {home && ws === "family" && !ptOn ? (
        <Panel title="People I care for" testId="ws-family-home">
          {home.people?.length ? (
            <ul className="grid gap-2">
              {home.people.map((p) => (
                <li key={p.id} className="grid gap-2 rounded-[10px] border border-line p-3" data-testid="family-row">
                  <span className="font-semibold">{p.relationship[0].toUpperCase() + p.relationship.slice(1)} {p.is_nri ? "(you live abroad)" : ""}, {p.status}</span>
                  <Chips items={p.scopes} />
                  {p.status === "active" ? (
                    <span className="flex flex-wrap gap-2">
                      <AreaButton client={client} pid={p.patient_id} area="reports" tenant={tenant} />
                      <AreaButton client={client} pid={p.patient_id} area="medicines" tenant={tenant} />
                      {client.clinical ? (
                        <button type="button" className={btnQuiet} onClick={() => setCareFor(careFor === p.patient_id ? null : p.patient_id)} data-testid={`family-care-${p.patient_id.slice(-4)}`}>
                          Care plan and summary
                        </button>
                      ) : null}
                    </span>
                  ) : null}
                  {careFor === p.patient_id && client.clinical ? <PatientCare api={client.clinical} tenant={tenant} pid={p.patient_id} name={p.relationship} view="care" family /> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p>No one has shared their records with you yet.</p>
          )}
        </Panel>
      ) : null}
      {home && ws === "doctor" && tab === "clinical" && client.clinical ? <DoctorClinical api={client.clinical} tenant={tenant} doctorName={me.display_name} /> : null}
      {home && ws === "doctor" && tab !== "clinical" ? (
        <Panel title={tab === "home" ? "Today" : "My patients"} testId="ws-doctor-home">
          {home.patients?.length ? (
            <ul className="grid gap-2">
              {home.patients.map((p) => (
                <li key={p.patient_id} className="grid gap-2 rounded-[10px] border border-line p-3" data-testid="doctor-patient-row">
                  <span className="font-semibold">Patient {p.patient_id.slice(-4)} (access until {new Date(p.valid_until).toLocaleString("en-IN")})</span>
                  <Chips items={p.scopes} />
                  <span className="flex flex-wrap gap-2">
                    <AreaButton client={client} pid={p.patient_id} area="reports" tenant={tenant} />
                    <AreaButton client={client} pid={p.patient_id} area="medicines" tenant={tenant} />
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p data-testid="doctor-no-patients">No patients have shared access with you in this organisation.</p>
          )}
        </Panel>
      ) : null}
      {home && adminOn && overview ? (
        <div className="flex flex-wrap items-center gap-2 text-[15px]" data-testid="adm-bar">
          <label className="flex items-center gap-1">
            <span className="text-muted">Language</span>
            <select className="min-h-11 rounded-[10px] border border-ink/35 bg-white px-2" value={alang} onChange={(e) => setAlang(e.target.value as AdminLang)} data-testid="adm-lang">
              <option value="en">English</option>
              <option value="te">తెలుగు</option>
              <option value="hi">हिंदी</option>
            </select>
          </label>
          {alang !== "en" ? <span className="text-[13px] text-muted" data-testid="adm-lang-note">{ta(alang, "langNote")}</span> : null}
        </div>
      ) : null}
      {home && adminOn && overview && tab === "home" ? <AdminOverview o={overview} lang={alang} /> : null}
      {home && adminOn && overview && tab !== "home" && !(tab === "appointments" && !roles.some((r) => ["front_desk", "tenant_admin", "doctor_assistant"].includes(r))) ? (
        <AdminSection api={client.admin!} tenant={tenant} tab={tab} lang={alang} roles={roles} overview={overview} />
      ) : null}
      {home && ws === "admin" && (!adminOn || tab === "home" || (tab === "appointments" && !roles.some((r) => ["front_desk", "tenant_admin", "doctor_assistant"].includes(r)))) ? (
        <Panel title={tab === "members" ? "Members" : "Appointments"} testId="ws-admin-home">
          {tab === "members" ? (
            <p data-testid="admin-members">{home.member_count ?? 0} members in this organisation.</p>
          ) : home.appointments?.length ? (
            <ul className="grid gap-1 text-[15px]">
              {home.appointments.map((a) => (
                <li key={a.id} data-testid="admin-appt-row">{new Date(a.starts_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })} India time, {a.doctor_name}, {a.mode}, {a.status}</li>
              ))}
            </ul>
          ) : (
            <p>No appointments.</p>
          )}
          <p className="mt-2 text-[14px] text-muted">Admins see times, doctor and status only. Patient names, reasons and notes are never shown here.</p>
        </Panel>
      ) : null}
    </div>
  );
}
