# Brief: session controller (`src/session/**` except the policy files)

You build the conductor of an interview: it owns the `SessionView` the room renders, listens to
speech, the editor and the clock, asks the AI layer to classify what was said, feeds the policy,
and carries out its decisions (speak, run hidden tests, cloud review, report).

Read: `CLAUDE.md`, all of `src/contracts/` (especially `session.ts`, `interview.ts`, `ai.ts`,
`speech.ts`, `runner.ts`, `report.ts`, `telemetry.ts`), `docs/briefs/policy.md` (what each decision
means; the policy is being written by another agent right now), `docs/SPEC.md` sections 4.8, 4.9,
4.10, 5 and 7, `docs/walkthrough.html` (`STEPS_A`, `STEPS_B` show the exact transcript, tags, system
lines and tips a session produces).

## Exports

- `src/session/index.ts`: `createSession: CreateSession`. Also export
  `createSessionWith(deps, overrides: { createPolicy?: CreatePolicy })` so tests can pass a scripted
  policy. The default imports `createPolicy` from `./policy` (it lands during this build; until
  then your tests use the override and a small scripted fake that satisfies the `Policy` contract).
- Suggested files: `controller.ts` (wiring), `store.ts` (immutable `SessionView` updates +
  subscribe; `getState()` returns the same object until something changes, so
  `useSyncExternalStore` works), `utterances.ts` (the classify → policy pipeline), `effects.ts`
  (judge, review, answer, follow-up, finish), `coach.ts` (English tips and Chinese help),
  `reportBuilder.ts` (payload, local report, merge), `record.ts` (`SessionRecord`).

## Behaviour

- `start()` (called from a click): status `preparing` → `runner.preload()` and `ai.warmUp()` in the
  background, `speech.setPhrases(problem.speechPhrases)`, `speech.start()` (denied or unsupported:
  reflect it in `mic`; typing still works) → `policy.dispatch({ kind: 'start' })` → status `live`.
  A one-second interval updates `elapsedSec` and dispatches `tick`.
- **Utterances** (a speech `final`, or `actions.say(text)` with `typed: true`): add the candidate's
  line at once; then, in order of arrival (a serial queue, so the policy sees events in order):
  `classifyUtterance` → if `approach` is the category or in `also`, `classifyApproach` → build
  `UtteranceInfo` → `policy.dispatch` → carry out the decision. In parallel and never blocking the
  interviewer: the English coach (below).
- **Carrying out a decision**: apply `checks`; set the triggering line's `tag` and `askChip`; add
  `note` as a system line; if `say` is set, optionally reword it (`rephrase: 'reply'` →
  `interviewerReply`, `'hint'` → `pickHint`; give the model about 1200 ms, else use the canonical
  line), add the interviewer line with its real `source` and `latencyMs` (canonical lines are
  `'bank'`), and speak it. Effects: `judge` → `runner.judge` → save a version → dispatch `judged`;
  `review` → `reviewCode` when online, else dispatch `reviewed` with `null`; `answerQuestion` →
  `answerClarification` with the problem's constraint facts, then line + voice; `pickFollowUp` →
  `pickFollowUp` over the candidates (first candidate on failure), speak `say` + the follow-up's
  `ask`, dispatch `followUpAsked`; `finish` → the report flow. `repeat` → replay the last
  interviewer line at `replayRate` and add a system line ("Replaying at 0.8× speed").
- **Voice and microphone**: while the interviewer speaks, `mic` is `'speaking'`. Without headphones
  (`deps.headphones` false) call `speech.pause('tts')` around playback so it never hears itself;
  with headphones, a `speechStart` cuts the interviewer off (`speaker.stop()`). Lines that come from
  a `tick` (check-ins, time warnings) wait until the candidate has been quiet for about 1.5 seconds.
  `mic` is `'thinking'` while an answer is being generated, `'zh'` while the Chinese key is held.
- **Code**: `setCode` updates the view and, at most every 2 seconds, dispatches `codeChanged`.
  `run()` → `runner.run(code, problem, customInputs)` → `runResult` → dispatch `run`. `done()` →
  dispatch `doneButton`. Each judge saves a `SolutionVersion` (v1, v2, …) with the code, the counts
  and the first failing label; when the cloud review arrives, set the version's `label`
  (`Sliding window · O(n) time, O(k) space`). Hidden-test results go to `debug.lastJudge` only.
- **English coach**: `polishEnglish` on candidate lines of four words or more when
  `routing().english.enabled`. Show at most one tip per `minShowIntervalSec` (15 s); the others are
  kept and all go into the report. Tips never reach the policy.
- **Chinese help**: `zhBegin()` → `speech.pause('zh')`, `zh.begin(interim → liveCaption)`, mic `'zh'`;
  `zhEnd()` → `zh.end()` → `howToSay` with the English translation → a `'howto'` tip shown at once
  (not throttled) with `zh`, `better` and `alts`; resume speech. `zhText(text)`: Chinese → translate
  first; English ("how do you say …") → `howToSay` directly. An utterance classified `howToSay` goes
  the same way. None of this is dispatched to the policy or sent to the cloud.
- **Privacy log and meter**: subscribe to `deps.meter` for `view.meter`; add `PrivacyEntry` rows for
  speech recognition (once: on-device or browser cloud, from `speech.local`), each Run and judge
  (device), the cloud review (cloud: "your code + the problem"), the report upload, and cloud mode.
  `offline` follows `deps.online()` (checked on every tick).
- **Report flow** (`finish`): stop the microphone and timers; status `finishing`; build the
  `ReportInput`. Online → `report.state = 'confirm'` with the payload; `confirmReport()` →
  `'generating'` → `finalReport` → merge with the local facts (checklist rows with `CHECK_LABELS`,
  versions, follow-ups, howToSay list, meter snapshot, a truthful `cloudNote`) → `'ready'`,
  `source: 'cloud'`. Offline → `'deferred'` with the local report; `retryReport()` when back
  online. `declineReport()` → local report, `'ready'`, `source: 'local'`. Errors → `'error'` with a
  message; retry works. Call `deps.persist(record)` whenever a report (local or cloud) is ready.
  Status `ended`.
- **Local report** (`reportBuilder.ts`, pure, tested): scores 1–4 from the checklist with simple,
  explainable rules (unprompted counts more than prompted; hints lower Solve; failed versions
  lower Code; never traced lowers Verify; Communicate from talk-time share and silence), evidence
  sentences, `sayItBetter` from the collected tips, no `nativeWalkthrough` (empty string).
- `dispose()` stops everything and is safe to call twice. No work after dispose.

## Tests (all fakes; inject `now`, `setInterval`)

Fakes for `AiClient` (scripted per task, records calls), `SpeechInput` (emit finals by hand),
`Speaker`, `ZhHelp`, `CodeRunner` (canned results), `Meter`; a scripted fake policy; and the real
policy for end-to-end replays once `./policy` exists (`describe.skipIf` on a dynamic import if it
is not there yet). Cover: event order under concurrent utterances; tags and chips; rephrase timeout
falls back to the canonical line; the mic is paused around speech without headphones and not with
them; barge-in; tick-driven lines wait for quiet; tip throttling at 15 s and that all tips reach
the report payload; Chinese help never reaches the policy or the cloud; `reviewCode` is called only
after all tests pass and only online; `finalReport` only after `confirmReport()`; offline →
deferred → retry; decline → local; versions and labels; dispose.

Done when `npx vitest run src/session` passes for your files and
`npx tsc --noEmit 2>&1 | grep '^src/session/'` shows nothing in your files.
