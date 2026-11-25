# Iteration 2, wave 8 (2026-11-24): hybrid is never quieter than private, and a stopped line comes back

Base: the commit that adds this file (on top of `41a3681`, wave 7). Read first:
`docs/briefs/iter2/wave7.md` (its decisions hold) and the wave-7 check outside the repository
(`<scratch>` is in your prompt): `<scratch>/iter2/wave7/verify.md` (B1, M1 … M6, m1 … m9, and the
scenario transcripts in section 2). Its probes are in `<scratch>/iter2/wave7/v/fin/` (read and
copy, never edit in place, never write output there).

This is the last wave before the owner's spoken retest. Do the items below and nothing else;
put anything else you see under "Backlog" in your report.

Why these items: four waves of fixes each closed one way a model verdict could leave the
candidate without a reply, and each check then found the next one. The decisions below close the
class instead of the case.

## Decisions by the lead
1. **A verdict that does not give usable words gives nothing.** When the brain's verdict is
   silent (`act` is not `reply`, or `say` is null), or its words are refused by a guard, the turn
   is decided exactly as layer 1 decides it alone: layer 1's own reading of the turn (the turn's
   own info), layer 1's own line or silence, layer 1's own state changes. The verdict's kind,
   approach, complexity and `answersPending` are not used in that case. A verdict whose words are
   accepted is used as today (its classification too). So in hybrid mode a turn is never quieter
   than the same turn in private mode, and one wrong label on a silent verdict cannot move the
   interview (B1: a silent `approach` label on a cut-off turn made layer 1 thank the candidate for
   a walkthrough and ignore the real explanation; M1: an unasked approach and complexity got no
   "go ahead and code it"). `layer1Owes` and the trial run of wave 7 become this one rule.
2. **A layer-1 line that ends in a question is owed its answer's reply** (M3). Wave 6 decision 3
   holds for every interviewer line that ends in a question and leaves no pending ask (a hint's
   question, "Which part are you unsure about?", a check-in follow-up): the next non-filler turn
   within about 20 s is `mustReply`. Layer 1's line for it: a short acknowledgement plus the next
   useful step (after a hint: "Okay. How would you use that in your code?"), never the same hint
   again.
3. **A hold is not the rest of an explanation** (M5). When the part that continues a dropped
   reply is only a hold ("hmm let me think about it", "give me a second"), the turn is read as
   the earlier part alone: the reply that was dropped is decided again and said after the quiet,
   and "Okay, go on." is never said to a turn whose last part is a hold.
4. **The same question is not asked three times into a halting explanation** (M4). While the
   approach question is pending, a turn of ten or more words that describes data or steps
   ("assume we have an array …", "dp[0] is 0 because …") is an attempt in progress: no re-ask;
   at most a "Go on." after the cut-off quiet. The repeat check compares lines with the opener
   removed ("Okay.", "So,", "Right.", "Sure.") and also looks at a line that was dropped.
5. **A line stopped by a sound that was not speech is said again** (the cough; wave-7 session m5,
   backlog 13). With headphones, a voice onset stops a line. When no recognised word follows
   within 2.5 s of that stop (no interim and no final text), the line is said again from its
   start, once, and on that second playing only recognised words can stop it. The policy hears
   of the line once, with its final outcome (`played` when the second playing ended). The note
   "You started talking, so the interviewer stopped. …" is shown only when words followed, and
   never for a line that counts as dropped (m6). This holds for every line, not only replies to
   explanations: a keyboard or a breath must not cost the candidate a reply.
6. **Longer pauses get a longer wait** (M6). The reply to an explanation waits 5 s of quiet (not
   3.5 s) when the explanation follows the offer ("Sure, go ahead.") or when a pause of 2.5 s or
   more was already seen inside it; after a join it waits the longest pause seen so far plus 1 s,
   at least 5 s and at most 6.5 s. Short answers and direct questions keep their 1.2 s.
7. **A spoken question has no question mark** (M2). The rule classifier reads "can coins repeat",
   "do coins repeat", "are the coins sorted", "is zero allowed" as questions: an auxiliary
   (can, could, do, does, did, is, are, will, would, should, may) followed by a noun phrase at the
   start of the turn, and every wording the reuse rule knows. "Can do it with a table" and "is
   one too short" are not questions. Typed and spoken text give the same category.
8. **"Once more." is for a request to repeat** (m1). A different wording of a question that was
   already answered gets the plain fact, with no lead that says the candidate asked twice.

## Packages (paths are exclusive; nobody edits `src/contracts/**`)

