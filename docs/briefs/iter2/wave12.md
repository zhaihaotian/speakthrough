# Iteration 2, wave 12 (2026-11-26): the model's reply is spoken, the interviewer ends the interview, every turn is coached

Base: `4ecbd4a` (wave 11) plus the lead's uncommitted contract edits (`git diff src/contracts`).
Nothing is committed until every package is done, so `npx tsc --noEmit` shows errors in other
packages while you work: look only at the errors under your own paths.

Private evidence (the owner's words; never copy a candidate sentence into the repository, tests use
short generic phrases): `<scratch>/iter2/wave12/evidence.txt` (timeline and every model call) and
`calls-1027.txt`, `calls-1244.txt`, `calls-1442.txt`, `calls-followup.txt`, `calls-wrapup.txt`
(the full brief and verdict of the calls around each failure). `<scratch>` is given in your prompt.

## Why: the owner's second spoken retest (23 minutes, hybrid, build `4ecbd4a`)
The owner swore at the interviewer in the middle of it. What the record shows:

1. **Silence where the cloud model had written the right reply.** Five turns in a row ended with
   the system line or nothing:
   - The candidate said they thought they had finished and asked whether it was right. The model:
     `kind: done`, "Yes, that looks correct. Let's check it against hidden tests." `supervise.decide`
     returned `rejected: 'judge'`, `onTurnEvent` took that for "no usable words", layer 1 alone read
     the turn as a question, the turn went `unanswered`, the retry gave the same words, system line.
     Nothing ran. The same happened to their next two turns.
   - The candidate explained the optimal approach during the coding phase. The model: "That is
     right … go ahead and write it." Refused twice by `go-ahead without a time claim`. System line.
   - The candidate asked how to find something (a request for help). The model answered with intent
     `hint`; the AI guard removed the words four times (`reads the notes out`). System line.
   - The candidate, angry, demanded a reply. Layer 1 read it as thinking aloud (`maySpeak: false`),
     so the model's reply was dropped.
2. **Replies that were wrong because of the brief.** `comesNext` was read out twice as the reply
   ("When you say you are done, we check hidden tests, then follow-ups."). "Is it correct?" right
   after an idea was answered with "it passes the visible examples". A wrong follow-up answer was
   confirmed because the goal said "confirm it". "Did I code it right?" on a follow-up got "No
   worries, that follow-up was a tricky one" because the goal said "leave it". The bank
   self-assessment line came 9 s after the model had asked a probing question. In the wrap-up the
   model asked for more test cases (goal `otherCases`), and after "did we finish?" and "yes, we are
   done" nothing ended: the owner pressed End.
3. **Hearing.** Short turns were misheard by Gemini Nano while the draft was right; one English
   turn was labelled Chinese (a Chinese-help card with Japanese text appeared); the Chinese help
   heard one technical word as three different sound-alikes and gave unrelated English.
4. **Report.** Three "say it better" items for 23 minutes. The owner wants every turn: what I
   meant, and a better way to say it. "Edge cases covered" was not understood, and it showed "not
   covered" although edge cases were discussed (the model labelled two turns `edgeCase`).

## Principle
The cloud model read the turn; the rules did not understand it. From this wave on: **a reply the
model wrote is spoken unless it is harmful, and the model's reading of the turn moves the
interview.** Layer 1 keeps the clock, the hidden tests, the hint ladder's contents, the phase
bookkeeping and the hard safety rules. It no longer vetoes a reply for style, order or its own
reading of who is addressed.

## Contracts (done by the lead; read the diff)
- `PolicyEvent 'turn'.finalAttempt`, `TaskIO.interviewerTurn.in.final`, `BrainIntent 'close'`.
- `CHECK_LABELS.edgeCases` = "Edge cases named", new `CHECK_HELP`.
- `howToSay` input `zh`, `problemTitle`, `vocabulary`, output `meant`; `SPOKEN_TEXT_TASKS`;
  routing `howToSay: PREFER_IN_CLOUD`. `howToSay` left `PRIVATE_TASKS`.
- New task `coachTurns`, `RunOpts.consented`, `TurnCoaching`, `CoachedTurn`,
  `Report.turnCoaching`, `Report.coachingSource`; `coachTurns` is in `PRIVATE_TASKS`.
- `TranscriptLine.heardLocal`.

## Decisions: policy (`src/session/policy/**`)
P1. **`judge` is acceptance.** When the decision with the model's classification carries effect
    `judge`, that decision stands (the hidden tests run, the note line appears, the model's words
    are not said). It is never a reason to leave the turn unanswered.
