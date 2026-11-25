# Iteration 2 backlog (after wave 8c, 2026-11-24)

Open items that waves 3 to 8c found and did not fix. Each line says what the candidate sees. The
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
6. Spoken questions the rule still misses (wave 8c raised the held-out score, these stay): "can
   I write it in python instead", "should I write test cases too", "er what what is the maximum
   coin value", and comparatives such as "is amount bigger than zero". The cloud may answer
   them; with no model engine they get layer 1's next line or silence.
7. A question said into the reply to an explanation ("and what about negative values of the
   coins") is joined with the explanation and gets the deflection; the question gets no fact.
8. "Okay, I'll do it then" after "How would you use that in your code?" gets no line.

## Can talk over the candidate
9. Without headphones, a candidate who talks into a line and stops before it ends cannot be
   seen; one who answers within 0.2 s of a line's end is read as having talked into it.
10. Voice without words holds a reply to an explanation for up to 10 s, then the reply plays.
11. A typed question during the 20 s opening line waits for the line to end.
12. An unasked explanation (no "Sure, go ahead." before it) with a 4 s pause after its first
   sentence: the 3.5 s reply meets the second part (lead: keep 3.5 s, wave 8). **retest**
13. Evidence replay 253: the complexity question is talked into by "Is that okay?" at 255.8, and
    a second wording of it follows at 258.
14. The wait for quiet must now be longer than the pause; a device VAD reports a resumed voice
    0.1-0.3 s late, so a pause about as long as the wait may still meet the line. **retest**
15. With headphones, voice with no recognised word for 6 s (Chinese, mumbling) gets a stopped
   line said again over it. **retest**
16. The 6 s wait after an explanation that was joined across pauses may feel like silence. **retest**

## Formulaic or wrong lines
17. "You're on the right track." to a content answer after the check-in with an empty editor.
18. "No I am fine, thanks" to the check-in gets the hint anyway.
19. The same unchanged code run again gets the same crash question; nothing says the code did
    not change.
20. The acknowledgement after the brain's own question ignores the answer ("bottom up" →
    "Okay. How would you solve it, step by step?").
21. The walkthrough re-ask in its short form asks the same question again.
22. A window opened by a question (a hint's, the brain's) stays open across a later line without
    a question ("Okay, take your time."), so the turn after it is still owed a reply.
