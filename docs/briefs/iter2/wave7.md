# Iteration 2, wave 7 (2026-11-24): the last gap before the owner's spoken retest

Base: commit `362a5c2` (wave 6). Read first: `docs/briefs/iter2/wave6.md` (its decisions hold) and
the wave-6 check outside the repository (`<scratch>` is in your prompt):
`<scratch>/iter2/wave6/verify.md` (B1, M1, M2, M3, m1 … m9; scenarios f, h, i and "More odd
endings" in section 2). Its probes are in `<scratch>/iter2/wave6/v/` (read and copy, do not edit).

This is a small wave. Do the items below and nothing else; what is not listed goes to the backlog.

## Decisions by the lead
1. **Layer 1's "must reply" beats a model's silence, for every reason layer 1 has** (B1). Decision 2
   of wave 6 covered turns said to the interviewer. The same holds for an answer to the
   interviewer's question: when the brief computed from layer 1's own reading (no verdict) says
   `mustReply` and layer 1's line for the turn is a spoken line, a verdict that is silent
   (`act` is not `reply`, or `say` is null) is set aside and layer 1's line is said. A verdict's
   `answersPending: false` can no longer veto the reply to a finished answer. What stays with
   layer 1's reading: a turn the shared cut-off rule reads as unfinished, a filler, and thinking
   aloud ("hmm, let me think", "give me a second") get no line, as today. The timing rules of
   wave 6 (decision 4) apply unchanged, so the line still waits for quiet after an explanation.
2. **Set phrases at the end of a sentence** (M1). Finished: "and so on", "and so forth", "etc",
   "et cetera", "or something", "or something like that", "or so", "and stuff", "and things like
   that", and "nothing / something / anything / a lot / not much to worry about | think about |
   talk about | work with". Cut off (the other direction): "… and then", "… should be / would
   be / will be / is going to be / needs to be" at the very end, and a turn that ends on
   "basically" or "so basically".
3. **A reply that the candidate talks into was not said** (M2, m1). A reply to an explanation, or
   a "Go on.", that is stopped by the candidate's voice or talked into within 1.5 s of its start
   counts as dropped, not as interrupted: its question is not counted as asked, nothing is left
   pending because of it, and the candidate's next part is read together with the explanation
   (the join for dropped replies exists). After an explanation has been joined across a pause
   once, its reply waits for 5 s of quiet (not 3.5 s). A "Go on." for a cut-off turn starts only
   after the same quiet that the cut-off wait already measures, and is dropped when voice
   resumes before it starts. If a turn continues an explanation while the complexity question is
   pending, the reply asks that question again in its short form; it does not say "Okay, go on."
4. **A question about reusing an input item is an input question** (M3). "Can I use the same coin
   more than once / twice", "can coins repeat", "can I reuse a coin", "is there a limit on how
   many of each coin" are answered from the statement (the sentence part that says "unlimited
   supply" / "as many as you like") or from a bank fact, before the approach gate can deflect.
   A problem whose statement does not say it keeps the deflection.

## Packages (paths are exclusive; nobody edits `src/contracts/**`)

### policy (owns `src/session/policy/**`)
1. B1 (decision 1). Tests: the verifier's scenario f on track S with the silent verdict
   (`<scratch>/iter2/wave6/v/w6/fhi.test.ts` shows how it is built): every answer to a pending
   question gets a line; "the array is one too short so the last index is out of range" after
   "Can you see why?" gets layer 1's diagnosed line; the same with verdict kinds `startCoding`,
   `thinking`, `answer`. Guards: "hmm let me think about it" with a question pending stays
   quiet; a cut-off turn stays quiet; a verdict that replies is still used.
2. Decision 3, policy side: the short re-ask instead of "Okay, go on." when the complexity
   question is pending and the turn continues the explanation.
3. m4: "yes" to "Want to talk me through where you're stuck?" with an empty editor (no code beyond
   the starter) must not get "You're on the right track."; ask what they are thinking about.

### session (owns `src/session/**` except `src/session/policy/**` and `src/session/fixtures/**`, and `src/shared/cutOff.ts`)
1. M1 (decision 2), in `src/shared/cutOff.ts`, with the rows of
   `<scratch>/iter2/wave6/v/w6/out/odd2.txt` as tests: the two finished rows close at the normal
   time with no "Go on."; the two unfinished rows wait.
2. M2 and m1 (decision 3), with the verifier's scenario i as a test for both headphones
   settings: no line starts inside a part; after part 4 the complexity question is heard in
   full; "Okay, go on." is not the last line. And the replay's R 205 "Go on.": not started while
   the candidate resumes at 206.2.
3. m3: `n = 10^5` outside backticks in a sentence that is not an input list is read "n is 10 to
   the power of 5".
4. `effects.ts` is at 400 lines, `turnFlow.ts` and `voice.ts` at 391: split when you add to them.

### ai (owns `src/ai/**`)
1. M3 (decision 4), with the h row of the verifier and the three other phrasings as tests, and a
   problem without such a sentence as the guard.
2. m6: confirm with a test that `parseBrain` strips a leading "Good question." from a brain line
   (the code has `GOOD_QUESTION` there). If the test passes on the base, change nothing.

## Rules
- Every change with a test that fails before it. Do not weaken or delete tests.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
- Do not change git state. Write the full report to `<scratch>/iter2/wave7/`.
