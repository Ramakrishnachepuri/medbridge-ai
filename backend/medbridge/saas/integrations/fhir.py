"""FHIR R4 JSON export and import check (SAAS_FHIR_ADAPTER).

* ``r4_json`` (functional, default): builds a FHIR R4 Bundle (type ``collection``) from records the
  API already read under the caller's RLS context (api.md section 9 mapping), and checks an incoming
  Bundle: structure, supported resource types, references that resolve, exactly one Patient. The
  check never writes anything (import into the database is future work; it needs a consent and a
  provenance design of its own). Plain JSON, no FHIR server, no network.
  Not exported: drafts (never a clinical record) and anything simulated (demo-only content is not a
  clinical record, ai-eval SPEC section 6); the Bundle lists how many were left out and why.
  M9 restore (row 36) adds the person's medicine list (MedicationStatement, what they or their family
  typed, read from a prescription photo or imported, and the lines copied from a signed prescription),
  visits (Appointment, without the reason typed), care plan items (CarePlan) and doctor-signed visit
  notes (DocumentReference with the note as plain text).
* ``mock`` (demo/test only): a fixed one-Patient Bundle tagged as a mock.

Codes: LOINC for vital signs, UCUM units, HL7 v3 ObservationInterpretation for low/normal/high,
HL7 condition clinical and verification status, consent scope patient-privacy. Synthetic records carry
the meta tag http://terminology.hl7.org/CodeSystem/v3-ActReason HTEST ("test health data").
"""

from __future__ import annotations

import base64
from dataclasses import dataclass, field
from datetime import UTC, date, datetime

from ..adapters import AdapterRefused

FHIR_JSON = "application/fhir+json"
SYNTHETIC_TAG = {"system": "http://terminology.hl7.org/CodeSystem/v3-ActReason", "code": "HTEST", "display": "test health data"}
MAX_ENTRIES = 2000
SUPPORTED = (
    "Patient",
    "Consent",
    "DiagnosticReport",
    "Observation",
    "Condition",
    "MedicationRequest",
    "MedicationStatement",
    "Appointment",
    "CarePlan",
    "DocumentReference",
)
MB_EXT = "https://medbridge.rsprsai.com/fhir/StructureDefinition"
# appointments.status -> FHIR R4 Appointment.status
_APPT = {
    "pending_payment": "pending",
    "confirmed": "booked",
    "checked_in": "checked-in",
    "in_progress": "arrived",
    "completed": "fulfilled",
    "cancelled_by_patient": "cancelled",
    "cancelled_by_clinic": "cancelled",
    "refunded": "cancelled",
    "no_show": "noshow",
}
_PLAN = {"open": "active", "done": "completed", "cancelled": "revoked"}
_NOTE_PARTS = (("subjective", "What the patient said"), ("objective", "What the doctor found"), ("assessment", "Assessment"), ("plan", "Plan"))

VITALS = {  # kind: (LOINC, display, UCUM unit)
    "bp_systolic": ("8480-6", "Systolic blood pressure", "mm[Hg]"),
    "bp_diastolic": ("8462-4", "Diastolic blood pressure", "mm[Hg]"),
    "pulse": ("8867-4", "Heart rate", "/min"),
    "temperature_c": ("8310-5", "Body temperature", "Cel"),
    "spo2": ("59408-5", "Oxygen saturation by pulse oximetry", "%"),
    "weight_kg": ("29463-7", "Body weight", "kg"),
    "glucose_mg_dl": ("2339-0", "Glucose [Mass/volume] in Blood", "mg/dL"),
}
_INTERP = {"low": ("L", "Low"), "normal": ("N", "Normal"), "high": ("H", "High")}


def _d(v) -> str | None:
    if v is None:
        return None
    if isinstance(v, datetime):
        return v.isoformat()
    if isinstance(v, date):
        return v.isoformat()
    return str(v)


def _num(v):
    if v is None:
        return None
    f = float(v)
    return int(f) if f.is_integer() else f


def _clean(obj):
    if isinstance(obj, dict):
        return {k: _clean(v) for k, v in obj.items() if v not in (None, [], {}, "")}
    if isinstance(obj, list):
        return [_clean(v) for v in obj]
    return obj


@dataclass
class ExportRecords:
    """Rows as the API read them (RLS applied). Keys follow the table columns."""

    patient: dict
    consents: list[dict] = field(default_factory=list)
    reports: list[dict] = field(default_factory=list)  # each with "values": [...]
    prescriptions: list[dict] = field(default_factory=list)  # each with "items": [...]
    problems: list[dict] = field(default_factory=list)
    vitals: list[dict] = field(default_factory=list)
    medicines: list[dict] = field(default_factory=list)  # patient_medications
    appointments: list[dict] = field(default_factory=list)  # with starts_at, ends_at, doctor_name
    care_plan: list[dict] = field(default_factory=list)
    notes: list[dict] = field(default_factory=list)  # signed or amended, each with "body": {...}