23. Accepted brain words with a wrong kind still move the interview (replay: 381 "Can you walk me
    through it with an example?", then 402 "Okay, tell me a bit more about that."). By design today.
24. "Okay, let me think about the coins" is answered as content; only a hold without a topic
    keeps the floor. **retest**
25. Turns that end on "basically" ("that's my approach basically") wait for "Go on.". **retest**
26. Replay 465: "999999" is read as a number; "shall we run it again?" says "we".
27. The answer to a follow-up question is accepted whatever it says (seen on the device, hybrid:
   an answer to a different follow-up got "Good. That's enough, you don't have to code it.").
28. A cough stops a line and the candidate answers from the caption within 2.5 s: the note "You
   started talking, so the interviewer stopped." shows although their words did not stop it.
29. The four-part explanation with 4, 5 and 6 s pauses, unasked and without headphones, ends with
   "We'll come back to complexity." instead of the short re-ask.
30. A cloud reply to a stated doubt ("I am not sure if the min … is right") is new content the
   guards cannot check against the code; layer 1 only asks for the steps.

## Clarifier (the rule-only clarifier: no model engine, and private tasks)
31. Reuse questions on other problems: three-sum "same number twice", house-robber "same
    house", "is each coin only usable once", "do I have only one of each coin".
32. A long spoken turn that opens with a question and answers it ("can coins repeat, yes they
    can, so I would …") is read as a question only; needs a spoken-turn segmenter.
33. Question-shaped statements are read as questions ("are results cached", "is memo needed",
    "is array sorted then …"); `asksReuse` matches statements too (harmless today).
34. `MODAL_INVERSION` in `questionCue` matches anywhere in the turn, not only at its start.
35. Spoken "do it again" is no longer a question (rare; more often said to oneself).
36. `src/session/clarify.ts` has its own copy of the deflection line and the approach patterns.
37. Statements with a dropped subject are read as questions and get the deflection: "do the outer
   loop over the amounts first", "is a bottom up table so it is fine", "does not matter which
   order we fill it".
38. Self-questions while coding are read as questions since wave 8c ("is dp of i valid", "are dp
   values all positive"); in hybrid the cloud may also speak into a few narration lines of the
   shape "is / are + participle" ("are stored in the dp array from zero to amount"). **retest**

## Spoken code
39. "Check dp = [0] first." reads "Check dp is 0 first.".

## Start and setup
40. The start dialog's button pressed within about half a second of the page load does nothing
    (seen with a scripted click on the dev server; a second click works).
41. `pickVoice` can prefer an online voice in hybrid mode; a Remote Config flip of
    `routing.deviceBrain` would make Setup's copy false.
42. Headset labels on real machines (the hint on Setup) are untested beyond the owner's headset.

## Code health
43. Near the 400-line limit: `src/session/turnFlow.ts` 374, `turns.ts` 359, `voice.ts` 363,
    `policy/talkLines.ts` 391; over it: `policy/state.ts` 412, `src/app/evidenceReplay.test.ts` 404.
44. `src/session/turnJoin.ts` reads `bareOffer` from `policy/cues.ts` and `GO_ON` from
    `policy/talkLines.ts`; move the offer reading to `src/shared/` (lead, wave 8).
45. `src/session/policy/cues.ts` and `numbers.ts` import each other (safe today).
46. `effects.ts` follow-up path speaks with no `localOnly` (the cloud voice may read it; the
    device-only voice went with Private mode in wave 11).
47. The owner-kit fake VAD gives no voice length for a wordless clip outside a line, so a short
    wordless answer cannot be tested through `voiceOnly`.
48. The evidence replay's default recogniser shows only a segment's first word until it ends, so
    words never stop a line there; only `liveWords` replays (wave 8) show the headphone barge-in.
49. The brain eval moment `chinese-this-line` lacks the "code changed since the run" fact.
50. The iteration-1 session path is still in the tree.
51. One unit test failed once while other probes loaded the CPU and passed on a clean run (name
   not captured): a timing-sensitive test; find it by running the suite under load.

## Only a device or a real voice can tell
52. The owner's voice and accent through the on-device recogniser and Gemini Nano hearing.
53. The sound before each interviewer line was the cloud voice reading its own direction ("Say
    calmly: …"); since `b97038f` only the line is sent, measured by transcribing the audio. The
    owner confirms by ear that nothing is said before a line any more.
54. Headphones: a voice onset stopping a line; the 300 ms window after the microphone reopens.
55. A cough, keyboard or breath: the 2.5 s wait and the second playing (wave 8 decision 5); a
    long cough whose voice starts again after the line stopped could open a turn. On a
    loudspeaker an onset never stops a line, so decision 5 does nothing there.
56. Free-tier cloud minutes (half the calls over the deadline) until the contest quota arrives.
57. Whether the cloud model follows the stale-crash line of its prompt (eval cases exist).

## Before and after the first deploy to Hosting (found 2026-11-25)
State: anonymous sign-in is on, the Firestore database exists (Standard, nam5) with
`firestore.rules` published, and the web app is registered for App Check with a reCAPTCHA
Enterprise key (domains: the two hosting domains). The project is on the free Spark plan. The
rules were run against the live database (29 calls as a signed-in guest and with no sign-in: the
9 allowed ones pass, the 20 forbidden ones are refused), and the app's own save, save-again, list
and delete work. Nothing is deployed to Hosting yet.

58. The reCAPTCHA key cannot be tried before the first deploy: it only answers on the hosting
    domains. After deploying, check on the hosted page that the "cloud" row on Setup turns ready
    and that App Check still shows verified requests for Firebase AI Logic (it is enforced).
59. A first visit downloads Pyodide when Setup opens (about 6-7 MB compressed, 15 MB if the
    `.wasm` is served uncompressed). Free Hosting allows 360 MB a day: about 25 to 55 first
    visits. Over the limit the site is off until the quota resets. Options: load Python when the
    candidate presses Start, or measure the real transfer after the first deploy and decide.
60. `/pyodide/*` has fixed file names and a one-year immutable cache: version the path or shorten
    the cache before the next Pyodide upgrade. The `**` no-cache header rule overlaps the
    `/assets/**` and `/pyodide/**` rules: check the real headers after the deploy.
61. Whether the on-device model (`LanguageModel`, with audio input) is offered to a page on a
    public origin in stable Chrome without flags or an origin-trial token. If not, every hosted
    visitor is in cloud mode.
62. `?fake=1` still signs in and reads (and can delete) the visitor's real synced history; only
    saving is skipped.
63. A History delete reports done before the server answers; a refused delete comes back on the
    next list. A failed profile write is not tried again until the account changes.
64. Abuse the rules cannot stop: a script can create any number of anonymous accounts and
    session documents and use up the free daily writes (20,000). Turn on App Check enforcement
    for Cloud Firestore once the hosted page shows verified requests; consider automatic cleanup
    of anonymous accounts older than 30 days (a console setting).
65. `problemId`, `problemTitle` and `id` are free text (up to 456 characters together), so the
    rules stop extra fields, not what a scripted client writes into these three.
66. Not deployed yet: the Remote Config template (`firebase deploy --only remoteconfig`); the app
    uses its bundled defaults until then. Set a release retention limit in Hosting after the
    first deploy.
