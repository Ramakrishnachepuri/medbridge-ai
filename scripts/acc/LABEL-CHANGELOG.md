# Synthetic report label changelog (generator p5.synth.v1 to p5.synth.v1.1, label scope acc1)

Synthetic data only. Labels are written by the same author as the rules; agreement with them is not clinical accuracy.

## What changed

Document text is byte-identical between v1 and v1.1 (checked on all 720 dev documents, seed 20261228, and all 720
report held-out 5 documents, seed 20270106). Only the gold labels and the generator version string changed.

1. Values printed but missing from gold are now labelled (`label_added: "acc1"`, no new text, no random draw):
   - urine microscopy "Epithelial cells: N /hpf" (dev 43 rows, held-out 5 40 rows);
   - positive treadmill test "1.5 mm horizontal ST depression" (dev 4, held-out 5 4), flag high.
   Under v1 a correct reading of these lines was counted as spurious.
2. Prescription and medicine package strength and duration rows are marked `scope: "medicine"` (dev 666 rows,
   held-out 5 654). The lab value reader is not meant to read them; they are scored by the medicine reading scorer
   (P5.4). Under acc1 they are neither gold for the numeric scorer nor spurious when read.
3. Numeric matching under acc1 takes the best scoring gold/prediction pairs first over the whole document
   (`_match_best`). The v1 greedy match went in gold order, so when a poor photo dropped one line the next gold row
   could take a neighbour line's reading and count a correct value as wrong.
4. Complexity tiers (L1 to L4) ignore added labels, so no document changes tier.

## How to compare

`evaluate.py --labels v1` reproduces the v1 scorer exactly (dev 720 base bc67275: identical metrics to the
original v1 run). `--labels acc1` is the default. Every before/after figure is reported under both views, base code
and final code, so a label effect is never presented as a code effect.

## Effect on dev 720 (base bc67275 code, same predictions, only the label view changes)

| Metric | v1 labels | acc1 labels |
|---|---|---|
| Gold values | 2310 | 1691 |
| Matched | 1612 | 1657 |
| Value exact | 66.93% | 94.2% |
| All fields correct | 65.45% | 91.96% |
| Spurious | 48 | 3 |
| Wrong shown as clear | 0 | 0 |

Most of the jump is item 2 (medicine fields leave the denominator), which is a scope correction, not an
improvement in reading. Review of these labels by a clinician is still required.
