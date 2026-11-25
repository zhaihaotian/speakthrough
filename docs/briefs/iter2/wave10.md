# Iteration 2, wave 10 (2026-11-25): the model writes every reply

Base: the commit that adds this file (on top of `60ba270`, wave 9). Read first:
`docs/briefs/iter2/wave9.md`, and outside the repository (`<scratch>` is in your prompt):
- `<scratch>/iter2/wave9/timeline.txt`: the owner's spoken retest (private: never copy the
  candidate's sentences into the repository).
- `<scratch>/iter2/wave9/review.md`: the independent review of wave 9 (2 blockers, 4 majors, 12
  minors; every one is a layer-1 wording or pattern that breaks on another natural phrasing).
- `<scratch>/records/w9-proto1-typed.json`: a typed replay on the real cloud with a prototype
  prompt that no longer shows the model the safety-net line.

## Why
The owner read the retest and decided: the content of the `rule` and `bank` replies is not
acceptable, and patching patterns will not make it so ("there should be no rule-based reply").
The voice is not the problem. Two facts found the same day support this:
- The cloud prompt tells the model to end with the safety-net line's question and to say that
  line "with nothing better". In the retest 3 of 3 cloud replies that had a safety-net line
  copied it. So even with the cloud up the candidate mostly heard layer 1's wording.
