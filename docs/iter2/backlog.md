# Iteration 2 backlog (after wave 8, 2026-11-24)

Open items that waves 3 to 8 found and did not fix. Each line says what the candidate sees. The
order inside a group is the order to take them in. Items marked **retest** block nothing but
should be looked at with the owner's spoken retest in hand, because only a real voice shows
whether they matter.

## Can end in silence after the candidate spoke (the owner's first complaint)
1. A question that cuts into the closing line is kept in the transcript and never answered.
2. A long answer without one recognised word is dropped after 6 s (wave-5 decision 2).
3. A filler ("um") recognised in the 2.5 s after a cough stopped a line counts as words: the line
   stays stopped, the filler turn is discarded, and that line is lost. **retest**
4. A candidate who never pauses: the failing-input question is dropped again and again, and the
   last content part ("… one too short so the last index is out of range") gets "Okay. Take your
   time." The question was never heard.
5. Without headphones, a line that played to its end is counted as not said when voice starts
   within 0.3 s of its end. A line that was really not heard and is followed by a hold on its own
   is not said again (the next content turn is read as its answer). **retest**

## Can talk over the candidate
6. Without headphones, a candidate who talks into a line and stops before it ends cannot be
   seen; one who answers within 0.2 s of a line's end is read as having talked into it.
7. Voice without words holds a reply to an explanation for up to 10 s, then the reply plays.
8. A typed question during the 20 s opening line waits for the line to end.
9. An unasked explanation (no "Sure, go ahead." before it) with a 4 s pause after its first
   sentence: the 3.5 s reply meets the second part (lead: keep 3.5 s, wave 8). **retest**
10. Evidence replay 253: the complexity question is talked into by "Is that okay?" at 255.8, and
    a second wording of it follows at 258.
11. The wait for quiet must now be longer than the pause; a device VAD reports a resumed voice
    0.1-0.3 s late, so a pause about as long as the wait may still meet the line. **retest**

## Formulaic or wrong lines
12. "You're on the right track." to a content answer after the check-in with an empty editor.
13. "No I am fine, thanks" to the check-in gets the hint anyway.
14. The same unchanged code run again gets the same crash question; nothing says the code did
    not change.
15. The acknowledgement after the brain's own question ignores the answer ("bottom up" →
    "Okay. How would you solve it, step by step?").
16. The walkthrough re-ask in its short form asks the same question again.
17. A window opened by a question (a hint's, the brain's) stays open across a later line without
    a question ("Okay, take your time."), so the turn after it is still owed a reply.
18. Accepted brain words with a wrong kind still move the interview (replay: 381 "Can you walk me
    through it with an example?", then 402 "Okay, tell me a bit more about that."). By design today.
19. The brain guard does not refuse a copy of the last spoken line that is not in the recent
    lines (only the opening); today such a copy is refused only as too long.
20. "Okay, let me think about the coins" is answered as content; only a hold without a topic
    keeps the floor. **retest**
21. Turns that end on "basically" ("that's my approach basically") wait for "Go on.". **retest**
22. Replay 465: "999999" is read as a number; "shall we run it again?" says "we".

## Clarifier (private mode and cloud misses)
23. Reuse questions on other problems: three-sum "same number twice", house-robber "same
    house", "is each coin only usable once", "do I have only one of each coin".
24. A long spoken turn that opens with a question and answers it ("can coins repeat, yes they
    can, so I would …") is read as a question only; needs a spoken-turn segmenter.
25. Question-shaped statements are read as questions ("are results cached", "is memo needed",
    "is array sorted then …"); `asksReuse` matches statements too (harmless today).
26. `MODAL_INVERSION` in `questionCue` matches anywhere in the turn, not only at its start.
27. Spoken "do it again" is no longer a question (rare; more often said to oneself).
28. `src/session/clarify.ts` has its own copy of the deflection line and the approach patterns.

## Spoken code
29. "Check dp = [0] first." reads "Check dp is 0 first.".

## Start and setup
30. The start dialog's button pressed within about half a second of the page load does nothing
    (seen with a scripted click on the dev server; a second click works).
31. `pickVoice` can prefer an online voice in hybrid mode; a Remote Config flip of
    `routing.deviceBrain` would make Setup's copy false.
32. Headset labels on real machines (the hint on Setup) are untested beyond the owner's headset.

## Code health
33. Near the 400-line limit: `src/session/turnFlow.ts` 374, `turns.ts` 359, `voice.ts` 363,
    `policy/talkLines.ts` 391; over it: `policy/state.ts` 412, `src/app/evidenceReplay.test.ts` 404.
34. `src/session/turnJoin.ts` reads `bareOffer` from `policy/cues.ts` and `GO_ON` from
    `policy/talkLines.ts`; move the offer reading to `src/shared/` (lead, wave 8).
35. `src/session/policy/cues.ts` and `numbers.ts` import each other (safe today).
36. The contract comment for the `dropped` outcome (`src/contracts/interview.ts`) predates
    waves 7 and 8: a talked-into line may have played, and a line said again after a cough is
    reported once, with the second playing's outcome.
37. `effects.ts` follow-up path speaks with no `localOnly` (the voice is device-only in private
    mode anyway; hybrid and cloud may use the cloud voice).
38. The owner-kit fake VAD gives no voice length for a wordless clip outside a line, so a short
    wordless answer cannot be tested through `voiceOnly`.
39. The evidence replay's default recogniser shows only a segment's first word until it ends, so
    words never stop a line there; only `liveWords` replays (wave 8) show the headphone barge-in.
40. The brain eval moment `chinese-this-line` lacks the "code changed since the run" fact.
41. The iteration-1 session path is still in the tree.

## Only a device or a real voice can tell
42. The owner's voice and accent through the on-device recogniser and Gemini Nano hearing.
43. The cue tone before each interviewer line (the microphone now opens once per interview).
44. Headphones: a voice onset stopping a line; the 300 ms window after the microphone reopens.
45. A cough, keyboard or breath: the 2.5 s wait and the second playing (wave 8 decision 5); a
    long cough whose voice starts again after the line stopped could open a turn. On a
    loudspeaker an onset never stops a line, so decision 5 does nothing there.
46. Free-tier cloud minutes (half the calls over the deadline) until the contest quota arrives.
47. Whether the cloud model follows the stale-crash line of its prompt (eval cases exist).
