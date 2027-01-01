// WS2 (owner 2027-01-01 13:25 CST): the home page photographs. The four Pexels hero candidates of 2026-12-31 are
// removed; option A's original doctor-patient consultation photograph is restored as the hero, with the second photo
// from the same Unsplash series beside For patients and families. Both by Vitaly Gariev under the Unsplash License
// (free commercial use, no attribution required; uat-prod/ws2/IMAGE-LICENSES.md), self-hosted under public/home as
// <name>-<width>.avif and .webp (4:3 crops, optimised), the same files as commit 13539ef.
import { type T3 } from "../shell/i18n";

export type PhotoId = "consult" | "family";

export interface HomePhoto {
  id: PhotoId;
  /** widths shipped, smallest first; every file is <id>-<width>.avif and .webp under public/home */
  widths: readonly number[];
  /** intrinsic size of the largest file (4:3) */
  w: number;
  h: number;
  alt: T3;
}

export const HOME_PHOTOS: Readonly<Record<PhotoId, HomePhoto>> = Object.freeze({
  consult: { id: "consult", widths: [480, 800, 1200], w: 1200, h: 900, alt: ["A doctor talking with an older patient at her desk", "తన డెస్క్ వద్ద వృద్ధ రోగితో మాట్లాడుతున్న డాక్టర్", "अपनी मेज़ पर एक बुज़ुर्ग मरीज़ से बात करती डॉक्टर"] },
  family: { id: "family", widths: [480, 800], w: 800, h: 600, alt: ["A grandfather and his grandson with their doctor", "తమ డాక్టర్‌తో తాతయ్య, మనవడు", "अपनी डॉक्टर के साथ दादा और पोता"] },
});

/** The hero (top of the page) and the second photograph (beside For patients and families). */
export const HERO_PHOTO: PhotoId = "consult";
export const SECOND_PHOTO: PhotoId = "family";

/** File names (without extension) of the hero candidates removed on 2027-01-01; none may ship again. */
export const REMOVED_PHOTO_PREFIX = "hero-c";
