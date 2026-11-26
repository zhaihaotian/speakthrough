# Iteration 2 backlog (after wave 8c, 2026-11-24; updated after waves 12 and 12b, 2026-11-26)

Open items that waves 3 to 8c found and did not fix, and (at the end) what waves 12 and 12b found.
Each line says what the candidate sees. The order inside a group is the order to take them in.
Items marked **retest** block nothing but should be looked at with the owner's spoken retest in
hand, because only a real voice shows whether they matter. A note "Wave 12:" says how waves 12
and 12b changed an item.

## Closed by waves 12 and 12b (2026-11-26)
What the owner's second spoken retest found, and what closed it (`docs/iter2/decisions.md`, section
"2026-11-26"):
- Turns that ended in silence although the cloud model had written a fitting reply (a "done"
  reading, a go-ahead, a reply to a request for help, a demand for an answer read as thinking
  aloud): the judge is acceptance, three classes of guard, a hint the model wants is granted (P1 to
  P3). Each of these turns is a test in `src/session/policy/wave12.test.ts`.
- "What comes next" said as the reply; an idea check answered with the last run (P6).
- A wrong follow-up answer confirmed, a question about it deflected (P4; item 27 below).
- An interview that did not end by itself in the wrap-up (P5, S3).
- Too little English coaching in the report (S5, A4, U1: per-turn coaching).
- "Edge cases covered" not understood, and not recorded although edge cases were discussed (P7,
  U2).
- An English turn labelled Chinese, with a Chinese-help card (S4).
- The Chinese help hearing a technical word as sound-alikes (A3: the problem and its vocabulary).
- Misheard short turns: the brain's reading now corrects the line when plausible (S2), and on a
  page served from the owner's computer the local speech server hears the turns (12b). The owner's
  voice is not measured on either yet (item 52).
- Found by the wave-12 replays and fixed by the lead: after a turn was left unanswered, a "Go on."
  for an earlier half sentence that the candidate had already continued
  (`src/session/policy/engine.ts`).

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
   them; with no model engine they get layer 1's next line or silence. Wave 12: in hybrid the
   model decides whether a turn is spoken to it ("may not speak" is no longer a guard there).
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
    through it with an example?", then 402 "Okay, tell me a bit more about that."). By design today,
    and the principle since wave 12: the model's reading of the turn moves the interview.
24. "Okay, let me think about the coins" is answered as content; only a hold without a topic
    keeps the floor. **retest**
25. Turns that end on "basically" ("that's my approach basically") wait for "Go on.". **retest**
26. Replay 465: "999999" is read as a number; "shall we run it again?" says "we".
27. The answer to a follow-up question is accepted whatever it says (seen on the device, hybrid:
   an answer to a different follow-up got "Good. That's enough, you don't have to code it.").
   Wave 12 (P4), closed in hybrid: the model gets the follow-up's key points and says plainly
   whether the idea works. With no model engine, unchanged.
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
   Wave 12 widens this: the model decides on every turn whether it is spoken to; its prompt tells
   it to stay silent while they think aloud or narrate code.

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
52. The owner's voice and accent through the on-device recogniser and Gemini Nano hearing. Wave 12:
    the second spoken retest found misheard short turns; the brain's reading now corrects a line
    when plausible, and wave 12b adds the local speech server. Neither is measured on the owner's
    voice yet (the server's numbers are from accented synthetic clips).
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

## Found in waves 12 and 12b (2026-11-26)
67. Live captions from the local speech server (wave 12b, H3) are not built: the bubble shows
    Chrome's recogniser while the candidate speaks, and the server hears the turn only once it
    ends. The recogniser's `interim` event is not display-only: the turn assembler reads it to close
    turns (the silence clock, the close threshold, de-duplication) and to build the draft, and the
    voice code uses its words for echo and barge-in. The draft is also `heardAs`, the Latin-word test
    of S4 and one of the brain's two recognisers. A caption needs a display-only channel: the
    hearing agent proposed an optional `AiClient.caption?(audio, { signal, vocabulary })` (the local
    server only, `lang=en`, no Gemini Nano fallback, null when the server is not up) that the
    session runs every 1.2 s while voice is active, one request in flight, and shows in the bubble
    without touching the interim text or the turn's timing.
68. On the final attempt the policy still refuses words that are the line said last
    (`src/session/policy/supervise.ts`, the check after `guardReason`), although "repeats a recent
    line" is a soft guard whose words wave 12 uses on the final attempt. Reason: the engine's "never
    the same line twice" would rewrite such words into a bank line. In the replays this ends a few
    turns with the system line although the model gave words that no hard guard refuses. The
    wave-8 "60 words" and "previous line" replay tests and the wave-8b B-1 review tests encode the
    current choice. Lead decision open.
69. A turn that mixes Chinese with a few English words (evidence replay, turn 35-36 on the S track):
    its draft has four Latin words, so by S4 it is English. Hearing's English meaning is set aside,
    and the brain's reading (10 words against the draft's 6) is just outside S2's 1.6 ratio, so the
    transcript keeps the draft with its Chinese characters, and the policy reads the turn as an
    answer, not as the question it was. Related: the en-US recogniser often writes Mandarin speech
    as several English words, so by S4 such a turn is English and gets no Chinese-help card; the
    hold key is the path for Chinese. The replay assertions follow S4 as written. **retest**
