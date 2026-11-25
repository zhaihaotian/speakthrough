# Speakthrough

**Practice coding interviews out loud, in English, with an AI interviewer. The app never sends your microphone audio anywhere.**

You solve a Python problem while you think aloud. The interviewer waits until you finish a turn,
answers your questions, reads your code and your test results, stays quiet while you think, and
asks the next question a real interviewer would ask. A side panel coaches your English. At the end
you get a scored report.

Built for the Google Firebase **#BuildHybridAI 2026** hackathon (Web / Chrome track).
Version: v0.3 (branch `feat/v0.3-conversation`).

## Why

Many people who fail coding interviews can solve the problem. They fail to explain it under
pressure. Doing that in a second language is harder. A human mock interview costs $179 to $339.
Interview tools do not teach English, and English tools do not understand code.

Speakthrough is free and open source. The app never sends your microphone audio anywhere. A cloud
model writes the interviewer's replies from the text of what you said, your code and your test
results. The Setup screen says so before you start.

## How it works: three layers

The rules steer, the ears hear, and the model speaks.

| Layer | What it does | Where it runs |
|---|---|---|
| 1. Rules | Decides when your turn has ended. Keeps the interview checklist. Reads facts from the hidden tests (for example the exact line that crashed). Checks the Python syntax. On every turn it decides where the interview goes (is a reply owed, what the next line should achieve, which hint is allowed) and gives that to the brain as a brief. It says only the lines that are not a reaction to your words: the opening, the clock, a check-in after a long silence, the test results, the wrap-up. | Plain code in the browser |
| 2. Ears | The app opens the microphone once. Chrome's on-device recogniser writes draft captions. A small voice detector says when you are quiet. When a turn ends, Gemini Nano hears that turn's audio and writes the text the interviewer reads. It also gives the English meaning of Mandarin speech. | On the device only |
| 3. Brain | One `interviewerTurn` call per finished turn. It gets the problem notes, a brief from the rules, your code with line numbers, the test facts and the recent conversation. It writes every reply to something you said, and the rules check that reply before it is said. | Cloud Gemini (`gemini-3.5-flash-lite`) through Firebase AI Logic |

One rule joins layer 1 and layer 3. The model writes every reply to something you said, and the
rules check its words before they are said: no code, no solution, no hint that is not allowed yet,
no claim about the clock. A prewritten rule line is never used as a reaction to your words.

When the cloud gives no usable words (no answer in 2.8 s, or words a guard refuses), nothing is
said. The app asks again once and tells the model why the first answer was not used. If that
fails too, the interviewer stays quiet, one line on the screen says so, and what you said is read
together with your next turn. The rules word a reply themselves only where no model can be asked
at all (the offline demo, `?fake=1`).

## What leaves the device

There is one way to run an interview, and Setup says what it sends. An on-device-only "Private
mode" existed until 2026-11-25. Its replies were prewritten rule lines. The owner's spoken test
showed that a rule cannot word a good reaction, so the mode was removed.

**The interviewer's replies**
- Cloud Gemini writes each reply. For each turn the app sends the text of what you said, your code
  and your test results. It never sends audio.
- After 2 misses in a row, a 429 (quota) or no network, the room shows a banner. A turn that is
  owed a reply still tries the cloud. The other turns wait until the cloud is tried again after
  60 s.
- On a laptop where Gemini Nano is not ready (missing, not downloaded yet, or not answering),
  Setup asks you to agree to "cloud mode" before Start: the English tips and the hint and
  follow-up choice also run in the cloud, and the captions come from Chrome's recogniser alone.
  "How do I say this?" never goes to the cloud.

**Always** (CLAUDE.md rule 8, hard-coded, Remote Config cannot change it)
- The app never sends your microphone audio. Where Gemini Nano can hear audio, hearing and the
  Mandarin meaning run on it, on this laptop. Without it there is no hearing step, and Chrome's
  on-device Translator gives the meaning of Chinese.
- Your words (as text), your typing and your code reach the cloud only through: (a) `interviewerTurn`,
  the interviewer's reply; (b) `reviewCode` after every hidden test passes; (c) `finalReport` after you
  confirm the payload; (d) cloud mode on a laptop without an on-device model, after you agree.
- One exception for speech: when Chrome's on-device English speech pack is not ready (not
  installed yet, still installing, failed to install, or its state is unknown), Chrome's own
  recogniser uses its online service. Setup says so, and the privacy log records it.
