# Iteration 2, wave 6 (2026-11-24): what "playing the owner" still found

Read first: `docs/briefs/iter2/wave5.md` (its decisions hold) and the wave-5 check (outside the
repository, `<scratch>` is in your prompt): `<scratch>/iter2/wave5/verify.md` (M1 … M6, m1 … m9,
and the scenario transcripts in section 2; probes and transcripts in `<scratch>/iter2/wave5/v/`).
Also `<scratch>/iter2/wave5/session-review.md`, `policy-review.md`, `ui-review.md` for the minors
that are named below.

Seen by the lead on the device (wave-4 build, hybrid mode, typed): "Yeah, I think I finished.
You can take a look at my code, and let me run it first." got no reply. The cloud brain labelled
it `startCoding` and stayed silent; layer 1 had "Sure, go ahead and run it." ready, but the turn
was not `mustReply`, so the silence stood.

## Decisions by the lead
1. **One cut-off detector.** `src/shared/cutOff.ts` holds the one pure function that says whether
   a text stops in the middle of a sentence. The session's turn assembler (4.5 s wait) and the
   policy (unfinished reading, safety net) both use it, so they can never disagree. "where" and
   "when" at the end are cut off; "with / of / for / about / than" after a verb or inside a
   relative clause are finished, as the policy has it since wave 5. When the continuation of a
   cut-off turn starts within 5 s, the policy reads the two parts as one text.
2. **Layer 1's reply to the candidate beats a model's silence.** When layer 1's own decision for a
   turn is a spoken line and the turn is something said to the interviewer (layer-1 category
   question, codeQuestion, checkIdea, clarifyLast, willRun, repeat, slower, timeAsk, howToSay, or
   done without a judge), the turn is `mustReply`: a silent brain verdict is replaced by layer 1's
   line.
3. **A question the brain asked is owed an answer's reply.** When an accepted brain line ends in
   a question and nothing else is pending, the next non-filler turn within about 20 s is
   `mustReply`, and that state counts as "pending" for hearing a wordless short answer. Layer 1's
   line for it is a short acknowledgement and the next goal's question.
4. **Replies to explanations wait for real quiet.** A reply to a turn that explains (it answers an
   approach / walkthrough / optimize / followUp / selfAssess question, or it is a statement with
   no question pending) starts no earlier than 3.5 s after the candidate's last voice and is
   dropped when voice resumes before it starts; the resumed words continue the same explanation
   (the policy reads the parts together). Direct questions and short answers keep their 1.2 s.
   With headphones, a voice onset of 300 ms or more within 1.5 s of a line's start stops that line
   (today barge-in needs three recognised words).
5. **"Can I explain how I would solve it?" is an offer.** The policy answers "Sure, go ahead." and
   leaves the approach question pending. The clarifier is not asked.
6. **Never the same line twice in a row**, whatever produced it. A repeat is replaced by the next
   variant or by a shorter line with the same facts.
7. **A headset should mean "headphones" is ticked.** Setup shows a one-line hint with a button
   when the microphone or the audio output looks like a headset by its label (after the
   microphone permission exists) and the box is not ticked: with the box ticked the candidate can
   talk over the interviewer and it stops to listen. No auto-tick.

## Packages (paths are exclusive; nobody edits `src/contracts/**`)

### conversation (owns `src/session/**` except `src/session/fixtures/**`, and the new `src/shared/cutOff.ts`)
1. M1 and m1 (decision 1).
2. Decision 2, with the lead's device case as a test (hybrid, the brain silent with kind
   `startCoding` on the "let me run it first" turn → "Sure, go ahead and run it.").
3. M5 (decision 3). M6 (decision 4), with the b2-natural script as a test: no interviewer line
   before the third part ends.
4. M2: "the array is one too short" is a diagnosis, not a return value ("is" alone is not a
   return verb). M3 (decision 6). Decision 5, including: the deflection line is never prefixed
   with "Sure.".
5. m3: a turn that describes steps (fill a table, loop, take the minimum, from zero up) is an
   approach attempt: no re-ask of the approach. m9: a failing-input reply has at most about 25
   words and does not quote a line that was quoted in the last two interviewer lines.
6. m5 / session-review m2, m3: spoken-code leftovers (`return []`, `x in [1, 2]`, `while (…)`,
   `if (a + b) > c:`, f-strings, `t = ""`, `n = 10^5` and `O(n^2)` outside backticks).
   session-review m1: a late first result with several words must not cut the start of the answer
   out of the clip.

### ai (owns `src/ai/**` and `src/shared/**` except `src/shared/cutOff.ts`)
1. M4: the rule in `answerClarification` answers from the notes and the statement:
   largest / biggest / max / highest → the "at most" fact of that noun; "can the coins be zero /
   negative" → the positive-integer fact; "what should I return if it is impossible / cannot be
   made" → the statement's return rule. The rows of `<scratch>/iter2/wave5/v/scen/clar.txt` are
   the tests. The deflection stays only for questions the notes and the statement do not answer.
2. The two complexity leftovers: "time and space are both O(n)" and "O(n) for time and O(1) for
   space".
3. The cloud prompt knows the stale-crash rule (wave 5 decision 6): when the facts say the code
   changed since the last test run, the reply does not ask about that run's crash and offers to
   run the tests again. Keep the prompt change small; add it to the brain evals as a case.

### ui (owns `src/ui/**`)
1. Decision 7 (the headset hint on Setup). A pure label test (headset, headphone, earphone,
   earbud, buds, airpods, and common headset product names) with its own unit tests; the device
   list comes from `navigator.mediaDevices.enumerateDevices()` and is empty without permission:
   then no hint.
2. ui-review m1 … m3 of wave 5: "can help pick"; the private card must not say "What you say and
   type stays here" right after "your code is sent once to the cloud" without making the two
   agree; `MicBar` and `cloudMode`.

## Rules
- Every change with a test that fails before it. Do not weaken or delete tests.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
