# Speakthrough

**Practice coding interviews out loud, in English, with an AI interviewer that listens, reads your code and coaches your English.**

You solve a Python problem while you think aloud. The interviewer waits until you finish a turn,
answers your questions, reads your code and your test results, stays quiet while you think, and
asks the next question a real interviewer would ask. When the wrap-up is over, it says goodbye and
ends the interview. A side panel coaches your English while you talk. At the end you get a scored
report, with English coaching for every turn: what you meant, and a more natural way to say it.

Built for the Google Firebase **#BuildHybridAI 2026** hackathon (Web / Chrome track).
Version: v0.3 (branch `feat/v0.3-conversation`).

## Why

Many people who fail coding interviews can solve the problem. They fail to explain it under
pressure. Doing that in a second language is harder. A human mock interview costs $179 to $339.
Interview tools do not teach English, and English tools do not understand code.

## How it works: the model decides, the app keeps the facts

There is one path through the app. Setup gets everything ready before the interview, every AI task
runs in exactly one place on exactly one model, and nothing switches to another engine, model or
voice when something fails. A failed call is retried once (the same call); after that the screen
says what failed.

1. **Setup.** Start stays disabled until every requirement is ready: Gemini Nano downloaded with
   its audio input, the microphone allowed, Python loaded, the connection to Gemini answering, and
   the speech engine you chose answering. You choose the engine once: **Whisper** on your own GPU
   (`tools/speech-server`, one command) or **Gemini Nano** in Chrome. A one-sentence test shows what
   it heard. A Chrome without Gemini Nano gets a red row and cannot start.
2. **Ears (on your computer).** One microphone track feeds a small voice detector. While you speak,
   the engine you chose hears the growing turn again (about every second with Whisper, every
   1.75 s with Nano) for the live caption. When
   you pause long enough, the caption that covers your last word is the turn's text. Gemini Nano
   then cleans that text with the problem's vocabulary and the names in your code ("the DPI" becomes
   "dp[i]"), in parallel with the interviewer's call.
3. **Brain (cloud, one call per turn).** One `interviewerAct` call (`gemini-3.8-flash`, thinking off)
   gets the problem notes, the facts the app computed (time left, the last run, the hidden-test
   result, hints given, follow-ups asked), your numbered code, the recent conversation and your turn.
   It returns its reply and one action: run the hidden tests, give a hint, ask a follow-up, wrap up,
   or end. The app carries out the action and, when the hidden tests finish, asks the model once more
   with the result. The app's checks on a reply are mechanical (no code, no line of the reference
   solution, at most about 45 words). When the model still gives no usable reply after its retry,
   nothing is spoken and the transcript says "The interviewer could not answer. Say it again or press
   Ask."
