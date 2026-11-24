# Iteration 2 fix wave (2026-11-24, after integration)

Three read-only verifiers went through the integrated v0.3 build. Their reports are the work list.
They are outside the repository (they sit next to the owner's private session record):

- `<scratch>/iter2/build/verify-turn-taking.md` (findings named TT-M1 … TT-M7, TT-m1 … TT-m7 here)
- `<scratch>/iter2/build/verify-privacy-failures.md` (PRIV-B1, PRIV-M1, PRIV-M2, PRIV-m1 … PRIV-m4)
- `<scratch>/iter2/build/verify-acceptance.md` (ACC-M1 … ACC-M3, ACC-m1 … ACC-m12)

`<scratch>` is given in your prompt. Repro tests for many findings are in `<scratch>/iter2/build/tt/`,
`vt/` and `probe/` (each has its own vitest config; read them, do not edit them).

Every fix needs a test in the repository that fails on the old code. Do not weaken or delete an
existing test; when a test encodes behaviour a decision below retires, change it and say so.

## Decisions by the lead (these replace the verifiers' suggested fixes where they differ)

1. **The interviewer's voice** (PRIV-B1, PRIV-M1, PRIV-M2; CLAUDE.md rule 8 was updated).
   - Private mode (`interviewMode === 'private'` and not cloud mode): no interviewer line is given
     to the cloud voice. Every `speak` is `localOnly`, Replay / Slower / "repeat that" included,
     and nothing is prefetched. One place enforces it: `src/session/voice.ts`.
   - Hybrid mode and cloud mode: the cloud voice may read every line, also one that quotes the
     candidate's code. No per-line `localOnly` from "quotes the candidate" or "quotes a program
     error" on the v0.3 path: one voice for the whole interview. Setup says so.
   - No content sniffing is left on the v0.3 path. The iteration-1 path keeps its behaviour.
2. **Spoken text.** Backticks are for the transcript. The speaker never gets a backtick
   (strip them in `voice.ts`, keep the transcript text unchanged).
3. **A wordless turn** (TT-M6). A turn the VAD opened that has no words yet:
   - closes (and is discarded) after about 1.0 s without voice;
   - does not drop waiting unprompted lines (they keep waiting);
   - holds a ready reply for at most about 1.2 s in total.
   `Turns.hasWords` exists for this (added by the lead in `turns.ts`).
4. **The complexity question** is asked at most twice before coding (one ask, one re-ask or
   rephrase). After that it is parked: the candidate may code, and the question comes back once,
   after the code passes or in the wrap-up, only if still not covered. "Go ahead" is never said as
   praise for a complexity that was not stated: when the gate opens without a time claim the line
   does not agree ("Okay, let's see it in code. We'll come back to complexity.").
5. **The crash question** (ACC-M2) never names one subscript unless a fact says which one overflowed.
   Ask about the container's length and the index ("How long is `dp` there, and which index on
   that line reaches past its end?").
6. **A stale crash** (ACC-M3): when `facts.changedSinceJudge`, a crash is always "the last run,
   before your edit".
7. **Not in this wave:** moving the brain call out of the serial queue; reacting to a hidden tab
   (PRIV-m3); TT-m7.

## Packages (paths are exclusive; nobody edits `src/contracts/**`)

### turns
Owns: `src/session/turns.ts`, `turnText.ts`, `hearing.ts`, `zhFlow.ts`, `voice.ts`,
`controller.ts`, `mic.ts`, `coach.ts`, `src/session/testkit/**`, and the tests of those files
(`turnText.test.ts`, `voice.test.ts`, `v3.turns.test.ts`, `v3.chinese.test.ts`, new
`v3.wave3.turns.test.ts`).

- TT-M2: a final that only confirms shown words must not restart the silence clock. Add a testkit
  way to emit the final at voice-off + 800 ms (what the real speech layer does) and assert the
  1.2 / 2.5 / 4.5 s closes on it.
- TT-M3: the echo of a line whose final arrives after the line ended must not become a turn.
- TT-M4: a Chinese hold inside an open turn keeps the English said before it, and the held audio
  is never heard as part of the turn.
- TT-M5: speculative hearing uses the same clip end and staleness rule as `close()`; a hearing
  result with far fewer words than the draft is rejected (keep Mandarin working: Han text has no
  spaces).
- TT-M6, the turn side of decision 3. Also ignore VAD opens for about 300 ms after playback ends.
- TT-m2 (late-final de-duplication needs an overlap of 2+ words), TT-m3 (keep the pieces that
  were heard), TT-m6 (an empty draft with at least 300 ms of voice is heard before it is discarded).
- ACC-M1, second bullet: while a complexity question is pending, a turn closes at 2.5 s unless its
  text has complexity words.
- Decisions 1 and 2 in `voice.ts`. Test: in private mode the speaker never gets a line without
  `localOnly` (opening, bank line, brain line, Replay, Slower, repeat) and `prefetch` is never
  called; in hybrid mode a line with code is not `localOnly`; no backtick reaches the speaker.

### flow
Owns: `src/session/turnFlow.ts`, `outbox.ts`, `effects.ts`, `effectsLines.ts`, `effectsText.ts`,
`brain.ts`, `v3.ts`, `echo.ts`, `core.ts`, and their tests (`v3.flow.test.ts`,
`v3.ordering.test.ts`, `v3.fixes.test.ts`, `effects.test.ts`, new `v3.wave3.flow.test.ts`).
Needs a testkit helper? Write it in your own test file (the testkit belongs to `turns`).

- TT-M1: the session must never hang at the end. No outbox outcome is awaited inside a queue job;
  the closing line is not held by a turn it ends.
- TT-M6, the outbox side of decision 3.
- TT-M7: a `judged` result that arrives while a turn is open is decided after that turn.
- TT-m1 (Ask pressed in the hearing window forces a reply for the turn in the pipeline),
  TT-m4 (a fast cloud miss tries the device in the time left; in private mode the device is
  demoted to rules after 2 timeouts in a row and retried after 60 s), TT-m5 (a turn decided while
  a line is playing is briefed after that line's `spoken` event, bounded).
- PRIV-m1 (no cloud privacy row when nothing was sent), PRIV-m2 (same turn falls to the device).
- Decision 1 on the v0.3 path: remove the per-line `localOnly` sniffing; pass the flag through
  unchanged where the iteration-1 path needs it.
- ACC-m3: no "Like I said, …". With the `ai` package's change a repeated question gets only the
  clause it asks about. If an answer still equals an earlier interviewer line, say it again with
  a short neutral lead-in that changes each time ("Sure: …", "Once more: …"), never an exact
  duplicate.
- ACC-m10: the last-resort clarification line is not "That's up to you."

### policy
Owns: `src/session/policy/**`.

- ACC-M1, first bullet and decision 4: a bare `answer` does not settle a complexity question; no
  agreeing go-ahead without a time claim. Add the invariant to the policy's own tests.
- ACC-M2 (decision 5), ACC-M3 (decision 6).
- ACC-m1 (decision 4; the repeat guard compares the question sentence against the last 3
  interviewer lines), ACC-m2 ("this line" reuses the line just discussed; never the same question
  sentence back to back), ACC-m4 (grammar), ACC-m5 (a bank `answerCode` line has at most 2
  sentences), ACC-m6 (a second wording for the second `askFailingInput`).

### ai
Owns: `src/ai/**` except `tasks/brainPrompt.ts`, `tasks/brainFewShot.ts`, `tasks/hearTurn.ts`
and `tasks/interviewerTurn.ts` (the lead is tuning those on the device right now: do not edit).

- ACC-M2: `src/ai/evidence/brainMoments.ts` fallback text follows decision 5.
- ACC-m3: the rule in `answerClarification` answers only the clause the question asks about
  ("what is the maximum of the amount" → the amount fact alone).
- ACC-m10: `answerClarification.ts` last-resort line, same wording rule as the flow package:
  agree the wording here: **"I'd take the simplest reading. What would you assume?"**

### setup-ui
Owns: `src/ui/setup/**`.

- Decision 1 in the copy. Private: the interviewer speaks with the browser's own voice, and the
  natural (cloud) voice choice shows as not used in this mode, with the reason. Hybrid: "The
  natural voice is made in the cloud from the interviewer's lines, which can quote your code."
  Keep rule 9 (true in every mode).

### lead (after the packages)
`src/session/fixtures/**`, `src/app/**`, `e2e/**`: ACC-M2 and ACC-m12 in the scripted fixture,
ACC-m6 … ACC-m9 and ACC-m11 in the replay tests, new replay assertions (no go-ahead without a time
claim on track R; no interviewer playback over a candidate segment; the 465 line on R is honest
about the stale crash; the private-mode voice invariant on both tracks), PRIV-m4 in `services.ts`.
