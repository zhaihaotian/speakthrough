# v0.3 brief: interviewer policy = the supervisor and layer 1

Owned paths: `src/session/policy.ts`, `src/session/policy/**`, `src/session/lines.ts` and
`lines.test.ts`, `src/session/clock.ts` and `clock.test.ts`, `src/session/fixtures/**` (the lead
edited the fixture in the freeze; from now on changes to it go through you).

You turn the deterministic policy into the **supervisor** of the brain and make layer 1 (its own
rules and lines) good enough to be the whole interviewer when every model fails. The policy stays
pure: no timers, no I/O, no randomness; variants are chosen by counts, never by chance.

Read: `docs/briefs/iter2/README.md`, `acceptance.md`, `CLAUDE.md`; `src/contracts/interview.ts`
(everything marked v0.3: `CandidateTurn`, `CodeFacts`, `BriefRequest`, `TurnBrief`, `BrainVerdict`,
`BrainTurn`, `BrainIntent`, the `turn` / `spoken` / `floor` events, the new moves, `Decision.words`
/ `intent` / `unprompted`, `PolicyView.lastJudge` / `floorOpen`, `TurnBrief.failing` / `mandatory`,
`FILLER_WORDS`, `LAYER1_CATEGORIES`); `src/session/fixtures/evidenceCoinChange.ts` (you own it now:
keep it well-formed; `LAYER1` / `layer1Info`, `SCRIPTED_BRAIN` / `scriptedBrainTurn` are the only
sources of `turn.info` and brain output in your tests); the old brief
`docs/briefs/policy.md`; `docs/interview-research.md`.
Where things are today (diag-conversation): pending clock `utterance.ts:168-182` (measured from the
decision, not from playback), silent closes `utterance.ts:334-381` (`failingInput` at 353-358),
`approach.ts:149-153` (approach talk while coding = silence), `approach.ts:200-249`
(askApproachFirst fired by the editor), `pipeline.ts:190-194` (`endPipeline` drops the judge
result), `pipeline.ts:235-256` + `lines.ts:112-124` (crash asked as "What does your code return").

Stubs you replace: `ITER2-STUB(policy)` in `policy/engine.ts` (`brief()`) and `policy/utterance.ts` (tags).

## Build

**1. The `turn` event** (new file, e.g. `policy/turnEvent.ts`). Steps, in order:
1. Recompute the brief for this event (state may have changed since `brief()` was called).
2. Filler-only text (`FILLER_WORDS` only) → `silent`, nothing recorded, pending unchanged.
3. Classification = `brain.verdict` when present, else `turn.info`. `closedBy: 'ask'` → treat as
   addressed (like the old `ask` event). Apply checklist ticks with the existing logic
   (`recordClaims`, edges, `onApproach`). Approach talk WHILE CODING ticks `approach` when none is
   agreed (remove the narration demotion for ticks; staying quiet is a separate decision).
