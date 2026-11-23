# Brief: interviewer policy (`src/session/policy.ts`, `policy/**`, `lines.ts`, `clock.ts`, `fixtures/**`)

You build the interviewer's brain: a deterministic engine that, on every event, re-reads a
checklist and the clock and decides whether the interviewer speaks and what it says. No AI in
here. This is what makes the product behave like a real interviewer and what the tests can prove.

Read: `CLAUDE.md`, `src/contracts/interview.ts` (every type you implement), `problem.ts`,
`src/shared/bigO.ts`, `src/content/problems/longest-substring-without-repeating.json`;
`docs/SPEC.md` section 4 (all of it; Chinese), `docs/interview-research.md` (why each rule exists,
and the phrase library at the end), `docs/walkthrough.html` (`COMMON`, `STEPS_A`, `STEPS_B`: the two
sessions your tests replay; the interviewer lines there are the canonical wording).

## Exports

- `src/session/policy.ts`: `createPolicy: CreatePolicy`. Synchronous, deterministic: no timers, no
  `Date`, no randomness, no I/O; time only enters through `event.at` (seconds).
- `src/session/lines.ts`: every canonical interviewer line as a function of its inputs.
- `src/session/clock.ts`: pure helpers (seconds left, checkpoints, "about N minutes").
- `src/session/fixtures/scenarios.ts`: `SCENARIO_A`, `SCENARIO_B`: the two walkthrough sessions as
  typed arrays of `{ event: PolicyEvent; expect: { move: InterviewerMove; ... } }`, exported for the
  session controller's tests and the room UI's fixtures.

## The checklist

Seven items (`CheckItem`), covered in any order, each with when and by whom (`'candidate'` =
unprompted, `'interviewer'` = only after being asked). Time and space complexity are tracked
separately inside the policy; the `complexity` check exists once either is stated and its detail
says what is still missing. Edge cases are tracked by id. Details are short human text like the
walkthrough's: `sliding window · you went straight to it`, `O(n) time, O(k) space · you said it`,
`v2: failed "abba"`, `ran the examples`.

## Decisions by event

Every decision also carries `tag` (label for the candidate's line: `thinking aloud`, `question`,
`not sure it was a question`, `approach · optimal`, `approach · brute force`, `complexity`,
`edge case`, `tracing`, `done coding`, `follow-up`, `self-assessment`, `repeat request`, `stuck`,
`English help`) and any `checks` it newly covered. Side information is always recorded whatever the
primary category: stated `time` / `space`, `edgeIds`, and `tracing` (→ `verify`).

**start** → `opening`: "Hi, thanks for joining. We have 45 minutes. Here's the problem:
{problem.spoken} Feel free to ask questions, and think out loud as you go." (practice mode: no
length; meta: 40 minutes). `rephrase: 'none'`.

**utterance**, by category:

- `question` → `answer` with effect `answerQuestion`; covers `clarify` (by candidate). Same for the
  **ask** event (Ctrl+Enter), whatever the category was.
- `approach`, using `info.approach.quality`:
  - `optimal` → covers `approach`. Complexity already stated → `goAhead` ("Sounds good. Go ahead and
    code it."). Not stated → `askComplexity` first, then `goAhead` once answered. Never ask for a
    brute force first.
  - `brute` / `better` → covers `approach`. Complexity not stated → `askComplexity`; then (or at once
    if stated) `pushOptimize`: "That works. Can you do better?", adding the approach's `nudge` when
    pushing again. Push at most once per approach before coding. If the candidate then says they
    want to code it first → `goAhead` ("Sure, go ahead."). **Never ask them to code the brute force.**
    Below the 15-minute checkpoint, accept it instead of pushing.
  - `wrong` → `askWalkthrough` ("Can you walk me through that with the example?"), never "wrong".
    A second wrong approach → `hint`.
  - `unclear` → `askWalkthrough` once; after that stay silent.
  - While already coding, approach talk is narration: stay silent, but update the approach.
- `complexity` → record. If it contradicts the matched approach's complexity (compare with
  `compareBigO`; only when both sides are known and differ in class) → `challengeComplexity`
  ("Are you sure about the time complexity? Walk me through how you got that."), once per claim.
  If this completes what `goAhead` was waiting for → `goAhead`. Otherwise silent.
- `startCoding` → approach known → `goAhead` if not given yet, else silent. No approach yet: strict
  → `askApproachFirst` ("Before you code, can you walk me through your approach?"); collaborative →
  silent. The same rule fires on the first substantial **codeChanged** with no approach discussed.
