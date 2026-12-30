# OpenAI model adapter (`ai_models:openai`): ready but disabled

Added 2026-12-29 on branch `saas-ai-openai` (from `saas-f0` a97091b). Not deployed. Nothing here signs up for
anything, holds a key or calls OpenAI: tests use a mock transport.

## What it is

`backend/medbridge/saas/providers/openai_model.py`, the `openai` adapter of the F0 `ai_models` slot. Same call shape
as every model adapter (`complete_json(messages, schema, max_tokens)` returning a `ModelResult`), so the gateway,
fallback chain and P5 pipeline use it without change. It is **not** part of the clinical note chain
(`SAAS_AI_PRIMARY` stays `local | groq | mock`); a P5 feature selects it by name through `providers.make`.

Registry status: `needs_paid_activation`, activation `flag` (code complete and tested; off until the owner sets the
flag, the key and a budget). Capabilities: external, region us, paid, `phi_approvable=False`, budget 0/0.

## Safeguards (all tested in `backend/tests_saas/test_ai_openai.py`)

| Safeguard | Behaviour |
|---|---|
| Off by default | `SAAS_FLAG_AI_OPENAI` is off in every environment and pinned `"off"` in `render.production.yaml` (`tests_render` FLAGS_OFF) |
| Start-up refusals | flag on without `SAAS_OPENAI_API_KEY` (any environment); a key with the flag off in prod; a bad flag value; a model not on the evaluated list; any base URL other than `https://api.openai.com/v1`; settings out of range |
| Synthetic data only | every call must pass `data_class="synthetic"`, else `synthetic_only` before any request (same rule and wording as `medical.pipeline.guard_model_use`); the gateway's personal-data register refuses `ai_models:openai` because `phi_approvable=False` |
| Redaction | e-mail, phone, ABHA, Aadhaar-like numbers, labelled patient names and record numbers (Patient Name, UHID, MRN, IP/OP No, Patient ID, Sample ID, Registration No) are removed from every message before the request is built |
| Output | Chat Completions `response_format: json_schema` (strict when the schema forbids extra keys), temperature 0, `store: false`; reply checked for the schema's required keys; truncated, refused or non-JSON replies are provider errors |
| Timeouts and failure | `SAAS_OPENAI_TIMEOUT_S` (default 20, max 60); timeout, 429 and 5xx are transient (the gateway may retry once for an idempotent call, then falls back); 401/403/400 are errors; the rules floor still answers when the model fails |
| Cost and limits | output cap `SAAS_OPENAI_MAX_OUTPUT_TOKENS` (default 700, max 2000); input cap `SAAS_OPENAI_MAX_INPUT_CHARS` (default 12000); gateway budget `SAAS_PROVIDER_BUDGET_AI_MODELS_OPENAI=<daily>/<monthly>` (unset = 0/0, nothing can be spent); estimated cost per call from token counts |
| Audit | one row per call with provider, model, data class, outcome, latency, token counts, estimated cost and a short request hash; never content, never the key (log `medbridge.ai.openai`; the gateway writes its own audit row too) |
| Secrets | the key is read only from the environment at call time; never in status, logs, errors or the repository |

## Settings

| Variable | Default | Notes |
|---|---|---|
| `SAAS_FLAG_AI_OPENAI` | off | on/off |
| `SAAS_OPENAI_API_KEY` | (none) | host secret store only |
| `SAAS_OPENAI_MODEL` | `gpt-6-luna` | allowed: `gpt-6-luna`, `gpt-4o-mini`, `gpt-4.1-mini` (the last two are deprecated by OpenAI, shutdown 2027-01-14) |
| `SAAS_OPENAI_TIMEOUT_S` | 20 | 1 to 60 |
| `SAAS_OPENAI_MAX_OUTPUT_TOKENS` | 700 | 16 to 2000 |
| `SAAS_OPENAI_MAX_INPUT_CHARS` | 12000 | 500 to 60000 |
| `SAAS_OPENAI_PRICE_IN_PER_M`, `_OUT_PER_M` | from the table below | USD per 1M tokens, for the cost estimate only |
| `SAAS_PROVIDER_BUDGET_AI_MODELS_OPENAI` | 0/0 | calls per UTC day / month (gateway) |

