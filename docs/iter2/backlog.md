# Iteration 2 backlog (after wave 7, 2026-11-24)

Open items that waves 3 to 7 found and did not fix. Each line says what the candidate sees. The
order inside a group is the order to take them in. Items marked **retest** block nothing but
should be looked at with the owner's spoken retest in hand, because only a real voice shows
whether they matter.

## Can end in silence after the candidate spoke (the owner's first complaint)
1. With headphones ticked, a cough or a breath in the first 1.5 s of a reply to an explanation
   stops that reply, and nothing says it again; the next line can be the 90 s check-in.
2. "Yes, that is right" to a layer-1 hint that ends in a question gets no line: a hint's question
   is not a pending question, so nothing is owed.
3. A question that cuts into the closing line is kept in the transcript and never answered.
4. Hybrid, a silent verdict of kind `approach` on a halting turn: layer 1 takes the plan as
   given, so the long explanation that follows gets no line (one cell of the verdict matrix).
5. A long answer without one recognised word is dropped after 6 s (wave-5 decision 2).

## Can talk over the candidate
6. Without headphones, a candidate who talks into a line and stops before it ends cannot be
   seen; one who answers within 0.2 s of a line's end is read as having talked into it.
7. Voice without words holds a reply to an explanation for up to 10 s, then the reply plays.
8. A typed question during the 20 s opening line waits for the line to end.

## Formulaic or wrong lines
9. "You're on the right track." to a content answer after the check-in with an empty editor.
10. The same unchanged code run again gets the same crash question; nothing says the code did
    not change.
11. The acknowledgement after the brain's own question ignores the answer ("bottom up" →
    "Okay. How would you solve it, step by step?").
12. The walkthrough re-ask in its short form asks the same question again.
13. "Okay, let me think about the coins" is answered as content; only a hold without a topic
    keeps the floor. **retest**
14. Turns that end on "basically" ("that's my approach basically") wait for "Go on.". **retest**
15. A several-times-joined explanation waits 5 s for each reply. **retest**
16. Replay 465: "999999" is read as a number; "shall we run it again?" says "we".

## Clarifier (private mode and cloud misses)
17. Reuse questions on other problems: three-sum "same number twice", house-robber "same
    house", "is each coin only usable once", "do I have only one of each coin".
18. `src/session/clarify.ts` has its own copy of the deflection line and the approach patterns.

## Spoken code
19. "Check dp = [0] first." reads "Check dp is 0 first.".

## Start and setup
20. The start dialog's button pressed within about half a second of the page load does nothing
    (seen with a scripted click on the dev server; a second click works).
21. `pickVoice` can prefer an online voice in hybrid mode; a Remote Config flip of
    `routing.deviceBrain` would make Setup's copy false.
22. Headset labels on real machines (the hint on Setup) are untested beyond the owner's headset.

## Code health
23. `src/session/outbox.ts` 403 lines, `effects.ts` 400, `voice.ts` 397: split before adding.
24. `src/session/policy/cues.ts` and `numbers.ts` import each other (safe today).
25. The contract comment for the `dropped` outcome (`src/contracts/interview.ts`) predates
    wave 7: part of a talked-into line, or all of it without headphones, may have played.
26. The brain eval moment `chinese-this-line` lacks the "code changed since the run" fact.
27. The iteration-1 session path is still in the tree.

## Only a device or a real voice can tell
28. The owner's voice and accent through the on-device recogniser and Gemini Nano hearing.
29. The cue tone before each interviewer line (the microphone now opens once per interview).
30. Headphones: a voice onset stopping a line; the 300 ms window after the microphone reopens.
31. Free-tier cloud minutes (half the calls over the deadline) until the contest quota arrives.
32. Whether the cloud model follows the stale-crash line of its prompt (eval cases exist).