P2. **Three classes of guard** (`guardReason`), cloud verdicts in hybrid:
    - *Dropped* (no longer guards): `may not speak` (the model decides whether it is spoken to;
      `maySpeak` stays in the brief as layer 1's guess), `go-ahead without a time claim`,
      `go-ahead out of place`, `go-ahead that asks the complexity`, `complexity asked twice`,
      `encourage cooldown`, `says wrong`, `yes before a no`, `syntax error not named`,
      `asks a new question where none is wanted`.
    - *Soft* (refused once with the reason, so the session asks again; on `finalAttempt` the words
      are USED): `turn cut off mid-sentence`, `tests already ran`, `quizzes a crash the edit removed`,
      `asks for the fix they stated`, `complexity covered`, `walkthrough covered`,
      `edge cases covered`, `repeats a recent line`, `repeats a recent question`, `too long`.
    - *Hard* (never spoken): `role confusion`, `agrees with a value that differs`,
      `mandatory facts missing`.
    The state must follow the words that were said (a go-ahead closes the open approach question
    even when the complexity was not stated; a question the words ask becomes the pending question).
    With `rulesMaySpeak` absent or true (no model engine) nothing changes.
P3. **A hint the model wants is granted.** A verdict with intent `hint` (or whose words the AI
    layer removed with a `reads the notes` / `names a technique` note) on a turn where no hint was
    allowed: the turn is left unanswered once with a reason that says a hint is coming, and the
    brief of the next attempt for the same turn allows the next rung of the ladder (or the
    follow-up's hint in the follow-up phase). Accepted words then count as that hint
    (`hintLevel`, `hintsUsed`). No rung left: the goal is to ask what they have tried.
P4. **Follow-ups.** Accepted words that end in a question keep the follow-up open: no
    `followUps.nextAt` timer, no bank line, until that question is answered or 45 s pass with no
    turn. The brief of a follow-up turn carries the follow-up's `goodAnswer` as a fact for the
    model only ("Key points of a good answer (never read out): …"). Goals become honest:
    `closeFollowUp` = say plainly whether the idea works; if it misses a key point, say which in one
    sentence or ask one question that shows the gap. `leaveFollowUp` only when the candidate says
    they cannot answer. A question about the candidate's own code or "am I right?" during a
    follow-up is answered, never deflected.
P5. **The wrap-up ends by itself.** Order: self-assessment, "any questions for me?", goodbye. In the
    wrap-up no goal asks a technical checklist question (`otherCases`, complexity, walkthrough);
    a question the candidate asks is answered and the wrap-up step stays open. Accepted words with
    intent `close` finish the interview (effect `finish`, the words are the last line). When the
    "questions" step is open and the candidate has nothing more (says no, thanks, asks whether it
    is over), the goal is `finish`; with no usable model words on the final attempt the bank
    closing line is said (a scripted moment). A wrap-up with nothing pending and no turn for 60 s
    ends with the bank closing line.
P6. **`comesNext` and the goals cannot be read out as a reply.** `comesNext` is written as notes
    to the model about the situation ("They have a working brute-force solution; the natural next
    step is to ask whether they can do better."), never as a sentence addressed to the candidate,
    and names the natural next step from the state (working but not optimal: ask for better;
    passes the examples and they sound finished: treat it as done and check it; code not run yet:
    suggest running it). `GOAL.flow` = "tell them their next step in your own words; never recite
    the process". A check of an idea right after they explained it is about the idea, not the
    last run.
P7. **Edge cases on the checklist.** A turn the model labels `edgeCase` (or with `edgeIds`) in
    which the candidate names at least one unusual input records `edgeCases` (`by: 'interviewer'`
    when it answers the interviewer's question about cases).
P8. Tests: every guard test of a dropped guard is deleted and listed; soft guards get a test for
    both attempts; add the retest's five silent turns as tests in generic words (each must end with
    words or the judge effect); the wave-10 tests of `unanswered` for hard guards stay.

## Decisions: session (`src/session/**` except `policy/`)
S1. The last attempt of `routing.brain.attempts` calls the model with `final: true` and dispatches
    the turn with `finalAttempt: true`. Every attempt uses a fresh `policy.brief()` (P3 changes the
    brief between attempts).
S2. **The brain's reading becomes the line's text.** After an accepted or silent verdict of a
    spoken turn, when `verdict.heard` is non-empty, differs from the line's text and is plausible
    (its word count within 0.6 to 1.6 times the longer of draft and heard text), the transcript
    line's `text` becomes `verdict.heard` and `heardLocal` keeps the on-device text. The report and
    the coaching read the corrected text.
S3. Effect `finish` with a line: the line is spoken to its end, then the session ends exactly as
    the End button ends it (the report flow starts).
S4. **Chinese.** An English turn is never treated as Chinese: outside the hold key, a turn is
    `zh` or `mixed` only when the heard text has Han characters AND the English draft has fewer
    than three Latin words; otherwise the draft stands as English. The hold-key path passes the
    recogniser's Chinese text (`zh`), the problem title and the vocabulary to `howToSay` and stores
    `meant` as the entry's Chinese. Empty input keeps today's "did not catch that" line.
S5. **Coaching.** When the report is built: candidate lines with at least four words (at most 60,
    each clipped to 400 characters, `before` = the interviewer line before it, clipped to 200) go to
    `coachTurns`: with the report upload approved `{ consented: true }` in parallel with
    `finalReport`; declined or offline, the same call without it (on the device). The report waits
    for it up to 25 s; a later answer is dropped. Result: `report.turnCoaching` (with `said`,
    `atSec`) and `coachingSource`; failure: `[]` and `null`. `cloudNote` names the coaching when it
    went to the cloud.
S6. Tests for each; the testkit's fake brain learns `final`.

## Decisions: ai (`src/ai/**`)
A1. **Cloud brain prompt** (`brainPrompt.ts`, cloud leg only; the device leg stays): the BRIEF is
    the supervisor's notes, not orders. The model decides whether it is spoken to (stay silent
    while they think aloud, narrate code or take time; reply when they ask, ask for confirmation,
    or demand an answer, even rudely: then stay calm and answer the question behind it). `kind:
    done` = they say they are finished or ask you to check finished code. `intent: close` only in
    the wrap-up. A request for help with no hint allowed: intent `hint` with a question about what
    they tried (the supervisor may then allow a rung). Follow-ups are judged honestly against the
    key points. "Next goal" that does not fit what they said is ignored. `comesNext` is never
    recited. "Draft" and "Heard" are two recognisers of the same speech; `heard` is the most
    plausible reading given the code and the conversation, taking either one's words.
A2. **Content guards and `final`.** Hard notes still remove the words (code or the fix, the hidden
    notes or an unnamed technique, speaking as the candidate, agreeing against the facts, swallowed
    JSON). With `final: true` every other finding is written to `guardNote` and the words stay.
    A hint that says what the allowed rung says is never "reading the notes".
A3. **`howToSay`** may use the cloud on any machine (`SPOKEN_TEXT_TASKS`, mode PREFER_IN_CLOUD
    through Firebase AI Logic hybrid inference, Gemini Nano when the cloud does not answer). New
    prompt: the recogniser's Chinese may hold sound-alike errors; guess the intended words from the
    sound, the problem and the vocabulary; return `meant` (the Chinese as understood), `say`, `alts`.
A4. **`coachTurns`.** Cloud leg: one call, JSON list `{ id, meant, better, why }`, only turns worth
    improving, `better` in natural spoken English at the candidate's level, never about accent,
    speed or the technical content. Device leg (Gemini Nano through the SDK's on-device mode): a
    few turns per call, in sequence, stopping at the caller's signal. `consented` lifts the
    private-data clamp for that call only; without it the cloud is refused.
A5. Evals: the retest's moments in generic words for `interviewerTurn` (finished-and-asks, idea
    check, "what is next" after brute force, help request without a hint, wrong follow-up answer,
    wrap-up close, angry demand), and small labelled sets for `howToSay` (sound-alike Chinese) and
    `coachTurns`.

## Decisions: ui (`src/ui/**`)
U1. Report: "Say it better" shows `turnCoaching` when present: per turn the time (▶), "You said",
    "You meant", "Better", the reason; the first eight open, "Show all N" for the rest; the header
    says who wrote it (cloud or this device). Without `turnCoaching` the old `sayItBetter` list
    shows. The fluent walkthrough is retitled "A model explanation of the solution" and comes after
    it. Copy-as-Markdown includes the coaching.
U2. Checklist rows show `CHECK_HELP` under the label in the report, and as the hover text in the
    room's checklist card.
U3. Setup's "How the interviewer runs" says the text of a Chinese help request also goes to the
    cloud model. Every sentence true (repository rule 9).
U4. An old record without `turnCoaching` opens unchanged (one test).

## Decisions: lab (`src/lab/**`, dev only, never in the production build)
L1. `src/lab/VoiceLab.tsx`: a page where the owner compares speech recognisers on their OWN voice.
    The lead wires it at `?lab=voice` (dev only). See the lab agent's prompt for the details.

## Lead (`src/contracts/**`, `src/app/**`, `e2e/**`, `docs/**`, `README.md`, `CLAUDE.md`)
Contracts (done), the `?lab=voice` route, the replay tests, the e2e test, the documents.

## Rules
- Paths are exclusive. Nobody but the lead edits `src/contracts/**`, `src/app/**`, `e2e/**`, docs.
  If you need a contract change, say exactly what under "Requests" and build your side behind it.
- Do not weaken a test of behaviour that stays. Every deleted test is listed with its reason.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
- Do not change git state. Write the full report to `<scratch>/iter2/wave12/<package>-fix.md`:
  what changed (file:line), tests deleted, moved and added, what you ran, requests to the lead.
- Before reporting: `npx tsc --noEmit` shows no error under your paths, and your package's tests
  pass (`npx vitest run <your dirs>`). Say what you ran and the counts.
