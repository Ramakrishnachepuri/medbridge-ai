# Model evaluation harness (synthetic data only)

Frozen prompts (`prompts.v1.json`) and JSON output schemas (`schemas.py`) for the free-model benchmark of 2026-12-29,
the set builder (`build_sets.py`, reads the frozen P5 synthetic sets from their own branches) and the local runner
(`bench.py`, llama.cpp server on CPU, one item at a time under the shared lock). Method: `METHOD.md`. Results and raw
outputs are kept outside the repository (model evaluation report). No model weights, datasets or outputs are committed.
Never run these with personal data.
