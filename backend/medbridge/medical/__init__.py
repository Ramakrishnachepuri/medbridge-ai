"""P5 medical foundations (P5.0): provider-independent building blocks for document intelligence.

- ``answers``: the 14-answer analysis schema with validation and "cannot be reliably determined" fields.
- ``grounding``: number checker; every number in an answer or an extraction must be grounded in the source.
- ``terms``: term base schema for inline terminology explanations.
- ``synthetic``: deterministic generator of synthetic medical documents (no real people, clearly marked).
- ``evaluate``: evaluation harness with metrics; reference answers stay "awaiting clinician review".

Nothing here calls a network service or a model, and nothing here is clinically validated.
"""
