# Speakthrough

**Practice coding interviews out loud, in English, with an AI interviewer. The app never sends your microphone audio off your computer.**

You solve a Python problem while you think aloud. The interviewer waits until you finish a turn,
answers your questions, reads your code and your test results, stays quiet while you think, and
asks the next question a real interviewer would ask. When the wrap-up is over, it says goodbye and
ends the interview. A side panel coaches your English while you talk. At the end you get a scored
report, with English coaching for the things you said: what you meant, and a more natural way to
say it.

Built for the Google Firebase **#BuildHybridAI 2026** hackathon (Web / Chrome track).
Version: v0.3 (branch `feat/v0.3-conversation`).

## Why

Many people who fail coding interviews can solve the problem. They fail to explain it under
pressure. Doing that in a second language is harder. A human mock interview costs $179 to $339.
Interview tools do not teach English, and English tools do not understand code.

Speakthrough is free and open source. The app never sends your microphone audio off your computer.
A cloud model writes the interviewer's replies from the text of what you said, your code and your
test results. The text of a Chinese help request goes to the cloud too. The Setup screen says so
before you start.

## How it works: three layers

The rules keep the facts, the ears hear, and the model speaks.

| Layer | What it does | Where it runs |
|---|---|---|
| 1. Rules | Decides when your turn has ended. Keeps the interview checklist and the clock. Reads facts from the hidden tests (for example the exact line that crashed). Checks the Python syntax. Keeps the hint ladder. On every turn it writes notes for the brain (a brief): whether a reply looks owed, where the interview could go next, which hint is allowed, and the facts. It says only the lines that are not a reaction to your words: the opening, the clock, a check-in after a long silence, the test results, the wrap-up. | Plain code in the browser |
| 2. Ears | The app opens the microphone once. Chrome's on-device recogniser writes draft captions. A small voice detector says when you are quiet. When a turn ends, an on-device engine hears that turn's audio again: Gemini Nano in Chrome, or, when you run the app on your own computer and start the local speech server, Whisper on your GPU. Mandarin speech gets its English meaning. | On your computer only |
| 3. Brain | One `interviewerTurn` call per finished turn. It gets the problem notes, the brief, your code with line numbers, the test facts, the recent conversation and what both recognisers heard. It decides whether you spoke to it, writes the reply, and labels the turn (for example "they say they are done"). Its reading of what you said, when it is plausible, becomes the line in the transcript. | Cloud Gemini (`gemini-3.5-flash-lite`) through Firebase AI Logic |

One rule joins layer 1 and layer 3 (since wave 12, 2026-11-26). **The model's reply is spoken
unless a hard rule refuses it, and the model's reading of the turn moves the interview.** The hard
rules: no code and no fix, no hidden notes read out, no technique you have not named, never
speaking as you, never agreeing with a value the tests contradict, and the facts of a required
line (a failing input, the time left) kept. Softer rules (a reply that is too long, repeats a
recent line, asks about something you already covered, or says "wrong") refuse the words once
and tell the model why; on the last attempt its words are used, unless they are the very line the
interviewer said just before. When the model reads that you are done, the hidden tests run. When
it wants to give a hint the rules had not allowed yet, the rules allow the next step of the hint
ladder. In the wrap-up its goodbye ends the interview. A prewritten rule line is never used as a
reaction to your words.

When the cloud gives no usable words (no answer in 2.8 s, a silent answer to a turn that is owed
a reply, or words a rule refuses), nothing is said. The app asks again once and tells the model
why the first answer was not used. If the second attempt has no usable words either, the
interviewer stays quiet, one line on the screen says so, and what you said is read together with
your next turn. The rules word a reply themselves only where no model can be asked at all (the
offline demo, `?fake=1`).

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
  follow-up choice also run in the cloud, and no Gemini Nano hears your turns (the local speech
  server still does, where it runs).

**Help with English and Chinese** (since wave 12)
- The Chinese help (hold the key and speak Chinese, Mandarin inside a turn, or Chinese typed into
  the coach box) and "how do I say …" requests go to cloud Gemini first; Gemini Nano on this
  laptop answers when the cloud does not, and offline only Nano is asked. The request holds the
  text you asked about (for Chinese: the Chinese and its English), up to two recent lines of the
  conversation, the problem title and its vocabulary. The cloud model uses the problem
  to guess the technical word you meant when the recogniser wrote a sound-alike. Never audio.
  Setup says that the text of a Chinese help request goes to the cloud.

**The report**
- The final report goes to the cloud only after you approve the payload. With that approval, the
  same text of your turns also goes in one `coachTurns` call that writes the per-turn English
  coaching. If you keep the report on this device, or you are offline, Gemini Nano writes the
  coaching on the laptop, a few turns per call, where it can.

**Always** (CLAUDE.md rule 8, hard-coded, Remote Config cannot change it)
- The app never sends your microphone audio off your computer. Each turn's audio is heard on it:
  by the local speech server (Whisper on your GPU, reached at `127.0.0.1`, only when you run the
  app on your own computer and started the server), else by Gemini Nano in Chrome. Without either
  there is no hearing step, and Chrome's on-device Translator gives the meaning of Chinese.
