# Second fresh held-out realistic photo set (WS6 part 2b)

- Generated 2027-01-01 23:22 CST by scripts/docintel/make_realistic.py with prefix `fi` and seed `20270103`:
  `python scripts/docintel/make_realistic.py /workspace/work/mbsaas/uat-prod/ws6/realistic/img-fi fi 20270103`
- Reader code frozen at a9e3176 (saas-ws6-docintel) before the set was generated; no reader change until scored.
- Lab results are drawn from the seed (normal, high, low, and now and then a critical level); three Indian and three
  US lab reports; the other document texts are the development texts with new photo noise (so only the lab values
  and the photo noise are new; spirometry, ECG, radiology, pathology, discharge and prescription wording is not).
  Invented data only.
- Images (not committed) are in the ws6 uat-prod folder img-fi; their OCR reads (device tesseract.js engine,
  ocr_realistic.mjs, in batches of 6) are in ocr/.
- Not opened before scoring: no image, text or ground-truth value was looked at; the set was scored ONCE with
  accuracy_realistic.ts --set=realistic-fi, and only the scorer's output was read.
- From now on this set is development data.
