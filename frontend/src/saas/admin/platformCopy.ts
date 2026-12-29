// P4.1 Platform Admin dashboards: the screen words. English only by the owner's P4.1 brief (the Platform Admin
// workspace is used by the owner's two accounts only); the navigation labels around these pages stay in
// English, Telugu and Hindi in shell/i18n.ts like every tab. Words are kept in one table, as the other screens
// keep theirs, so a translation can be added later without touching the components. No em or en dash.

export const P41 = Object.freeze({
  searchLabel: "Search",
  searchHint: {
    accounts: "Name or email",
    doctors: "Doctor, registration number or organisation",
    clinics: "Organisation name or short name",
    applications: "Applicant name, clinic name or email",
  },
  searchShort: "Type at least 2 characters.",
  statusLabel: "Show",
  sortLabel: "Order",
  sort: { newest: "Newest first", oldest: "Oldest first", name: "By name" },
  chips: {
    accounts: { active: "Active", suspended: "Suspended", all: "All" },
    doctors: { waiting: "Waiting", verified: "Verified", suspended: "Suspended", rejected: "Rejected", all: "All" },
    clinics: { active: "Active", suspended: "Suspended", all: "All" },
    applications: { pending: "Pending", approved: "Approved", rejected: "Rejected", all: "All" },
  },
  tiles: { total: "Total", active: "Active", inactive: "Inactive", waiting: "Waiting", verified: "Verified", pending: "Pending", decided: "Decided" },
  none: "Nothing matches.",
  more: "Show more",
  loading: "Loading",
  synthetic: "Test data",
  noSignIn: "No sign-in yet",
  registered: "Registered {when}",
  lastSignIn: "Last sign-in {when}",
  applied: "Applied {when}",
  decided: "Decided {when}",
  added: "Added {when}",
  firstApproval: "First approval given",
  members: "{n} active members",
  doctorsCount: "{n} doctors",
  applying: { doctor: "Doctor applicant", clinic: "Clinic applicant" },
  noRole: "No role yet",
  joined: { open_google: "Open sign-up with Google", open_email: "Open sign-up with email", google: "Google", email: "Email" },
  pilot: { patient: "Pilot patient", staff: "Pilot staff", applicant: "Pilot applicant" },
  revoked: "Pilot access revoked",
  status: { active: "Active", suspended: "Suspended", deleted: "Closed", applied: "Applied", under_review: "Under review", verified: "Verified", rejected: "Rejected", pending: "Pending", approved: "Approved" },
  kind: { clinic: "Clinic", independent_doctor: "Solo practice", organisation: "Group", doctor: "Doctor", platform: "Platform", demo: "Demo" },
  role: {
    patient: "Patient",
    family_member: "Family member",
    doctor: "Doctor",
    doctor_assistant: "Doctor's assistant",
    front_desk: "Front desk",
    tenant_admin: "Clinic admin",
    billing_admin: "Billing admin",
    platform_admin: "Platform admin",
    platform_support: "Platform support",
    auditor: "Auditor",
  },
  privacy: "Names and emails are shown to platform admins only. Every list you open is recorded in the activity log; what you search for is not.",
  // public registration card
  regTitle: "Public registration",
  regIntro: "Opens or closes new sign-ups. The server setting can always close it.",
  regServer: "Server setting",
  regSwitch: "Admin switch",
  regEffective: "New sign-ups",
  on: "On",
  off: "Off",
  open: "Open",
  closed: "Closed",
  regReason: {
    open: "Open until {until}.",
    server_off: "Closed by the server setting. The admin switch cannot open it.",
    ended: "Closed: the pilot end date has passed.",
    switch_off: "Closed by the admin switch.",
  },
  regAccounts: "Accounts {total} of {max}",
  regToday: "Today (India day) {today} of {daily}",
  regEmails: "Emails today (UTC) {sent} of {budget}",
  regClose: "Close new sign-ups",
  regOpen: "Open new sign-ups",
  regConfirmClose: "Close new sign-ups now? People on the pilot list, invitations and existing accounts are not affected.",
  regConfirmOpen: "Open new sign-ups again, within the server setting, caps and end date?",
  regReasonLabel: "Reason (5 to 200 characters)",
  regReasonShort: "Please give a reason of 5 to 200 characters.",
  regConfirm: "Confirm",
  cancel: "Cancel",
  regDone: { true: "New sign-ups are open.", false: "New sign-ups are closed." },
  regReadOnly: "This setting can only be read here.",
  regNote: "Every change asks for your authenticator code and is recorded with your name. Allowed up to 10 times an hour.",
  // provider status
  provTitle: "Service status",
  provIntro: "The service behind each part of MedBridge on this server. No keys or addresses are shown.",
  provStatus: { working: "Working", mock: "Test stand-in", needs_paid_activation: "Needs paid activation", none: "Not set up" },
  provAvailable: "Available",
  provUnavailable: "Not available",
  provSummary: "{working} working, {mock} test stand-ins, {paid} need paid activation, {down} not available.",
  provRuns: { server: "on the server", device: "on the phone", external: "external service" },
});

export type P41Kind = keyof typeof P41.chips;

/** Fills {name} placeholders. */
export function p41(text: string, vars?: Record<string, string | number>): string {
  return vars ? text.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : text;
}
