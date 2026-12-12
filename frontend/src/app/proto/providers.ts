// Provider adapter layer for the paid integrations the v2 prototype simulates (payments, video,
// email, WhatsApp/SMS). The app only talks to these interfaces. Each one has a Mock implementation
// that runs entirely in the browser, costs nothing and never calls a third party. A real provider
// (Razorpay, Stripe, Google Meet, Jitsi, SES, Twilio, WhatsApp Cloud API, ...) is added later by
// writing a class that implements the same interface and selecting it with a build-time variable:
//   VITE_PAYMENT_PROVIDER, VITE_VIDEO_PROVIDER, VITE_EMAIL_PROVIDER, VITE_MESSAGING_PROVIDER
// Every variable defaults to "mock". No keys live in the frontend, ever: a real provider must go
// through the MedBridge server. Selecting a name that is not registered falls back to the mock and
// reports it, so a misconfigured build can never charge, call or message anyone by accident.

export type ProviderKind = "payment" | "video" | "email" | "messaging";

export type PaymentOrder = { orderId: string; amount: number; currency: "INR"; description: string };
export type PaymentResult = { ok: true; paymentId: string; method: string } | { ok: false; reason: string };
export interface PaymentProvider {
  readonly name: string;
  readonly testMode: boolean;
  createOrder(amount: number, description: string): Promise<PaymentOrder>;
  /** outcome lets the mock checkout simulate a success or a decline. */
  capture(order: PaymentOrder, method: string, outcome: "success" | "failure"): Promise<PaymentResult>;
}

export type VideoRoom = { url: string; placeholder: boolean; label: string };
export interface VideoProvider {
  readonly name: string;
  createRoom(appointmentId: string): Promise<VideoRoom>;
}

export type OutgoingEmail = { to: string; subject: string; body: string; link?: string };
export type SentReceipt = { id: string; at: string; simulated: boolean };
export interface EmailProvider {
  readonly name: string;
  send(mail: OutgoingEmail): Promise<SentReceipt>;
}

export type OutgoingMessage = { channel: "sms" | "whatsapp"; to: string; text: string };
export interface MessagingProvider {
  readonly name: string;
  send(msg: OutgoingMessage): Promise<SentReceipt>;
}

const rid = (p: string) => `${p}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const letters = (n: number) => Array.from({ length: n }, () => "abcdefghijkmnopqrstuvwxyz"[Math.floor(Math.random() * 25)]).join("");

/** Sinks the mock email and messaging providers deliver to (the in-app inbox and message log). */
type Sink<T> = (item: T & SentReceipt) => void;
let emailSink: Sink<OutgoingEmail> = () => {};
let messageSink: Sink<OutgoingMessage> = () => {};
export function connectSinks(e: Sink<OutgoingEmail>, m: Sink<OutgoingMessage>) {
  emailSink = e;
  messageSink = m;
}

export class MockPaymentProvider implements PaymentProvider {
  readonly name = "mock";
  readonly testMode = true;
  async createOrder(amount: number, description: string): Promise<PaymentOrder> {
    return { orderId: rid("order_test"), amount, currency: "INR", description };
  }
  async capture(_order: PaymentOrder, method: string, outcome: "success" | "failure"): Promise<PaymentResult> {
    await new Promise((r) => setTimeout(r, 250));
    return outcome === "success" ? { ok: true, paymentId: rid("pay_test"), method } : { ok: false, reason: "Simulated decline (test mode)" };
  }
}

export class MockVideoProvider implements VideoProvider {
  readonly name = "mock";
  async createRoom(): Promise<VideoRoom> {
    // Shaped like a Google Meet link, but it is only a placeholder: no meeting is created.
    return { url: `meet.google.com/${letters(3)}-${letters(4)}-${letters(3)}`, placeholder: true, label: "Video link placeholder (no real meeting is created)" };
  }
}

export class MockEmailProvider implements EmailProvider {
  readonly name = "mock";
  async send(mail: OutgoingEmail): Promise<SentReceipt> {
    const r = { id: rid("mail"), at: new Date().toISOString(), simulated: true };
    emailSink({ ...mail, ...r });
    return r;
  }
}

export class MockMessagingProvider implements MessagingProvider {
  readonly name = "mock";
  async send(msg: OutgoingMessage): Promise<SentReceipt> {
    const r = { id: rid("msg"), at: new Date().toISOString(), simulated: true };
    messageSink({ ...msg, ...r });
    return r;
  }
}

type Registry = { payment: Record<string, () => PaymentProvider>; video: Record<string, () => VideoProvider>; email: Record<string, () => EmailProvider>; messaging: Record<string, () => MessagingProvider> };
/** Real providers register here later (for example payment: { razorpay: () => new RazorpayServerProvider() }). */
export const REGISTRY: Registry = {
  payment: { mock: () => new MockPaymentProvider() },
  video: { mock: () => new MockVideoProvider() },
  email: { mock: () => new MockEmailProvider() },
  messaging: { mock: () => new MockMessagingProvider() },
};

const env = import.meta.env as Record<string, string | undefined>;
export const CONFIG: Record<ProviderKind, string> = {
  payment: (env.VITE_PAYMENT_PROVIDER ?? "mock").trim() || "mock",
  video: (env.VITE_VIDEO_PROVIDER ?? "mock").trim() || "mock",
  email: (env.VITE_EMAIL_PROVIDER ?? "mock").trim() || "mock",
  messaging: (env.VITE_MESSAGING_PROVIDER ?? "mock").trim() || "mock",
};

export function selectProvider<K extends ProviderKind>(kind: K, name = CONFIG[kind]): { provider: ReturnType<Registry[K][string]>; requested: string; fellBack: boolean } {
  const reg = REGISTRY[kind] as Record<string, () => unknown>;
  const make = reg[name];
  if (make) return { provider: make() as ReturnType<Registry[K][string]>, requested: name, fellBack: false };
  return { provider: reg.mock() as ReturnType<Registry[K][string]>, requested: name, fellBack: true };
}

export const providers = {
  payment: () => selectProvider("payment").provider as PaymentProvider,
  video: () => selectProvider("video").provider as VideoProvider,
  email: () => selectProvider("email").provider as EmailProvider,
  messaging: () => selectProvider("messaging").provider as MessagingProvider,
};
