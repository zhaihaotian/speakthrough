# v0.3 brief: session controller (turns, floor, hearing, brain, Chinese, coach)

Owned paths: all of `src/session/**` EXCEPT the policy package's (`policy.ts`, `policy/**`,
`lines.ts`, `lines.test.ts`, `clock.ts`, `clock.test.ts`, `fixtures/**`) and the runner package's
(`versions.ts`, `versions.test.ts`, `codeFacts.ts`, `codeFacts.test.ts`). Includes
`src/session/testkit/**`.

You build the v0.3 turn path that the README's sequence shows: one growing line per candidate
turn, the floor, speculative hearing, the brain call with engine switching, the `turn` / `spoken` /
`floor` dispatches in a fixed order, Chinese routing, coach gating, persistence. Crash parsing,
line references, code facts and the vocabulary are the runner package's pure functions: you call
them.

Read: `docs/briefs/iter2/README.md`, `acceptance.md`, `CLAUDE.md`; contracts marked v0.3 in
`interview.ts`, `ai.ts` (`RunOpts.ruleOnly / engines / deadlineMs / speculative`, `AiMissError`,
`BrainNotes`, `interviewerTurn`, `hearTurn` incl. `original`, `prepareInterview`), `speech.ts`
(`lastVoiceAt`, `clip`, `audio`, `voice` event, `ZhHold`, `endHold`, `warmUp`, `readiness`),
`session.ts` (`TranscriptLine` v0.3 fields, `InterviewerView`, `SessionView.interviewer / turnOpen /
zh / audio`, `SessionDeps.interviewMode`, `SessionRecord.interviewMode`), `config.ts`
(`routing.brain / hearing / floor`), `runner.ts` (`check`); `src/session/codeFacts.ts` and
`versions.ts` (`summarizeJudge(result, judgedCode)`: already wired in `codeWork.ts`); the fixture
`src/session/fixtures/evidenceCoinChange.ts`. Today's path: `mic.ts:55-76` → `utterances.ts:101-159`
(one line per recogniser final) → `effects.ts:184-276` (rewording, answerClarification);
`voice.ts:27-33,161-169` (echo filter window 1.5 s); `coach.ts:47-51, 186-218, 259-320`;
`controller.ts:164-176` (Start).

Stubs you replace: `ITER2-STUB(session)` in `effects.ts` (tags), `testkit/speech.ts`,
`testkit/fakes.ts`, `testkit/scriptedPolicy.ts`, `replay.test.ts`.

## Switch
`SessionDeps.interviewMode` absent or null → the iteration-1 path, unchanged (old tests keep
passing). `'hybrid'` / `'private'` → the v0.3 path below. The rule-only client (`?fake=1`) runs the
v0.3 path too, with engine `'rules'`.

## Build
**Turn assembler + floor** (new, pure core with injected clock; e.g. `turns.ts`, `floor.ts`):
- A turn opens at the first `voice` true or first interim/final word; dispatch `floor {open:true}`;
  one transcript line (`open: true`, `stage: 'draft'`) grows with segments + interim.
- Silence = `now - max(speech.lastVoiceAt(), last text change)`. Close after
  `routing.floor.addressedMs` (1200) when the text ends addressed (question cue at the start of the
  last clause, `?`, "is that okay/right/fine", "line N", "what do you mean", "can you…", a done
  phrase with nothing after it) or completes an answer to a pending question (≥ 4 content words);
  `completeMs` (2500) after a complete sentence; `danglingMs` (4500) after a dangling ending
  (article, preposition, conjunction, copula, "we have a", "let me", or a filler); at once for typed
  text, Ask, Ctrl+Enter; `maxTurnMs` (45 000) hard cap. Keystrokes do not close a turn.
- **The draft at close** = the segments so far + the current interim (Chrome never finalises the
  last sentence by silence). After a close, a segment whose words repeat the closed turn's tail
  (the recogniser finalising what was already shown, within 10 s of the close) opens no turn: drop
  the repeated words; only words beyond them count as new speech.
- Filler-only turns (`FILLER_WORDS`) are discarded: line removed, nothing dispatched but
  `floor {open:false}` (when nothing else is in the pipeline, see Ordering).
- Unprompted decisions (`Decision.unprompted`) are spoken only when no turn is open and the
  candidate has been quiet for `floor.unpromptedQuietMs` (2500); a turn opening first, or
  `floor.unpromptedGiveUpMs` (20 000) passing, drops the line (dispatch `spoken` outcome `'dropped'`).
- The echo filter drops a final only while a line is actually playing (not 1.5 s after).

