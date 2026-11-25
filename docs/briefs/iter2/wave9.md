# Iteration 2, wave 9 (2026-11-25): what the owner's spoken retest showed

Base: the commit that adds this file (on top of `420acaf`). The owner did the first spoken retest
of v0.3 (hybrid mode, headphones, cloud voice, coin-change, 7 min 41 s) and called the result
disgusting to listen to. The record is outside the repository: `<scratch>/iter2/wave9/timeline.txt`
(`<scratch>` is in your prompt). Read it first. It lists every transcript line and every model
call with its brief and verdict. **Never copy the candidate's sentences into the repository.** Tests
use short generic phrases such as the ones quoted in this file.

What worked: hearing (Gemini Nano) was close to what was said for normal speech; cloud replies
came in 1.2 to 1.9 s; the code passed 15/15.

What went wrong, in the order it happened:
1. 03:32. The candidate answered the complexity question in full, in words (time as a spoken
   product, "amount multiply the number of coins"; space as O(n) in the amount). The interviewer
   said "Okay, let's see it in code. We'll come back to complexity." The rule classifier read no
   time value, so layer 1 prepared the parking line as the safety net; the cloud verdict carried
   `time: "O(amount * coins)"`, `space: "O(amount)"` and copied the safety-net line word for word.
2. 04:04 and 04:50. Two cloud calls timed out (2.8 s) on turns where the candidate was narrating
   code and the brief said `mustReply: false, maySpeak: false`. Two misses switched the cloud off
   for 60 s.
3. 05:23. The candidate ran the code, it passed, they said so. Nothing was said back.
4. 05:26. With the cloud off, the candidate asked whether there was another problem. That went to
   the rules and got the line for an unclear detail of the problem: "I'd take the simplest reading. What would you
   assume?"
5. 05:34. The candidate asked what that line meant and got the same sentence again, word for word.
6. 06:06. On the follow-up question the candidate said they wanted to think about it. The brief
   said `mustReply: true, answersPending: true`; the cloud timed out; "Okay, go on." was said.
   23 s later, with no candidate turn in between, the interviewer said "Good. That's enough, you
   don't have to code it." and asked the next follow-up.
7. 07:16. A request for a hint on the second follow-up got "Good. That's enough, you don't have
   to code it."
8. A 43 s turn was heard by Nano for its first 30 s; its tail in the transcript and in the brain's
   input is the recogniser's rough draft.

## Decisions by the lead

1. **A complete complexity answer is treated as complete.**
   - ai: the rule classifier reads a spoken product as a time complexity: "amount multiply the
     number of coins", "amount times the number of coins", "n times m", "n multiplied by m",
     "O of n times m", "the number of coins times the amount", with or without "O". The value has
     the same form the classifier gives today for "O(n * m)".
   - policy: a verdict whose words are the brief's own safety-net line (the same text after
     trimming, case and final punctuation) has no words of its own. Its `time` and `space` values
     are still used when the turn answers a pending complexity ask and they are valid by the
     existing check; layer 1 then decides the line again with the merged values. Nothing else of
     such a verdict is merged. With both values known the reply confirms and moves on (the
     existing go-ahead lines); "We'll come back to complexity." is never said to an answer that
     gave both.
2. **The cloud is asked when its words can be used, and only then can it be switched off.**
   (session, `brain.ts` and its callers)
   - A turn whose brief has `mustReply: false` and `maySpeak: false` is not sent to the brain.
     First confirm in the code that a verdict on such a turn cannot change what is said or the
     state (wave-8 decision 1 says a verdict without usable words is no verdict). If you find a
     path where it can, keep that call, do not count its miss, and report the path.
   - A miss counts toward `missesBeforeSwitch` only on a turn with `mustReply` or `maySpeak`.
   - While the cloud is switched off, a turn with `mustReply: true` or `addressed: true` still
     tries the cloud with the normal deadline. Only optional turns skip it until the retry time.
   - Two of the three misses in the record say "cancelled". Find what cancelled them. A call the
     app itself cancels (a newer turn, End) is never a miss.
