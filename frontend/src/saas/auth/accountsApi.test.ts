// M10 Phase 3 API client wiring: each call goes to the right route with the right body, sign-in answers are
// told apart (session, second step, link Google), no code is ever taken from a response, and the WebAuthn
// conversions round-trip.
import { describe, expect, it } from "vitest";
import { b64urlToBytes, bytesToB64url, creationOptions, httpAccounts, requestOptions, type Requester } from "./accountsApi";

function fake(answers: Record<string, unknown>) {
  const calls: { method: string; path: string; body: unknown; tenant?: string }[] = [];
  const h: Requester = {
    async request<T>(method: string, path: string, body?: unknown, tenant?: string): Promise<T> {
      calls.push({ method, path, body, tenant });
      return (answers[path] ?? {}) as T;
    },
  };
  return { h, calls };
}

describe("accounts API client", () => {
  it("tells a session, a second step and a Google link apart", async () => {
    const { h } = fake({
      "/auth/password/login": { step: "verify", flow_id: "f1", methods: ["totp"], reasons: ["staff_mfa"], expires_in: 600 },
      "/auth/google/signin": { step: "link_required", link_ticket: "t", message: "m" },
    });
    const api = httpAccounts(h);
    const a = await api.passwordSignIn(" kiran.doctor@example.test ", "pw");
    expect(a.kind).toBe("second_step");
    if (a.kind === "second_step") expect(a.step.methods).toEqual(["totp"]);
    expect((await api.googleSignIn("x.y.z")).kind).toBe("link_required");
    const { h: h2 } = fake({ "/auth/password/login": { access_token: "a", csrf_token: "c", aal: "aal1", mfa: "not_required", extra: "dropped" } });
    const s = await httpAccounts(h2).passwordSignIn("a@example.test", "pw");
    expect(s).toEqual({ kind: "session", tokens: { access_token: "a", csrf_token: "c", aal: "aal1", mfa: "not_required" } });
  });

  it("sends the documented bodies", async () => {
    const { h, calls } = fake({});
    const api = httpAccounts(h);
    await api.registerStart("n@example.test", "secret pass 1", "Lakshmi");
    await api.registerVerify("f", { link: "tok" });
    await api.forgot(" a@example.test ");
    await api.reset("f", { code: " 123456 " }, "new pass 12345", { lost_factor: true });
    await api.verifySecondStep("f", "email_code", " 654321 ");
    await api.join("appt-1", "tenant-9");
    await api.deletionExceptions();
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      "POST /auth/register/start",
      "POST /auth/register/verify",
      "POST /auth/password/forgot",
      "POST /auth/password/reset",
      "POST /auth/login/verify",
      "GET /appointments/appt-1/join",
      "GET /patient/data-rights/exceptions",
    ]);
    expect(calls[1].body).toEqual({ flow_id: "f", code: "", link: "tok" });
    expect(calls[2].body).toEqual({ email: "a@example.test" });
    expect(calls[3].body).toMatchObject({ code: "123456", lost_factor: true, totp_code: "" });
    expect(calls[4].body).toEqual({ flow_id: "f", method: "email_code", code: "654321" });
    expect(calls[5].tenant).toBe("tenant-9");
  });

  it("M14: forgot sends the page language for Telugu and Hindi, nothing for English", async () => {
    const { h, calls } = fake({});
    const api = httpAccounts(h);
    await api.forgot("a@example.test", "te");
    await api.forgot("a@example.test", "hi");
    await api.forgot("a@example.test", "en");
    await api.forgot("a@example.test", "fr");
    expect(calls.map((c) => c.body)).toEqual([{ email: "a@example.test", lang: "te" }, { email: "a@example.test", lang: "hi" }, { email: "a@example.test" }, { email: "a@example.test" }]);
  });

  it("never reads a code from a response", async () => {
    const { h } = fake({ "/auth/register/start": { flow_id: "f", expires_in: 600, message: "m", code: "123456" } });
    const r = await httpAccounts(h).registerStart("n@example.test", "pw");
    expect(r).toEqual({ flow_id: "f", expires_in: 600, message: "m" });
  });

  it("converts WebAuthn options and back", () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(b64urlToBytes(bytesToB64url(bytes))).toEqual(bytes);
    const c = creationOptions({ challenge: bytesToB64url(bytes), rp: { id: "app.example.test", name: "MedBridge" }, user: { id: "AAEC", name: "a", displayName: "a" }, pubKeyCredParams: [], excludeCredentials: [{ id: "AAEC", type: "public-key" }] });
    expect(new Uint8Array(c.challenge as ArrayBuffer)).toEqual(bytes);
    expect(new Uint8Array(c.user.id as ArrayBuffer)).toEqual(new Uint8Array([0, 1, 2]));
    const r = requestOptions({ challenge: "AAEC", rpId: "app.example.test", allowCredentials: [], userVerification: "required" });
    expect(r.userVerification).toBe("required");
  });
});