class R4Json:
    name = "r4_json"

    def export(self, rec: ExportRecords, generated_at: str = "") -> dict:
        p = rec.patient
        pid = str(p["id"])
        synthetic = bool(p.get("is_synthetic"))
        meta = {"tag": [SYNTHETIC_TAG]} if synthetic else None
        subj = {"reference": f"Patient/{pid}"}
        entries: list[dict] = []
        excluded = {"draft_prescriptions": 0, "simulated": 0}

        def add(res: dict) -> None:
            if meta:
                res["meta"] = meta
            entries.append({"fullUrl": f"urn:uuid:{res['id']}", "resource": _clean(res)})

        add(
            {
                "resourceType": "Patient",
                "id": pid,
                "name": [{"text": p.get("name") or ""}],
                "birthDate": _d(p.get("dob")),
                "gender": {"female": "female", "male": "male", "other": "other"}.get(p.get("sex") or "", "unknown"),
                "communication": [{"language": {"coding": [{"system": "urn:ietf:bcp:47", "code": p.get("language") or "en"}]}}],
            }
        )
        for c in rec.consents:
            add(
                {
                    "resourceType": "Consent",
                    "id": str(c["id"]),
                    "status": "inactive" if c.get("withdrawn_at") else "active",
                    "scope": {"coding": [{"system": "http://terminology.hl7.org/CodeSystem/consentscope", "code": "patient-privacy"}]},
                    "category": [{"text": str(c["purpose"])}],
                    "patient": subj,
                    "dateTime": _d(c.get("given_at")),
                    "provision": {"period": {"start": _d(c.get("given_at")), "end": _d(c.get("withdrawn_at") or c.get("expires_at"))}},
                }
            )
        for r in rec.reports:
            obs_refs = []
            for v in r.get("values", []):
                oid = str(v["id"])
                obs_refs.append({"reference": f"Observation/{oid}"})
                o = {
                    "resourceType": "Observation",
                    "id": oid,
                    "status": "final",
                    "category": [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/observation-category", "code": "laboratory"}]}],
                    "code": {"text": v["name"]},
                    "subject": subj,
                    "effectiveDateTime": _d(r.get("report_date")),
                    "extension": [{"url": "https://medbridge.rsprsai.com/fhir/StructureDefinition/provenance", "valueCode": str(v.get("provenance") or "device_ocr")}],
                }
                if v.get("unreadable"):
                    o["dataAbsentReason"] = {"text": "unreadable on the report"}
                elif v.get("value") is not None:
                    o["valueQuantity"] = {"value": _num(v["value"]), "unit": v.get("unit") or None, "comparator": v.get("comparator")}
                else:
                    o["valueString"] = v.get("value_text")
                rr = {}
                if v.get("ref_low") is not None:
                    rr["low"] = {"value": _num(v["ref_low"]), "unit": v.get("unit") or None}
                if v.get("ref_high") is not None:
                    rr["high"] = {"value": _num(v["ref_high"]), "unit": v.get("unit") or None}
                if v.get("ref_text"):
                    rr["text"] = v["ref_text"]
                if rr:
                    o["referenceRange"] = [rr]
                if v.get("flag") in _INTERP:
                    code, disp = _INTERP[v["flag"]]
                    o["interpretation"] = [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation", "code": code, "display": disp}]}]
                add(o)
            add(
                {
                    "resourceType": "DiagnosticReport",
                    "id": str(r["id"]),
                    "status": "final",
                    "code": {"text": r.get("lab_name") or "Laboratory report"},
                    "subject": subj,
                    "effectiveDateTime": _d(r.get("report_date")),
                    "result": obs_refs,
                }
            )
        for v in rec.vitals:
            loinc, disp, unit = VITALS[v["kind"]]
            add(
                {
                    "resourceType": "Observation",
                    "id": str(v["id"]),
                    "status": "final",
                    "category": [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/observation-category", "code": "vital-signs"}]}],
                    "code": {"coding": [{"system": "http://loinc.org", "code": loinc, "display": disp}], "text": disp},
                    "subject": subj,
                    "effectiveDateTime": _d(v.get("measured_at")),
                    "valueQuantity": {"value": _num(v["value"]), "unit": unit, "system": "http://unitsofmeasure.org", "code": unit},
                }
            )
        for pr in rec.problems:
            st = pr.get("status") or "active"
            add(
                {
                    "resourceType": "Condition",
                    "id": str(pr["id"]),
                    "clinicalStatus": {"coding": [{"system": "http://terminology.hl7.org/CodeSystem/condition-clinical", "code": "resolved" if st == "resolved" else "active"}]},
                    "verificationStatus": {
                        "coding": [{"system": "http://terminology.hl7.org/CodeSystem/condition-ver-status", "code": "refuted" if st == "refuted" else "confirmed"}]
                    },
                    "code": {"text": pr["description"], "coding": [{"system": "http://hl7.org/fhir/sid/icd-10", "code": pr["code"]}] if pr.get("code") else None},
                    "subject": subj,
                    "onsetDateTime": _d(pr.get("onset_on")),
                    "abatementDateTime": _d(pr.get("resolved_on")),
                }
            )
        for rx in rec.prescriptions:
            if rx.get("is_simulated"):
                excluded["simulated"] += 1
                continue
            if rx.get("status") not in ("signed", "issued", "revoked"):
                excluded["draft_prescriptions"] += 1
                continue
            for it in rx.get("items", []):
                med = " ".join(x for x in (it.get("name_as_written"), it.get("strength")) if x)
                dose = ", ".join(
                    x for x in (it.get("dose_text"), it.get("frequency_text"), f"for {it['duration_days']} days" if it.get("duration_days") else None, it.get("instructions")) if x
                )
                add(
                    {
                        "resourceType": "MedicationRequest",
                        "id": str(it["id"]),
                        "status": "revoked" if rx["status"] == "revoked" else "active",
                        "intent": "order",
                        "medicationCodeableConcept": {"text": med},
                        "subject": subj,
                        "authoredOn": _d(rx.get("signed_at")),
                        "requester": {"display": rx.get("doctor_name")},
                        "groupIdentifier": {"value": str(rx["id"])},
                        "dosageInstruction": [{"text": dose}] if dose else None,
                    }
                )
        # M9-TZ: the export's own moment (UTC); never the server machine's local day (date.today()).
        today = (generated_at or datetime.now(UTC).isoformat())[:10]
        for m in rec.medicines:
            times = [f"{str(t)[:5]}:00" for t in (m.get("times_local") or [])]
            ended = bool(m.get("end_on")) and _d(m["end_on"]) < today
            add(
                {
                    "resourceType": "MedicationStatement",
                    "id": str(m["id"]),
                    "status": "completed" if ended else "active",
                    "medicationCodeableConcept": {"text": " ".join(x for x in (m.get("name_as_written"), m.get("strength")) if x)},
                    "subject": subj,
                    "effectivePeriod": {"start": _d(m.get("start_on")), "end": _d(m.get("end_on"))},
                    "dateAsserted": _d(m.get("created_at")),
                    "dosage": [{"text": m.get("schedule_text") or None, "timing": {"repeat": {"timeOfDay": times}} if times else None}],
                    "note": [{"text": m["notes"]}] if m.get("notes") else None,
                    "extension": [
                        {"url": f"{MB_EXT}/medicine-source", "valueCode": str(m.get("source") or "self")},
                        {"url": f"{MB_EXT}/medicine-name", "valueString": m.get("name_as_written")},
                        {"url": f"{MB_EXT}/medicine-strength", "valueString": m.get("strength") or None},
                        {"url": f"{MB_EXT}/provenance", "valueCode": str(m.get("provenance") or "human")},
                    ],
                }
            )
        for a in rec.appointments:
            add(
                {
                    "resourceType": "Appointment",
                    "id": str(a["id"]),
                    "status": _APPT.get(str(a.get("status")), "proposed"),
                    "appointmentType": {"text": "Follow-up visit" if a.get("kind") == "follow_up" else "First visit"},
                    "description": {"video": "Video visit", "audio": "Phone visit", "text": "Chat visit", "in_person": "Visit at the clinic"}.get(str(a.get("mode") or ""), None),
                    "start": _d(a.get("starts_at")),
                    "end": _d(a.get("ends_at")),
                    "participant": [
                        {"actor": subj, "status": "accepted"},
                        {"actor": {"display": a.get("doctor_name")}, "status": "accepted"},
                    ],
                }
            )
        for cp in rec.care_plan:
            add(
                {
                    "resourceType": "CarePlan",
                    "id": str(cp["id"]),
                    "status": _PLAN.get(str(cp.get("status")), "unknown"),
                    "intent": "plan",
                    "title": cp.get("title"),
                    "category": [{"text": str(cp.get("kind") or "task").replace("_", " ")}],
                    "subject": subj,
                    "period": {"end": _d(cp.get("due_on"))},
                    "created": _d(cp.get("created_at")),
                }
            )
        for n in rec.notes:
            if n.get("is_simulated"):
                excluded["simulated"] += 1
                continue
            if n.get("status") not in ("signed", "amended"):
                continue  # a draft is never a clinical record
            body = n.get("body") or {}
            text = "\n\n".join(f"{label}: {body[k]}" for k, label in _NOTE_PARTS if body.get(k))
            add(
                {
                    "resourceType": "DocumentReference",
                    "id": str(n["id"]),
                    "status": "current",
                    "docStatus": "amended" if n["status"] == "amended" else "final",
                    "type": {"text": "Visit note"},
                    "subject": subj,
                    "date": _d(n.get("signed_at")),
                    "author": [{"display": n.get("doctor_name")}],
                    "description": f"Signed by {n.get('doctor_name')}" if n.get("doctor_name") else None,
                    "content": [
                        {"attachment": {"contentType": "text/plain; charset=utf-8", "data": base64.b64encode(text.encode("utf-8")).decode("ascii"), "title": "Visit note"}}
                    ],
                }
            )
        bundle = {"resourceType": "Bundle", "type": "collection", "timestamp": generated_at or None, "entry": entries}
        if meta:
            bundle["meta"] = meta
        out = _clean(bundle)
        out["total_excluded"] = excluded  # non-FHIR helper field, dropped by strict consumers
        return out

    def import_check(self, bundle: object) -> dict:
        return check_bundle(bundle)


def check_bundle(bundle: object) -> dict:
    """Structure check of an incoming R4 Bundle. Writes nothing. Raises AdapterRefused with a reason."""
    if not isinstance(bundle, dict) or bundle.get("resourceType") != "Bundle":
        raise AdapterRefused("not_a_bundle")
    if bundle.get("type") not in ("collection", "document", "searchset", "transaction", "batch"):
        raise AdapterRefused("bundle_type")
    entries = bundle.get("entry") or []
    if not isinstance(entries, list) or len(entries) > MAX_ENTRIES:
        raise AdapterRefused("too_many_entries")
    ids: set[str] = set()
    counts: dict[str, int] = {}
    refs: list[str] = []
    synthetic = []
    for e in entries:
        res = e.get("resource") if isinstance(e, dict) else None
        if not isinstance(res, dict):
            raise AdapterRefused("entry_without_resource")
        t, rid = res.get("resourceType"), res.get("id")
        if t not in SUPPORTED:
            raise AdapterRefused(f"unsupported_resource:{str(t)[:40]}")
        if not isinstance(rid, str) or not rid or len(rid) > 64:
            raise AdapterRefused("resource_id")
        if f"{t}/{rid}" in ids:
            raise AdapterRefused("duplicate_resource")
        ids.add(f"{t}/{rid}")
        counts[t] = counts.get(t, 0) + 1
        synthetic.append(any(tag.get("code") == "HTEST" for tag in (res.get("meta") or {}).get("tag", []) if isinstance(tag, dict)))
        for key in ("subject", "patient"):
            if isinstance(res.get(key), dict) and "reference" in res[key]:
                refs.append(res[key]["reference"])
        for r in res.get("result", []) or []:
            if isinstance(r, dict) and "reference" in r:
                refs.append(r["reference"])
        if t == "Observation" and not any(k in res for k in ("valueQuantity", "valueString", "dataAbsentReason")):
            raise AdapterRefused("observation_without_value")
        if t == "MedicationRequest" and res.get("status") == "draft":
            raise AdapterRefused("draft_medication_request")
    if counts.get("Patient", 0) != 1:
        raise AdapterRefused("exactly_one_patient")
    missing = sorted({r for r in refs if r not in ids})
    if missing:
        raise AdapterRefused("unresolved_reference")
    return {"ok": True, "counts": dict(sorted(counts.items())), "synthetic": bool(synthetic) and all(synthetic), "writes": 0}


class MockFhir:
    name = "mock"

    def export(self, rec: ExportRecords, generated_at: str = "") -> dict:
        return {
            "resourceType": "Bundle",
            "type": "collection",
            "meta": {"tag": [SYNTHETIC_TAG, {"system": "https://medbridge.rsprsai.com/tags", "code": "mock"}]},
            "entry": [
                {
                    "fullUrl": "urn:uuid:mock-patient",
                    "resource": {"resourceType": "Patient", "id": "mock-patient", "name": [{"text": "[MOCK] Patient"}], "meta": {"tag": [SYNTHETIC_TAG]}},
                }
            ],
            "total_excluded": {"draft_prescriptions": 0, "simulated": 0},
        }

    def import_check(self, bundle: object) -> dict:
        return check_bundle(bundle)


def make(name: str, env: str):
    return R4Json() if name == "r4_json" else MockFhir()
