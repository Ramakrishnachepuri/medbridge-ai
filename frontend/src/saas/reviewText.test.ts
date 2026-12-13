import { describe, expect, it } from "vitest";
import { REVIEW_BANNER_TEXT, REVIEW_LOGIN_INVALID, REVIEW_TOO_MANY, REVIEW_UNREACHABLE, reviewErrorText } from "./reviewText";
import { ApiError } from "./types";

describe("review sign-in messages", () => {
  it("reads the same for every refused factor or malformed input", () => {
    for (const [status, code] of [
      [400, "login_invalid"],
      [422, "validation"],
      [401, "unauthorized"],
      [403, "origin_not_allowed"],
      [404, "not_found"],
    ] as const)
      expect(reviewErrorText(new ApiError(status, code, `server says ${code}`))).toBe(REVIEW_LOGIN_INVALID);
  });
  it("separates rate limiting and an unreachable server", () => {
    expect(reviewErrorText(new ApiError(429, "rate_limited", "x"))).toBe(REVIEW_TOO_MANY);
    expect(reviewErrorText(new ApiError(503, "degraded", "x"))).toBe(REVIEW_UNREACHABLE);
    expect(reviewErrorText(new TypeError("Failed to fetch"))).toBe(REVIEW_UNREACHABLE);
  });
  it("uses no em dashes", () => {
    for (const s of [REVIEW_BANNER_TEXT, REVIEW_LOGIN_INVALID, REVIEW_TOO_MANY, REVIEW_UNREACHABLE]) expect(s).not.toContain("\u2014");
  });
});
