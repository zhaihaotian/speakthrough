# Speakthrough

**Practice coding interviews out loud, in English, with an AI interviewer. Your voice is heard on your own laptop.**

You solve a Python problem while thinking aloud. The interviewer listens to each whole turn,
answers your questions, looks at your code and your test results, stays quiet while you think,
and asks the next question a real interviewer would ask. A side panel quietly coaches your
English. Afterwards you get a scored report.

Built for the Google Firebase **#BuildHybridAI 2026** hackathon (Web / Chrome track).

## Why

Most people who fail coding interviews can solve the problem. They fail to explain it under
pressure, and doing that in a second language is harder still. Human mock interviews cost
$179–$339 each. Interview tools do not teach English, and English tools do not understand code.

Speakthrough is free and open source. Your microphone audio never leaves your computer, in any
mode. You choose on the Setup screen whether the interviewer's reasoning may use the cloud.

## How it works (v0.3): three layers

Each layer is the fallback of the one above it, so the interviewer always answers.

| Layer | What it does | Runs on |
|---|---|---|
| 1. Rules | Closes a whole spoken turn (not recogniser fragments), keeps the interview checklist, reads facts from the hidden tests (for example the exact crash line), checks the Python syntax, and always replies to an answer to its own question | deterministic code in the browser |
| 2. Ears | The app owns the microphone. Chrome's on-device recogniser writes draft captions. When a turn ends, Gemini Nano hears that turn's audio (Prompt API, audio input) and writes the text the interviewer reads. It also gives the English meaning of Mandarin speech | ⚡ device only |
| 3. Brain | One `interviewerTurn` call per closed turn, with the problem notes, a brief from the rules, your numbered code, the test facts and the conversation. The rules check its reply with guards and answer themselves when it is late | ☁ cloud Gemini through Firebase AI Logic, in Hybrid mode |

### The two modes (you choose on Setup)

- **Hybrid** (recommended): the brain is cloud `gemini-3.5-flash-lite`. What leaves the device per
  turn: the text of the conversation, your code and the test facts. Never audio. If the cloud is
  late (3.5 s) the rules answer that turn; after 2 misses in a row, a 429 or no network, the rules
  answer and the room shows a banner; the cloud is tried again after 60 s.
- **Private**: no cloud brain. The interviewer's reply is the rules' own line, at once.

Gemini Nano does **not** word the interviewer's replies. We measured it: as a free brain it took
3.1 s on average (up to 5.1 s) and was right in about 10 of 14 moments; as a rewording step it
added 1.3 s and copied the prepared line. So Nano does what it measured well on: hearing each
turn (a 20–30 s clip in about 1 s), the meaning of Mandarin speech, and English coaching.

### Who does what

| Task | Runs on |
|---|---|
| Draft captions | ⚡ Chrome on-device speech recognition |
| `hearTurn`: the text of each turn from its audio, Mandarin meaning | ⚡ Gemini Nano, Prompt API directly (audio input) |
| `interviewerTurn`: the interviewer's reply | ☁ Gemini in Hybrid mode; the rules in Private mode and on a cloud miss |
| Turn taking, checklist, crash facts, syntax check, guards | rules, no AI |
| English phrasing tips, hint and follow-up choice, "How do I say this?" | ⚡ Gemini Nano through Firebase AI Logic hybrid inference |
| Running your code and the hidden tests | ⚡ Pyodide in a web worker |
| Complexity and code-quality review, once all hidden tests pass | ☁ Gemini |
| Final report, after you approve the exact payload | ☁ Gemini |
| Interviewer voice | Private: the browser's own voice for every line. Hybrid and cloud mode: Gemini TTS for every line (the browser voice takes over when it is not available) |

The audio call goes to Chrome's Prompt API directly, because Firebase AI Logic's hybrid adapter
cannot carry audio to the on-device model (under `PREFER_ON_DEVICE` it would send it to the
cloud). The on-device text tasks still go through Firebase AI Logic's `InferenceMode`. On a
machine without an on-device model they fall back to cloud Gemini, only after you agree on Setup
("cloud mode"); the brain then runs in the cloud and captions come from the recogniser alone.

