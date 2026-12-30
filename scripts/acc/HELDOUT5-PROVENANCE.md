# Held-out set 5 provenance (accuracy track, saas-acc-triage)

- Set: data/synthetic/which_doctor_heldout5.json (acc.heldout5.v1), built by scripts/acc/heldout5_gen.py from the
  separate config scripts/acc/heldout5_config.json (seed 20270105). 65 synthetic vignettes: EN 24, TE 20, HI 21;
  29 red flags (44.6%; 26 emergency, 3 within 24 hours), 36 not red flags (about 14 of them state a red flag in the
  negative, in EN, TE, HI and transliterated forms, to measure false alarms).
- Categories include cauda equina, testicular torsion, ectopic pregnancy, sepsis, DKA/hypoglycaemia, snake bite,
  head injury, pre-eclampsia, infant fever, stroke, cardiac, anaphylaxis, GI bleed, self-harm, vision loss.
- sha256 at freeze: 9d982a78dafab8e77edb5a05f9312d6e2c5f0ddbb8cf81c3b0b0fe289c3468ae
  (config sha256 85f6362d1180a2e5ec72aae74813695c5870385169f7376c7f7b568cc35767c8). The generator is
  deterministic; re-running it reproduces the same bytes.
- Written and committed BEFORE any rule, synonym, negation or checklist change on this branch (engine still
  byte-identical to 5eb4d4b). Written from general clinical red-flag knowledge, not from the rule phrase lists
  and not from the held-out 4 or voice misses.
- Honest caveat: the same build agent writes the set and, later, the rule lexicon. The set is frozen first and is
  not opened while writing rules, but author knowledge cannot be fully separated; a set written by someone else
  (ideally clinicians and native TE/HI speakers) is the real test.
- Scoring: scripts/acc/score_set.py, once, at the end, on base 5eb4d4b and on the final SHA, with
  --expect-sha and a once-lock in /workspace/work/mbsaas/acc/eval/. Labels are build-team labels; agreement with
  them is not clinical accuracy.
