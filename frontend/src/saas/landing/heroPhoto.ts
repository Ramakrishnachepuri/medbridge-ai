// WS2 (owner 2026-12-31 17:33 CST): the home page hero photograph. Four candidates, all from Pexels under the Pexels
// License (free commercial use, no attribution required; uat-prod/ws2/IMAGE-LICENSES.md), self-hosted under
// public/home as hero-<id>-wide-<w> (16:9, tablet and desktop) and hero-<id>-tall-<w> (4:5, phones), AVIF and WebP.
// The owner picks one in uat-prod/ws2/HERO-OPTIONS.pdf; switching is this one line. Until then: candidate 1.
import { type T3 } from "../shell/i18n";

export type HeroId = "c1" | "c2" | "c3" | "c4";
export const HERO_PHOTO: HeroId = "c1";

export interface HeroCandidate {
  id: HeroId;
  /** which visit the photo shows: the second picture on the page always comes from the other visit */
  visit: "clinic-checkup" | "desk-consult";
  alt: T3;
}

export const HERO_CANDIDATES: Readonly<Record<HeroId, HeroCandidate>> = Object.freeze({
  c1: { id: "c1", visit: "clinic-checkup", alt: ["A doctor listens to an older patient's chest during a check up", "చెకప్‌లో వృద్ధ రోగి ఛాతీని పరీక్షిస్తున్న డాక్టర్", "जाँच के दौरान एक बुज़ुर्ग मरीज़ की छाती सुनती डॉक्टर"] },
  c2: { id: "c2", visit: "desk-consult", alt: ["A doctor checks a patient at his clinic desk", "క్లినిక్ డెస్క్ వద్ద రోగిని పరీక్షిస్తున్న డాక్టర్", "क्लिनिक की मेज़ पर मरीज़ की जाँच करते डॉक्टर"] },
  c3: { id: "c3", visit: "clinic-checkup", alt: ["A doctor examines an older patient, a hand on his shoulder", "భుజంపై చేయి వేసి వృద్ధ రోగిని పరీక్షిస్తున్న డాక్టర్", "कंधे पर हाथ रखकर बुज़ुर्ग मरीज़ की जाँच करती डॉक्टर"] },
  c4: { id: "c4", visit: "desk-consult", alt: ["A doctor examines a young patient's eyes in his clinic", "తన క్లినిక్‌లో యువ రోగి కళ్లను పరీక్షిస్తున్న డాక్టర్", "अपने क्लिनिक में एक युवा मरीज़ की आँखें जाँचते डॉक्टर"] },
});

/** The second photograph (beside For patients and families): a candidate from the other visit, so the page never
 * shows the same scene twice. */
export function secondPhoto(hero: HeroId): HeroId {
  return HERO_CANDIDATES[hero].visit === "clinic-checkup" ? "c2" : "c1";
}

export const HERO_WIDE_WIDTHS = [800, 1280] as const;
export const HERO_TALL_WIDTHS = [480, 800] as const;