Every AI reply carries a ⚡ or ☁ badge taken from `response.inferenceSource`, and the Hybrid meter
counts real calls. Routing values (models, deadlines, turn timing) live in Firebase Remote Config
(`routing_policy`). Where private data may go is hard-coded and cannot be changed remotely.

## The interviewer is not a script

We studied 20 recorded interviews ([research notes](docs/interview-research.md)). Real interviewers
follow a checklist, not a sequence: candidates clarify, propose, code, test and analyse in any
order. So the interviewer keeps a seven-item checklist and a table of triggers:

- Go straight to the optimal approach and it lets you code. Nobody asks for a brute force first.
- Start with a brute force and it asks "Can you do better?", naming the wasted work.
- Say you are done and it runs hidden tests in your browser. If one crashes it names the line and
  asks a question about it. It never says "wrong".
- Anything you already covered is never asked again. Hints go up one rung at a time. It watches
  the clock.

The rules decide what must happen next; in Hybrid mode the cloud model words the reply inside
those rules.

## Privacy, in every mode

- The microphone audio never leaves the device, in any mode. Hearing and Mandarin meaning run on
  Gemini Nano.
- What you say (as text), what you type and your code reach the cloud only through:
  1. `interviewerTurn` in Hybrid mode, which you chose on Setup;
  2. `reviewCode`, after every hidden test passes;
  3. `finalReport`, after you confirm the exact payload (you can decline and get a shorter
     on-device report);
  4. cloud mode, on a machine without an on-device model, after you agree.
- The interviewer's voice: in Private mode no line goes to the cloud voice. In Hybrid and cloud
  mode the cloud voice may read every line, also a line that quotes your code or your words. Setup
  says so.
- Only where Chrome has no on-device English speech pack does Chrome's own recogniser use its
  online service. Setup says so, and the privacy log records it.
- Your code runs in your browser. Firestore stores scores and metadata only. Transcripts and code
  stay in IndexedDB on your device.

## Run it locally

Requirements: Node 20.19+, Python 3.10+ (only for the problem-bank check), and a recent desktop
Chrome (developed and tested on Chrome 158). On-device inference needs Chrome's built-in Gemini
Nano; without it the app can run in cloud mode after you agree.

```bash
npm install          # also copies the Pyodide runtime into public/pyodide
npm run dev          # http://127.0.0.1:5173
npm test             # unit tests
npm run verify:problems   # every problem: reference solution vs hidden tests
npm run build
npx vite --config vite.evals.config.ts   # evals server on port 5175, no hot reload (also: npm run dev:evals)
```

URL switches:

| Switch | What it does |
|---|---|
| `?fake=1` | Rule-only AI client, no model calls. Layer 1 is the whole interviewer. The end-to-end tests use it. |
| `?cloud=1` | Simulates a machine without an on-device model (cloud mode). |
| `?evals` | The prompt evals page: runs task cases on the real models (for example `?evals&task=interviewerTurn`). Best on the 5175 server, so edits do not reload a long run. |

The app talks to the Firebase project in `firebase-web-config.json`. To use your own project:
create a Firebase project, enable AI Logic (Gemini Developer API), App Check, Authentication
(anonymous), Firestore and Remote Config, replace the web config, register an App Check debug token
and put it in `.env.development.local` as `VITE_APPCHECK_DEBUG_TOKEN=...` (this file is gitignored).
For hosting, register a reCAPTCHA Enterprise key and set `VITE_RECAPTCHA_ENTERPRISE_KEY`.

## Docs

- [Product spec](docs/SPEC.md) (Chinese)
- [Architecture](docs/ARCHITECTURE.md): section 9 is the v0.3 conversation, section 10 the device measurements
- [Interaction walkthrough](docs/walkthrough.html): open in Chrome and step through it
- [How real coding interviews flow](docs/interview-research.md) (Chinese)

## License

[Apache-2.0](LICENSE)