70. Setup says that the text of a Chinese help request goes to the cloud, but not that the coach
    box's typed English ("ask how to say something") and a spoken "how do I say …" go there too:
    since wave 12 they also run `howToSay` cloud first (`src/session/coach.ts`). The report's cloud
    note and the privacy log name them ("English help").

## Found in the replay of retest 2 (2026-11-26)
The owner's second spoken interview (Container With Most Water) was replayed on 5f63609: each of
their turns typed in its original order, as the recogniser heard it then (there is no audio, so
hearing is not replayed), the code set and run at the same points, the real cloud model. Turns they
said only because the old build stayed silent were left out. After the first follow-up the new
build asked its follow-ups in another order, so from there their turns answer other questions.
71. Fixed: a cloud reply wrote its big-O as TeX (`$O(n^2)$`), shown in the caption and given to the
    voice. `plainMath` in `src/ai/tasks/interviewerTurn.ts` drops the delimiters.
72. Fixed (policy): hint 3 said the key step ("pointers at both ends, move the shorter one") before
    the candidate found it; the report then counted two hints. Guard "gives a later hint".
73. Fixed (policy): after the brute force the model asked "can we do better?" on five turns in a
    row in new words. Two asks, then it lets them go on.
74. Fixed (policy): in the follow-up phase the model asked "any questions about anything we covered
    today?"; the closing detection knew only "questions for me".
75. Fixed: asked whether their follow-up code was right, the model said yes and recited the key
    point ("stop when the distance drops below k") that the code did not have. The policy's goal
    said "answer it plainly from the key points" (`goals.ts` checkFollowUp); the goal and rule 8 of
    the cloud prompt now say to judge the code by its lines. Eval moments `follow-up-code-wrong`
    and `follow-up-code-right`: with the old wording the wrong code was confirmed 3 of 3 times, with
    the new wording 0 of 6 (some replies wrote the fix and were refused; a reply that judges first
    and writes the fix after now keeps the judgement, `withoutCodeSentences`).
76. Open: the Chinese help "每一局怎么说" was read literally ("each round"), not as 枚举; "梅居" and
    "每句" were restored. The hold path now hears Chinese with Whisper, which may not make this
    mistake at all: only a spoken retest can tell. **retest**
77. Open: code written for a follow-up is never run, so "is it right?" rests on the model reading
    it. The prompt and goal change (75) stopped most false yeses, but a later replay still got
    "Yes, line 6 checks `r - l > k`" for code that counts pairs closer than k: naming a line is not
    checking it. A per-follow-up checker (a reference solution for each codeable follow-up in the
    problem bank, run against theirs on generated inputs in Pyodide) would make the verdict a fact
    that the existing "agrees with a value that differs" guard enforces. Not started.
78. Open: a replay cannot re-hear a session (no audio is kept). A dev-only option to keep each
    turn's audio on this computer (through the local speech server, never uploaded) would let a
    replay test hearing too.
