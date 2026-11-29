# Speakthrough — Architecture

> 2026-11-27, wave 13 (`docs/briefs/iter2/wave13.md`): one path. The interviewer is the model-led
> lead policy; one speech engine per interview, chosen in Setup, hears everything; the voice is
> the browser's own speech synthesis only (since 2026-11-28; it replaced Gemini TTS, whose model
> allows 100 requests a day on our tier); every AI task runs in one place on one model; no
> fallbacks and no needless options. This document describes that build. Older designs (the rule
> interviewer, the cloud "brain" with its guards, Chrome's speech recogniser, Private mode, cloud
> mode, model chains, the on-device report) are in git history and in the briefs of waves 4 to 12b.

The code wins where it and this document differ. Types live in `src/contracts/` (start there).
Agent rules and the ownership table are in the root `CLAUDE.md`. Decisions: `docs/iter2/decisions.md`;
measurements: `docs/iter2/device-measurements.md`; open items: `docs/iter2/backlog.md`.

## 1. Stack

- Vite 8 + React 19 + TypeScript (strict), a single-page app on Firebase Hosting with an SPA rewrite.
- **Firebase JS SDK `firebase@13.4.0`**: `firebase/app`, `firebase/ai`, `firebase/app-check`,
  `firebase/remote-config`, `firebase/auth`, `firebase/firestore`. Every `firebase/*` import sits in
  a thin adapter (`src/firebase/`, `src/ai/sdk.ts`) so unit tests run on Node 20 with fakes.
- Code editor: **CodeMirror 6** (`@uiw/react-codemirror`, `@codemirror/lang-python`).
- Python: **Pyodide** in a module worker, served from our own origin (`public/pyodide`, copied at
  install), preloaded in Setup. Run executes the examples and the candidate's own inputs; the hidden
  tests run silently with a per-test timeout, and the `large` test is timed against the reference
  solution in the same worker (more than 10x slower = too slow). One Python file
  (`src/runner/harness.py`) is shared by the worker and the bank check. Runaway code is stopped with
  `worker.terminate()`. No cross-origin isolation headers: they break the reCAPTCHA scripts App
  Check needs.
- Speech in: one `getUserMedia` track, an AudioWorklet ring buffer and an energy VAD
  (`src/speech/capture/`); words come only from the speech engine chosen in Setup (section 7.2).
- Speech out: the browser's speech synthesis (`window.speechSynthesis`, `src/speech/browserVoice.ts`),
  Chrome's "Google US English" voice when it is listed. No model, no quota, no download; it is not
  an AI task (section 7.5).
- Tests: Vitest (unit, node and happy-dom), Playwright (one full interview with scripted models).

### Firebase AI Logic gotchas (verified in the `@firebase/ai` source)

1. Which backend answered: read `response.inferenceSource` (`'on_device' | 'in_cloud'`). The
   on-device and cloud badges and the meter come **only** from this field.
2. When `mode` is set, top-level `model`, `systemInstruction` and `generationConfig` are ignored. Put
   cloud settings in `inCloudParams` and on-device settings in `onDeviceParams`
   (`createOptions.initialPrompts` holds the system prompt; `promptOptions.responseConstraint` the
   JSON schema).
3. Pass **text-only** `expectedInputs`/`expectedOutputs` (`[{type:'text', languages:['en']}]`) for
   the text tasks. The default also asks for image input, and Chrome then reports the model as
   unavailable.
4. While the model is `downloadable`, nothing starts the download. Setup's download button calls it
   from the click.
5. Each SDK call is a fresh Chrome session: the system prompt is processed on every call and counts
   toward the 9,216-token window. Keep device prompts short.
6. firebase-js-sdk#10635: `ONLY_ON_DEVICE` silently uses the cloud when `LanguageModel` is missing.
   The app checks `'LanguageModel' in self` itself (and Setup refuses to start without it).
7. `getAI(app, { backend: new GoogleAIBackend(), useLimitedUseAppCheckTokens: true })`. Without
   limited-use tokens protected models can return 403.
