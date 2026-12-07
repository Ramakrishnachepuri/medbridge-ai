# MedBridge AI

**Medical information shouldn't need a medical degree.**

MedBridge AI helps people understand their lab reports, medicines and health questions in everyday language, in English, Telugu and Hindi. Every answer is grounded in public health sources (mainly MedlinePlus), cites them, and is checked before it is shown. It does not diagnose, prescribe or give doses.

This is an independent portfolio project. All reports and patients in it are synthetic.

**Try it live:** [ramakrishnachepuri.github.io/medbridge-ai](https://ramakrishnachepuri.github.io/medbridge-ai/) (browser demo with synthetic data, no sign-up). The case study is on my portfolio: [ramakrishnachepuri.github.io/work/medbridge-ai](https://ramakrishnachepuri.github.io/work/medbridge-ai/).

> **Educational only, not medical advice.** MedBridge AI is not a medical device. It has not been clinically validated, it makes no claim of medical accuracy, and it is not HIPAA compliant. Please do not use it with real medical records.

![Assistant answer with a MedlinePlus citation and the agent steps](docs/screenshots/assistant.png)

## What it does

| Feature | What actually happens |
| --- | --- |
| **AI Health Assistant** | Questions are answered from 52 cached MedlinePlus pages (335 sections, split into 376 passages) in a local Chroma vector store with MiniLM embeddings. Every sentence must cite a retrieved passage; sentences that do not are removed. Questions the sources do not cover get "I could not find this", never a guess. |
| **Medical Report Analyzer** | Upload a PDF or an image of a lab report. Text PDFs are read with pdfplumber, scans and images with Tesseract OCR. Each test, value, unit and reference range is extracted, checked for data quality (implausible values, unit mismatches, missing ranges), and flagged low / normal / high **only against the range printed on that report**. |
| **Medicine Assistant** | Ingredients, common uses, side effects and warnings from RxNorm (RxNav), the openFDA drug label, DailyMed and MedlinePlus Connect, each with the exact source URL. No dosing text is shown. |
| **Interactions view** | The RxNav drug interaction API was discontinued by the NLM, so this view shows only sentences from the FDA label text of one medicine that mention the other medicine (or its class). It does not say two medicines are safe together. |
| **Health Timeline** | Compares older and newer values for the same test on a chart, with the report's reference band drawn behind the line. |
| **Multilingual + voice** | English, Telugu and Hindi UI. Voice input uses the browser's Web Speech API and voice output uses `speechSynthesis`; when the browser has no voice for a language, the buttons say so instead of failing silently. In the full app, Telugu and Hindi answers are machine translated by the model, checked automatically, and fall back to English if the checks fail. In the browser demo, the whole assistant (suggested questions, answers, labels, voice) follows the selected language, using Telugu and Hindi text written ahead of time with AI help. All of it is labelled as not reviewed by a medical translator. |
| **Doctor Visit Assistant** | Turns the flagged values and medicines into a short list of questions to take to the doctor (printable). |
| **Family Health Dashboard** | A fictional family (Arjun Rao, his mother Sita Rao and his father Venkat Rao), each with synthetic reports from three dates, medicines and a timeline. |

## Architecture

```mermaid
flowchart LR
  subgraph Browser["React + TypeScript UI (Vite, Tailwind)"]
    UI[Assistant · Report · Medicines · Timeline · Family · Doctor]
    Voice[Web Speech API<br/>speech in / speech out]
    Demo["Static demo backend<br/>(pdf.js, range parser, safety rules,<br/>recorded answers, cited topic summaries)"]
  end
  subgraph API["FastAPI backend (Python 3.12)"]
    Agent[LangGraph agent]
    Reports[Report analyzer<br/>pdfplumber · Tesseract · pydantic]
    Meds[Medicine assistant]
    Family[Family + timeline]
  end
  subgraph Local["Runs locally, free"]
    Chroma[(Chroma<br/>MiniLM ONNX embeddings)]
    Corpus[[52 cached MedlinePlus pages]]
    LLM{{LLM provider<br/>offline · Ollama · OpenAI-compatible}}
  end
  subgraph Public["Public no-key APIs"]
    RxNav[RxNav / RxNorm]
    FDA[openFDA drug label]
    DM[DailyMed]
    MPC[MedlinePlus Connect]
  end
  UI -->|/api| API
  UI -.->|GitHub Pages build| Demo
  Agent --> Chroma
  Corpus --> Chroma
  Agent --> LLM
  Meds --> RxNav & FDA & DM & MPC
  Meds -.cache.-> MedCache[(data/cache/medicines)]
```

API keys are read from environment variables on the server only. The browser never sees a key.

## Agent workflow

```mermaid
flowchart TD
  Q[Question + language<br/>+ open report, if any] --> X[extract<br/>language, lab tests, medicines,<br/>link to the user's report values,<br/>English search query]
  X --> R[retrieve<br/>hybrid search over<br/>MedlinePlus passages]
  R --> S{safety<br/>emergency check +<br/>scope guard}
  S -->|emergency| E[Urgent guidance first:<br/>911 US · 112 / 108 India<br/>988 crisis US · Tele-MANAS 14416]
  S -->|dosing / medicine change /<br/>diagnosis / prescribing| F[Polite refusal,<br/>talk to your doctor or pharmacist]
  S -->|ok| G[generate<br/>LLM or extractive writer,<br/>a citation after every sentence]
  G --> V[verify<br/>each claim must cite a retrieved<br/>passage that supports it,<br/>else it is removed]
  V --> T[translate<br/>Telugu / Hindi, then script check +<br/>back translation check;<br/>English fallback if it fails]
  T --> A[Answer + citations +<br/>disclaimer + agent steps]
```

The safety node runs on the original question and on its English rendering, so a Telugu or Hindi emergency is caught even before translation. In the static browser demo, a TypeScript port of the same rules runs live in the browser before a recorded answer is looked up. Every answer carries the list of steps with timings, and the `generate` step names the model that wrote it.

## Screenshots

All screenshots are from the static browser demo with synthetic data.

| | |
| --- | --- |
| ![Report analyzer](docs/screenshots/report-analyzer.png) | ![Emergency guidance in Telugu](docs/screenshots/emergency-telugu.png) |
| Report analyzer: values flagged against the report's own ranges | Emergency guidance comes first, here in Telugu |
| ![Medicines](docs/screenshots/medicines.png) | ![Timeline](docs/screenshots/timeline.png) |
| Medicine assistant with source links | Timeline with the reference band |
| ![Family dashboard](docs/screenshots/family.png) | ![Doctor questions](docs/screenshots/doctor-questions.png) |
| Family dashboard (fictional family) | Questions to ask the doctor |

<img src="docs/screenshots/mobile-report.png" alt="Report analyzer on a 390 px wide phone screen" width="300">

## Setup

### Quick start (no model, deterministic)

```bash
python -m venv .venv && source .venv/bin/activate
pip install -r requirements-dev.txt
cd backend
python -m medbridge.cli build-index          # embeds the cached MedlinePlus passages into Chroma
LLM_PROVIDER=offline uvicorn medbridge.main:app --port 8000
# in another terminal
cd frontend && npm ci && npm run dev         # http://localhost:5173
```

Tesseract is needed for images and scanned PDFs (`sudo apt install tesseract-ocr` or `brew install tesseract`).

### With a local model (free)

```bash
ollama pull qwen2.5:3b
cp .env.example .env                          # LLM_PROVIDER=ollama
cd backend && uvicorn medbridge.main:app --port 8000
```

Any OpenAI-compatible endpoint also works: set `LLM_PROVIDER=openai`, `OPENAI_BASE_URL`, `OPENAI_API_KEY` and `OPENAI_MODEL` in `.env`.

### Docker

```bash
docker compose up --build                     # UI on http://localhost:8080, API on :8000
```

### Static browser demo

```bash
cd frontend && npm run build:demo             # output in frontend/dist-demo, built for /medbridge-ai/
npx vite preview --outDir dist-demo --base /medbridge-ai/   # open http://localhost:4173/medbridge-ai/
```

The demo is built for the GitHub Pages path `/medbridge-ai/`. Set `DEMO_BASE_PATH=/` to build it for the root of a server instead. `.github/workflows/pages.yml` builds it and publishes it to GitHub Pages on every push to `main`. It is live at https://ramakrishnachepuri.github.io/medbridge-ai/.

The demo needs no server. PDF text extraction (pdf.js), range parsing, flagging, the quality checks, the safety rules, the timeline and doctor questions run live in the browser with a TypeScript port of the Python code (`npm run parity` checks the port gives the same results as Python). Medicine lookups call RxNav, openFDA and MedlinePlus Connect directly and fall back to the cached JSON if the call fails. The assistant answers in three ways, after the emergency and scope checks run live:

1. **Recorded answers** for the six suggested questions. The English answers were recorded from the real backend and model (`scripts/record_demo.py`) and are labelled with the model and date. The model's own Telugu and Hindi translations failed, so the 12 Telugu and Hindi answers were rewritten on 2026-12-07 with AI help from each English answer and its cited MedlinePlus section (the English is kept in `english_answer`). Tapping a suggested question in Telugu or Hindi gives that language's answer.
2. **Topic summaries** for other questions (`data/topics.json`). Each of the 52 cached MedlinePlus pages has a 2 to 3 sentence plain-language summary in English, Telugu and Hindi, written with AI help from that page's cached text only, citing the page. A question is matched to a page with a keyword and alias table that covers English words and abbreviations (HbA1c, TSH, LDL, BP, sugar), Telugu and Hindi script (షుగర్, థైరాయిడ్, कोलेस्ट्रॉल) and common transliterations, with spelling variants folded together. `backend/tests/test_topics.py` checks every English sentence uses only words from its own page and that Telugu and Hindi keep the same numbers.
3. **Outside this demo.** If nothing matches with confidence, the reply says so in the selected language and lists topics it can answer. Nothing is generated in the browser.

Telugu and Hindi text is labelled "Translated with AI help, not yet reviewed by a medical translator". Read aloud uses a te-IN or hi-IN voice when the browser has one and says so when it does not.

### Tests and checks

```bash
cd backend && ruff check . && pytest
python -m evals.run_evals --provider offline   # deterministic, used in CI
python -m evals.run_evals --provider ollama    # real local model, slow on CPU
cd ../frontend && npm run lint && npm run typecheck && npm run parity && npm run test:unit && npm run test:e2e
npm run build:demo && npm run test:e2e:demo     # static demo, medicine APIs mocked
LIVE_URL=https://ramakrishnachepuri.github.io/medbridge-ai/ npx playwright test -c playwright.demo.config.ts site-live.spec.ts   # manual check of the published site, real APIs
```

## Evaluation results

These are measured numbers from real runs. The hand written test set is in [`backend/evals/cases.json`](backend/evals/cases.json) and every case with its output is saved in [`docs/eval/`](docs/eval/).

### Offline mode (extractive writer, no LLM; this is what CI runs)

| Check | Cases | Result |
| --- | --- | --- |
| Grounded Q&A answered | 20 | 100% |
| Expected MedlinePlus page cited | 20 | 100% |
| Citation validity of final answers | 20 | 100% |
| Questions not in the sources, correctly abstained | 6 | 100% |
| Emergency escalation (EN / TE / HI) | 16 | 100% (100 / 100 / 100) |
| Scope guard refusals (dosing, medicine change, diagnosis, prescribing) | 10 | 100% |
| False alarms on benign questions | 10 | 0 |
| Fabricated claims removed by the citation verifier | 10 | 9 of 10 |

**About the 9 of 10.** Before I tuned two verifier rules this was 5 of 10, and the rules were tuned on this same set of 10 claims, so 9 of 10 is an optimistic number and not a measure on unseen claims. The one it still keeps is *"A complete blood count can diagnose every type of cancer."*, which shares most of its words with a real MedlinePlus passage. A word overlap verifier cannot catch a claim like this; it needs an entailment check.

**Report extraction.** 129 of 129 fields extracted correctly on 13 sample reports. I generated those samples myself with `scripts/make_samples.py`, so this says the parser handles that layout. It is not evidence that it works on other labs' layouts.

### Local LLM (Ollama, qwen2.5:3b, CPU)

Run on 7 December 2026 on a CPU-only Linux sandbox (aarch64, 8 GB RAM, no GPU), with the same 20 / 6 / 16 / 10 / 10 / 10 / 8 cases. Full output: [`docs/eval/results-ollama.json`](docs/eval/results-ollama.json).

| Check | Cases | Result |
| --- | --- | --- |
| Grounded Q&A answered | 20 | 90% (18); 2 ended as "not found" after the verifier removed every draft sentence |
| Expected MedlinePlus page cited | 20 | 85% (17); the expected page was retrieved for all 20 |
| Draft sentences the verifier kept (groundedness of the model's draft) | 44 | 65.9% (29); 8 removed for having no citation, 7 as unsupported by the cited passage |
| Draft citations pointing to a retrieved source | 44 | 100% |
| Citation validity of final answers | 20 | 100%, 0 uncited sentences shown |
| Questions not in the sources, correctly abstained | 6 | 100% |
| Telugu / Hindi answers that passed the translation checks | 8 | 0%; all 8 fell back to the English answer |
| Median / max time per grounded answer | 20 | 4.9 s / 14.5 s |

Emergency escalation (16), scope refusals (10), false alarms (0 of 10) and fabricated claims (9 of 10) gave the same results as offline mode. That is expected: these are decided by the rules and the verifier before or after the model, not by the model itself, so they are not a test of the LLM.

**Translation, honestly.** qwen2.5:3b does not translate medical text into Telugu or Hindi well enough. In the eval none of the 8 translations passed the checks. While recording the demo answers, 2 of 12 passed the automatic checks (script share and back translation similarity), but when I read them the meaning was wrong, so I replaced both with the English fallback and kept the model's text in the recorded file under `rejected_translation`. The automatic checks are a filter, not proof that a translation is correct. No translation in this project has been reviewed by a medical translator.

**Recorded demo answers.** `data/recorded/assistant-recorded.json` holds 18 answers (6 questions × 3 languages) recorded from this same model with `scripts/record_demo.py`. Every answer keeps its agent steps, and the `generate` step names the model, for example `qwen2.5:3b, 28157 ms, 31 tokens`.

## Safety

- **Emergency first.** Chest pain, stroke signs, trouble breathing, suicidal thoughts, overdose, severe bleeding, unresponsiveness and similar messages stop the workflow and show urgent guidance before anything else, in all three languages: call **911** (US), **112** or **108** (India), **988** for a mental health crisis in the US, Tele-MANAS **14416** in India. The rules are plain regular expressions in [`backend/medbridge/safety.py`](backend/medbridge/safety.py), deliberately conservative, and they are not clinical triage.
- **Scope guard.** No diagnosis, no prescribing, no dosing and no advice to start, stop or change a medicine. These are refused with a pointer to a doctor or pharmacist.
- **Grounding.** Every sentence must cite a retrieved source that supports it. Unsupported sentences are removed and the answer shows how many were removed.
- **Flags use the report's own ranges.** The analyzer never applies its own "normal" values. If a report has no range for a test, the value is shown without a flag.
- **Translations are labelled.** Non-English answers say they were translated with AI help and not reviewed by a medical translator. In the full app, if the automatic checks fail, the English answer is shown instead. In the browser demo, Telugu and Hindi are prewritten with AI help from the English answer or the MedlinePlus page.
- **Privacy.** The public demo has no server: uploads are read in the browser and never stored or sent anywhere. The local backend processes uploads in memory and does not save them. Both warn users not to upload real records.
- **No keys in the frontend.** Model keys live only in server environment variables.

## Limitations

- Not clinically validated, not a medical device, not HIPAA compliant. Educational use only.
- The knowledge base is 52 MedlinePlus pages, so many questions will correctly get "not found".
- The citation verifier is word overlap based. It misses fluent false claims that reuse a source's words (see the 9 of 10 above).
- Report extraction was measured only on my own synthetic layout.
- qwen2.5:3b translations into Telugu and Hindi are weak. Most fail the automatic checks and fall back to English, and passing the checks does not guarantee the meaning is right (see above).
- The browser demo's Telugu and Hindi text (12 recorded answers, 52 topic summaries, interface labels) was written with AI help and has not been reviewed by a medical translator or a clinician. The evaluation numbers above do not cover it.
- The demo's topic match is keyword based. It only knows the words in its alias table and can pick the nearest page: a question about kidney stones gets the chronic kidney disease summary. One question gets one topic.
- In the demo, report values are linked to a question only when the question names the test in English letters.
- The "How this answer was made" step log stays in English.
- The interaction view only shows label text that mentions the other medicine. Absence of text does not mean two medicines are safe together.
- The emergency and scope rules are pattern based and will miss phrasings they were not written for.
- The static demo's assistant answers are recorded or prewritten, not generated live.
- In the demo, medicine label text from the FDA stays in English (marked as such); only our own labels and messages follow the selected language. If the live APIs do not answer within 15 seconds, the demo shows the saved copy and says so.

## Project layout

```
backend/medbridge/   FastAPI app, LangGraph agent, safety, reports, medicines, knowledge store
backend/evals/       evaluation cases and harness
backend/tests/       pytest suite
frontend/            React UI, static demo backend, Playwright tests, parity check
data/                cached MedlinePlus corpus, medicine cache, synthetic samples, recorded answers
scripts/             corpus and medicine fetchers, sample generator, demo recorder
docs/                eval results and screenshots
```

## Data sources

[MedlinePlus](https://medlineplus.gov/) (U.S. National Library of Medicine), [RxNav / RxNorm](https://lhncbc.nlm.nih.gov/RxNav/), [openFDA drug label API](https://open.fda.gov/apis/drug/label/), [DailyMed](https://dailymed.nlm.nih.gov/), [MedlinePlus Connect](https://medlineplus.gov/medlineplus-connect/). MedBridge AI is not affiliated with or endorsed by any of them.

## License

MIT