- `edgeCase`, `tracing`, `thinking`, `smallTalk`, `howToSay` → `silent` (with their checks).
- `unsure` → `silent` with `askChip: true`.
- `done` → effect `judge`, note "I'm done · hidden tests ran silently in your browser"; see below.
- `stuck` → `hint` (next rung).
- `repeat` → `repeat` with `replayRate: 1`; `slower` → `replayRate: 0.8`.
- `timeAsk` → `timeAnswer` ("We have about 20 minutes left." / practice: no time limit).
- `answer` (or the category that fits) while something is pending → resolve the pending ask:
  the complexity asks, `walkthrough`, `failingInput`, `optimize`, `otherCases`, `checkIn` (→ `hint`),
  `followUp` (→ covers `followUp`, then `ackFollowUp`: "Good. That's enough, you don't have to code
  it."), `selfAssess` (→ `wrapUp`), `questions`.

**codeChanged** → activity; phase `coding`; anything verified before this edit is stale.
**run** → covers `verify` ("ran the examples"); verified since the last edit.

**doneButton** = the `done` utterance. **judged**: the "I'm done" pipeline (SPEC 4.4). Take the
first step that applies; steps whose item is already covered are skipped, so nothing is asked twice:

1. Code does not load (`result.error`) → ask them to check that it runs (collaborative: say where).
2. Not traced or run since the last edit → `askWalkthrough`: "Can you walk me through it with an
   example?" (pending `walkthrough`; when answered, continue the pipeline with the stored result).
3. A test fails → strict: `askFailingInput`: "Let's try one input. What does your code return for
   {input}?"; collaborative: `pointAtBug`, naming the input and the expected value. Never "wrong".
   Back to coding. The failing edge case is recorded as caught by a hidden test, not by the candidate.
4. All pass but too slow, or the approach is not optimal, and time allows, and not pushed yet for
   this version → `pushOptimize`: "It's correct. With up to {largeInputSpoken}, how long would this
   take? Can you do better?" (space-heavy: name space instead).
5. All pass → effect `review` (cloud), and if time or space is missing → `askComplexity` for the
   missing part only ("Good. And the space complexity?").
6. Complexity covered and the review has arrived (**reviewed**, or `null` when offline; do not wait
   more than about 8 seconds of ticks) → by time left: `followUp` (effect `pickFollowUp`; `say` is a
   short lead-in such as the review's praise; candidates exclude the ones already asked), verbal-only
   below the 10-minute checkpoint, or straight to `selfAssess` when under about 5 minutes. If the
   review says the code is not optimal and you have not pushed yet → `pushOptimize`.
   If the review's complexity contradicts what the candidate claimed → `challengeComplexity`.

**followUpAsked** → record the index, pending `followUp`. After the answer and `ackFollowUp`: one
more follow-up if more than 10 minutes remain and fewer than 2 were asked; otherwise, a few seconds
later (on a tick), `selfAssess`: "That's all I had. How do you think it went?".

**tick**:

- Stuck: no utterance, edit or run for `stuckAfterSec` while discussing or coding → `checkIn` ("Want
  to talk me through where you're stuck?"; not a hint), once per stuck episode. Their reply → `hint`.
  Still nothing for another `stuckAfterSec` → `hint` anyway. Add the silent time to `stuckSec`.
- Hint ladder (SPEC 4.5), one rung at a time, never beyond `maxHintLevel`: 1 = "You're on the right
  track." (only when their approach is on track; otherwise start at 2), 2 = `hints.leading`,
  3 = `hints.narrower`, 4 = `hints.technique`, 5 = `hints.keyStep`. `rephrase: 'hint'`.
- Time (SPEC 4.6; skip in practice mode): half the time gone with no approach → one `hint`.
  First checkpoint (15 min left) and not coding → `scopeCut`: "Let's get something working first,
  maybe the simpler approach." Second (10 min left) → `timeWarning`, and from then on follow-ups are
  verbal-only. Time up → `selfAssess` with a time's-up lead-in, whatever was in progress.
- `questions` pending with no reply for 20 seconds → effect `finish`.

**endPressed** → first time: `selfAssess` ("Okay, let's stop here. How do you think it went?");
again, or already wrapping up: effect `finish`.

**wrapUp**: "Thanks. Do you have any questions for me before we wrap up?" (pending `questions`); a
question → `answer`; anything else → `ack` ("Thanks for your time. Your report is next.") with
effect `finish`. After `finish` the policy is ended: every later event returns `silent`.

`rephrase`: `'none'` for lines whose exact words matter (opening, failing input, time lines,
follow-up, repeat), `'hint'` for hints, `'reply'` for the rest.

## Tests

- Replay scenario A and scenario B from the walkthrough event by event and assert the moves and the
  checks. A: optimal approach with complexity → `goAhead`; nothing is re-asked after "I'm done";
  the first interviewer line after the tests pass is the follow-up. B: brute force → `pushOptimize`
  → "let me code it first" → `goAhead`; done → too slow → `pushOptimize` without `askWalkthrough`
  (they ran the examples); 90 s silence → `checkIn` → `hint` level 2 wording from `hints.leading`;
  "more slowly" → `repeat` 0.8; done with "abba" failing → `askFailingInput` naming "abba"; fixed →
  only the space complexity is asked; then the follow-up; then self-assessment and wrap-up.
- Variations from SPEC 4.1's table: starts coding with no approach (strict vs collaborative), wrong
  approach, complexity before/after coding, edge case raised early so `abba` is never asked,
  time checkpoints, End pressed twice, practice mode.
- Invariants over many seeded pseudo-random event sequences (write a small deterministic PRNG in
  the test): the same sequence gives the same decisions; no ask for an item that is already covered;
  the same question is never asked twice in a row; hint levels only go up and never pass the
  maximum; no line asks the candidate to write or code the brute force; no line contains "wrong";
  nothing is said after `finish`.

Done when `npx vitest run src/session/policy` (and your other test files) passes and
`npx tsc --noEmit 2>&1 | grep -E '^src/session/(policy|lines|clock|fixtures)'` is empty.
