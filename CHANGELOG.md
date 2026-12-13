# Changelog

## v1.1.1 (unreleased, privacy patch)
- Privacy classifier: any first-person health statement (English, Telugu, Hindi, Hinglish, Tenglish; with or without a number, for example "I have diabetes", "నాకు షుగర్ ఉంది", "मुझे बीपी है") makes a request private: never Gemini, never cached (`privacy.states_personal_health`).
- Report values (shared report context, or the user's own values in the question or conversation) are answered without any AI model: MedlinePlus retrieval plus the user's own values (`MB_REPORT_VALUES_NO_LLM`, default on).
- No personal health information goes to any AI model until the Groq privacy and commercial terms are verified (`MB_PRIVATE_NO_LLM`, default on; `render.yaml` sets it): every question the privacy classifier marks private (first-person health statement, report values, personal identifiers such as an email, phone or ID number, report context; in the question or a user turn) is answered from MedlinePlus retrieval with zero model calls (no Groq, no Gemini, no Telugu/Hindi query rewrite), never cached, logged only with the reason code `private_no_llm`. The answer note says, in EN/TE/HI, that it was answered without any AI model from trusted MedlinePlus pages. General questions without personal details may still use Groq. Classifier also reads the Hinglish first-person verb "hoon"/"हूँ"; Hinglish/Tenglish first-person words are dropped from the offline search query.
- Fever in pregnancy gets short fixed guidance instead of "not in my sources" (EN/TE/HI, no model call): contact your doctor or midwife promptly, get urgent help if the temperature is very high or will not come down or with warning signs, and the emergency line for the confirmed country from `data/emergency.json` (no number when unknown). Other pregnancy questions the saved pages do not cover get a fixed "ask your doctor or midwife" text. Wording based on the NHS pages https://www.nhs.uk/pregnancy/common-symptoms/pregnancy-symptoms-you-need-to-get-help-for/ and https://www.nhs.uk/symptoms/fever-in-adults/ (both cited under the answer); no temperature thresholds or medicines. Never cached. The answer made on the device (no server, server asleep, 429, offline) gives the same fixed texts with the same rules (`frontend/src/app/lib/pregnancy.ts`, checked against the server by `npm run parity`).
- Removed the unused `emergency_line` UI string (it named 911 and 108/112 regardless of country).
- Gemini is off by default (`MB_DISABLE_GEMINI`, default true): no Gemini provider is built even if `GEMINI_API_KEY` is set; the private lane never reaches Gemini.
- English source check with gpt-oss-120b (Groq): citation markers such as 【2】 are read as [2], and a sentence that cites the wrong passage of the same MedlinePlus page is re-checked, unchanged, against that page's other retrieved passages (never other pages, never pooled). Unsupported claims still fail (tests prove it).
- Emergency numbers for the person's country (IN, US, CA, GB, AU, AE, SG; table with official sources in `data/emergency.json`). The browser time zone/language only suggests a country ("Is this your country?"); the person's choice is stored on the device only and sent with each question as a hint. Without a confirmed country no number is shown, only advice to contact local emergency services. Emergency and urgent-topic answers are never cached.
- MedlinePlus is a US site: when a quoted passage says "call 911" and the confirmed country is not the US (or none is confirmed), the quote is left as it is and a short note goes under it ("This source is from the US. For an emergency, use your local emergency number", plus that country's number when known; EN/TE/HI). Answers that quote 911 are never cached.
- Updated disclaimer and privacy text; Gemini claims removed (strings, README, Privacy page). Ask status no longer says "AI server not available" when the server answers from MedlinePlus without an AI model.
- Groq budgets default 8 RPM / 90 RPD (`render.yaml` sets the same).
- Version strings: backend `1.1.1` (health reports `1.1.1-v1`), frontend package `1.1.1`.

## v1.1.0 (2026-12-11)
- Web app moved to its own domain: https://medbridge.rsprsai.com/ (GitHub Pages custom domain, served from the site root).
  Build base path `/medbridge-ai/` -> `/` (`frontend/vite.config.ts`, `.github/workflows/pages.yml`); test configs follow the new path.
- API CORS default and `render.yaml`: `ALLOWED_ORIGINS` = `https://medbridge.rsprsai.com,https://ramakrishnachepuri.github.io` (old origin kept).
- Docs and README point to the new address.
- Version strings: backend `1.1.0` (health reports `1.1.0-v1`), frontend package `1.1.0`.
- Note: data saved in the browser (IndexedDB/localStorage) on the old github.io address does not carry over to the new domain; export it on the old site and import it on the new one if needed.

## v1.0.1 (2026-12-10)
- Ask page: removed redundant outer border around the question area; no functional changes.
- Version strings: backend `1.0.1` (health reports `1.0.1-v1`), frontend package `1.0.1`.

## v1.0.0 (2026-12-10)
- First tagged release (commit e31710298d01), deployed on Render (API) and GitHub Pages (web app).
