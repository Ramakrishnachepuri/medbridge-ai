# wire-docs traceability (branch saas-wire-docs)

Synthetic data only. Every route is behind a flag that is off by default and pinned off in render.production.yaml
(SAAS_FLAG_DOCUMENT_ANALYSIS, SAAS_FLAG_MEDICINE_READS; plus SAAS_FLAG_RECORDS_LIBRARY where the files are kept,
SAAS_FLAG_CREDITS for 7.3). frontend/src/app is identical to 2559d13. No production change.

Code: backend/medbridge/saas/doc_intel.py (routes), backend/medbridge/saas/settings.py + flags (fd03bb1),
frontend/src/saas/docintel/* (screen), frontend/src/saas/records/{api.ts,Library.tsx} (entry point in a record's
details sheet), frontend/src/saas/lazyPart.tsx (byte-identical to saas-qa 4d4a07f).
Tests: backend/tests_saas/test_wire_docs.py (11, both owner modes: superuser and non-superuser owner_t),
frontend/src/saas/docintel/docintel.test.ts (12 vitest), frontend/e2e-saas/saas-wire-docs.spec.ts (Playwright,
desktop Chromium + Pixel 7, mocked /api/v2, device PDF read, axe).

| Req | What is built | Route / screen | Evidence | Status |
|---|---|---|---|---|
| 1.11 | A prescription or medicine photo is routed to the medicine read, not the report reader | POST /documents/{id}/analyses routes; POST /documents/{id}/medicine-reads; DocReads offerFor() by folder/source kind | test_prescription_routed_to_medicine_read...; e2e "handwritten prescription goes to the medicine read" | Built (flag off) |
| 1.13 | Unusual document types get an open profile or a free label; a model for them needs paid activation (off) | analyses: type found from the document's own words | test_pictures_are_not_interpreted_and_unusual_types_get_a_free_label | Built, model part needs paid adapter |
| 1.14 | Written report vs picture: pictures/charts never interpreted | analyses: not_a_written_report failure; chart_note | same test; vitest strings; e2e dr-charts | Built |
| 1.19 | Abbreviations explained; charts never interpreted note | analyses: abbreviations, chart_note; dr-abbr, dr-charts | test_report_values_trace...; e2e | Built |
| 1.20 | Type detected automatically (no category to pick) | analyses: type + confidence; dr-type | test_report_values_trace...; e2e dr-type | Built |
| 3.3 | Parts that could not be read are kept empty and marked, never guessed | value null + unclear_reason; dr-value-unclear with no number; device unsure lines (<60) sent as uncertain | test_report_values_trace...; vitest unsureLines; e2e unclear row has no dr-value-text | Built |
| 3.4 | Unclear medicine names/doses never guessed; must be checked before adding | medicine-reads: field status uncertain; canAdd() | test_prescription_routed...; e2e dr-med-add disabled until checked | Built |
| 3.8 | Medicine read links back to its original document | GET /medicine-reads/{id} original; dr-original | test_prescription_routed...; e2e dr-original | Built |
| 3.9 | Ticked and checked items added to My medicines with reminders | POST /medicine-reads/{id}/confirm | test_prescription_routed...; e2e confirm body | Built |
| 4.3 | Every value shows the page and line it was read from | measurements source_page/source_line; dr-source | test_report_values_trace...; e2e "From page 1: ..." | Built |
| 4.6 | Comparison with the person's earlier stored results | analyses comparison; dr-compare | test_report_values_trace... (known: 1 wrong comparison change on dev data, not fixed) | Built, 1 known dev issue |
| 7.3 | Credits on analysis, medicine reads and advanced voice finish; refunded on failure; emergency never charged or refused | P5.C hooks app.state.paid_actions | test_credits_charged_once...; test_no_credits_refuses...; test_advanced_voice_finish... | Built (SAAS_FLAG_CREDITS off) |
| 10.8 | Per-feature limits per person per hour; emergency still answered | SAAS_ANALYSIS_PER_HOUR, SAAS_MEDICINE_READS_PER_HOUR, voice turns | test_per_feature_hourly_limits...; test_advanced_voice_finish... | Built |
| 11.2 | Earlier readings of a record listed and reopened | GET /documents/{id}/reads; dr-earlier | test_family_and_strangers... (same row on retry); e2e dr-earlier-open | Built |

Access: owner/guardian/manage_records only can read or confirm; family view_reports and strangers refused
(test_family_and_strangers_cannot_analyse_and_retries_return_the_same_row). No text, value or medicine name is logged
or put in an audit row.

Real (non-synthetic) accounts: values, sources, unclear parts, comparison and urgency are shown; the 14 answers are
held (answers null, answers_note awaiting_clinician_review) until clinician review
(test_a_real_account_sees_facts_not_the_draft_explanations_and_urgency_is_kept; e2e dr-awaiting).

Strings: new EN/TE/HI in frontend/src/saas/docintel/text.ts; TE/HI are AI-written and need native medical review
(the screen shows that note in TE/HI). No em or en dashes (vitest).