- The interviewer's voice: the cloud voice (Gemini TTS) may read every line, also a line that
  quotes your code or your words. The "instant browser voice" choice may be an online voice; Setup
  says when.
- The ⚡ and ☁ badges and the Hybrid meter show only what telemetry recorded
  (`response.inferenceSource`). A reply that no model wrote carries a plain "bank" badge (a
  prewritten line), and the meter counts rule-only steps as "by fixed rules, no model".
- Your code runs in your browser (Pyodide). Firestore stores scores and metadata only. Transcripts
  and code stay in IndexedDB on your device.

## Who does what

| Task | Runs on |
|---|---|
| Draft captions | ⚡ Chrome on-device speech recognition |
| `hearTurn`: the text of each turn from its audio; Mandarin meaning | ⚡ Gemini Nano, Chrome Prompt API directly (audio input) |
| `interviewerTurn`: the interviewer's reply | ☁ Gemini. The rules only where no model can be asked at all (the offline demo) |
| Turn ends, checklist, crash facts, syntax check, guards | Rules, no AI |
| English tips, hint and follow-up choice | ⚡ Gemini Nano through Firebase AI Logic hybrid inference (☁ only in cloud mode) |
| "How do I say this?" | ⚡ Gemini Nano only, also in cloud mode |
| Running your code and the hidden tests | ⚡ Pyodide in a web worker |
| Complexity and code-quality review, once all hidden tests pass | ☁ Gemini |
| Final report, after you approve the payload | ☁ Gemini |

Why Gemini Nano does not write the replies: we measured it with the real prompt. As the brain it
took 3.1 s on average (up to 5.1 s) and was right in about 10 of 14 moments. As a rewording step it
took 1.3 s and copied the prepared line word for word. The rules' own line costs 0 ms and says the
same. So Nano does the jobs it measured well on: hearing each turn (a 20 to 30 s clip of clean
synthetic speech in about 1 s), the meaning of Mandarin speech, and English coaching. Details: `docs/ARCHITECTURE.md`
section 10.

## The interviewer follows a checklist, not a script

We studied 20 recorded interviews ([research notes](docs/interview-research.md), in Chinese). Real
interviewers follow a checklist, and candidates cover it in any order. So the interviewer keeps a
seven-item checklist and a table of triggers:

- Go straight to the best approach and it lets you code. It never asks you to code a brute force.
- Start with a brute force and it asks whether you can do better.
- Say you are done and it runs the hidden tests in your browser. If one crashes, it names the line
  and asks a question about it. It never says "wrong".
- It does not ask again about something you already covered. Hints go up one step at a time. It
  watches the clock.

## Run it locally

You need Node 20.19 or newer, Python 3.10 or newer (only for the problem-bank check) and a recent
desktop Chrome (developed on Chrome 158). On-device inference needs Chrome's built-in Gemini Nano.
Without it, the app runs in cloud mode after you agree.

```bash
npm install               # also copies the Pyodide runtime into public/pyodide
npm run dev               # http://127.0.0.1:5173
npm run dev:evals         # a second dev server on port 5175, no hot reload (for long evals runs)
npm run typecheck         # tsc --noEmit
npm test                  # unit tests (Vitest)
npm run e2e               # end-to-end tests (Playwright, system Chrome, starts its own server on port 5199)
npm run verify:problems   # every problem: reference solution against its hidden tests
npm run build             # typecheck, build, and check that dist/ has no App Check debug token
npm run preview           # serve the build on port 4173
```

URL switches:

| Switch | What it does |
|---|---|
| `?fake=1` | A rule-only AI client. No model is called. Layer 1 is the whole interviewer. The end-to-end tests use it. |
| `?cloud=1` | Acts as if this laptop had no on-device model (cloud mode). |
| `?evals` | Development builds only. The prompt evals page. It runs labelled cases on the real models. Options: `&task=interviewerTurn` (or another task, comma-separated), `&set=tuning` or `&set=heldout`, `&engine=cloud` or `&engine=device`. Best on the port-5175 server, so edits do not reload a long run. |
| `?demo=setup`, `?demo=room`, `?demo=report` | One screen with fixed fake data, no services. `?demo=room&scene=<id>` opens one scene. `?demo=setup` reads more switches from the URL (`model`, `speech`, `mode`, `audio`, `offline`, …; see `src/ui/setup/SetupDemo.tsx`). |