8. Probe `LanguageModel.availability()` with a timeout and map it to plain states (unsupported,
   unavailable, downloadable, downloading, available, not responding).
9. The hybrid adapter cannot carry **audio** to the device model, so Nano's `hearTurn` uses Chrome's
   Prompt API directly (`src/ai/direct.ts`, `directHear.ts`): a base session created in the Start
   click, `clone()` per call.
10. Never `promptStreaming` on the device: aborting a stream leaves the generation running and blocks
    the single on-device model (one wait of 76 s was measured). A plain `prompt()` with an
    `AbortSignal` frees it at once. Every device call has an abort deadline.

### App Check

- Hosted: **reCAPTCHA Enterprise** (score-based key, challenges off, the two hosting domains).
  `initializeAppCheck` runs before anything else.
- Local: `self.FIREBASE_APPCHECK_DEBUG_TOKEN` from the gitignored `.env.development.local`, only
  behind `import.meta.env.DEV`. `scripts/check-dist.mjs` (run by `npm run build`) fails when `dist/`
  holds the debug token or the e2e hook.
- Setup's "Connection to Gemini" row asks App Check for a token instead of calling a model, so the
  check spends no model quota.

## 2. Directory layout

```
src/contracts/   every cross-module type, the routing table and its defaults
src/app/         composition root (services.ts), settings, persistence, the dev trace
src/session/     one interview: controller.ts, core.ts, store.ts
                 turns.ts, turnText.ts, turnJoin.ts      the turn assembler and its end rule
                 liveHearing.ts, hearing.ts              live captions and hearing calls
                 turnFlow.ts, turnSettle.ts, pipeline.ts the turn pipeline and the serial queue
                 lead/                                   the interviewer: policy, actor, reply checks
                 effects*.ts, outbox*.ts, voice.ts       carrying out a decision, when a line plays
                 codeWork.ts, versions.ts, codeFacts.ts  Run, the hidden tests, facts for the model
                 zhFlow.ts, coach.ts                     Chinese help, live English tips
                 reportFlow.ts, reportBuilder.ts, coaching.ts   the report
src/shared/      cutOff.ts (the cut-off rule of the turn end), format, emitter
src/ai/          client.ts (one entry point), router.ts (fixed table), cloudRun.ts (same-model
                 retries), deviceQueue.ts, direct.ts + directHear.ts (Prompt API, hearTurn),
                 speechServer.ts (Whisper client), readiness.ts, tasks/ (prompts, schemas, parsers)
src/speech/      micInput.ts + capture/ (microphone, ring buffer, VAD), browserVoice.ts (the
                 interviewer's voice: speechSynthesis), micCheck.ts (Setup's test)
src/runner/      Pyodide worker: Run, hidden tests, syntax check
src/ui/          setup/, room/, report/, history/, components/, theme.css
src/firebase/    App Check, Remote Config (routing.ts validates it), Auth, Firestore
src/storage/     IndexedDB archive of finished sessions
src/telemetry/   meter.ts: calls by task and place, latency
src/lab/         ?lab=voice, development builds only
tools/speech-server/  the Whisper engine (Python, faster-whisper)
e2e/             Playwright test, scripted models (model.ts), the page hook (app/hook.ts)
```

## 3. Routing (`src/contracts/config.ts`)

Each task runs in exactly one place:

| Task | Mode | Model | Who calls it |
|---|---|---|---|
| `interviewerAct` | `ONLY_IN_CLOUD` | `gemini-3.8-flash`, thinking budget 0 | the lead actor, every closed turn and session moment |
| `hearTurn` | the engine chosen in Setup | Whisper server or Gemini Nano (Prompt API audio) | captions, turn text, Chinese hold, Setup's test |
| `refineTurn` | `ONLY_ON_DEVICE` | Gemini Nano | every spoken turn, background priority |
| `polishEnglish` | `ONLY_ON_DEVICE` | Gemini Nano | the live English tip after a turn, background |
| `howToSay` | `ONLY_IN_CLOUD` | `gemini-3.8-flash` | Chinese help (the input is the Chinese) |
| `coachTurns`, `finalReport` | `ONLY_IN_CLOUD` | `gemini-3.8-flash` | the report, in parallel |
| `reviewCode` | `ONLY_IN_CLOUD` | `gemini-3.8-flash` | once every hidden test passes |
| `generateProblem` | `ONLY_IN_CLOUD` | `gemini-3.8-flash` | Setup's "Generate" |

