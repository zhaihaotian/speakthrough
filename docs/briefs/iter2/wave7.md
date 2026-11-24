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
   **1b (added by the lead at 17:00 from a device run of the wave-6 build; the policy fix agent
   may have started before this was written, so the reviewer treats 1b as an item of the policy
   package and a missing 1b as a major).** Hybrid, typed, phase coding, code in the editor,
   "Sounds good. Go ahead and code it." was the last interviewer line. "Yeah, I think I
   finished. You can take a look at my code, and let me run it first." got no reply in one run
   of three. In that run the transcript label was "starting to code" (the cloud's kind); in the
   other two it was "about to run it" and the reply was "Sure, go ahead and run it.". Layer 1's
   own brief for the turn (recorded on the device): addressed true, mustReply true, fallback
   `ack` "Sure, go ahead and run it.". The silent-verdict case is covered since wave 6
   (`layer1Owes`), so the likely path is: kind `startCoding`, act `reply`, and words the guard
   rejected (for example a repeat of "Go ahead and code it."). `onTurnEvent` then takes
   `mustReply` and layer 1's line from the verdict's classification (`infoFrom(verdict, …)`):
   not addressed, and layer 1's line for `startCoding` while coding is silence. Reproduce it
   first; if this path does not reproduce it, find the one that does. The rule: whatever the
   verdict is (silent, words rejected by any guard, bad output, a mislabelled kind), when layer
   1's own reading of the turn (the turn's own info, no verdict) says `mustReply` and has a
   spoken line, the turn ends with a line: the verdict's accepted words, or else layer 1's own
   line from its own reading. Tests: the state above with verdict {kind `startCoding`, act
   `reply`, say "Sounds good. Go ahead and code it."} → "Sure, go ahead and run it."; the same
   with words rejected as too long; a verdict whose words are accepted is still used.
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
   quiet; a cut-off turn stays quiet; a verdict that replies is still used. And 1b above.
   Also (seen in the same device run): a typed message is finished by its Send. A typed turn is
   never read as cut off by the policy ("… take the minimum plus one and so on", typed, waited
   7 s for its reply); it is answered at once whatever its last word is.
2. Decision 3, policy side: the short re-ask instead of "Okay, go on." when the complexity
   question is pending and the turn continues the explanation.
3. m4: "yes" to "Want to talk me through where you're stuck?" with an empty editor (no code beyond
   the starter) must not get "You're on the right track."; ask what they are thinking about.

4. **(Added by the lead at 17:05 from the same device run; the reviewer treats it as an item, a
   missing item 4 as a major.)** After the failing-input question and the diagnosis:
   candidate "the array is one too short so the last index is out of range" → layer 1 "Okay, so
   an index goes past the end of the list there. What would you change?" (good). Candidate "I
   will change the size to amount plus one" → the cloud missed, and layer 1 said "Okay, so the
   list is too short for that index. How would you change your code?": it asks what the
   candidate just answered. A turn that states the change (I will / I'll / I would / I need to /
   let me / it should + change, fix, make, set, add, use, increase, move, replace …; or names
   the new value: "amount plus one", "len plus one", "start from one") while the failing-input
   or what-would-you-change question is pending is a stated fix: layer 1 says a short go-ahead
   ("Sounds right. Go ahead and change it.") and leaves nothing pending. It never asks "what
   would you change" or "how would you change your code" after a stated fix.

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

### integration and the last check (the lead's deputy and the verifier; added at 17:10)
The scripted brain of the tests is kinder than the real cloud model: the wave-6 tests passed
and the device still produced a silent turn (1b). So the wave-7 replay file gets a verdict
matrix. For every candidate turn of the evidence replay (track S, hybrid) for which layer 1's
own brief says `mustReply` with a spoken line, the brain's verdict for that turn is replaced, one
at a time, by each of:
- silent with kind `startCoding`, `thinking`, `answer`, `approach`, and `answersPending` false;
- act `reply` with `say` null;
- act `reply` with words the guard rejects: a copy of the previous interviewer line, and a line
  of 60 words;
- act `reply` with acceptable words and a wrong kind (`startCoding`, `thinking`).
In every case the turn ends with an interviewer line within 8 s of the end of the candidate's
speech (the verdict's accepted words, or layer 1's own line), and that line is not identical to
the interviewer line before it. The verifier runs the same matrix on its scenario f and on the
lead's device turn of 1b, and reports any cell that ends in silence as a blocker.

Lead decisions on the package requests (added at 17:26, after the refix reports):
- Session request 1 (`GO_ON_REST_MS` 4.5 s against `evidenceReplay.wave5.test.ts` "a cut-off answer
  gets a real line within 6 s of its close"): keep 4.5 s. Being talked over right after "Go on."
  is the worse failure, and the turn already got its "Go on." 1.5 s after the close, so it is not
  silence. That test's window becomes 8 s for the case where a "Go on." was played first; the
  6 s stays for a cut-off turn that got no "Go on.".
- Session `GO_ON_QUIET_MS` (the "Go on." starts 1.5 s after the dangling wait): confirmed.
- Policy request 1 (the stated-fix line is "Okay, go ahead and change it.", no "Sounds right"):
  confirmed. Request 2 (thinking aloud holds the floor in private mode too): confirmed. A hold
  that names a topic ("let me think about the coins") also stays quiet: backlog, not this wave.
- Session m5 (a reply stopped by a cough is not said again) and the contract comment for
  'dropped': backlog; the lead changes the contract comment after the wave.

## Rules
- Every change with a test that fails before it. Do not weaken or delete tests.
- Never open `.env*` files, never read the browser console, no dev servers, no `pkill -f`.
- Do not change git state. Write the full report to `<scratch>/iter2/wave7/`.
