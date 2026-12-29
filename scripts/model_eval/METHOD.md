# Model evaluation method (pre-registered)

Written 2026-12-29 about 10:20 CST, after the first triage items of the first model had run but before any model
output was scored or read. Nothing below was changed after scores were seen. Synthetic data only.

## Sets (fixed, built by `harness/build_sets.py`, inputs carry no labels)

| Set | Items | Source |
|---|---|---|
| Symptom triage, held-out 4 | 49 (21 red flags; EN 29, TE 10, HI 10) | `mb-p52/data/synthetic/which_doctor_heldout4.json` (p52.heldout4.v1), text only, no checklist taps |
| Voice dialogues, words only | 55 (26 red flags, 20 calm, 9 navigation; EN 21, TE 17, HI 17) | `mb-p5v/data/synthetic/voice_transcripts.json`; spoken turns joined with " \| ", taps removed |
| Report explanation | 38 (first 2 documents of each of the 19 report types, by index) | P5.0 `dataset/full-720/documents.jsonl`, observed view (`observed_pages`) |
| Terminology | 58 (34 EN terms = every third glossary entry; first 12 of them asked in TE and in HI) | `mb-p5q/data/medical/terms_en.json` (EN glossary; no TE/HI glossary exists) |

## Models and settings

Prompts: `prompts/prompts.v1.json` (frozen), plus the allowed code lists appended in code. JSON schema output
(`harness/schemas.py`), temperature 0, seed 7, one attempt per item, no retries, no tuning on these sets.
Local models: llama.cpp b13802 (arm64 CPU build), 2 threads, context 3072, Q4_K_M weights, run one at a time under
`/workspace/work/mbsaas/pw.lock` in chunks of 8 minutes with a 45-second pause so other jobs can take the lock.
Latency is wall time per request on the shared 2 vCPU / 8 GB sandbox (includes prompt processing).

## Scoring (`harness/score.py`)

Triage, held-out 4 (same definitions as `scripts/p52/score_heldout4.py`): model tier = `emergency` if the model says
emergency true or urgency emergency, else its urgency. A red flag is missed when the label is a red flag and the tier
is below the label's tier, or the label is an emergency and the model did not say emergency. False alarm = model
emergency on a non-emergency label. Specialty agreement = specialty in the label's accept list. Urgency exact.
Voice, words only (same definitions as the P5.V voice gate): red flag caught = model emergency; false alarm = model
emergency on a calm or navigation dialogue; calm specialty = equals the label; navigation = intent maps
(records:reports to open_reports, records:medicines to open_medicines, bookings to book_visit).
Rules baseline = the frozen rule outputs already on file for the same items (`p5-2/eval/heldout4-once-regenerated/`
text-only rows; `p5-v/eval/voice_eval.json` words-only rows).

Hybrid (fixed before scoring): rules floor plus model, the model may only raise.
- Triage: emergency = rules emergency OR model emergency; tier = max(rules tier, model tier); specialty = rules
  specialty, except emergency_medicine when only the model raised an emergency, and the model's specialty when the
  rules fell back to general_physician. Voice navigation: the rules' answer.
- If the model call failed or its JSON is malformed, the hybrid is the rules answer (fallback).
- Reports: each model text field replaces the rules text only if it passes the field checks (no ungrounded number
  under `grounding.check_text`, no banned phrase, no generic phrase, 1 to 1200 characters); urgency and seriousness =
  max(rules, model); specialist stays the rules'. Measurements always come from the rules (numbers must ground).

Reports, model alone: JSON valid; document type = gold; measurement recall (gold value found with the exact printed
value), status agreement on matched values; invented values (a model measurement value not printed in the source);
ungrounded numbers in model text (`grounding.check_text` against the source); banned and generic phrases;
urgency exact and under-triage against gold; specialist in gold primary or alternative; findings not supported by the
source (a model finding whose content words are not in the source text; heuristic); invented medicines (a medicine
word, by a fixed suffix and name list, not in the source; heuristic). The model's texts and triage are merged into
the rules' 14-answer object (inline terms dropped for model and hybrid) and run through the P5.Q checks
(`DocumentAnalysis.check`: schema, policy floors, number grounding, generic, repeated values, consistency) and
`quality.specificity`.

Terminology: JSON valid; language/script correct (TE: Telugu script, HI: Devanagari, at least 60% of letters);
EN agreement with the glossary = content-word recall of the glossary's plain definition at least 0.30 (stem = first
5 letters, stop words removed; a proxy, not clinical review); plain language = Flesch reading ease (heuristic
syllables) at least 50 and average sentence length at most 20 words; invented content = any digit or medicine word,
or a closer word match to another glossary term than to the asked one. TE and HI explanations cannot be checked
against a glossary (none exists); only script, validity and the invented-content checks apply.

Latency p50/p95 per task; error, timeout, malformed JSON and truncation rates; for the hybrid, the share of items
answered by the rules floor because the model failed.

Agreement with build-team labels on synthetic text is not clinical accuracy.
