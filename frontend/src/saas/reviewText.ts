// Review site wording (build:review). Kept light (types.ts has no imports) so the review e2e can
// import it. Plain punctuation only (no em dashes).
import { NETWORK_MESSAGES } from "./networkError";
import { ApiError } from "./types";
export const REVIEW_BANNER_TEXT = "REVIEW. Invite-only test site with synthetic data. Do not enter real patient information.";
export const REVIEW_LOGIN_INVALID = "That email, password or code is not right.";
export const REVIEW_TOO_MANY = "Too many tries. Please wait a few minutes and try again.";
export const REVIEW_UNREACHABLE = "The review server did not answer. It may be waking up, so wait a minute and try again.";

/** One message per outcome. Any refusal (wrong factor, unknown email, malformed input) reads the same. */
export function reviewErrorText(e: unknown): string {
  // M10 Phase 1 (FUNC-07): no answer at all (status 0, code "network") is an outage, not a wrong password
  if (e instanceof ApiError && (e.status === 0 || e.code === "network")) return NETWORK_MESSAGES.en;
  if (e instanceof ApiError) return e.status === 429 ? REVIEW_TOO_MANY : e.status >= 500 ? REVIEW_UNREACHABLE : REVIEW_LOGIN_INVALID;
  return REVIEW_UNREACHABLE;
}
