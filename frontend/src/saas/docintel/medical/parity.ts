// WS6: the parts of a reading the device engine and the server port must agree on (data/samples/docintel/parity.json).
import type { MedDoc } from "./types";

export function parityView(d: MedDoc) {
  return {
    type: d.type,
    fields: d.fields.map((f) => [f.key, f.value, f.status]),
    spirometry: d.spirometry.map((r) => [r.param, r.status, r.note ?? null, Object.fromEntries(Object.entries(r.values).sort()), Object.fromEntries(Object.entries(r.printed ?? {}).sort())]),
    sections: d.sections.map((s) => [s.key, s.text]),
    items: d.items.map((i) => [i.name, i.strength, i.frequency, i.duration, i.status]),
    redFlags: d.redFlags.matched,
    handwritten: d.handwritten,
    modality: d.modality,
  };
}