**Hearing** (e.g. `hearing.ts`): at `hearing.speculativeAfterMs` (600) of silence inside an open
turn, `clip(start - padMs, end + padMs)` (pieces of ≤ 30 s) → `ai.run('hearTurn', { audio,
durationMs, vocabulary, purpose: 'turn' }, { engines: ['device'], speculative: true, signal,
deadlineMs: hearing.deadlineMs })`; new voice before it answers → abort (the AI layer records it
`discarded`). At close, reuse the result only if no voice came after its clip; else start again
with the rest of the 2500 ms. A hit replaces the line text (`stage: 'heard'`, `heardAs` = draft
when any word differs, `heardBy`, `lang`); a miss or `clip` null → the draft stands. Typed turns
skip hearing. Vocabulary = `buildVocabulary(problem, code)` (`codeFacts.ts`), also given to
`speech.setPhrases` at Start and at most every 20 s.

**Layer-1 info and facts**: `ai.run('classifyUtterance', …, { ruleOnly: true })` (+
`classifyApproach` ruleOnly when approach) → `turn.info`. `CodeFacts` = `buildCodeFacts({ text,
code, judgedCode, syntax })` with `syntax` = `runner.check(code)` raced against 300 ms (null on
timeout or reject).

**Brain**: `brief = policy.brief(...)`. If `brief.callBrain` and an engine is usable, set
`interviewer.thinking`, call `ai.run('interviewerTurn', { notes, brief, code, recent (last
routing.brain.recentLines lines), turn }, { engines: [engine], deadlineMs, signal })`; a hit →
`BrainTurn { verdict, engine, latencyMs }`; a miss (`AiMissError`) → null this turn. Engine choice:
private → `'device'` (when `onDevice` is available, else `'rules'`); hybrid → `'cloud'` (cloud mode
machines: `'cloud'` only). Hybrid switching: `brain.missesBeforeSwitch` (2) cloud misses in a row,
or a `'quota'` / `'offline'` miss → later turns use `'device'` (or `'rules'` without Nano); set
`interviewer.lastSwitch`; after `brain.cloudRetryAfterMs` (60 000) try the cloud again (`'back'`
when it answers). A miss with reason `'unavailable'` or `'refused'` means that engine does not exist
here: move to the next one at once for the rest of the interview WITHOUT setting `lastSwitch` (no
banner; in `?fake=1` the engine is `'rules'` from the first turn). Call `ai.prepareInterview?.(notes)`
at Start when `'device'` may be used. No speculative brain calls. `BrainNotes` from the problem
(never `referenceSolution`/`slowSolution`).
**`verdict.heard`** is used only by you: when the line is still `stage: 'draft'` (hearing missed
or did not run), not typed and `lang` 'en', the line text becomes `verdict.heard` (`stage: 'heard'`,
`heardAs` = draft, `heardBy` = the brain engine's source); when hearing already gave the text it is
ignored (debug only). The policy reads `turn.text` and the verdict's classification, never `heard`.

**Dispatch and speech**: dispatch `turn`; speak `decision.say` (`words: 'brain'` lines straight to
the voice, no rewording; code quotes keep the browser voice as `quotesThem` does); at the end of
playback dispatch `spoken { at, move, line, outcome }`. Transcript interviewer lines get
`words` and `source` (the brain's engine → `on_device` / `cloud`, bank → `'bank'`).

**Chinese**: hold key → `zh.begin` / `zh.endHold()`; with Nano audio input available
(`SessionDeps.onDeviceAudio === 'available'`; a `hearTurn` miss with reason `'unavailable'` also
means "no audio model" for the rest of the interview) send `hold.clip` to `hearTurn` purpose
`zhHold` → the how-to-say card (`zh` = `original`, English = `text`). **A `zhHold` miss** (or
`clip` null) → the card shows `hold.zh` at once, with `hold.en`, or the Translator's English
(`translate(hold.zh)`) when it resolves. Without the audio model: the Translator path the same way.
The interviewer never gets held speech. Spoken Mandarin without the key: `hearTurn` `lang`
zh/mixed → the line shows the English (`text`) with `lang` set and `heardAs` = the draft, a
how-to-say card with `original` and the English, and the English goes to the policy as the turn.
No audio model and Han in the draft → Translator (wait ≤ 3 s, else dispatch the draft and fill the
card later). Call `zh.warmUp()` in the Start click. Never drop the Chinese.

**Coach**: `polishEnglish` on the heard text only; no live tip when `heardAs` is set, the turn has
under 6 words, contains profanity, or `lang` ≠ 'en'.

**View and record**: `SessionView.interviewer`, `turnOpen`, `zh` (from `zh.readiness()` /
`onReadiness`), `audio` (`speech.audio` / `audio` event); persist the new line fields and
`interviewMode`; privacy rows: one per `hearTurn` (`device`, 'Hearing', 'your voice (one turn)'), one
per brain call (`cloud` or `device`, 'Interviewer turn', see `telemetry.ts`).

## Ordering (write it as one state machine; the integration fails if this is guessed)
1. **One turn pipeline at a time, FIFO**: close → hearing → layer-1 info + facts → `brief` →
   brain → `turn` dispatch. A turn that closes while another is in the pipeline queues behind it.
2. **Floor**: `floor {open:true}` at a turn's first word (repeats are harmless; a VAD open with no
   words is not announced, so a cough never takes the floor: wave 4, TT-M6). `floor {open:false}`
   only when no turn is open AND the pipeline is empty: after the last turn's `turn` dispatch (or
   its filler discard), never at the close itself, so no tick can produce an unprompted line while
   hearing or the brain runs.
