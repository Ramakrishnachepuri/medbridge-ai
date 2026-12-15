// Emergency line under report explanations (v1.1.1 rule: numbers only for a confirmed country). After the
// M9 integration the report screens use the shared SaaS module (../emergency.ts, the same table and
// emergencyEdu as Ask MedBridge) and the confirmed country from the Ask emergency endpoint
// (useEmergencyCountry, backend emergency.country_for), so Reports and Ask can never disagree.
// viewerCountry stays as the written-down rule it follows (own profile first, else one they look after).
import type { Profile } from "../types";
import { countryFor, emergencyEdu } from "../emergency";

export { countryFor, emergencyEdu };

/** The viewer's confirmed country: their own profile, else one they look after (as Ask MedBridge). No profile: none. */
export function viewerCountry(profiles: Pick<Profile, "in_india" | "guardian">[]): string | null {
  const mine = profiles.find((x) => !x.guardian) ?? profiles[0] ?? null;
  return countryFor(mine ? mine.in_india : null);
}
