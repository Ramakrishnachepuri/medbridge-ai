// P4.3 Platform Admin controlled test-data deletion (migration 0059; admin-lifecycle PLAN.md sections 5 and 7): the
// data shapes the server returns and the pure rules the screen uses to offer "Delete test data". The server and the
// database check everything again (basis, every exclusion, state, step-up, typed words, preview token).
import type { AccountRow, PlatformAdminApi, PlatformListResult, PlatformRow } from "./platformModel";

/** Accounts per deletion (PLAN.md section 5.5); the server and the database refuse more. */
export const TEST_DELETE_MAX = 10;
export type TestBasis = "synthetic" | "example_test" | "admin_alias";
export type TestCheck = "basis" | "not_protected" | "not_platform_staff" | "not_verification_account" | "not_self" | "no_real_organisation" | "no_real_share" | "no_real_invitation" | "no_real_care" | "no_legal_hold";
export const TEST_CHECKS: readonly TestCheck[] = ["basis", "not_protected", "not_platform_staff", "not_verification_account", "not_self", "no_real_organisation", "no_real_share", "no_real_invitation", "no_real_care", "no_legal_hold"];
export type TestCount = "patient_profiles" | "memberships" | "applications" | "onboarding_documents" | "onboarding_drafts" | "organisations_closed" | "invitations" | "appointments" | "sessions";
export const TEST_COUNTS: readonly TestCount[] = ["patient_profiles", "memberships", "applications", "onboarding_documents", "onboarding_drafts", "organisations_closed", "invitations", "appointments", "sessions"];

/** An account row with the P4.3 fields (the Test tag basis when verified, and whether it can be deleted now). */
export type TestAccountRow = AccountRow & { test?: TestBasis | null; deletable?: boolean };
export type TestListResult = PlatformListResult & { test_deletion?: boolean };

export interface TestPreviewAccount {
  id: string;
  basis: TestBasis | null;
  status: string;
  verified: boolean;
  deletable: boolean;
  checks: Record<TestCheck, boolean>;
  counts: Record<TestCount, number>;
}
export interface TestPreview {
  accounts: TestPreviewAccount[];
  rows: number;
  deletable: boolean;
  phrases: { en: string; te: string; hi: string };
  token: string | null;
  expires_at: string;
}
export interface TestDeleteResult {
  ok: boolean;
  deleted: number;
  counts: Partial<Record<TestCount, number>>;
  left: number;
}
export interface RetentionView {
  due: number;
  kept: number;
  next_end: string | null;
  last_run: string | null;
}
export interface TestDataApi {
  testPreview?(t: string, ids: string[]): Promise<TestPreview>;
  testDelete?(t: string, ids: string[], token: string, phrase: string, reason: string): Promise<TestDeleteResult>;
  retention?(t: string): Promise<RetentionView>;
  retentionSweep?(t: string, reason: string): Promise<{ ok: boolean; erased: number }>;
}
export type PlatformAdminApiP43 = PlatformAdminApi & TestDataApi;

/** The Test tag for an account row: from the verified-test rule only (never from the synthetic mark alone). */
export function testTag(r: PlatformRow): TestBasis | null {
  return (r as TestAccountRow).test ?? null;
}

/** What the row offers for Delete test data: hidden when the account is not a verified test account; shown with
 * a one-line reason when it is verified but still active. */
export function testDeletePlan(r: PlatformRow): null | { blocked: null | "needSuspended" } {
  const a = r as TestAccountRow;
  if (!a.test || a.protected || a.self) return null;
  return { blocked: a.deletable ? null : "needSuspended" };
}

/** The bulk bar's Delete test data is enabled only when every ticked row can be deleted now, at most 10. */
export function canBulkDelete(rows: PlatformRow[]): boolean {
  return rows.length > 0 && rows.length <= TEST_DELETE_MAX && rows.every((r) => testDeletePlan(r)?.blocked === null);
}