- Your words (as text), your typing and your code reach the cloud only through: (a) `interviewerTurn`,
  the interviewer's reply; (b) `reviewCode` after every hidden test passes; (c) `finalReport`, and
  with the same approval `coachTurns`, after you confirm the payload; (d) cloud mode on a laptop
  without an on-device model, after you agree; (e) `howToSay`, the text of a help request (above).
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
| `hearTurn`: the text of each turn from its audio | ⚡ The local speech server (Whisper large-v3-turbo on your GPU) when it runs and the page is served from your computer; else Gemini Nano, Chrome Prompt API directly (audio input) |
| Mandarin meaning | ⚡ Gemini Nano (audio input), else Chrome's on-device Translator |
| `interviewerTurn`: the interviewer's reply | ☁ Gemini. The rules only where no model can be asked at all (the offline demo) |
| Turn ends, checklist, clock, crash facts, syntax check, guards | Rules, no AI |
| Live English tips, hint and follow-up choice | ⚡ Gemini Nano through Firebase AI Logic hybrid inference (☁ only in cloud mode) |
| `howToSay`: Chinese help and "how do I say …" | ☁ Gemini first, ⚡ Gemini Nano when the cloud does not answer (Firebase AI Logic, `PREFER_IN_CLOUD`) |
| `coachTurns`: the report's per-turn English coaching | ☁ Gemini when you approve the report upload; else ⚡ Gemini Nano |
| Running your code and the hidden tests | ⚡ Pyodide in a web worker |
| Complexity and code-quality review, once all hidden tests pass | ☁ Gemini |
| Final report, after you approve the payload | ☁ Gemini |

Why Gemini Nano does not write the replies: we measured it with the real prompt. As the brain it
took 3.1 s on average (up to 5.1 s) and was right in about 10 of 14 moments. As a rewording step it
took 1.3 s and copied the prepared line word for word. So Nano does the jobs it measured well on:
hearing each turn (a 20 to 30 s clip of synthetic speech in about 1 s), the meaning of Mandarin
speech, the live English tips, and the report's coaching when the report stays on the laptop.
Details: `docs/ARCHITECTURE.md` section 10.

## The interviewer follows a checklist, not a script

We studied 20 recorded interviews ([research notes](docs/interview-research.md), in Chinese). Real
interviewers follow a checklist, and candidates cover it in any order. So the interviewer keeps a
seven-item checklist and a table of triggers:

- Go straight to the best approach and it lets you code. It never asks you to code a brute force.
- Start with a brute force and it asks whether you can do better.
- Say you are done and it runs the hidden tests in your browser. If one crashes, it names the line
  and asks a question about it. The rules' own lines never say "wrong", and the model is told to
  ask a question instead.
- The model is told what you already covered and not to ask about it again. Hints go up one step
  at a time. It watches the clock.
- The model judges a follow-up answer against the follow-up's key points, which it sees and is
  told never to read out.
- In the wrap-up it asks how you think it went and whether you have questions, then says goodbye
  and ends the interview. A wrap-up with nothing pending and no word from you for 60 s ends too.

The report's checklist explains each item in one line (for example "Edge cases named": you named
unusual inputs that could break the code, such as an empty list or a single item).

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

### Optional: hear your turns with Whisper on your own GPU

For people who run the app on their own computer. `tools/speech-server/` is a small Python server
(faster-whisper, Whisper large-v3-turbo, float16 on an NVIDIA GPU) that listens on `127.0.0.1:8770`
only and never writes the audio to disk. The one-time setup (a Python 3.11 virtual environment with
faster-whisper and the CUDA libraries, made with `uv`) is in the header of
`tools/speech-server/run.sh`. Then:

```bash
tools/speech-server/run.sh   # loads the model, warms it up, then serves http://127.0.0.1:8770
npm run dev                  # in another terminal; open the app after the server says "ready"
```

The app contacts the server only from a page served from `127.0.0.1` or `localhost`, and the
server's CORS list allows only the two dev servers' origins (ports 5173 and 5175). The page checks
`GET /health` when it loads, so start the server first. Each finished turn's audio then goes to it
first (`lang=en` for a turn, `lang=zh` for the Chinese hold), with the problem title and its
vocabulary as a prompt. When it fails or does not answer within its share of the 2.5 s hearing
deadline, Gemini Nano hears the turn as before. Setup's "Speech recognition" row says which engine
hears your turns, and the hover text of a transcript line names the engine that heard it. Elsewhere,
the hosted page included, Gemini Nano is the hearing engine. The live captions still come from
Chrome's recogniser.

URL switches:

| Switch | What it does |
|---|---|
| `?fake=1` | A rule-only AI client. No model is called. Layer 1 is the whole interviewer. The end-to-end tests use it. |
| `?cloud=1` | Acts as if this laptop had no on-device model (cloud mode). |
| `?evals` | Development builds only. The prompt evals page. It runs labelled cases on the real models. Options: `&task=interviewerTurn` (or another task, comma-separated), `&set=tuning` or `&set=heldout`, `&engine=cloud` or `&engine=device`. Best on the port-5175 server, so edits do not reload a long run. |
| `?demo=setup`, `?demo=room`, `?demo=report` | One screen with fixed fake data, no services. `?demo=room&scene=<id>` opens one scene. `?demo=setup` reads more switches from the URL (`model`, `speech`, `mode`, `audio`, `offline`, …; see `src/ui/setup/SetupDemo.tsx`). |
| `?lab=voice` | Development builds only. A voice lab (in Chinese, `src/lab/VoiceLab.tsx`) that compares speech recognisers on your own recordings: Chrome's on-device recogniser, Gemini Nano, the local speech server, and open models run in the page. Chrome's online recogniser and cloud Gemini get the recordings only after you tick a box on the page. |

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

- `npm test` runs [count] unit tests (Vitest, after waves 12 and 12b). They use fake clocks, fake
  models and a fake speech server, and no network. They include replays of a real spoken session
  (`src/app/evidenceReplay*.test.ts`, fixture in `src/session/fixtures/`): one checks that with a
  silent or refused cloud reply on every turn no prewritten line is said as a reaction. The turns of
  the owner's second spoken retest that ended in silence are tests in generic words
  (`src/session/policy/wave12.test.ts`): each must now end with words or the hidden tests.
- `npm run e2e` runs [count] end-to-end tests in Chrome with `?fake=1`: a full typed interview (a bug is
  caught by the hidden tests, fixed, followed up, and reported), Setup never shows hidden notes,
  and Start works when the microphone question is never answered.
- `?evals` measures the prompts on the real models. It needs Chrome with Gemini Nano and a network.

## Project layout

```
src/contracts/   every cross-module type and the routing defaults (start here)
src/session/     the interview: turn assembler, hearing, brain engine, voice, outbox, report coaching
src/session/policy/  layer 1: checklist, triggers, brief, guards (pure, no timers)
src/shared/      helpers shared by session and policy (cutOff.ts: the one cut-off rule)
src/ai/          model calls: Firebase AI Logic, the Prompt API (direct.ts, directHear.ts), the local
                 speech server client (speechServer.ts), prompts and guards in tasks/
src/speech/      microphone capture, voice detector, recogniser, voices, Chinese help
src/runner/      Pyodide worker: Run, hidden tests, syntax check
src/ui/          Setup, interview room, report, history
src/firebase/    App Check, Remote Config, Auth, Firestore
src/content/problems/  the problem bank (JSON)
src/lab/         development-only labs (?lab=voice opens only in a dev build)
tools/speech-server/  the optional local speech server (Python, faster-whisper)
e2e/             Playwright tests
docs/            spec, architecture, decisions, measurements, briefs
```

## State of the project (2026-11-26, after waves 12 and 12b)

The owner's second spoken retest (23 minutes, on the wave-11 build) is why waves 12 and 12b
happened. Several turns ended in silence although the cloud model had written a fitting reply:
the rules refused it for style or order, or read the turn differently (for example a demand for an
answer read as thinking aloud). The interview did not end by itself; the owner pressed End. The
report had only a few English tips for the whole session. Some short turns were misheard, one
English turn was taken for Chinese, and the Chinese help heard one technical word as different
sound-alikes. Now the model's reply is spoken unless a hard rule refuses it, the interviewer ends
the interview, the report coaches each turn, the Chinese help reads the problem's vocabulary, and
an optional local speech server hears turns on your own GPU.

What works, measured by the lead on the owner's Linux computer:
- The brain evals on the cloud after the wave-12 prompt: 13 of 15 tuning moments and 15 of 15
  held-out moments, 1.06 to 1.07 s on average, at most 1.36 s (`gemini-3.5-flash-lite`, paid tier).
- Chinese help with sound-alike words (`howToSay` evals): 10 of 10, 0.97 s on average.
- Per-turn coaching (`coachTurns`): 3 of 3 evals, about 1.06 s. On the text of the owner's
  23-minute retest it coached 24 of 37 turns in 3.6 s, all 7 long explanations among them.
- The local speech server on the owner's RTX 3060 Ti: 20 s of speech from the accented synthetic
  test clips in 0.28 to 0.33 s with every word right (Gemini Nano: 0 to 4 % of words wrong in about
  1 s; Chrome's on-device recogniser: 35 to 97 % wrong), and a Mandarin sentence word for word in
  0.4 s.
- [count] unit tests and [count] end-to-end tests pass.

What is not verified yet:
- A spoken session on the wave-12 build, and the owner's own voice through the local speech
  server. Its numbers come from synthetic speech with an accent.
- Live captions from the local speech server: not built. The live captions come from Chrome's
  recogniser; the server hears each turn once it ends.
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
