# Iteration 2, wave 4 (2026-11-24): what the device runs changed, and what the re-check left open

Read first: `docs/iter2/decisions.md` (last section, "Addendum, 2026-11-24 afternoon"),
`docs/iter2/device-measurements.md` ("Addendum (13:30)" and "Addendum (14:00)"), then
`docs/briefs/iter2/fixwave.md` (the decisions of wave 3 still hold).

Reports of the wave-3 re-check (outside the repository, `<scratch>` is in your prompt):
- `<scratch>/iter2/wave3/verify-turn-taking-privacy.md` (new findings N-M1, N-m1 … N-m6; partly fixed TT-M3, TT-M6, TT-m6)
- `<scratch>/iter2/wave3/verify-acceptance-replay.md` (new findings N1 … N12; partly fixed ACC-M1, ACC-m1, ACC-m2, ACC-m5)
- `<scratch>/iter2/wave3/turns-review.md` (minors m1 … m5), `<scratch>/iter2/wave3/integrate.md` ("Still open")

## What the lead already changed (do not redo, do not revert)
- `src/contracts/config.ts`: `RoutingPolicy.deviceBrain: boolean`, default `false`;
  `brain.cloudDeadlineMs` 3500 → 2800. `src/firebase/routing.ts` and `remoteconfig.template.json`
  carry the field.
- `src/contracts/factories.ts`: `AiDeps.deviceBrainAllowed?: () => boolean` (true on `?evals`,
  wired in `src/app/services.ts`).
- `src/contracts/speech.ts`: `SpeakOpts.deviceOnly`, `Speaker.deviceVoice()`. Placeholders so the
  tree compiles: `src/speech/tts.ts` (marked `WAVE4-STUB(speech)`), the session testkit's
  `FakeSpeaker.hasDeviceVoice`, two UI fakes.
- `src/ai/tasks/brainPrompt.ts`, `brainFewShot.ts`, `interviewerTurn.ts`: the tuned cloud prompt
  ("safety-net line", three cases), the lean device leg (`DEVICE_KEYS`, `DEVICE_SYSTEM`,
  `deviceSchema`, `deviceTurnPrompt`, eight practice turns), `parseBrain` reading the lean output.
  `src/ai/direct.ts`: the device leg uses `deviceSystem` / `deviceSchemaFor`. `src/ai/evals.ts`:
  `&engine=device|cloud`. These were tuned by hand on the device: four `src/ai` tests fail on them.

## Decisions by the lead
1. **Gemini Nano does not word replies** (`routing.deviceBrain` false). Private mode: no brain
   call at all; layer 1's line at once. Hybrid: a cloud miss → layer 1 for that turn; two misses in
   a row, a 429 or no network → engine `'rules'` with the "built-in replies" banner; the cloud is
   tried again after 60 s. With `deviceBrain` true the wave-3 behaviour stays (device as second
   engine).
2. **Private mode and the voice.** Measured on the owner's Linux Chrome: the only English voices are
   Chrome's online voices (`localService` false), which send the text to a speech service. So in
   private mode every line is spoken with `deviceOnly: true`: a voice that runs on the device, or
   no voice. When the browser has none, the interviewer is **text only** in private mode, and
   Setup and the room say so. No opt-in for the online voice in private mode: a user who wants
   the voice picks Hybrid. In Hybrid mode the "instant browser voice" may be an online voice; its
   description says so when the browser has no device voice.
3. **Phrase boosting back to mild.** With boost 5 the on-device recogniser wrote Mandarin speech
   as "greedy", and in a real room it wrote background speech as "bottom up bottom up greedy
   infinity"; clean English came out the same with no boost, 2 and 5. `PHRASE_BOOST` is 2.
4. **Typed text is its own turn.** It never joins a spoken draft (seen on the device: a typed
   question was merged into a garbage draft and answered as that garbage). An open spoken turn
   closes first, as a turn of its own; then the typed turn follows at once.
5. **Start never waits for the microphone question.** After about 6 s without an answer to
   Chrome's permission question the interview starts in typed mode; the microphone turns on when
   the permission arrives.
6. **Code read aloud.** The transcript keeps the code as written. The voice gets a spoken form of
   each backtick span (`dp[i - value] + 1` → "dp of i minus value, plus 1"; `==` → "equals";
   a trailing `:` is dropped; `_` is a space). One pure function, tested on the lines of the
   evidence fixture.
7. **The complexity question after coding** (decision 4 of wave 3, completed): parking is only for
   before the code passes. After the pass it is asked at most twice; "I don't know" there gets a
   short explanation of what is being asked or moves on, never "let's see it in code". If the
   code never passes, the wrap-up asks it once when it is still not covered.

## Packages (paths are exclusive; nobody edits `src/contracts/**`)

### ai (owns `src/ai/**`)
1. Make the `src/ai` tests pass on the lead's prompt changes: update tests that pinned the old
   wording or the 14-key practice turns; never weaken a test of behaviour. New tests: `parseBrain`
   on a lean device output (no `act`, no `heard`, keys `answers` / `approach`); the device schema's
   keys and order; `deviceTurnPrompt` with and without a prepared line; the evals engine filter.
