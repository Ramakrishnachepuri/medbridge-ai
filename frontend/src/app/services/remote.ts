// Typed client for the MedBridge FastAPI server, "API contract v1". No keys live here: the server
// holds its own provider keys. Medical context is only attached after the user's consent (the
// caller decides; this client never adds it on its own).
import type { Lang } from "../../lib/types";
import { API_BASE } from "./config";

export type ChatTurn = { role: "user" | "assistant"; content: string };
export type ChatContext = {
  profile: { age: number | null; sex: string | null };
  results: { test: string; value: number | string; unit: string; range: string | null; date: string }[];
  medicines: string[];
};
export type ChatReply = {
  answer: string;
  sections: { general: string; from_your_data: string | null };
  citations: { title: string; url: string }[];
  emergency: boolean;
  emergency_message?: string;
  language: Lang;
  mode: "llm" | "fallback" | "emergency" | "refusal";
  provider?: string;
  notice?: string;
};
export type Health = { status: string; llm_provider: string; llm_available: boolean; rag_ready: boolean; version: string; notice?: string; min_age?: number };

export class RemoteError extends Error {
  constructor(
    public kind: "rate_limited" | "unavailable" | "timeout" | "network" | "bad_response",
    public retryAfter: number | null = null,
    public fallback: ChatReply | null = null,
  ) {
    super(kind);
  }
}

/** How long to wait before telling the user the free server is waking up from sleep. */
export const WAKING_AFTER_MS = 5000;
export const CHAT_TIMEOUT_MS = 75_000;

function isReply(x: unknown): x is ChatReply {
  const r = x as ChatReply;
  // A blank answer is treated as no answer: the app then shows its own MedlinePlus answer with the
  // translated "AI not available" notice instead of an empty bubble.
  return !!r && typeof r.answer === "string" && r.answer.trim() !== "" && typeof r.mode === "string" && !!r.sections && Array.isArray(r.citations);
}

export async function remoteHealth(timeoutMs = 70_000, base = API_BASE): Promise<Health> {
  const ctl = new AbortController();
  const id = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(`${base}/api/v1/health`, { signal: ctl.signal });
    if (!r.ok) throw new RemoteError("unavailable");
    return (await r.json()) as Health;
  } catch (e) {
    if (e instanceof RemoteError) throw e;
    throw new RemoteError(ctl.signal.aborted ? "timeout" : "network");
  } finally {
    clearTimeout(id);
  }
}

export async function remoteChat(
  req: { question: string; language: Lang; history: ChatTurn[]; context?: ChatContext },
  opts: { onWaking?: () => void; timeoutMs?: number; wakingAfterMs?: number; base?: string } = {},
): Promise<ChatReply> {
  const ctl = new AbortController();
  const kill = setTimeout(() => ctl.abort(), opts.timeoutMs ?? CHAT_TIMEOUT_MS);
  const waking = setTimeout(() => opts.onWaking?.(), opts.wakingAfterMs ?? WAKING_AFTER_MS);
  const body = { question: req.question, language: req.language, history: req.history.slice(-6), ...(req.context ? { context: req.context } : {}) };
  let res: Response;
  try {
    res = await fetch(`${opts.base ?? API_BASE}/api/v1/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
  } catch {
    throw new RemoteError(ctl.signal.aborted ? "timeout" : "network");
  } finally {
    clearTimeout(kill);
    clearTimeout(waking);
  }
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.status === 429) {
    const ra = Number((data as { retry_after?: number })?.retry_after ?? res.headers.get("Retry-After") ?? 60);
    throw new RemoteError("rate_limited", Number.isFinite(ra) ? ra : 60);
  }
  if (res.status === 503) throw new RemoteError("unavailable", null, isReply(data) ? data : null);
  if (!res.ok || !isReply(data)) throw new RemoteError(res.ok ? "bad_response" : "unavailable");
  return data;
}