79. Fixed: a second replay after 71-75 found that a refusal for "names a technique first" was
    followed by a granted hint, so "Is it correct?" and a complexity answer got hint rungs 2 and 4
    instead of an answer, and the report counted three hints. The technique was their own:
    "nested loop" (a for loop inside a for loop in their code) and "two pointers" (they said "double
    pointer", as Chinese speakers say 双指针). `techniqueAliases` in `src/ai/text.ts` counts both as
    named; the policy grants a hint only to a turn that asks for help (policy fix).
80. Fixed: "Can you give me a test case?" was answered twice with `heights = [...]` and refused as
    code, then the candidate got "no answer yet". A literal for the function's own parameter, or a
    bare list, is a test input (`isInput` in `brainGuard.ts`); its numbers are not invented facts,
    while a result the reply states still is checked.
81. Fixed (policy): "did we finish?" during the follow-ups got a goodbye-like praise and the
    interview went nowhere; the closing words now include praise with "today", and the question
    moves the interview to its next step.
82. Fixed (policy): a third replay left "Tell me whether I am right." in silence: layer 1 read it as
    thinking aloud (may not speak), and the model's verdict was then refused as a repeat. Demands
    for a verdict or a reply ("tell me if I'm right", "is it right now", "just answer me", "give me
    a response", "hello?") are addressed questions owed a reply in every phase; on the final
    attempt an owed repeat is said as "As I said: …".
83. Fixed (policy): the next follow-up's line was dropped when the candidate spoke first, and the
    follow-up stayed "about to be asked" for ever, so "did we finish?" went nowhere. A dropped
    follow-up line takes the offer back and the turn takes the next step.
84. Fixed (policy): "any questions about this solution?" in a follow-up is the wrap-up's ask.
85. Fixed (policy, CLAUDE.md rule 10): after the brute force the model said "How would you
    implement that?". Soft guard "asks to code the brute force"; it lets a go-ahead through after
    two optimise asks, when layer 1 itself gives it, or when time is short.
86. Open: `src/session/policy/supervise.ts` is 486 lines (rule 11 asks for about 400).
87. Open: a question about whether their explanation was right, misheard by the recogniser, was
    answered about the code ("your code passes the visible examples"). Hearing with Whisper should remove the
    mishearing; the model's reading of such a question is not checked. **retest**
88. Fixed: in a fourth replay the second follow-up's line waited for the floor for two minutes
    while the candidate kept talking, so "did we finish?" got only "Great job." The policy now
    carries a waiting follow-up into the next reply that is owed (or after 8 s); "did we finish?"
    with one on its way is "Not quite, one more question." plus the question; praise alone never
    ends an owed turn. The outbox takes back the older follow-up line when a newer one is queued
    (`withdraw`), and a follow-up never said is no longer listed in the report as asked.
89. Fixed (policy, changes wave 10's "the final attempt never says layer 1's line"): on the final
    attempt of a turn owed a reply, when no model words are left (refused by a guard or the AI
    layer, silent, or a miss), layer 1's own line is said; the "no answer yet" line is left only
    when layer 1 has no words either. A turn that asks something while a follow-up is due is
    answered first; the follow-up rides after the answer or on the next turn.
90. Open, design (2026-11-26, the owner asked whether this many rules can be robust): the policy
    is 47 files and about 8,900 lines, with 40 kinds of refusal and 131 regexes reading speech;
    in six replays of retest 2 the rules caused about 10 of 16 failures and every silence. Proposal
    to the owner: a model-led interviewer (the cloud model decides the reply and the next action;
    code runs the tests, keeps the facts and four hard checks), behind a switch, compared with this
    one on the same replays by an LLM judge. Waiting for the owner's decision.
91. Done (2026-11-26, the owner's decision): the model-led interviewer (`src/session/lead/**`,
    tasks `interviewerAct` and `refineTurn`) is the default in the browser. One cloud call per turn
    decides the reply and the action (run hidden tests, hint, follow-up, wrap-up, end); code only
    executes actions and keeps facts; the reply gets mechanical checks only (code, markdown, the
    reference solution, length). The model sees no solution steps and only the next hint. Model:
    gemini-3.8-flash with no thinking budget (~2.5-3 s a turn; flash-lite was ~1.1 s but misjudged
    code and gave the solution away on replays). Gemini Nano cleans the recognised text of a spoken
    turn on the device, in parallel. The rule interviewer stays only for `?fake=1` (the e2e tests'
    rule-only AI) and `?interviewer=rules`. Setup still asks for cloud-mode consent when Nano is not
    available (wave 11 gate), which the model interviewer does not need.