The interviewer's voice is not here: it is the browser's speech synthesis, not an AI task (7.5).

`CLOUD_TASKS` and `DEVICE_TASKS` hold the two lists; `router.ts` is a fixed table built from them.
`RoutingPolicy` holds the one model of each cloud task (`models`), the timeouts (`onDeviceTimeoutMs`
8 s, `cloudTimeoutMs` 12 s, `strongTimeoutMs` 30 s), the English coach's interval, the interviewer's
clock (`stuckAfterSec` 90, `warnAtSecLeft` [900, 600], `maxHintLevel` 5), hearing (`deadlineMs`
2.5 s, `maxClipMs` 30 s, `padMs` 300) and the floor (below, 7.3).

Remote Config parameter `routing_policy` (JSON) may set `models.<task>` to a name in
`ALLOWED_MODELS` and the timing fields within `ROUTING_LIMITS` / `ROUTING_GROUP_LIMITS`
(`src/firebase/routing.ts`). Anything else is ignored, so an old published value cannot bring back
a chain, a mode or the cloud voice (`ttsVoice`, `models.speak`). `remoteconfig.template.json` is
generated from the defaults.

Retries (`src/ai/cloudRun.ts`) only ever repeat the same request on the same model: the long tasks
(report, coaching, problem) get rounds with backoff, an interactive task one quick retry of a
"busy" answer, and a model that is out of daily quota fails at once for the rest of the page
session. Every task rejects with `AiUnavailableError` or `AiAbortedError`; nothing else is asked
instead.

On the device, `deviceQueue.ts` runs one Nano prompt at a time (two at once only slow each other):
hearing first, then captions (`speculative`), and the background tasks (`refineTurn`,
`polishEnglish`) in quiet moments; they give way to hearing and are dropped once too old to help.

## 4. Setup

`src/ui/setup/`. Four parts, and Start stays disabled until all requirements and the chosen engine
are ready (`startBlocker.ts` writes the one "Waiting for: …" line):

