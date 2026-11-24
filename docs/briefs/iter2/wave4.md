# Iteration 2, wave 4 (2026-11-24): what the device run changed

Read `docs/iter2/decisions.md` (last section, "Addendum, 2026-11-24 afternoon") and
`docs/iter2/device-measurements.md` ("Addendum (13:30)") first. They are the reasons.

Short version: on the measured laptop Gemini Nano is too slow and too often wrong to word the
interviewer's replies, and as a rewording step it copies the prepared line. So the device leg of
`interviewerTurn` is off by default, and the cloud prompt was rewritten after it was seen to copy
layer 1's line too.

The lead already changed (do not redo, do not revert):
- `src/contracts/config.ts`: `RoutingPolicy.deviceBrain: boolean`, default `false` (and
  `brain.cloudDeadlineMs` 3500 → 2800: in a good minute the cloud answers in 0.9-2.3 s, and a miss
  should cost the candidate less waiting). `src/contracts/factories.ts`: `AiDeps.deviceBrainAllowed`.
  `src/firebase/routing.ts` and `remoteconfig.template.json` carry the new field.
- `src/ai/tasks/brainPrompt.ts`, `brainFewShot.ts`, `interviewerTurn.ts`: the tuned cloud prompt
  ("safety-net line"), the lean device leg (`DEVICE_KEYS`, `DEVICE_SYSTEM`, `deviceSchema`,
  `deviceTurnPrompt`, eight practice turns), `parseBrain` reading the lean output.
- `src/ai/direct.ts`: the device leg uses `interviewerTurn.deviceSystem` / `deviceSchemaFor`.
- `src/ai/evals.ts`: `&engine=device|cloud` on the evals URL.
These were tested by hand on the device, not by unit tests: some existing tests fail on them.

## Packages

### ai (owns `src/ai/**`)
1. Make the `src/ai` tests pass on the lead's prompt changes. Update tests that pinned the old
   wording or the old 14-key practice turns; do not weaken a test of behaviour. Add tests for:
   `parseBrain` on a lean device output (no `act`, no `heard`, keys `answers` / `approach`); the
   device schema's keys and order; `deviceTurnPrompt` with and without a prepared line; the evals
   engine filter.
2. Two guards in `parseBrain` / `brainGuard.ts`, both seen on the device or the cloud:
   - a `say` that swallowed JSON (`intent":"answerCode"}` or `","` inside the words) is bad output:
     `say` null with a `guardNote`;
   - when the brief's safety-net move is `answer` (a fact from the notes) and `say` has two or more
     sentences of which the last is a question, drop that last sentence ("The amount is at most
     20,000. How would you solve this problem?" → "The amount is at most 20,000."). An answer that
     is only a question is left alone.
3. The direct runner honours `routing.deviceBrain`: with `false`, `engines` that name `'device'`
   for `interviewerTurn` miss at once as `unavailable` without creating a session, and
   `prepareInterview` creates no brain base session (the hearing base is still created). The
   evals page must still be able to run the device leg: `RunOpts` has no flag for that, so read
   the override from the existing `AiDeps` the way `cloudBrainAllowed` is passed (the lead adds
   `AiDeps.deviceBrainAllowed?: () => boolean` to the contract: true on `?evals`; when it returns
   true the device leg runs whatever the routing says).

### flow (owns `src/session/brain.ts`, `v3.ts`, `turnFlow.ts`, `outbox.ts`, `effects*.ts` and their tests)
1. `brain.ts` follows `routing.deviceBrain`. With `false` (the default):
   - private mode: no brain call at all. `view.interviewer.engine` is `'rules'` from the start, no
     banner, no privacy row, no meter entry.
   - hybrid mode: a cloud miss → layer 1 for that turn (as now); two misses in a row, a 429 or no
     network → engine `'rules'` with the existing "built-in replies" banner; the cloud is tried
     again after 60 s (as now). The device is never tried.
   With `true` the behaviour is what wave 3 built (device as the second engine, demotion after two
   device timeouts).
2. Keep every wave-3 test meaningful: tests about the device engine run with `deviceBrain: true`.

### ui-copy (owns `src/ui/setup/**`, `src/ui/room/**`)
1. Setup, private mode: say what is true now. The interviewer's replies come from built-in rules
   that read your code and the test results; no AI model words them, and nothing you say or type
   leaves the device for them. Gemini Nano on this device hears each turn, understands Chinese and
   coaches your English. Hybrid mode: a cloud model words each reply (your words as text and your
   code are sent, never audio), and the built-in replies take over when the cloud is slow.
   Keep rule 9: every sentence true in private, hybrid and cloud mode, with and without Nano.
2. Room: the engine banner and the interviewer badge never say "on this device" for replies while
   `routing.deviceBrain` is false (the view's `engine` is `'rules'` then). Check the copy for
   each engine value the view can hold.

### turns (owns `src/session/turns.ts`, `turnAudio.ts`, `turnText.ts`, `hearing.ts`, `zhFlow.ts`, `voice.ts`, `controller.ts`, `mic.ts`, `coach.ts`, `src/session/testkit/**` and their tests)
1. **Start must not hang on an unanswered microphone question** (seen on the device, on a new
   origin: the overlay stayed on "Getting ready... Waiting for the microphone" for more than 35 s
   while Chrome's permission question was open, although the copy says "Without it the interview
   still starts"). After about 6 s without an answer the interview starts in typed mode with the
   existing "Mic not allowed yet" state; when the permission arrives later the microphone turns on
   without a second click (the speech layer already does that after a later "allow"). The wait and
   the late start each need a test; nothing gesture-bound may move after the wait.

## Rules
- Paths are exclusive. Nobody but the lead edits `src/contracts/**`.
- Every change with a test that fails before it.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
