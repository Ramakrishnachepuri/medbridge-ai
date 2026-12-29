// P5.V Voice Health Assistant: the shapes of GET /api/v2/patient/voice/options and POST /patient/{pid}/voice/*
// (backend/medbridge/saas/voice_api.py, medical/voice_dialogue.py).
import type { WdCard } from "../whichDoctor/types";

export interface VaState {
  utterances: string[];
  confirmed: number;
  topic: string | null;
  warning_signs: string[];
  no_warning_signs: boolean;
  duration: string | null;
  severity: string | null;
  history: string[];
  history_done: boolean;
  pending: string | null;
  turns: number;
}

export interface VaQuestion {
  id: "confirm" | "warning_signs" | "duration" | "severity" | "history";
  text: string;
  choices: { id: string; text: string }[];
  multi: boolean;
}

export interface VaTurn {
  schema: string;
  status: "listening" | "emergency" | "navigate" | "recommendation" | "awaiting_clinician_review";
  step: string;
  say: string;
  question: VaQuestion | null;
  state: VaState;
  red_flags: string[];
  urgency_floor: string | null;
  card: Partial<WdCard> | null;
  navigate: "records:reports" | "records:medicines" | "bookings" | null;
  emergency: { text: string; numbers: string[]; country: string | null; warning_signs: string[] } | null;
  input_notes: string[];
  language: string;
}

export interface VaOptions {
  enabled: boolean;
  languages: string[];
  speech: { stt: string; tts: string; audio_to_server: boolean; audio_stored: boolean; adapters: { name: string; status: string; enabled: boolean }[] };
  synthetic_account: boolean;
  on_device_only: boolean;
  slow_rate: number;
  hello: string;
  max_utterance: number;
  review_status: string;
}

export interface VaTurnIn {
  state: VaState | Record<string, never>;
  utterance?: string;
  choice?: { id: string; values: string[] };
  language: string;
}

export type VaFinish = WdCard & { say: string };
export interface VaSummary {
  id: string;
  summary: boolean;
  text?: string;
}