## Estimated cost (read 2026-12-29; re-read before activation)

Prices per 1M tokens (input / output): `gpt-4o-mini` $0.15 / $0.60
(https://developers.openai.com/api/docs/models/gpt-4o-mini), `gpt-4.1-mini` $0.40 / $1.60
(https://developers.openai.com/api/docs/models/gpt-4.1-mini), `gpt-6-luna` $0.10 / $0.50 Standard, short context
(https://developers.openai.com/api/docs/pricing). Both 4o-mini and 4.1-mini are listed as deprecated with shutdown
2027-01-14 and recommended replacement `gpt-6-luna` (https://developers.openai.com/api/docs/deprecations). The model
pages list no free tier ("Free: Not supported").

Per 1,000 analyses, from token counts measured on the frozen synthetic benchmark prompts (system + user message +
JSON schema, `o200k_base` tokenizer as a stand-in for OpenAI's own count; 104 triage items, 38 reports, 58 terms):
input mean / max triage 637 / 652, report explanation 1,300 / 1,578, term explanation 154 / 157 tokens. The
upper bound below uses the largest measured input and the full output cap (triage 160, report 700, term 160), before
tax and without prompt caching:

| Model (USD per 1,000, upper bound) | Report explanations | Triage checks | Term explanations |
|---|---|---|---|
| gpt-6-luna Standard | $0.51 | $0.15 | $0.10 |
| gpt-6-luna Batch (asynchronous, not for live use) | $0.25 | $0.07 | $0.05 |
| gpt-4o-mini (deprecated) | $0.66 | $0.19 | $0.12 |
| gpt-4.1-mini (deprecated) | $1.75 | $0.52 | $0.32 |

gpt-6-luna prices from https://developers.openai.com/api/docs/pricing (read 2026-12-29). Typical-size estimates
from the measured output lengths are in the model evaluation report.

## Data-processing terms to verify before any activation (none is claimed)

From OpenAI's data controls page (https://developers.openai.com/api/docs/guides/your-data, read 2026-12-29):
API data is not used for training unless the customer opts in; abuse-monitoring logs, which may contain prompts and
responses, are kept up to 30 days by default; Zero Data Retention and Modified Abuse Monitoring need OpenAI's prior
approval; with ZDR, `store` is always treated as false for `/v1/chat/completions`; PHI may be processed only on
BAA-eligible endpoints after an executed OpenAI Business Associate and Healthcare Addendum and the matching org
provisioning. MedBridge has none of these. Indian law (DPDP Act 2023) and the clinic contracts also apply.
**No BAA or equivalent is claimed, and the adapter stays synthetic-only until a code change after the steps below.**

## Activation steps (owner)

1. Written owner approval and a budget; OpenAI organization and project created by the owner (not by Hark).
2. Read and accept the data terms; apply for Zero Data Retention (or Modified Abuse Monitoring); decide whether a
   Business Associate and Healthcare Addendum or an India data-residency option is needed; record it.
3. Clinical validation plan: the P5 evaluation re-run on the synthetic sets with this model, then clinician review
   of the outputs (red-flag recall, specialist, explanation quality) before any real-patient guidance.
4. Put `SAAS_OPENAI_API_KEY` in the host secret store (Render dashboard, Save only), set
   `SAAS_PROVIDER_BUDGET_AI_MODELS_OPENAI` (for example `200/3000`), then `SAAS_FLAG_AI_OPENAI=on` in a review or
   dev environment first. Production stays synthetic-only.
5. For personal data: a separate code change sets `phi_approvable=True` after steps 1 to 3, adds
   `ai_models:openai` to `SAAS_PROVIDER_PHI_REGISTER`, and records consent purpose `document_ai_processing`.

Rollback: set `SAAS_FLAG_AI_OPENAI=off` and remove the key; the rules floor answers as before.
