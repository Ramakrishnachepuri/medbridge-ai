"""WS6 interpretive layer, discharge summaries and pathology (area NARRATIVE; CA-1 gated). Port of interpNarrative.ts.

Summarised only by quoting their own diagnosis and follow-up lines; pathology points to the treating doctor.
Wording: data/medical/docintel/interp_narrative.json (DRAFT FOR CLINICIAN REVIEW)."""

from __future__ import annotations


def interpret_narrative(doc_type: str, secs: list, red_flag: bool = False) -> dict:
    """red_flag: a red-flag finding is printed; the urgency is then emergency (rules.urgency_floor, owner approved 2027-01-01)."""
    if doc_type == "pathology":
        d = next((s for s in secs if s.key == "pathology_diagnosis"), None)
        return {"keys": ["pathology", "pathology_next"], "quoted": [d.text] if d else [], "urgency": "emergency" if red_flag else "discuss"}
    fu = next((s for s in secs if s.key == "follow_up"), None)
    meds = next((s for s in secs if s.key == "discharge_medications"), None)
    keys = ["discharge_summary", "discharge_follow_up" if fu else "discharge_no_follow_up"]
    if meds:
        keys.append("discharge_meds_check")
    return {"keys": keys, "quoted": [fu.text] if fu else [], "urgency": "emergency" if red_flag else "follow"}
