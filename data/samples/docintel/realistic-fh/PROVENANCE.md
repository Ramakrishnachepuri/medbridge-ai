# Fresh held-out realistic photo set (WS6 part 2)

- Generated 2027-01-01 (CST) by scripts/docintel/make_realistic.py with prefix `fh` and seed `20270102`:
  `python scripts/docintel/make_realistic.py /workspace/work/mbsaas/uat-prod/ws6/realistic/img-fh fh 20270102`
- Reader code frozen at 7fea13d (saas-ws6-docintel) before the set was generated.
- Lab results are drawn from the seed (normal, high, low, and now and then a critical level); three Indian and three
  US lab reports; the other document texts are the development texts with new photo noise. Invented data only.
- Images (not committed) are in the ws6 uat-prod folder img-fh; their OCR reads (device tesseract.js engine,
  ocr_realistic.mjs) are in ocr/.
- Not opened before scoring: no image, text or ground-truth value was looked at; the set was scored ONCE with
  accuracy_realistic.ts --set=realistic-fh, and only the scorer's output was read.
- From now on this set is development data.
