# Real-device checklist (requirement 11.10, mobile and desktop)

Playwright covers desktop Chrome (1280 x 900) and a Pixel 7 emulation on every change. Emulation is not a real phone:
it does not check the real keyboard, the camera, real touch, the browser's own speech voices, screen readers, slow
mobile networks or the installed-app mode. This checklist is what the owner runs by hand on real devices against
production (https://medbridge.rsprsai.com) before 11.10 is called Live. It costs $0 and needs about 1 to 2 hours.

Use only the production verification accounts (docs/handover/PRODUCTION-VERIFICATION-ACCOUNTS.md) and synthetic
documents. Never upload a real person's health record for this check.

## Devices

Run every section on each device and tick it. Write the device, the operating system version and the browser version.

| Device | OS version | Browser and version | Tester | Date |
| --- | --- | --- | --- | --- |
| Android phone (any, Chrome) | | | | |
| iPhone (Safari) | | | | |
| iPad or Android tablet | | | | |
| Desktop or laptop (Chrome or Edge) | | | | |
| Desktop or laptop (Safari or Firefox) | | | | |

## 1. Sign in

- [ ] The sign-in page opens without sideways scrolling, in portrait and in landscape.
- [ ] The email and password fields bring up the right keyboard (email keyboard for the email field).
- [ ] The authenticator code field brings up a number keyboard, and pasting a code works.
- [ ] Sign out, then sign in again; the session ends on sign out.

## 2. Layout and touch

- [ ] Every screen of the person's home, My Health Records, Medicines and Settings fits the screen width with no
      text cut off and no sideways scrolling.
- [ ] Every button and link can be tapped with a thumb on the first try (no tiny targets, nothing overlapping).
- [ ] Rotating the device keeps the screen usable and keeps what was typed.
- [ ] Text at the largest system font size (Android: Font size; iPhone: Larger Text) still fits and nothing overlaps.
- [ ] Pinch zoom works on every screen.

## 3. Language

- [ ] Switch to Telugu, then Hindi: the words show in the right script (no empty boxes), and the AI-draft note is shown.
- [ ] Switch back to English.

## 4. Files, camera and long documents (1.4)

- [ ] Add a synthetic PDF from the phone's files to My Health Records; it appears in the list.
- [ ] Take a photo of a synthetic printed report with the camera button; it is saved.
- [ ] With document reading switched on (review site only until the owner decides for production): read a synthetic
      photographed PDF of more than 12 pages. The reading finishes, and the screen says how many pages were read and
      which pages were not read. The phone stays responsive and the browser does not reload the page.
- [ ] Add a report in Reports from a photographed PDF of more than 12 pages: the review screen says which pages were
      not read.

## 5. Read aloud (8.5)

- [ ] On a saved lab result, press Read aloud: the result is spoken in English with the phone's own voice.
- [ ] Press it again: speaking stops.
- [ ] In Telugu and Hindi: either the words are spoken, or the button says no voice for that language is on the device
      (never a network voice).
- [ ] With document reading switched on (review site): Read aloud on a document reading speaks the values and says
      "Not clear" for an unclear value, never a number.

## 6. Screen readers

- [ ] Android TalkBack: move through the home screen and My Health Records; every button says what it does.
- [ ] iPhone VoiceOver: the same.
- [ ] A message that appears after an action (saved, error) is read out.

## 7. Network

- [ ] With the phone on mobile data (or Chrome's slow network setting on desktop), the home screen opens and shows a
      loading state, not an empty or broken screen.
- [ ] Turn on airplane mode for a moment: the app says it cannot reach MedBridge, and works again when the network
      returns, without losing what was typed.

## 8. Installed app

- [ ] Android Chrome: Add to Home screen; the app opens from the icon and signs in.
- [ ] iPhone Safari: Share, Add to Home Screen; the same.

## Result

Write PASS or FAIL for each device. For any FAIL, note the screen, the steps and a screenshot, and raise it before
11.10 is marked Live. 11.10 is Live only when every row above is PASS on at least one Android phone, one iPhone and
one desktop browser.