3. **Judge results wait**: a `judged` (and the review result) arriving while a turn is in the
   pipeline is dispatched right after that turn's `turn` dispatch, so the brain's words were never
   written against a stale brief.
4. **A reply waits for a new turn**: a decision whose line has not started playing when a new turn
   opens waits. If that new turn is discarded as filler, play the waiting line once the candidate
   is quiet. If it closes as a real turn, drop the waiting line (dispatch its `spoken` outcome
   `'dropped'` BEFORE that turn's `brief()`: the policy then treats its question as never asked and
   an owed reply makes the new turn `mustReply`). A line already playing is never dropped
   (`'interrupted'` if the candidate talks over it and the echo filter does not apply).
5. **Typed while speaking** (wave 4, decision 4: typed text is its own turn): text sent while a
   spoken turn is open never joins it. The spoken turn closes first, as a turn of its own (its
   hearing as usual; a wordless or filler-only one is discarded), then the typed turn closes at
   once (`closedBy: 'typed'`, `typed: true`, `noAudio: true`, its own line, no hearing).
   `Turns.typed` hands both to the flow synchronously, spoken first. Wave 5, decision 5: the spoken
   turn that typing closes (`byTyping`) keeps its draft: no hearing, no Translator wait, no brain,
   so the typed turn is answered at once.
6. **Chinese hold**: while the hold key is down the close timers of an open turn pause, and speech
   emits no `voice` events (it does not update `lastVoiceAt`); the timers resume at key up.
7. **Unprompted lines and the closing line** (wave 4, N-m1 / N-m2): an unprompted line also waits
   while a turn's decision is carried out, so the reply to a turn plays before an unprompted line
   decided during that turn. Nothing starts after the closing line: when it ends, the lines still
   waiting are dropped, as at shutdown.
   Wave 5 (N-m3, N-m4, turns-review m3):
   - A ready reply waits for a wordless turn only while the room is quiet-counting: 1.2 s of quiet
     (voice that goes on does not count), with a hard cap of 3 s.
   - The closing line also waits for a wordless turn, with the same hold. When the candidate cuts
     the closing line off, `interrupted` is told to the policy and the end waits (at most 20 s) until
     no turn is open or in the pipeline, so their question is heard whole and kept in the
     transcript before `finish()`. The policy does not answer it yet (it has ended).
   - "Stale" for an unprompted line is measured from the turn's first voice, not its first word.
8. **Wordless turns** (wave 5, decision 2): voice with no word for 6 s closes the turn as
   nothing (no hearing, no line) and the next voice starts fresh. When the first word comes into a
   turn that was wordless for more than 2 s, the turn starts at that word minus the recogniser's
   lag. A wordless turn is heard only under a pending question and with 0.3-3 s of voice.
9. **No sound, no playback** (wave 5, decisions 3 and 4): a line that makes no sound (text-only
   private mode, a muted voice) never reaches the speaker, pauses no microphone and arms no echo
   rule. The echo tail rule applies only when a line's sound played while the microphone was open.
10. **Dispose**: one `AbortController` per session aborts every `ai.run` (hearing, brain,
   classify) and every pending `check`; results that arrive after `dispose()` are ignored.

## Tests (name them after the items: `A27 (session part): …`)
Your tests never depend on another package's unfinished code: drive `createSession` with the
`ScriptedPolicy` (make its `brief()` / `dispatch()` scriptable) and with testkit AI fakes scripted
from the fixture (classify ruleOnly → `layer1Info`, hearing → the segments' `heard`, brain →
`scriptedBrainTurn`, or every DIRECT task missing with `'unavailable'` for track R), fake speech
(segments at their times, `voiceAt`, clips) and the fixture's code events, `JUDGE_V1` /
`JUDGE_V2`, the replay-only Done press at 377. Acceptance (session part): 1 (one line, `heardAs`,
reply within the CI bound), 2 (≤ 3 candidate lines), 3, 4 (nothing spoken while open; the waiting
unprompted line), 9 / 14 (the `judged` event carries `summarizeJudge(result, judgedCode)` with the judged
code, and is dispatched after any turn in flight; the summary's content is the runner's test), 10 (filler discarded), 12a/b (`CodeFacts` handed to
`brief` / `turn`), 13, 16 (coach gate), 17 (no line during open turns), 20, 22, 27, 28, and every
Ordering rule above. Unit tests: assembler table from the fixture timings (`EVIDENCE_TURNS`), late
final de-duplication, speculative abort, engine switching incl. `'unavailable'`, coach gate. The
whole items through the real policy are the lead's integration replay.

## Do NOT
Edit policy or runner files or the fixture (ask their owners). Call `answerClarification` or
`interviewerReply` models on the v0.3 path. Send audio anywhere but `hearTurn` with
`engines: ['device']`. Change the iteration-1 path's behaviour.

Final report: the README's format.