In a dev build, `window.__speakthroughTrace.entries()` lists what each model call was asked and
what it answered (`src/app/devTrace.ts`). The list stays in this browser tab.

The app talks to the Firebase project in `firebase-web-config.json`. To use your own project:
create a Firebase project; enable AI Logic (Gemini Developer API), App Check, Authentication
(anonymous), Firestore and Remote Config; replace the web config; register an App Check debug
token and put it in `.env.development.local` as `VITE_APPCHECK_DEBUG_TOKEN=...` (git ignores this
file). For hosting, create a reCAPTCHA Enterprise key (score-based, for your hosting domains),
register it for the web app under App Check, and put the site key in `.env.production` as
`VITE_RECAPTCHA_ENTERPRISE_KEY=...` (a site key is public; this repository commits its own).
Publish the database rules with `npx firebase deploy --only firestore:rules,firestore:indexes`.

## Tests

- `npm test` runs 4,755 unit tests (Vitest, after wave 11). They use fake clocks and fake
  models, and no network. They include replays of a real spoken session (`src/app/evidenceReplay*.test.ts`,
  fixture in `src/session/fixtures/`): one checks that with a silent or refused cloud reply on
  every turn no prewritten line is said as a reaction.
- `npm run e2e` runs 3 end-to-end tests in Chrome with `?fake=1`: a full typed interview (a bug is
  caught by the hidden tests, fixed, followed up, and reported), Setup never shows hidden notes,
  and Start works when the microphone question is never answered.
- `?evals` measures the prompts on the real models. It needs Chrome with Gemini Nano and a network.

## Project layout

```
src/contracts/   every cross-module type and the routing defaults (start here)
src/session/     the interview: turn assembler, hearing, brain engine, voice, outbox
src/session/policy/  layer 1: checklist, triggers, brief, guards (pure, no timers)
src/shared/      helpers shared by session and policy (cutOff.ts: the one cut-off rule)
src/ai/          model calls: Firebase AI Logic, the Prompt API (direct.ts), prompts and guards in tasks/
src/speech/      microphone capture, voice detector, recogniser, voices, Chinese help
src/runner/      Pyodide worker: Run, hidden tests, syntax check
src/ui/          Setup, interview room, report, history
src/firebase/    App Check, Remote Config, Auth, Firestore
src/content/problems/  the problem bank (JSON)
e2e/             Playwright tests
docs/            spec, architecture, decisions, measurements, briefs
```

## State of the project (2026-11-25, after wave 11)

What works, checked on the owner's laptop (Chrome 158, Linux):
- A full typed interview: 12 cloud replies of 12, each in 1.0 to 1.35 s
  (`gemini-3.5-flash-lite`, paid tier). No prewritten line was used as a reaction.
- The brain evals on the cloud: 21 to 22 of 23 moments (three runs, paid tier, 1.13 s on average).
- 4,755 unit tests and 3 end-to-end tests pass.

What is not verified yet:
- The owner's real voice and accent on this build. The first spoken retest of v0.3 (2026-11-25)
  found replies that did not fit what was said. They were prewritten rule lines; those no longer
  answer, and Private mode, which used only them, is removed. The spoken retest of the new build
  has not happened yet. The hearing numbers come from clean synthetic speech.
- Echo and barge-in with real audio (with and without headphones).
- By ear, that nothing is said before an interviewer line any more. The cloud voice used to read
  its own direction ("Say calmly:") aloud; the request is now the line alone.
- Cloud reliability over a whole day. On the free tier calls came in good and bad minutes; the
  paid tier has been measured for minutes, not for a day.

Open items: [`docs/iter2/backlog.md`](docs/iter2/backlog.md).

## Docs

- [Architecture](docs/ARCHITECTURE.md): sections 9 and 10 describe v0.3 and its measurements
- [Decisions of iteration 2](docs/iter2/decisions.md) and [device measurements](docs/iter2/device-measurements.md)
- [Product spec](docs/SPEC.md) (in Chinese)
- [Interaction walkthrough](docs/walkthrough.html): open it in Chrome and step through it
- [How real coding interviews flow](docs/interview-research.md) (in Chinese)

## License

[Apache-2.0](LICENSE)