### policy (owns `src/session/policy/**`)
1. Decision 1. Tests: for every candidate turn of the evidence replay and of the verifier's
   scenario f and f3-coding scripts, and for each silent or refused cell of the wave-7 matrix
   (silent with kind startCoding / thinking / answer / approach, reply with `say` null, reply with
   the previous line, reply with 60 words), the decision (line, pending ask, phase, checklist)
   equals the decision with no brain at all. The wave-7 verifier's B1 transcript: the 128 s turn
   with a silent `approach` verdict → no "Okay, thanks for taking me through it." at 163, and the
   explanation 189-247 gets its reply. M1's script → "Sounds good. Go ahead and code it.".
   Guard: accepted words with a wrong kind are still used.
2. Decision 2, with the verifier's hint script (`w7/out/hint-*`): the answer to the hint's
   question gets a line within the normal reply time in private and in hybrid with a silent
   brain; "yes that is right" to it gets a line too.
3. Decision 3, with the verifier's `f3-pend-cont` script: the failing-input question is heard
   after the hold, and the diagnosis that follows gets the DIAGNOSED line.
4. Decision 4, with the forced-silent replay between 134 s and 189 s: at most one re-ask, and no
   two lines there that are the same after their openers are removed.

### session (owns `src/session/**` except `src/session/policy/**` and `src/session/fixtures/**`, and `src/shared/cutOff.ts`)
1. Decision 5. Tests with the gated fake microphone: headphones on, a 400 ms wordless voice
   0.3 s into (a) a reply to an explanation, (b) the answer to a direct question, (c) the opening
   line → the line is heard in full within about 4 s of the stop, the policy gets one `spoken`
   event for it (`played`), no note. A second wordless voice during the second playing does not
   stop it. With words after the stop: as today (dropped and joined for a yielding line,
   interrupted for the others, note shown only for interrupted). A line stopped because the
   candidate really speaks is never replayed over their words.
2. Decision 6, with the verifier's i script with pauses of 4, 5 and 6 s, both headphones
   settings: no line starts inside a part and the complexity question is heard once in full,
   within 8 s of the last part. The 2/3/4 s script stays as it is.
3. Decision 8 (`effectsText.ts`).
4. `outbox.ts` is at 403 lines and `effects.ts` at 400: split what you touch.

### ai (owns `src/ai/**`)
1. Decision 7, with tests for the rows named there, typed and spoken forms giving the same
   category, and the two guards.

### integration and the last check (the lead's deputy and the verifier)
- The wave-7 replay file's matrix loses its exemption for the `silent approach` cell. New
  assertion: on track S hybrid, for each silent or refused cell on every turn, the interviewer's
  lines equal the lines of the same replay with no brain at all (private-style layer 1), line
  for line.
- The verifier plays the scenarios of the wave-7 check again and adds: the cough (decision 5) in
  the three places named above and once every reply for a whole scenario (a noisy room: does
  every reply still arrive, how much later?); the hint answer; the hold after an answer; the i
  script with 4/5/6 s pauses; spoken "can coins repeat". It says for hybrid and for private
  whether the build is fit for the spoken retest, and lists what only a real voice can tell.

Lead decisions on the package requests (added at 18:25, after the fix reports; the integrator
applies them):
- Policy request 1 / session request 2 (`evidenceReplay.wave6.test.ts` "the brain gets the joined
  text once" fails because a "Go on." now sits between the two parts): fix it in the session.
  `withoutJoinedParts` skips an interviewer "Go on." between the parts, so the brain still sees
  the joined text once. The test keeps its meaning.
- Policy request 2 (without headphones, a yielding line that played to its end is reported
  `dropped` when voice starts within 300 ms of its end): keep it for now. The microphone was
  gated, so a quick answer and a candidate who talked through the line look the same; the
  owner's retest uses headphones, where this path is not taken. Backlog, device check.
- Policy request 3 (the re-said reply after a hold relies on the session's wait): confirmed.
- Session request 1 / refix M1 (the first reply to an unasked explanation): keep 3.5 s. The
  owner's first complaint is silence after an answer; five seconds of quiet after every long
  answer would feel like it. With headphones a reply that meets the candidate's next part stops
  and is asked again. The 5 s to 6.5 s waits of decision 6 stay limited to the offer and to an
  explanation that already showed a long pause.
- Session refix m3 (`turnJoin.ts` imports `bareOffer` from the policy's `cues.ts`): accepted for
  this wave; backlog: move it to `src/shared/`.
- Session request 3 (the contract comment for `dropped`): the lead updates it after the wave.

## Rules
- Every change with a test that fails before it. Do not weaken or delete tests; when a test
  encodes behaviour a decision above retires, change it and list it.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
- Do not change git state. Write the full report to `<scratch>/iter2/wave8/`.