4. **Voice.** The browser's own speech synthesis speaks every interviewer line, sentence by sentence
   (Chrome's "Google US English" voice when the browser lists it). It needs no model and has no
   daily quota. The microphone waits while it speaks. A line it cannot speak keeps its caption with a
   short note and a Replay button.
5. **Report.** Right after the interview, cloud Gemini writes the report (`finalReport`) and the
   per-turn English coaching (`coachTurns`) in parallel. A failure shows an error with Retry, which
   sends the same request.

The app's own words are only the scripted moments that are not a reaction to you: the opening with
the problem, the time warnings, time's up, and the wrap-up question when you press End.

## Where each task runs

| Task | Runs on |
|---|---|
| `hearTurn`: live captions, each turn's text, the Chinese help hold, Setup's test | ⚡ The engine chosen in Setup: Whisper large-v3-turbo on the local speech server (`127.0.0.1:8770`), or Gemini Nano (Chrome Prompt API, audio input) |
| `refineTurn`: clean each spoken turn's text | ⚡ Gemini Nano (Firebase AI Logic, `ONLY_ON_DEVICE`), background priority |
| `polishEnglish`: the live English tip after a turn | ⚡ Gemini Nano (`ONLY_ON_DEVICE`), background priority |
| `interviewerAct`: the interviewer's reply and next action | ☁ `gemini-3.8-flash` (Firebase AI Logic, `ONLY_IN_CLOUD`) |
| `howToSay`: Chinese help | ☁ `gemini-3.8-flash` |
| `reviewCode`: complexity and quality, once every hidden test passes | ☁ `gemini-3.8-flash` |
| `finalReport` and `coachTurns`: the report | ☁ `gemini-3.8-flash` |
| `generateProblem`: a problem written for you | ☁ `gemini-3.8-flash` |
| The interviewer's voice | Chrome's speech synthesis (`window.speechSynthesis`); not an AI task, not on the meter |
| Running your code and the hidden tests | ⚡ Pyodide in a web worker |
| Turn ends, checklist, clock, crash facts, syntax check | Plain code, no AI |

Remote Config (`routing_policy`) may change the model name of a cloud task and the timings; it
never adds a second model or a second mode. What reaches the cloud is text: what you said, your
code, your test results and the text of a Chinese help request. Chrome's "Google US English" voice is
spoken by Google's speech service, so the interviewer's lines go there too. The on-device and cloud
badges and the meter show only what telemetry recorded
(`response.inferenceSource`). Firestore stores scores and metadata only; transcripts and code stay
in IndexedDB in your browser.

Why Gemini Nano does not write the replies: measured with the real prompt, it wrote about 110
characters a second, so a reply took 3.1 s on average (up to 5.1 s), and it was right in about 10 of
14 moments. It does the jobs it measured well on: hearing, cleaning each turn's text and short
English tips. Details: `docs/ARCHITECTURE.md` section 7.

## The interviewer follows a checklist, not a script

We studied 20 recorded interviews ([research notes](docs/interview-research.md), in Chinese). Real
interviewers follow a checklist, and candidates cover it in any order. The model is told:

- go straight to the best approach and you may code; it never asks you to code a brute force;
- start with a brute force and it asks whether you can do better;
- say you are done and it runs the hidden tests; if one crashes, it asks about that line instead of
  saying "wrong";
- what you already covered, so it does not ask again; hints go up one rung at a time, only when you
  ask, and the notes hold only the next rung, so the model cannot read out the solution;
- in the wrap-up it asks how you think it went and whether you have questions, then says goodbye
  and ends the interview.

## Run it locally

You need Node 20.19 or newer, Python 3.10 or newer (only for the problem-bank check) and a recent
desktop Chrome with Gemini Nano (developed on Chrome 158).

```bash
npm install               # also copies the Pyodide runtime into public/pyodide
npm run dev               # http://127.0.0.1:5173
npm run typecheck         # tsc --noEmit
npm test                  # unit tests (Vitest)
npm run e2e               # end-to-end tests (Playwright, starts its own server on port 5199)
npm run verify:problems   # every problem: reference solution against its hidden tests
npm run build             # typecheck, build, and check dist/ for the App Check debug token and the e2e hook
npm run preview           # serve the build on port 4173
```

### The Whisper engine (needs an NVIDIA GPU)

```bash
tools/speech-server/setup.sh   # the first run creates the Python environment with uv, then serves 127.0.0.1:8770
```

Then pick **Whisper** in Setup and press **Connect**. The server answers CORS for the hosted site
and the dev servers. On the hosted site Chrome asks once whether the page may connect to apps on
this computer; choose Allow. Details: [`tools/speech-server/README.md`](tools/speech-server/README.md).

### Development switches

Development builds only; a production build ignores them.

| Switch | What it does |
|---|---|
| `?debug` | The room's demo panels: hidden notes, the interviewer's checklist, hidden-test results. |
| `?demo=setup`, `?demo=room`, `?demo=report` | One screen with fixed fake data, no services. `?demo=room&scene=<id>` opens one scene. |
| `?lab=voice` | A voice lab (in Chinese, `src/lab/VoiceLab.tsx`) that compares Whisper and Gemini Nano on your own recordings. |
| `?e2e` | The Playwright hook (`e2e/app/hook.ts`): scripted models, ready probes, no Firebase. |

`window.__speakthroughTrace.entries()` lists what each model call was asked and what it answered
(`src/app/devTrace.ts`). The list stays in this browser tab.

### Your own Firebase project

The app talks to the Firebase project in `firebase-web-config.json`. To use your own: create a
Firebase project; enable AI Logic (Gemini Developer API), App Check, Authentication (anonymous and
Google), Firestore and Remote Config; replace the web config; register an App Check debug token and
put it in `.env.development.local` as `VITE_APPCHECK_DEBUG_TOKEN=...` (git ignores this file). For
hosting, create a reCAPTCHA Enterprise key (score-based, for your hosting domains), register it for
the web app under App Check, and put the site key in `.env.production` as
`VITE_RECAPTCHA_ENTERPRISE_KEY=...` (a site key is public; this repository commits its own). Publish
the database rules with `npx firebase deploy --only firestore:rules,firestore:indexes`.

## Tests

- `npm test`: about 1,950 unit tests (Vitest) with fake clocks, fake models, a fake microphone and a
  fake speech server, and no network. They include the turn path on a real spoken session's turns
  (`src/session/fixtures/evidenceCoinChange.ts`) with scripted interviewer replies.
- `npm run e2e`: a whole interview in Chrome through the real session, lead policy, Python runner
  and report, with the models scripted by the test (`e2e/model.ts`): a failed reply (one identical
  retry, then the note), clarifying questions, the approach, Run, "I think I'm done", the hidden
  tests, a follow-up, the wrap-up and the report. A second test checks that Setup never shows a
  problem's hidden notes.

## Project layout

```
src/contracts/   every cross-module type and the routing defaults (start here)
src/session/     the interview: turn assembler, live captions, the lead interviewer (lead/), voice, outbox, report
src/shared/      helpers shared by the session (cutOff.ts: the cut-off rule for turn ends)
src/ai/          model calls: Firebase AI Logic (client.ts, cloudRun.ts), the Prompt API (direct.ts,
                 directHear.ts), the speech server client (speechServer.ts), prompts in tasks/
src/speech/      microphone capture and voice detector (micInput.ts, capture/), the interviewer's
                 voice (browserVoice.ts: speechSynthesis), Setup's test (micCheck.ts)
src/runner/      Pyodide worker: Run, hidden tests, syntax check
src/ui/          Setup, interview room, report, history
src/firebase/    App Check, Remote Config, Auth, Firestore
src/content/problems/  the problem bank (JSON)
src/lab/         the development-only voice lab
tools/speech-server/  the Whisper engine (Python, faster-whisper)
e2e/             Playwright test and its hook
docs/            spec, architecture, decisions, measurements, briefs
```

## State of the project (2026-11-27, wave 13)

Wave 13 removed every second path: the rule interviewer, the old brain and its rule-era tasks,
Chrome's speech recogniser, the browser and device voices, model chains, cloud mode, the local
fixed-rule report, the report consent dialog, and the options that only chose between them
(format, strictness, voice, headphones, mute, typed answers, demo mode). The unit tests, the build
and the end-to-end test pass.

Not verified yet: a spoken session on the wave-13 build in Chrome, with each engine; the new Setup
screen by eye; the Whisper engine from the hosted site (Chrome's local-network prompt).

Open items: [`docs/iter2/backlog.md`](docs/iter2/backlog.md).

## Docs

- [Architecture](docs/ARCHITECTURE.md)
- [Decisions of iteration 2](docs/iter2/decisions.md) and [device measurements](docs/iter2/device-measurements.md)
- [Product spec](docs/SPEC.md) (in Chinese)
- [How real coding interviews flow](docs/interview-research.md) (in Chinese)

## License

[Apache-2.0](LICENSE)