4. Layer-1 line for the situation (rules below) → `fallback`.
5. Brain words, if any, pass the **policy guards**; otherwise `fallback`:
   - `!brief.maySpeak && !brief.addressed` → drop (silent);
   - **syntax**: `facts.syntax?.ok === false` and the turn is a `codeQuestion` (verdict `kind`, or
     `turn.info.category` without a brain) or intent `answerCode` → the words must contain
     `line {facts.syntax.line}` and `facts.syntax.message` (case-insensitive), else the fallback
     (which names both: "Python stops at line 11: expected ':'."). Item 12b;
   - **agreement**: no `yes`, `right`, `correct`, `exactly`, `sure`, `good` (whole words) when
     `brief.failing` is set and the stated value (`verdict.answerValue`, else your number parser on
     `turn.text`) differs from `failing.expected` or `failing.crashed` → reject (items 11, 15);
   - `brief.mustReply` and `say` null / dropped → the fallback line (never silent);
   - intent `hint` with `brief.hint === null`, or a hint above `brief.hint.level` → reject; an
     accepted hint counts in `hintsUsed` and the ladder;
   - asks for a checklist item already covered (intent `askComplexity` with complexity covered,
     `askWalkthrough` when verified since the last edit…) → reject;
   - the same words (normalised) as any of the last 3 interviewer lines → reject;
   - `encourage` more than once per 180 s → reject;
   - `brief.mandatory` → the brain may only word `fallback.say`: every number, input and line
     reference in it must appear in `say`, else use `fallback.say`;
   - over 2 sentences or 35 words (the AI guard should have caught it) → reject.
   Accepted → `Decision.words = 'brain'`, `intent` set, move from the intent table: ack→`ack`,
   answer→`answer` (no `answerQuestion` effect: the words exist), answerCode→`answerCode`,
   confirm→`react`, probe→`probe`, correct→`restate`, hint→`hint`, goAhead→`goAhead`,
   askComplexity→`askComplexity`, askWalkthrough→`askWalkthrough`, askEdgeCases→`askOtherCases`,
   rephraseLast→`rephraseLast`, encourage→`encourage`. A `react` that asks the next goal sets
   pending to that goal. `rephrase: 'none'` on every v0.3 decision. The floor never blocks a
   `turn` decision (only unprompted moves wait for it). The policy never reads `verdict.heard` (the
   session uses it for the line text); it reads the verdict's classification and `turn.text`.