1. **Requirements.** Gemini Nano (download with progress, then the audio-input download through
   `Readiness.downloadOnDeviceAudio`, both from a click; a red "Speakthrough needs Chrome with Gemini
   Nano" row when the API is missing), the microphone (asked in the click), Python (Pyodide loaded),
   and the connection to Gemini (an App Check token, with Retry).
2. **Speech engine.** Whisper: the start command with Copy, and a Connect button whose click makes
   the first `GET /health`, so Chrome's local-network prompt appears there; afterwards it checks
   every 3 s while Whisper is selected, and is ready only on `device: cuda`. "Blocked by Chrome" and
   "not running" are told apart with `navigator.permissions.query({ name: 'loopback-network' })` in
   a try/catch. Nano: ready when its audio input is available. "Test: say one sentence" records up
   to 10 s on its own capture (`src/speech/micCheck.ts`) and shows "<engine> heard: …". The choice is
   saved as `Settings.speechEngine`.
3. **Pick a problem**: the bank (search, difficulty, Surprise me), Paste, Generate.
4. **Start**, with Google sign-in for history in the header.

Settings are only `{ speechEngine, lastProblemId }`; `src/app/settings.ts` drops every older key on
load. The format is fixed: one problem, 45 minutes, Run allowed (`DEFAULT_STYLE`).

## 5. Start

App's Start handler runs inside the click: `services.createSession(problem, engine)` and then
`actions.start()`, whose first statements are `voice.unlock()` (asks the browser for its voices,
which Chrome lists only once asked, so they are there for the first line) and `deps.speech.start()`
(the one `getUserMedia` of the interview). Python preload, the Nano warm-up and the hearing base
session (`ai.prepareInterview`, with the problem's `HearingNotes`) start in the same click. The
room shows once start resolves; a failed start leaves Setup with the error.

## 6. Contracts in one paragraph

`SessionView` (`src/contracts/session.ts`) is everything the room and the report render;
`SessionActions` is everything they can do (`start`, `setCode`, `run`, `done`, `ask`, `replay`,
`zhBegin`/`zhEnd`, `end`, `retryReport`, `setDebug`, `dispose`, and `say`, the typed test
API). `Policy` (`src/contracts/interview.ts`) is a deterministic `dispatch(event) → Decision`;
`AiClient.run(task, input)` (`src/contracts/ai.ts`) is the only way to call a model; `SpeechInput`
and `Speaker` (`src/contracts/speech.ts`) are the microphone and the voice.

## 7. The interview

### 7.1 Three parts

| Part | What | Where |
|---|---|---|
| Ears | the microphone, the VAD, live captions and each turn's text from the chosen engine, Nano's clean-up | `src/speech/`, `src/session/turns.ts`, `liveHearing.ts`, `hearing.ts`, `lead/actor.ts` (refineTurn) |
| Brain | one `interviewerAct` call per closed turn and per session moment: the reply and one action | `src/session/lead/`, `src/ai/tasks/interviewerAct.ts` |
| Facts | checklist, clock, hints given, follow-ups asked, hidden tests, crash facts, syntax check, code versions | `src/session/lead/policy.ts`, `codeWork.ts`, `codeFacts.ts`, `src/runner/` |

The model decides; the app executes the decision and keeps the facts. Code never reads the
candidate's words to decide what the interviewer says or does. The one rule that reads words is
*when* a turn ends (7.3).

### 7.2 Microphone and live captions

- `src/speech/micInput.ts`: states off, starting, listening, paused, denied, error (`problem` says
  why). Events `voice` (the VAD) and `state`; `lastVoiceAt()`; `clip(from, to)` cuts a 16 kHz mono
  WAV from the ring buffer (about 90 s kept, at most 30 s per clip). `pause('tts')` only gates the
  VAD; recording goes on.
- `src/session/liveHearing.ts`, the captioner: while a turn or a Chinese hold is open, it hears the
  growing audio again every 1 s (Whisper) or 1.75 s (Nano), only after new voice, with one call in
  flight. Once the open tail passes 25 s (Whisper) or 12 s (Nano) it freezes the text at a pause and
  later captions hear only what came after; it always cuts before 30 s of audio. When the voice
  ends, a caption is made at once; the caption that covers the last voiced moment is the turn's
  final text, and the close hears only a tail no caption covered.
- `src/session/hearing.ts`: captions run at speculative priority with no retry (the next caption
  is the retry); final and freeze hearings are interactive and asked once more after a failure;
  then the failure is shown. An empty transcript counts as "no words".
- `src/ai/directHear.ts` routes to exactly `input.engine`. Whisper (`src/ai/speechServer.ts`,
  `LOCAL_SPEECH_SERVER` = `http://127.0.0.1:8770`, every fetch `mode: 'cors'`,
  `targetAddressSpace: 'loopback'`) hears a turn with `lang=en` and the Chinese hold with
  `lang=auto`, with the problem title and vocabulary as its prompt. Nano gets the literal
  "Transcribe this audio word for word" prompt and a system prompt with the problem and the likely
  words, plain text, never a mention of Mandarin (that made it write English as Chinese). Mandarin
  comes back as written; its language is read from the Han characters.
- `tools/speech-server/server.py` listens on `127.0.0.1` only and puts
  `Access-Control-Allow-Origin: <exact origin>` and `Vary: Origin` on every reply for the two hosted
  origins, the dev servers and the e2e port; it answers the CORS preflight. `setup.sh` creates the
  uv environment once and starts it.

### 7.3 The turn assembler

`src/session/turns.ts`. The VAD opens a turn; its transcript line grows with each caption. It
closes after a silence that depends on how the latest caption ends (`closeAfterMs(endingOf(caption))`
in `turnText.ts`: `floor.addressedMs` 1.2 s after a question or "is that okay", `completeMs` 2.5 s
after a complete sentence, `danglingMs` 4.5 s after a cut-off ending or a filler, the cut-off rule
being `src/shared/cutOff.ts`), measured from the last voiced moment, and only once the caption
covering that moment has landed or the hearing deadline has passed. Ask (the button or Ctrl+Enter)
closes it at once; 45 s is the cap. A turn in which the engine heard no words at all (a cough, a
click) is dropped; any other turn, filler words included, goes to the model. A turn whose captions
failed closes so the error is shown.

`turnFlow.ts` then runs one turn at a time: the final text, Nano's `refineTurn` in parallel (the
line takes its words), the `interviewerAct` call, and the `'turn'` dispatch, all through one serial
queue (`pipeline.ts`) so the policy sees events in the order they happened. A newer turn that
closes while the model is asked about this one stops that call, and the two are read as one
(`turnJoin.ts`); so is a turn whose reply was dropped or talked into. A reply that has not started
playing when a new turn closes is dropped (`outbox.ts`). Whether a reply is quick or waits for real
quiet (and yields to the candidate going on) follows the model's own `addressed`.

### 7.4 The lead interviewer

- **What the model gets** (`lead/actor.ts`, `src/ai/tasks/interviewerAct.ts`): the problem notes
  (statement, examples, constraints, edge cases, the approaches by name and cost only, the
  follow-ups by id with their good answers; of the hint ladder only the next rung), facts computed
  by code (time left, the last Run, the
  hidden-test result with the crash line, hints given, follow-ups asked, the wrap-up), the numbered
  code, the last 14 transcript lines, and the turn as heard. A session moment (hidden tests
  finished, a long silence) is a call with a note instead of a turn.
- **What it returns** (`InterviewerAct`): whether it was addressed, its reply, one action
  (`none`, `run_hidden_tests`, `give_hint`, `ask_follow_up`, `wrap_up`, `end`), the hint level, the
  follow-up id, the checklist items the candidate covered, the approach and its quality, and the
  stated complexity.
- **The call**: two attempts in all, 8 s each. A failed call is sent again as the identical request;
  an unusable answer (no words where words were owed, or only code) is asked again with a note
  saying why. When it still has no usable reply,
  nothing is spoken and the transcript gets "The interviewer could not answer. Say it again or
  press Ask." (`NO_REPLY_NOTE`) where words were owed (an addressed turn, the hidden-test result);
  a failed silence check-in stays silent.
- **Execution** (`lead/policy.ts`): `run_hidden_tests` starts the judge; `give_hint` raises the hint
  level; `ask_follow_up` marks that follow-up asked; `wrap_up` starts the wrap-up only when it comes
  with words; `end` ends the interview after its goodbye. The checks on the reply are mechanical
  (`lead/reply.ts`): code and markdown removed, no line of the reference solution, at most 45 words.
- **Scripted moments**, the only words the app writes: the opening with the problem
  (`lines.ts`), the time warnings, time's up, and the wrap-up question when End is pressed.
- **I'm done** (button or the model's `run_hidden_tests`): the hidden tests run in the worker and a
  version is saved (`codeWork.ts`, `versions.ts`). The `'judged'` event asks the model once more
  with the result; when every test passes, `reviewCode` (cloud) labels the approach and the
  complexity of that version.
