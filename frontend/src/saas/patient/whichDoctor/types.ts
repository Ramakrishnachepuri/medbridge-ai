import type { ReactNode } from "react";

// P5.2 Which Doctor to Consult? The shapes of GET /api/v2/patient/which-doctor/options and
// POST /api/v2/patient/{pid}/which-doctor (backend/medbridge/saas/guidance_api.py, medical/guidance.py).
export type WdDuration = "today" | "days_1_3" | "days_4_7" | "weeks_1_2" | "weeks_2_4" | "months_1_3" | "over_3_months";
export type WdSeverity = "mild" | "moderate" | "severe";
export type WdUrgency = "routine" | "within_1_2_weeks" | "within_24_hours" | "emergency";

export interface WdOptions {
  enabled: boolean;
  kb_version: string;
  review_status: string;
  language: string;
  checklist: { items: { id: string; text: string }[]; [k: string]: unknown };
  history: { id: string; text: string }[];
  durations: WdDuration[];
  severities: WdSeverity[];
  max_text: number;
  translation_note: string | null;
}

export interface WdRequest {
  text: string;
  language: string;
  warning_signs: string[];
  no_warning_signs: boolean;
  duration?: WdDuration;
  severity?: WdSeverity;
  history: string[];
  pregnant?: boolean;
  source: "text" | "voice";
  /** wire-ux 5.7: the saved report's document analysis, when it has one (the server checks it is this person's). */
  analysis_id?: string;
}

export interface WdDoctor {
  id: string;
  display_name: string;
  specialties: string[];
  languages: string[];
  cities: string[];
  organisation: string;
  next_slot: string | null;
  synthetic?: boolean;
  bookable: boolean;
}

export interface WdCard {
  status: "emergency" | "recommendation";
  emergency: { show_first: boolean; warning_signs: string[] } | null;
  emergency_guidance: { text: string; numbers: string[]; country: string | null } | null;
  specialty: { code: string; label: string };
  alternative: { code: string; label: string } | null;
  gp_first: boolean;
  urgency: { tier: WdUrgency; text: string };
  why: string[];
  next_steps: string[];
  questions: string[];
  documents: string[];
  follow_up: string[];
  directory_specialties: string[];
  book_specialty: string;
  red_flags: string[];
  review_status: string;
  translation_note: string | null;
  foot_line: string;
  review_note: string;
  input_notes: string[];
  session_id: string;
  doctors: WdDoctor[];
  doctors_fallback: boolean;
  synthetic_only: boolean;
}

/** P5.V plugs its voice capture in here: it fills the text box and the request is marked source "voice".
 * Nothing is wired by default in P5.2 (the browser's speech typing would send the words to its provider). */
export type WdVoiceHook = (p: { lang: "en" | "te" | "hi"; onText: (s: string) => void }) => ReactNode;