- With the prototype prompt the same moments got replies in the model's own words that fit what
  was said ("That is correct. Whenever you are ready, please go ahead and start writing the
  code." after a complete complexity answer; "There is no second problem. We stay on this one
  …" for a question about another problem). Every bad line of that run came from a timeout
  that fell back to layer 1.

The project is now on the paid Gemini tier. Measured after the switch: 14 of 14 cloud replies in
1.1 to 1.8 s (the free tier that morning: 4 of 9 timed out at 2.8 s).

## Decisions by the lead

1. **In hybrid mode layer 1 does not word a reaction to what the candidate said.** The contracts
   carry this (already edited by the lead): the turn event has `rulesMaySpeak`, the decision has
   `unanswered`, the brief has `comesNext`, and `routing.brain` has `hedgeAfterMs` (1500) and
   `attempts` (2). Read their comments in `src/contracts/interview.ts` and `config.ts`.
   - Layer 1 stays the state machine, the guard of the model's words, and the source of every line
     that is not a reaction: the opening, lines driven by the clock or by an event (check-ins,
     time warnings, the passing-run line, the judge's results, asking a follow-up), a replay of a
     line that was already said, and a line whose facts come from the judge (`brief.mandatory`).
   - Private mode is unchanged in this wave (`rulesMaySpeak` absent or true).
2. **No usable model words means nothing is said, and the turn is not consumed.**
   - policy: with `rulesMaySpeak: false`, when layer 1 alone would say a line as its reaction and
     there are no usable model words (no verdict, a silent verdict, words a guard refused), the
     decision is `unanswered: true`: `say` null, no effects, and the state exactly as before the
     event (prove it with a deep-equal test). When layer 1 alone would be silent, the silent
     decision is made as today. The exceptions of decision 1 keep today's behaviour, and so does a
     decision that carries the `judge` effect.
   - A verdict that says silent on a turn where layer 1 alone would speak is `unanswered` the
     first time. The session asks again; if the model is silent again and the turn is not
     `mustReply`, the silence stands (the model read the turn twice), and the turn is consumed
     with layer 1's state changes but no line. The policy needs a way to be told "second time":
     if the event needs a field for that, ask the lead; until then use the same turn id seen
     twice.
   - The wave-9 rule "a reply equal to the safety-net line is decided by the rules alone" must not
     produce a bank line when `rulesMaySpeak` is false: the model no longer sees that line, so
     equal words are its own and are judged by the guards like any other.
   - Invariant test (the random-session generator): with `rulesMaySpeak: false` no decision for a
     turn event has `words: 'bank'` (or absent) together with a non-null `say`, except the listed
     exceptions. In private mode the wave-8 matrix holds as before.
3. **The session asks again instead of falling back.** (session)
   - It sends `rulesMaySpeak: false` with every turn event in hybrid mode while a model engine
     can be asked for this interview, and true when none can (private mode; every engine gone).
   - An `unanswered` decision: nothing is spoken, the "Interviewer is thinking…" state stays, and
     the session makes the next attempt for the same turn, `routing.brain.attempts` in total. When
     the last attempt is unanswered too: one system line in the transcript ("The interviewer
     could not answer in time. Carry on, or say it again."), nothing spoken, and the turn is left
     so that the candidate's next turn is joined with it (the mechanism of a dropped reply). If
     the candidate starts to speak during the attempts, stop them (an abort, never a miss) and let
     the join happen.
   - A cloud attempt is hedged: when the request has not answered after `hedgeAfterMs`, the same
     request is sent again; the first usable answer wins; both end at `cloudDeadlineMs`. One
     attempt is one miss at most and one privacy row.
   - A turn that needs no reply (`mustReply` and `maySpeak` both false) gets one request, no
     hedge, and never delays a later turn: when a newer turn closes, that request is aborted.
   - Review M1: with `routing.deviceBrain` true, a must-reply turn while the cloud is switched
     off is answered by the device as before wave 9.
   - Review minors about clips (End with a turn open; a word lost or doubled at a cut): fix what
     is cheap, list the rest.
4. **The prompt lets the model write.** (ai)
   - The cloud prompt no longer shows the safety-net line's words. Take the prototype as the
     starting point (`~/.cache/speakthrough-evals/src/ai/tasks/brainPrompt.ts`, read only): the
     five numbered cases, "Next goal is where the interview should go; the words are yours",
     never repeat the last line, never ask again for what the checklist has, and a hint request
     with no hint allowed gets a kind "tell me what you have tried". Print `brief.comesNext` (when
     absent, a sentence by phase as in the prototype). Only for `brief.mandatory` show the line as
     "Facts you must include".
   - The guards stay. Labels stay. The device prompt is out of scope.
   - The message of a miss caused by the ai layer's own deadline says "no answer within N ms",
     never "cancelled".
   - Evals: the labelled moments must describe the new behaviour. Where an expectation required
     the safety-net line's question, require its goal instead. Add moments with generic wording
     for: a question about what comes next while coding; "what do you mean?" after an answer; a
     hold on a follow-up (silent); a hint request on a follow-up with no hint allowed; "it runs"
     after FACTS say the last run passed; a short correct follow-up answer that ends with "would
     that work?". Do not call real models: the lead runs the cloud evals on the device.
5. **State follows the model's reading when its words are used.** (policy)
   - A follow-up is closed by an accepted verdict only when it says the turn answers the open
     question and the turn has content; never by kind `stuck`, `question`, `clarifyLast`,
     `thinking`, or a hint request (review B1, M4).
   - A flow question answered by the model never runs the clarification effect (review B2).
   - `comesNext` says what follows from the current state: hidden tests on "I'm done", how many
     follow-up questions are left, that there is no second problem, the wrap-up.
   - Review M3: the passing-run line is not said when the interviewer said any line since that
     run or a question is open.
   - Review B1, B2, M2 in private mode (the rules' own wording for other phrasings): fix what is
     cheap; list the rest. Private mode is not the default and is decided separately.

## Packages (paths are exclusive; nobody edits `src/contracts/**`, `src/app/**`, `src/ui/**`)
- **policy**: `src/session/policy/**`. Decisions 1, 2, 5.
- **session**: `src/session/**` except `policy/**` and `fixtures/**`. Decision 3.
- **ai**: `src/ai/**`. Decision 4.

Tests in `src/app/**` that assert a bank line after a cloud miss in hybrid mode will fail: report
each with its name and what it should assert now; the lead changes them.

## Rules
- Every change with a test that fails before it. Do not weaken or delete tests; when a test
  encodes behaviour a decision above retires, change it and list it with the reason.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
- Do not change git state. Write the full report to `<scratch>/iter2/wave10/<package>-fix.md`:
  what changed (file:line), tests added and changed, what you ran, requests to the lead, backlog.
- Run `npx tsc --noEmit` and your package's tests before reporting, and say what you ran.