- **Silence**: after `stuckAfterSec` (90 s) of quiet while discussing or coding, the model is asked
  once whether to check in (it may stay silent).

### 7.5 When a line plays, and the voice

- `outbox.ts`: a line waits while a candidate turn is open or still in the pipeline; an unprompted
  line (time warnings, a check-in) needs `floor.unpromptedQuietMs` (2.5 s) of quiet and is dropped
  after `unpromptedGiveUpMs` (20 s). The opening is never dropped. Every line ends in one `'spoken'`
  event (played, interrupted or dropped).
- `effectsLines.ts`: a reply to a spoken explanation waits for 3.5 to 6.5 s of quiet, depending on
  the pauses the speaker already took, and yields if the candidate goes on.
- `voice.ts`: the microphone always pauses while a line plays (no barge-in). The speaker gets a
  spoken form of code (`spokenCode.ts`: `dp[i - 1]` → "dp of i minus 1"); the transcript keeps the
  code. A line that fails adds the note "The interviewer's voice could not play that line. Press ↻
  Replay to hear it." and the interview goes on. A line is capped at 25 s plus 120 ms a character
  (more when slower), so a voice that never ends cannot hold the queue.
- `src/speech/browserVoice.ts`: the browser's speech synthesis (`window.speechSynthesis`) only, in
  `en-US`: Chrome's "Google US English" voice when `getVoices()` lists it, else the browser's own
  en-US default. A line is cut at sentence ends and spoken one utterance per sentence (Chrome's
  network voices stop about 15 s into an utterance). A sentence that has not started 6 s after its
  turn came, a synthesis error, or a browser without speech synthesis fails the line: what is still
  queued is cancelled and the session adds the note above. An `interrupted` or `canceled` error is a
  stop, not a failure. Replay speaks a line again, "Slower" at rate 0.8. It is not an AI task: no
  row in the routing table, no meter count, no call-log row. "Google US English" is a network
  voice, so the interviewer's lines go to Google's speech service.

