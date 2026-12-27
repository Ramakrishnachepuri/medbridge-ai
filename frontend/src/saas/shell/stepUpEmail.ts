// Pilot email code sign-in (SAAS_FLAG_EMAIL_CODE_SIGNIN): the step-up popup may confirm with a 6-digit code emailed
// to the account (POST /auth/stepup/email-code, then /auth/stepup/email-verify). Offered only while the server says
// email_code_signin (GET /auth/options); the 5-minute step-up window is the server's and unchanged.
import type { StepUpEmailApi } from "../clinical/types";
import type { HttpClient } from "../http";

export function httpStepUpEmail(h: Pick<HttpClient, "request">): StepUpEmailApi {
  return {
    available: async () => Boolean((await h.request<{ email_code_signin?: boolean }>("GET", "/auth/options").catch(() => null))?.email_code_signin),
    send: async () => {
      await h.request("POST", "/auth/stepup/email-code");
    },
    verify: async (code: string) => {
      await h.request("POST", "/auth/stepup/email-verify", { code: code.trim() });
    },
  };
}