2. Two guards in `parseBrain` / `brainGuard.ts`, both seen on real models:
   - a `say` that swallowed JSON (`intent":"answerCode"}` or `","` inside the words) is bad
     output: `say` null with a `guardNote`;
   - when the brief's safety-net move is `answer` and `say` has two or more sentences of which the
     last is a question, drop that question ("The amount is at most 20,000. How would you approach
     solving this?" → "The amount is at most 20,000."). A `say` that is only a question stays.
3. The direct runner follows decision 1: with `routing.deviceBrain` false and
   `deps.deviceBrainAllowed?.()` not true, an `interviewerTurn` call on the device engine misses at
   once as `unavailable` without creating a session, and `prepareInterview` creates no brain base
   session (the hearing base is still created).
4. N4: spoken complexity. `src/ai/complexity.ts` must read "o of n", "o n times k time and o n
   space", "O of amount times number of coins", "O(amount times coins)" as complexity claims and
   never build a product of single letters out of words (`O(a*c*i*m*n^2…)`). When it cannot
   normalise a claim, keep the candidate's own expression (`O(amount * coins)`).

### flow (owns `src/session/brain.ts`, `v3.ts`, `turnFlow.ts`, `outbox.ts`, `effects.ts`, `effectsLines.ts`, `effectsText.ts`, `echo.ts`, `core.ts` and their tests)
1. `brain.ts` follows decision 1 (`routing.deviceBrain`). With false: private mode makes no brain
   call (`view.interviewer.engine` is `'rules'` from the start, no banner, no privacy row, no meter
   entry); hybrid as in decision 1. Tests about the device engine run with `deviceBrain: true`.
2. N-m1 and N-m2 (outbox order): the reply to a turn plays before an unprompted line that was
   decided during that turn; nothing starts after the closing line.
3. Decision 4, flow side: whatever `Turns.typed` hands you is a turn of its own (see turns).

### turns (owns `src/session/turns.ts`, `turnAudio.ts`, `turnText.ts`, `hearing.ts`, `zhFlow.ts`, `voice.ts`, `controller.ts`, `mic.ts`, `coach.ts`, `src/session/testkit/**` and their tests)
1. Decision 5 (Start and the microphone question). The wait and the late start each need a
   test; nothing gesture-bound may move behind the wait.
2. Decision 4 (typed text is its own turn).
3. Decision 2, session side: in private mode `voice.ts` passes `deviceOnly: true` with every
   line. When `speaker.deviceVoice()` is false at the start of a private interview, one system
   line says the interviewer is text only in this mode on this browser.
4. Decision 6: the spoken form of backtick spans, applied in `voice.ts` before the speaker.
5. The rest of TT-M3 (the late echo final when the next line starts at once), TT-M6 (a wordless
   turn that waits on hearing: its heard text is echo-checked, it cannot hold the floor for 3.4 s,
   a cough does not count as the candidate taking the floor), TT-m6 / review m1 (a short "yes"
   right after a line is heard), N-m5 (a one-word answer equal to the last word of the previous
   turn is not dropped as a late final), review m3 (a 2-word fragment must not replace a 10-word
   draft), review m5 ("o of n" counts as complexity words for the 1.2 s close).

### policy (owns `src/session/policy/**`)
1. Decision 7 (N1, N2, N3).
2. N5: no failing-input reply repeats the previous crash question in other words; a crash the
   editor's code no longer has is never read out again with its code; "this line" after a line
   was discussed means that line.
3. The rest of ACC-M1: a turn that stops in the middle of a sentence ("… which means you need")
   gets no reaction to its content and no next question. Stay silent, or after the dangling
   wait say only a short "Go on." The complexity question waits for a finished thought.
4. ACC-m5 / N10: every bank line is at most 2 sentences (probes included); "go ahead and run it"
   is not said when the tests already ran.

### speech (owns `src/speech/**`)
1. Decision 3: `PHRASE_BOOST` 2, with the measurement in the comment.
2. Decision 2, speaker side: `deviceOnly` (device voices only; none → resolve at once with voice
   `'none'`, no audio, no network), and the real `deviceVoice()` (wait for the voice list, at most
   about 2 s; cache). Remove the `WAVE4-STUB(speech)` placeholder. `localOnly` keeps its meaning
   (not the cloud voice).

### ui-copy (owns `src/ui/setup/**`, `src/ui/room/**`)
1. Setup, private mode: the interviewer's replies come from built-in rules that read your code
   and the test results; no AI model words them and nothing you say or type leaves the device
   for them. Gemini Nano on this device hears each turn, understands Chinese and coaches your
   English. Hybrid: a cloud model words each reply (your words as text and your code are sent,
   never audio), and the built-in replies take over when the cloud is slow.
2. The voice (decision 2), using `services.speaker.deviceVoice()`: private mode on a browser
   without a device voice shows "text only" with the reason; the "instant browser voice" choice
   says when it is an online voice. The room shows the same fact once.
3. Room: the engine banner and the interviewer badge never say "on this device" for replies
   while the view's engine is `'rules'`.
Keep rule 9: every sentence true in private, hybrid and cloud mode, with and without Nano, with
and without a device voice.

## Rules
- Every change with a test that fails before it. Do not weaken or delete tests; when a test
  encodes behaviour a decision above retires, change it and say so.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