### 7.6 Chinese help and the English coach

- **Hold Ctrl+Shift+Space** (`zhFlow.ts`): the hold is captioned live by the same engine (purpose
  `zhHold`); at release its final text goes to `howToSay` as Chinese with up to two recent lines,
  the problem title and its vocabulary, and a how-to-say card shows the English and one or two
  alternatives. Mandarin spoken inside a turn and Chinese typed in the coach box get the same card.
  The interviewer never gets held speech.
- **Live tips** (`coach.ts`): `polishEnglish` on Nano after a turn ("You said … → Try …"), at most
  one every `english.minShowIntervalSec`, not on short or Chinese turns. It never interrupts.

### 7.7 The report

`reportFlow.ts`: when the interview ends, listening stops, the record is saved at once with no
report (closing the tab loses nothing), and `finalReport` and `coachTurns` start in parallel on the
cloud. The report waits for the coaching up to 25 s; a later answer is dropped.
`mergeCloudReport` takes the model's scores and summary as written; an answer missing a score or
the summary is an error. A failure shows the error with Retry, which sends the same request; a
retry in progress shows a plain note ("The cloud model is busy. Trying again (2 of 3)…"). The saved
record is updated when the report arrives, and a summary (scores and metadata only) goes to
Firestore when signed in.

The report shows five scores, the checklist with a one-line explanation per item, the code
versions, per-turn English coaching ("You said", "You meant", "Better", why), the Chinese help
requests, a model explanation of the solution, and the AI call counts (on device / cloud, per
task; the voice is not an AI call and is not counted).

### 7.8 What fails, and what the candidate sees

| Failure | What happens |
|---|---|
| A Setup requirement is not ready | Its row says why; Start stays disabled |
| Microphone denied or stopped mid-interview | One system line says so |
| A caption call fails | The next caption tries again |
| A turn's final hearing fails twice | A system line; the turn is dropped |
| `interviewerAct` fails twice or has no usable reply | Nothing spoken; "The interviewer could not answer. Say it again or press Ask." |
| The voice cannot play a line (no speech synthesis, an error, a sentence not started in 6 s) | The caption stands with a note; Replay tries again |
| `refineTurn` / `polishEnglish` fail or are too late | The line keeps the heard text / no tip |
| `reviewCode` does not answer | The version keeps the model's approach label; the report says the check may not have arrived |
| The report fails | An error with Retry (the same request) |

## 8. Measured

Chrome 158 on the owner's Linux laptop, Gemini Nano on the GPU, unless a line says otherwise.
Details in `docs/iter2/device-measurements.md`.

- **Hearing on real accented speech**: 130 utterances from the Edinburgh International Accents of
  English Corpus (70 from speakers whose first language is Mandarin). Word error rate ignoring
  stutters and fillers: Whisper large-v3-turbo on an RTX 3060 Ti 14 % (median 0.25 s an utterance,
  2 of 130 sentences invented or lost); Gemini Nano 19 % (0.74 s, 7 of 130). On clean synthetic
  clips Nano had 0 to 4 % of words wrong in about 1 s; Chrome's on-device recogniser 35 to 97 %,
  which is why it was removed.