6. Pending: a reply that asks something sets pending; an answer to pending (`answersPending`, and
   `heardAt` ≥ the pending question's spoken end) closes it and is acknowledged in words.

**2. `brief()`** (new file, e.g. `policy/brief.ts`), pure. Fill every `TurnBrief` field:
`callBrain` false for filler-only, ended, and `done` turns that go to the judge; `pending` with the
exact spoken line and seconds since its playback ended; `answersPending` (finished after that end,
not filler, not a META request); `addressed` (`question`, `codeQuestion`, `checkIdea`,
`clarifyLast`, `willRun`, `done`, `stuck`, `repeat`, `slower`, `timeAsk`, `closedBy: 'ask'`, typed
questions); `mustReply = answersPending || addressed`; `maySpeak` = mustReply, or phase
`discussing` and the turn states an approach or complexity (react to ideas before coding), else
false; `covered` / `missing`; `nextGoal` as one plain sentence; `hint` = next rung only when the
ladder allows one now (stuck, checkIn answered), else null; `facts` (plain sentences, exact
values, in the sentence formats shown in the `TurnBrief.facts` doc): judge result (`passed of
total`, version), first failure with input, expected and the crash (`type`, `message`, line, line
text from the JUDGED code), the referenced lines as they are NOW (`CodeFacts.lines`), missing lines,
the syntax check, constraints already revealed; `failing` (structured: input, expected, crashed;
only while `failingInput` is pending); `fallback` and `mandatory` (true only when the TURN triggers
a fixed move: see the contract doc; asks after `judged`, time lines and wrap-up come from other
events and are always bank lines, by design); `mustReply` also true when a reply owed from the
previous turn was dropped (section 4).

**3. Layer-1 rules and lines** (`lines.ts`; every v0.3 line has 2-3 variants where noted, chosen by
how often that line kind was used; "Good question." is removed everywhere):
- `codeQuestion` → `answerCode` from `facts`: syntax error → "Python stops at line 11: expected ':'."
  (+ "Want to fix that first?"); named line exists and parses → "Line 11 is `if dp[amount] == 999999 :`.
  Python reads it fine." plus, when the last judge crashed elsewhere, "The tests crash on line 10
  with an IndexError, though. What could be out of range there?"; missing line → "Your code has
  only N lines. Which line do you mean?"; no line named → name the crash or the syntax state.
- `checkIdea` → approach agreed and complexity missing → "That makes sense. What are the time and
  space complexity?" (3 variants); complexity covered → goAhead variant; no approach yet → "Tell me
  how you would fill it, step by step." Never "up to you", "Assume", "What do you think".
- `clarifyLast` → `rephraseLast`: a plainer rewording of the last line from a per-move table, or
  the line itself with `replayRate` 0.85. Never `answerClarification`.
- `willRun`, and `done` with a trailing intent ("let me run it first", "before that", "wait") →
  `ack` "Sure, go ahead and run it." (3 variants); no judge.
- Reply-always for answers to `approach`, `walkthrough`, `failingInput`, `optimize`, `otherCases`,
  `checkIn`: acknowledge, confirm, or say what actually happens, then ask again. For `failingInput`
  on a crash: "Okay. On coins = [2], amount = 3, line 10 raises an IndexError, though. What is
  `i - value` there?" style: input + line + exception + a question, never the fix. Parse the
  stated value from `text` ("negative one" → -1, "zero"); **agreement words are banned when it
  differs from `expected` or the code crashes** (yes, right, correct, exactly, sure, good).
- Crash-aware ladder after the judge (`pipeline.ts`): a crash is never phrased "What does your code
  return". Rung 1 (strict): "Let's try {input}. Your code raises an {Type} on line {N} there. Can you
  see why?" Rung 2: adds the line text. Collaborative: names expected too. A different failure
  after a fix starts with progress: "Most tests pass now, 11 of 15." Keep `lastJudge` (stop
  nulling it in `endPipeline`) until a newer version is judged.
- `askApproachFirst` (strict, first substantial code): only when the floor is closed, no approach
  talk was heard (any turn with `approach` set or approach cue words), and as `unprompted`.
- Frustration cue in `text` ("so frustrating", "I give up", "this is stupid", swear words) →
  `encourage` once per 180 s ("No worries, you're close. Take a breath.", 2 variants); no other effect.
- Unprompted moves (askApproachFirst, check-in, stuck hint, scopeCut, timeWarning) set
  `Decision.unprompted` and are never decided while `floorOpen`; re-evaluate on ticks.

**4. `spoken` and `floor`.** `pendingAt` = `spoken.at` of the line that asked (end of playback);
`outcome 'dropped'` (any decision, prompted or not) → that line was never said: a question it asked
was never asked (clear pending; askApproachFirst may come later), a cooldown it started is undone,
and if it was the reply to a `mustReply` turn the reply is still owed: the next turn's brief has
`mustReply: true` until a reply is played. `interrupted` → still said. `floor` sets `floorOpen`.
The old `utterance` event keeps its iteration-1 behaviour exactly (old path and old tests); share
helpers with the `turn` path, but do not route it through it.

## Tests you write (name them after the items: `A5: …`)
Acceptance 2 (policy part: zero interviewer lines and askChips), 4, 5, 6, 7, 8, 9, 10, 11, 12a,
12b, 14, 15, 16, 17 (policy part), 21 (policy part), each on track S (`text` = `turnText(seg,
'heard')`, `info` = `layer1Info(seg, 'heard')`, brain = `scriptedBrainTurn(seg, { code })`) and
track R (`turnText(seg, 'draft')`, `layer1Info(seg, 'draft')`, brain null), driving the policy with
`turn` events and `judged` events from `SUMMARY_V1` / `SUMMARY_V2` (`CodeFacts` built by hand from
the fixture's code and `SYNTAX_AT_464_NO_COLON`; do not import the session's or runner's code). The
lead's integration replay runs the same items through the real session. Unit tests for `brief()` (each field), each guard, each line's
variants, the number parser, and the invariants suite extended to `turn` / `spoken` / `floor`
(no "wrong"; never agreement when the value differs; never silent on mustReply; no unprompted move
while the floor is open; deterministic).
Update the tests that encode the hated behaviour and list each change: `research.test.ts:158-169`,
`before-coding.test.ts:147-154`, `fixtures/scenarioB.ts:114-133` (step 12), `replies.test.ts:103-113`,
`after-done.test.ts:84-119`, `invariants.test.ts:214-226` (moves that carry words now include the
new moves). The lead signs off on exactly these; anything else, ask in your report.

## Do NOT
Call any model, read the clock, or import from `src/ai` (the cue parsing you need for numbers,
fillers and frustration lives in your files). Never write the fix, code, or a technique the
candidate has not named. Never "wrong". Do not touch the session controller's files.

Final report: the README's format.