3. **A question that is not about the problem never gets the "simplest reading" line.** (policy)
   - That line is only for a question about the problem's rules that the notes do not cover.
   - Flow questions get their own layer-1 lines and are `mustReply` (so hybrid tries the cloud
     first): "do you have another problem", "what's next", "what now", "are we done", "is that
     all", "anything else", "should I move on". Before the code is submitted: "Not yet. When
     you're happy with this one, say "I'm done" and I'll check it." In the follow-up phase with a
     question open: the open question again in its short form. After the last follow-up: the
     self-assessment question.
   - "What do you mean?" never gets the sentence it asks about again. After the "simplest
     reading" line: "The problem statement doesn't say, so it's your call. Tell me what you'll
     assume and carry on." For any other line with no plainer wording: one short paraphrase built
     from the line's move, or the line once more, slower, only when the candidate asked to hear
     it again ("say that again", "repeat that").
4. **The follow-up phase listens.** (policy)
   - Only an answer with content closes a follow-up: at least eight words that are not filler, or
     an accepted verdict that says the turn answers it. A hold ("let me think about it"), filler,
     a request for a hint, "I'm stuck", a question and "what do you mean" are not answers.
   - A hold gets no line and is not `mustReply`; the wait for the answer starts again when the
     hold ends.
   - Find what closed the follow-up 23 s after "Okay, go on." with no candidate turn, and change
     it: after a hold the candidate may think in silence for 45 s; then one check-in ("Take your
     time. Would a hint help?"); the ack line is never said to silence.
   - A hint request on a follow-up gets a hint: the follow-up's own hint when the problem data has
     one, else one sentence that says what changes ("Think about what changes in your table when
     you count the ways instead of the fewest coins." is the shape; build it from the follow-up's
     data, do not hard-code coin-change). "I don't know" keeps today's leave line.
5. **A run that passes is noticed.** (policy; session only if the policy lacks the event)
   - The reliable signal is the run result, not the words (the words were misheard). When a run
     passes every visible example for the first time for the current code and the candidate does
     not say "I'm done" within 8 s of quiet after it, the interviewer says once per code version:
     "That passes the examples. When you're happy with it, say "I'm done" and I'll check it
     against my tests." Not while the candidate is speaking; not after "I'm done"; not in a
     format where running is off.
   - "It works", "it runs correctly", "that should be it", "I think that's it" said while coding
     with code in the editor get the same line when no run has passed yet in the shorter form
     "Okay. When you're happy with it, say "I'm done" and I'll check it."
6. **A long turn is heard whole.** (session, hearing)
   - First find how the clip is chosen today when a turn is longer than `hearing.maxClipMs`.
   - Hear a long turn in consecutive clips of at most `maxClipMs`: a clip is sent to hearing as
     soon as it is complete, in the background, so closing the turn waits only for its last clip.
     The turn's text is the clips' texts joined in order; a clip that missed falls back to the
     draft for its own span only.

## Packages (paths are exclusive; nobody edits `src/contracts/**`)

### policy (owns `src/session/policy/**`)
Decision 1 (policy part), 3, 4, 5. Tests: each numbered item above as a scripted policy test with
generic phrases; the wave-8 rule still holds (for every silent or refused verdict the decision
equals the decision with no brain). If you need an event or a field the policy does not get
today, do not edit the contract or the session: say exactly what you need under "Requests" and
build the policy side behind it.

### ai (owns `src/ai/**`)
Decision 1 (classifier part), with a table test of spoken complexity answers (products, sums,
"linear in the amount", the forms that work today must keep their values). Add one labelled eval
case for `interviewerTurn`: a complete spoken complexity answer with the parking line as safety
net must not be answered with that line. Do not change prompts in this wave.

### session (owns `src/session/**` except `src/session/policy/**` and `src/session/fixtures/**`)
Decision 2 and 6. Tests with the fakes: the three bullets of decision 2 (a 2.8 s miss on a
narration turn does not switch the cloud off and is not even called; a must-reply turn during the
off window still calls the cloud; a cancelled call is not a miss); decision 6 with a 43 s turn
(two clips heard, joined text, the close waits only for the second clip; the first clip missing
gives draft text for that span only).

## Rules
- Every change with a test that fails before it. Do not weaken or delete tests; when a test
  encodes behaviour a decision above retires, change it and list it in your report.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
- Do not change git state. Write the full report to `<scratch>/iter2/wave9/<package>-fix.md`:
  what you changed (file:line), the tests added, tests changed and why, requests to the lead, and
  a backlog list of anything else you saw.
- Run `npx tsc --noEmit` and the tests of your package before reporting, and say what you ran.