- **Nano audio input**: whole 19 to 30 s clips in 0.84 to 1.50 s; 4 to 8 s clips in 350 to 660 ms;
  the first call after create 2.4 s. A clip plus the prompt costs about 230 to 300 tokens of the
  9,216 window. The literal prompt never invented in 8 clips; a prompt that told it to expect an
  accent made it invent a monologue. Giving it another recogniser's text made it copy that text's
  mistakes.
- **Nano as the interviewer**: about 110 characters a second after a 0.25 to 0.45 s first token; a
  full verdict took 3.1 s on average and up to 5.1 s and was right in about 10 of 14 moments. So Nano
  hears, cleans each turn and gives short tips; it does not write replies.
- **The cloud interviewer** (paid tier, 2026-11-26, replays of the owner's spoken interviews):
  `gemini-3.5-flash-lite` answered in about 1.1 s but sometimes called wrong follow-up code correct
  and gave the solution away; `gemini-3.8-flash` with no thinking budget answered in about 2.5 to 3 s
  and judged correctly. Correctness won.
- **`howToSay`** with sound-alike Chinese: 10 of 10 cases, 0.97 s on average.
- **`coachTurns`** on the text of a real 23-minute session: 24 of 37 turns coached in 3.6 s.
- **Pages get no WebGPU adapter** on this Linux machine: speech models run in the page fall back to
  the CPU (Whisper base 3 s for a 9 s clip), so the GPU engine is a local server.
- **Chrome 158 API names**: `session.contextUsage`, `session.contextWindow` (9,216) and
  `measureContextUsage()` exist; `inputUsage`, `inputQuota` and `measureInputUsage()` do not.
- Without `additionalProperties: false` Nano adds keys to JSON and doubles its latency; the cloud's
  `responseSchema` rejects that key, so the app strips it for the cloud.

Not measured yet: a spoken session on the wave-13 build with each engine; the Whisper engine from
the hosted site through Chrome's local-network prompt; cloud reliability over a whole day.

## 9. Storage

- **IndexedDB** (`src/storage/`): every finished session (`SessionRecord`: transcript, coaching
  tips, code versions, checklist, moves, the report input and the report). Records saved by older
  builds are upgraded on the way out (`upgrade.ts`) and render without the fields they lack.
- **Firestore** (`firestore.rules`): `users/{uid}/sessions/{id}` holds a `SessionSummary` only
  (problem id and title, start, duration, the five scores, hints used, call counts, report source).
  A pasted or generated problem syncs as "Your own problem". The rules close the key lists, so a
  transcript or code cannot be stored; a user reads and writes only their own documents.

## 10. Development tools

- `?debug` (dev only): the room's demo panels (hidden notes, checklist, hidden-test results).
- `?demo=setup|room|report` (dev only): one screen on fixtures.
- `?lab=voice` (dev only): the voice lab compares Whisper and Nano on the owner's recordings.
- `?e2e` (dev only): the Playwright hook (`e2e/app/hook.ts`) replaces the AI client with the test's
  scripted models (`window.__e2eModel`), makes every readiness probe ready, gives Setup's test a fixed
  sentence, swaps the speaker for a timed one (Playwright's Chromium has no speech voices, so each
  line "speaks" 40 ms a word and ends) and keeps Firebase off. The session, the lead policy, the
  runner, the microphone (Chrome's fake device, fed silence) and the report are the real ones.
- **Dev trace** (`src/app/devTrace.ts`): in a dev build every model call leaves a short record
  (task, engine, model, what went in and came out, or the error), the last 400, in this tab's
  `sessionStorage`; read it with `window.__speakthroughTrace.entries()`.
- **Device tests** run from a git worktree of a fixed commit (detached HEAD, `node_modules` linked),
  served on `127.0.0.1:5173` with hot reload off, so agents editing the main tree cannot restart a
  running interview.
