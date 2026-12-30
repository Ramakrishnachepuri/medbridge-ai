# wire-docs rollback

Nothing here is deployed. If saas-wire-docs is merged and later needs to come out:

1. Fastest, no deploy of code: keep SAAS_FLAG_DOCUMENT_ANALYSIS and SAAS_FLAG_MEDICINE_READS off (the default, and
   pinned off in render.production.yaml). Every wire-docs route then answers 404, GET /auth/options reports
   document_analysis=false and medicine_reads=false, and the records screen shows no reading section and asks no
   reading route (e2e "flags off").
2. Code rollback: revert the wire-docs commits on the integration branch (git revert, no force-push). No migration
   was added by wire-docs: it uses the tables and functions of P5.1 / P5.4 / P5.L / P5.C already on saas-int
   (doc_analysis_*, pt_medicine_from_read, rec_doc_get), so a code-only rollback needs no down script.
3. Settings added: SAAS_FLAG_DOCUMENT_ANALYSIS, SAAS_ANALYSIS_PER_HOUR, SAAS_MEDICINE_READS_PER_HOUR. Removing them
   from the environment is safe (defaults: off, built-in hourly limits).
4. Rows written while a flag was on (synthetic accounts in test environments only) stay in the P5.1/P5.4 tables and
   are purged by their existing retention jobs; nothing else references them.
5. saas-reader-fix (catalog matching): revert its own commits (4b761d3 backend + catalog names, and the browser
   parse.ts commit after the saas-browser-sexrange merge); data/lab_catalog.json, backend/medbridge/reports/catalog.py
   and frontend/src/demo/parse.ts return to saas-acc-r6 24f4e67 / saas-browser-sexrange 5b2e4b3. No schema change.
6. a026270 (short forms list markup) is markup only; reverting it brings back the axe definition-list finding.
