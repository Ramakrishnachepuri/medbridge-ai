// Login latency (owner, 2026-12-27): timings of the sign-in screens' progress words and warm-up call.
/** "Still working, MedBridge may be waking up" shows after one sign-in call has run this long. */
export const STILL_WORKING_MS = 5_000;
/** The warm-up call (GET /api/v2/health) repeats this often, only while the code screen is on view. */
export const WARM_EVERY_MS = 4 * 60_000;
