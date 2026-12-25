# MedBridge SaaS: AI providers and the safeguards around them (M2)

Every clinical AI step goes through one adapter layer: `backend/medbridge/saas/clinical_ai.py`.
Providers are picked by environment variables, there is no vendor lock-in, and an unknown value
fails closed (the API refuses to start the step). The browser demo (PGlite) runs the same mock
logic in TypeScript (`frontend/src/saas/clinical/logic.ts`), checked against the Python output by a
parity fixture (`data/synthetic/assistant-parity.json`).

## Provider selection

| Step | Variable | Allowed values (first is the default) | Where the data goes |
|---|---|---|---|
| Transcription | `SAAS_TRANSCRIBER` | `mock`, `whisper_self` | `mock`: scripted synthetic transcripts. `whisper_self`: faster-whisper on our own server (optional install, off by default, not in CI). Audio is never stored. |
| Note draft (primary) | `SAAS_NOTE_PROVIDER` | `mock`, `local`, `groq` | `mock`: rule-based SOAP from the transcript. `local`: Ollama on our own server (`OLLAMA_BASE_URL`, `OLLAMA_MODEL`, default `qwen3:4b`, Apache-2.0). `groq`: Groq's OpenAI-compatible API (`OPENAI_BASE_URL` must contain `groq`, `OPENAI_API_KEY`). |
| Note draft (fallback) | `SAAS_NOTE_FALLBACK` | `none`, `mock`, `local`, `groq` | Tried after the primary fails or is blocked. |
| Doctor assistant retrieval | `SAAS_ASSISTANT_RETRIEVER` | `faiss`, `keyword` | Both local: the hosted FAISS index of the cached MedlinePlus passages with fastembed ONNX query embeddings (`all-MiniLM-L6-v2`), or BM25 keyword search over the same passages. If the index or its libraries cannot load, keyword search runs and the answer records `fallback_reason`. |
| Prescription suggestions, care plan | none | mock only in M2 | Scripted from the synthetic consultation. |

## Safeguards (all enforced, all in CI)

1. **Simulation only in demo and test.** The mock providers are labelled simulation. They run only
   when `SAAS_ENV` is `demo` or `test`. In `dev` and `prod` (and any other value) a step whose
   real provider is not set up returns HTTP 503 with error `ai_unavailable` and the message
   "AI unavailable: ...". Nothing simulated is ever produced there.
   Tests: `test_simulation_is_allowed_only_in_demo_and_test`, `test_api_outside_demo_test_fails_closed_with_ai_unavailable`.
2. **Sticky `is_simulated`.** `ai_runs`, `scribe_transcripts`, `clinical_notes` and `prescriptions`
   carry `is_simulated` (migration 0008). It is inherited from the AI run and from the version a
   note or prescription supersedes, so edits, signing and amendments keep it. A trigger refuses
   clearing it for every role (`mb_app`, `mb_ai`, `mb_job` and the table owner while the trigger
   stands). A simulated note needs a real doctor edit (a content change, not a re-save of the same
   text) before approval; a simulated prescription needs every AI item edited. Signed simulated
   records are labelled "Simulated, demo only" in the API, the UI and the PDF.
   Tests: `test_is_simulated_is_sticky_through_edit_sign_and_amend`, `test_simulated_prescription_needs_each_item_edited_and_stays_marked`.
3. **Provider, model and version are stored and audited.** Every `ai_runs` row names `provider`,
   `model` and `model_version` (never `unversioned` for M2 steps). `ai_runs` rows are immutable.
   The audit entry of each AI step (`scribe.transcribe`, `note.ai_draft.create`,
   `rx.ai_draft.create`, `assistant.ask`) records the provider.
   Test: `test_every_ai_output_names_provider_model_version_and_is_audited`.
4. **Privacy guard.** Personal or patient data goes only to self-hosted providers (`mock`,
   `whisper_self`, `local`, `faiss`, `keyword`). Groq (external) may receive clinical text only
   when the data is synthetic and `SAAS_ENV` is `dev` or `demo`. A blocked provider is skipped and
   the chain moves to the next one; if none can run, "AI unavailable".
   Tests: `test_privacy_guard` (matrix), `test_note_chain_skips_a_blocked_provider_and_falls_back`.
5. **Gemini is refused.** Gemini is not part of the SaaS architecture: a CHECK constraint on
   `ai_runs` (`provider NOT ILIKE '%gemini%'`) refuses it in every lane, and it is not an allowed
   value of any variable above. (The v1 hosted assistant outside the SaaS is unchanged.)
   Tests: `test_gemini_is_refused_as_a_provider_in_every_lane`, `test_no_clinical_ai_run_uses_gemini`.
6. **Synthetic and real tenants never mix.** `tenants.is_synthetic` (default TRUE, fail safe) cannot
   change after creation; a child tenant matches its parent; a patient matches its tenant; every
   table that links a patient to a tenant refuses a row whose two sides disagree (migration 0009).
   The API refuses synthetic tenants in `prod` and real tenants outside `prod`
   (`environment_mismatch`). Test: `test_synthetic_and_real_never_mix`.
7. **Exports exclude simulated content.** `v_exportable_notes` and `v_exportable_prescriptions`
   (security invoker, caller's RLS) return only signed, non-simulated rows from real tenants. Any
   future FHIR/ABDM or patient download must read from these views.

8. **Groq stays synthetic, dev/demo only.** Groq's terms (section 4.3) bar using its output for
   medical advice, so Groq is never a production or real-patient path. The privacy guard (item 4)
   allows it only for synthetic data in `dev`/`demo`, and the API refuses real tenants outside
   `prod`.
9. **Model licences.** The local default is Qwen3 (`qwen3:4b`, Apache-2.0). The local adapter
   refuses models whose licences do not allow commercial use (Qwen2.5-3B, Qwen2.5-VL-3B,
   Ministral 8B 2410, sarvam-1) with `model_licence_not_allowed`, even if `OLLAMA_MODEL` names
   one. The `ai_runs.model` of a local run records the configured model name.
   Tests: `test_non_commercial_models_are_refused`, `test_local_default_model_is_qwen3`.
10. **Unit-aware number check on generated notes.** Every number in a note from a real model
    (`local`, `groq`) must appear in the transcript with the same unit ("30 minutes" may not become
    "2 hours" or "30 hours"; "500 mg" may not become "500 mcg"); a bare number must appear
    somewhere in the transcript. A failing draft is discarded and the chain moves on (next
    provider, simulation in demo/test, otherwise "AI unavailable"). It does not check drug names;
    the doctor still reviews and signs.
    Tests: `test_number_check_is_unit_aware`, `test_number_check_accepts_every_faithful_mock_note`,
    `test_a_generated_note_with_a_changed_unit_falls_back`.

## Labels the user sees

- AI draft from the mock: "Simulated response, demo only".
- Signed simulated note or prescription: "Simulated, demo only. Signed by ...".
- Demo prescription PDF: diagonal watermark and header "DEMO ONLY - NOT A VALID PRESCRIPTION"; a
  simulated prescription also prints exactly "Simulated, demo only". Test: `logic.test.ts`
  ("prints exactly the specified simulated label and diagonal watermark").

## Not in M2

- No paid provider is configured anywhere. Groq is optional, dev/demo, synthetic only, and needs a
  key the operator supplies; CI runs with no keys.
- `whisper_self` and `local` are wired and guarded but not exercised in CI (they need a model
  download or an Ollama server).
- No claim of clinical validation or regulatory compliance is made for any provider.
