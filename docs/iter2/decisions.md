# Iteration 2 (v0.3): the lead's decisions

Read with: device-measurements.md (this folder). The session record, diagnoses, research and the three candidate designs it refers to are working files of the lead and are not in the repository.
The critique was written BEFORE device-measurements.md existed. Where they disagree, the measurements and this file win.
Three layers are built together. Each lower layer is the fallback of the one above, so the app always answers.

## 2026-11-26: wave 12 and 12b
Briefs: `docs/briefs/iter2/wave12.md`, `docs/briefs/iter2/wave12b.md`. Where this section disagrees
with anything below it, this section wins.

**Why.** The owner's second spoken retest (23 minutes, hybrid, on the wave-11 build `4ecbd4a`).
Several turns in a row ended with the system line or nothing although the cloud model had written
a fitting reply: a "done" reading that sent the code to the hidden tests was taken for "no usable
words"; a go-ahead was refused for not naming the complexity; a reply to a request for help was
removed four times as reading the notes; a demand for an answer was read by the rules as thinking
aloud, so the model's reply was dropped. Other replies went wrong because of the brief: "what comes
next" was said as the reply, an idea check was answered with the last run, a wrong follow-up answer
was confirmed and a question about it deflected. In the wrap-up nothing ended the interview; the
owner pressed End. The report had three "say it better" items for 23 minutes, and "Edge cases
covered" was not understood (and showed not covered although edge cases were discussed). Some
short turns were misheard, one English turn was labelled Chinese, and the Chinese help heard one
technical word as three different sound-alikes. Recognition was the owner's main complaint.

**Principle.** A reply the model wrote is spoken unless it is harmful, and the model's reading of
the turn moves the interview. Layer 1 keeps the clock, the hidden tests, the hint ladder's
contents, the phase bookkeeping and the hard safety rules. It no longer vetoes a reply for style,
order or its own reading of who is addressed. With no model engine (`?fake=1`) the policy decides
turns as before.

Decisions, each with what it replaced:
- **The judge is acceptance** (P1). A decision with the model's classification that sends the code
  to the judge stands (hidden tests run, note line, the model's words not said). Replaced: wave 8
  d1's "a verdict whose words are not used counts as no verdict" for this case.
- **Three classes of guard** (P2, A2; ARCHITECTURE 9.2 and 9.6). Dropped in hybrid: "may not
  speak", the go-ahead guards, "complexity asked twice", "encourage cooldown", "says wrong", "yes
  before a no", "syntax error not named", "asks a new question where none is wanted". Soft (refused
  once with the reason; on the final attempt the words are used): cut off, tests already ran,
  quizzes a removed crash, asks for the stated fix, covered items, repeats, too long, hint not
  allowed; at the AI layer "wrong", the clock claim, an invented number, more than one question,
  more than 2 sentences or 35 words. Hard (never spoken): role confusion, agreeing against the
  facts, mandatory facts missing; at the AI layer swallowed JSON, writing code, naming a technique
  first, reading the notes out. Replaced: wave 10's "words a guard refuses are refused on every
  attempt", and the W8b rule that a repeat or a "Sure." before a "no" is always refused. Kept by
  the policy, not in the brief's letter: on the final attempt, words that are the line said last are
  still refused (backlog 68).
- **The state follows the words said** (P2). A go-ahead closes the open approach or complexity
  question; a question the words ask becomes the pending question.
- **A hint the model wants is granted** (P3). Unanswered once, the next attempt's brief allows the
  next rung; no rung left: ask what they tried. Replaced: "hint not allowed" as a refusal on every
  attempt.
- **Follow-ups are judged honestly** (P4). The key points go to the model as a fact never read out;
  `closeFollowUp` says whether the idea works; `leaveFollowUp` only when they cannot answer; "am I
  right?" is answered; a question in the model's words keeps the follow-up open (45 s). Replaced:
  the goals "confirm it" and "leave it", and a next step on its timer although the model had just
  asked a question.
- **The wrap-up ends by itself** (P5, S3). Self-assessment, "any questions for me?", goodbye; intent
  `close` finishes the interview after its line plays, as End does; "nothing more" on the questions
  step finishes it; 60 s idle with nothing pending finishes it; no technical checklist question in
  the wrap-up. Replaced: a wrap-up where the model's goodbye had no effect and nothing ended the
  interview after the candidate asked whether it was over.
- **`comesNext` is notes about the situation** (P6), never a sentence to the candidate; the goal
  `flow` says "never recite the process"; an idea check judges the idea. Replaced: wave 10's
  `comesNext` sentence.
- **Edge cases from the model's label** (P7) and the label "Edge cases named" with a plain
  `CHECK_HELP` sentence per checklist item (U2). Replaced: "Edge cases covered" and layer 1's
  reading alone.
- **The last attempt is final** (S1). Every attempt gets a fresh brief; the last one sends `final`
  to the model and `finalAttempt` to the policy.
- **The brain's reading becomes the line's text** (S2) when plausible (0.6 to 1.6 times the word
  count), with `heardLocal` keeping the on-device text. Replaced: the reading used only while the
  line was still a draft.
- **An English turn is never Chinese** (S4): Han in the heard text AND fewer than three Latin words
  in the draft. Replaced: trusting hearing's language label.
- **The Chinese help's text goes to the cloud first** (S4, A3, U3). `howToSay` left `PRIVATE_TASKS`
  for the new `SPOKEN_TEXT_TASKS`, routed `PREFER_IN_CLOUD` with Gemini Nano as the fallback; it gets
  the recogniser's Chinese, the problem title and the vocabulary, and returns `meant`. Setup says
  so. Replaced: "How do I say this?" on the device only in every state (`deviceOnly: true`), and the
  rule-8 wording of 2026-11-24 below.
- **Per-turn coaching in the report** (S5, A4, U1, U4). `coachTurns` over every candidate turn of at
  least four words; in the cloud only with the report approval (`RunOpts.consented`), else on Gemini
  Nano; the report waits up to 25 s. Replaced: the short "say it better" list as the report's only
  coaching (it stays for reports saved before wave 12); the fluent walkthrough is retitled "A model
  explanation of the solution".
- **The cloud brain prompt** (A1). The brief is the supervisor's notes, not orders; the model
  decides whether it is spoken to, whatever "May speak" and "Must reply" say; "Draft" and "Heard"
  are two recognisers; intent `close` only in the wrap-up. Replaced: the wave-10 cloud prompt (the
  device leg is unchanged).
- **The local speech server** (12b H1, H2, H4, H5; the owner's decision: use the GPU and serve a
  model). `tools/speech-server/` (faster-whisper, Whisper large-v3-turbo, `127.0.0.1:8770`); the app
  contacts the fixed address only from a page served from this computer, sends each turn's clip
  there first and falls back to Gemini Nano; `heardWith` names the engine; Setup's speech row says
  which engine hears. Audio stays on the computer (loopback). Replaced: Gemini Nano as the only
  hearing engine, on pages served from this computer. The lead also passes
  `onDeviceAudio: 'available'` to the session when the server answers, so turns are heard where
  Nano cannot take audio.
- **Not built: live captions from the server** (H3). The recogniser's `interim` event also closes
  turns and drives echo and barge-in, so a caption needs a display-only channel (backlog 67).
- **The voice lab** (L1): `?lab=voice`, development builds only, compares recognisers on the owner's
  own recordings; online services only after a box is ticked.
- **Lead fix after the replays**: a turn left unanswered clears an earlier half sentence's "Go on."
  note (`src/session/policy/engine.ts`), so the tick no longer says "Go on." to a sentence the
  candidate already continued.

Tests deleted because their only subject was a dropped guard: the wave-10c test "asks a new
question where none is wanted", the second A12b replay test ("syntax error not named", both tracks)
and the wave-8b review test m-3 ("yes before a no").

No longer true in the sections below: "the supervisor enforces mustReply / maySpeak / hint cap /
repeat and cooldown rules … no 'wrong'" as refusals on every attempt (layer 3); "A rejected or
missing reply falls to layer 1's line" (already replaced by wave 10); "a cloud answer that starts
'Sure.' before a fact that says no is refused" (W8b); "`howToSay` stays as it is" and the
Chinese-help path on the device only (layer 2, layer 3); the rule-8 wording under "Privacy rule 8
becomes" (CLAUDE.md rule 8 now adds the help text and the consented coaching).

## 2026-11-25: what waves 10 and 11 replaced in this file
The owner's first spoken retest of v0.3 changed two things. The entries below were written before
that and are kept as the record; where they disagree with this section, this section wins.
- **The model writes every reply to what the candidate said** (wave 10, `docs/briefs/iter2/wave10.md`).
  Layer 1 is the state machine and the guard. It is no longer the fallback: when the cloud gives no
  usable words, nothing is said, the cloud is asked again (2 attempts per turn, each hedged after
  1.5 s), and after that one system line is shown and the turn is read with the next one. So these
  statements below no longer hold: "each lower layer is the fallback of the one above", "Hybrid is
  never quieter than Private", "a silent or refused verdict still leaves the turn to layer 1".
  Layer 1 words a reply only where no model engine can be asked at all (the rule-only demo).
- **Private mode is removed** (wave 11, `docs/briefs/iter2/wave11.md`). `InterviewMode` is `'hybrid'`
  only and is not a setting; Setup has no mode choice. Gone with it: the device-only voice and the
  text-only interviewer (W4 d2), the Private-mode copy (W4, W5 d7), and the lock that kept
  `interviewerTurn` off the cloud. Cloud mode (no usable on-device model, after the user agrees)
  stays. The microphone audio still never goes to the cloud.

## Why not the critique's "rules only" plan
The owner's complaint is general ("formulaic", "does not look at my code", "does not talk to me"), not the ten moments of
one session. More regex categories is how the present failures were made ("can I help" matched an approval pattern).
Measured today: cloud `gemini-3.5-flash-lite` gave a good reply in 8 of 10 real moments in 0.8-2.0 s from one context-rich
prompt; Gemini Nano hears a 20-30 s clip in about 1 s with almost no errors and understands Mandarin. So the brain and the
ears are built now. The critique's deterministic fixes are still all built: they are layer 1 and the fallback.

## Layer 1: deterministic foundation (critique section 4, almost unchanged)
- Session turn assembler: one growing transcript line per candidate turn. A turn closes after silence measured from the
  candidate's last voiced moment: 1.2 s when the text ends as something addressed to the interviewer (question cue,
  "is that okay", "line N", a done phrase with nothing after it) or completes an answer to a pending question;
  2.5 s after a complete sentence; 4.5 s after a dangling ending or a filler; at once for typed text, Ask and Ctrl+Enter;
  45 s hard cap. Filler-only turns ("um", "uh", "ah", "hmm") never reach the interviewer and never answer anything.
- While a turn is open the interviewer's unprompted lines wait (`floor` event), then need 2.5 s of quiet.
- `spoken` event: a pending question counts from the END of its playback. Words heard before that never answer it.
- Judge facts: the first failing test keeps its crash (exception type, message, line number, the text of that line),
  expected and got, passed/total, and stays available after the question is asked. A crash is never phrased as
  "what does your code return". A different failure after a fix says progress first.
- "I'm done" veto: a trailing intent ("let me run it first", "before that...") is not done.
- `runner.check(code)`: Python syntax check in the warm worker (ast.parse) -> { ok, line, message }.
- Reply-always: an answer to the interviewer's own question always gets words (acknowledge, confirm, or say what actually
  happens and ask again). Agreement words are banned when the answer differs from the expected value.
- Deterministic lines get 2-3 variants for the most frequent ones; "Good question." is removed everywhere.
- The rule classifier (cues) + these lines are the whole interviewer in `?fake=1` and whenever both models fail.

## Layer 2: ears (design C, simplified by the measurements)
- The app opens the microphone ONCE (getUserMedia in the Start click; echoCancellation, noiseSuppression,
  autoGainControl, mono). The one track feeds: Chrome's on-device recogniser (`start(track)`: live draft captions),
  a ring buffer of 16 kHz mono PCM (AudioWorklet), and a small energy VAD (`lastVoiceAt`).
- `hearTurn`: when a turn is about to close (speculatively at about 600 ms of silence; dropped if speech resumes),
  the turn's clip (max 30 s; longer turns are heard in pieces) goes to Gemini Nano AUDIO INPUT through the Prompt API
  directly (the Firebase SDK cannot carry audio to the device model: diag-ai (c)). Prompt: transcribe; vocabulary =
  problem nouns + identifiers in the candidate's code + spoken forms; if the speaker uses Mandarin, give the English
  meaning and say so. Output JSON { text, lang: 'en' | 'zh' | 'mixed' }. Do NOT pass the draft as a hint (measured: it copies the draft's errors).
  The corrected text replaces the draft in the transcript line; the draft is kept as `heardAs`.
  Fallbacks: no audio model, a timeout (2.5 s) or an empty result -> the draft stands. Metered as on_device, task `hearTurn`.
- Audio never leaves the device in any mode. No cloud audio in this iteration.
- Draft recogniser: stays on-device (`processLocally`), `unspokenPunctuation` on if it works with start(track), phrase list
  rebuilt (problem nouns, entry/parameter names, spoken DSA forms, identifiers from the live code).
- Chinese: no Translator needed any more. Hold-key: the held audio goes to the same Nano audio call ("meaning in
  English") -> the existing howToSay card (candidate then says it in English: that is the practice). The interviewer does not
  get held speech. Mandarin spoken WITHOUT the key inside a turn: `hearTurn` returns lang zh/mixed with the English meaning;
  the transcript line shows the English with a "said in Chinese" tag, the coach shows a how-to-say card, and the interviewer
  gets the English meaning as the candidate's turn (the conversation must not break). Machines without the audio model keep
  the old Translator path, warmed up in the Start click, never dropping the Chinese text.

## Layer 3: the brain (design B, routing changed)
- One task `interviewerTurn` per closed candidate turn. Input: problem + hidden notes (facts, edge cases, known approaches,
  never the reference solution), the supervisor's brief, the code with line numbers, judge facts, syntax check, the last
  10 lines of conversation, the heard turn. Output JSON: repaired `heard`, what the turn is (category, approach id,
  complexity claims, edge ids: so the checklist logic keeps working), `act` silent | reply, `say`, and an `intent` the
  policy can count (ack, answer, confirm, probe, correct, hint, goAhead, askComplexity, ...).
- The deterministic policy is the SUPERVISOR. Before the call it writes the brief (phase, pending question and its
  wording, mustReply, maySpeak, covered/missing checklist items, next goal as a plain sentence, hint cap and the rung's
  text, time left, strictness, plain-sentence facts such as the crash and the referenced line). After the call it applies
  the classification to the checklist, enforces mustReply / maySpeak / hint cap / repeat and cooldown rules and the
  content guards (no code written for them, no fix, no technique they have not named, no "wrong", at most 2 sentences,
  no role confusion such as "I will add..."), and accepts, trims or replaces `say`. Mandatory policy moves (judge pipeline
  questions, time warnings, wrap-up, follow-ups) keep their meaning; the brain may only word them with the real facts.
  A rejected or missing reply falls to layer 1's line for that situation.
- Where it runs. `Settings.interviewMode: 'hybrid' | 'private' | null` (null until the user picks on Setup; Start is
  disabled until then; Hybrid is marked Recommended):
  - **hybrid**: cloud `gemini-3.5-flash-lite` first through Firebase AI Logic (ONLY_IN_CLOUD), deadline 3.5 s. On a miss
    THIS turn uses layer 1. After 2 misses in a row, a 429 or going offline, LATER turns use the on-device brain, and the
    room says so; it returns to the cloud after 60 s. What leaves the device: the text of the conversation, the code and
    test facts, per turn. Never audio.
  - **private**: Gemini Nano through a direct Prompt API base session (static rules + notes + few-shot) with clone() per
    turn, deadline 4 s, then layer 1. Nano gets the SAME prompt and schema plus few-shot examples; the brief already
    narrows its job (the measured weak points: chatting during thinking, role confusion, misreading line numbers ->
    the supervisor passes the referenced line's text as a fact, the guards catch the rest).
  - no on-device model at all (existing "cloud mode" consent): cloud brain, draft recogniser only.
- Speculative brain calls are NOT made (cloud quota). `hearTurn` is the only speculative call.
- Leaves the live path (kept as rule fallbacks and for evals): model calls of classifyUtterance, classifyApproach,
  answerClarification, interviewerReply. `polishEnglish` (coach) stays on Nano, runs on the heard text, and gives no live
  tip when hearing changed a word of that turn, on turns under 6 words, or on profanity. `pickHint`, `pickFollowUp`,
  `howToSay`, `reviewCode`, `finalReport`, `speak` stay as they are.
- Hybrid story for the judges: ears, coach, Chinese help, code runner and the offline brain on the device; the
  interviewer's reasoning in the cloud; one prompt and one schema on two engines with a live switch shown in the meter.

## Privacy rule 8 (CLAUDE.md, README, Setup copy) becomes
The microphone audio never leaves the device, in any mode. What the candidate says (as text), types and their code reach
the cloud only through: (a) `interviewerTurn` in hybrid mode, which the user chose on Setup; (b) `reviewCode` after every
hidden test passes; (c) `finalReport` after the user confirms the exact payload; (d) cloud mode on a machine without an
on-device model, after consent. Badges and the meter still show only what telemetry recorded.

## UI
- Room: one growing bubble per turn (draft in a lighter tone, then the heard text; `heardAs` on hover / in debug), a
  "said in Chinese" tag, an "interviewer is thinking" state while the brain runs, a small banner when the brain switches
  engine. No spoken backchannel.
- Setup: the mode chooser (two cards with honest copy), a mic check (say one sentence; it shows what the draft recogniser
  and what the on-device model heard) as P1, the Chinese row no longer needs an install on machines with the audio model.

## Verification
- A cleaned replay fixture of the evidence session (no profanity, no personal data) drives CI tests of the critique's
  acceptance list (section 5), adapted: Chinese items use the audio path; item 18 allows cloud calls for `interviewerTurn`
  in hybrid mode. Each item must pass with scripted model outputs AND with the rule-only client.
- Real-device evals (`?evals`): `interviewerTurn` cases from the evidence on both engines; `hearTurn` on the cached clips.
- Only a human can verify: recognition of the owner's real voice, loudspeaker echo with the new capture, the feel of the timing.

## Cut
Cloud audio ("sharper ears"), Live API, speculative brain calls, explainLast glosses, full variant sets for every line,
Playwright fake-audio end to end, new hold keys.

## Addendum, 2026-11-24 afternoon: what the built system measured, and what changed

After the build and the first device run (`device-measurements.md`, addendum 13:30):

1. **Gemini Nano does not word the interviewer's replies.** With the built prompt the free brain took 3.1 s on average (up to 5.1 s) and
   was right in about 10 of 14 moments; as a rewording step it took 1.3 s and copied the prepared line. So the device leg of
   `interviewerTurn` is off by default (`routing.deviceBrain: false`):
   - private mode: the reply is layer 1's own line, at once. No model words it. Setup says so.
   - hybrid mode: a cloud miss gives layer 1's line for that turn; two misses in a row, a 429 or no network switch to layer 1 with the banner,
     and the cloud is tried again after 60 s.
   - the lean device leg (six keys) stays in the code and in `?evals`, so the choice can be measured again on a faster model.
   Nano's jobs are the ones it measured well on: hearing each turn's audio (a 20-30 s clip in 0.8-1.4 s through the app's own code), the meaning
   of Mandarin speech, and the English coaching.
2. **The cloud prompt treats layer 1's line as a safety net.** The first built prompt called it the "fallback line" and told the model to word it
   when unsure; `gemini-3.5-flash-lite` then copied it in nearly every moment. The tuned prompt gives three cases: a question about the problem
   gets the one fact asked for and no question back; a question about the code is answered about that line first; otherwise one short reaction
   in the model's own words, then the safety-net question with its facts unchanged. The supervisor's guards stay as they are.
3. **The interviewer's voice** (privacy rule 8): private mode never gives a line to the cloud voice; hybrid and cloud mode use one voice for
   every line, also lines that quote the code, and Setup says so. Per-line switching between two voices is gone on the v0.3 path.
4. **Free-tier cloud calls come in good and bad minutes**: 0.9-1.6 s per turn in a good minute, half of the calls over the 3.5 s deadline in a
   bad one. The app's call path was compared with a direct SDK call and is not the cause. Hybrid mode then runs on layer 1 for those turns.
   The quota account (or billing) removes this.

## Waves 4 to 8c (2026-11-24, afternoon and evening)

What is in force at commit `f6a6e44`, grouped by topic. Each line names the wave that set it (W4 =
`docs/briefs/iter2/wave4.md`, and so on; W8b and W8c are the commits of those names). Where a later
wave changed an earlier one, only the later rule is listed. The earlier sections of this file stay
as they were written; where they disagree with this section, this section wins. Why these waves
happened: a real 9-minute spoken session by the owner, and the device runs and scripted checks
after it, kept finding turns that ended in silence, lines that talked over the candidate, and
formulaic lines.

### Engines and modes
- **Gemini Nano does not word replies** (W4 d1). `routing.deviceBrain` is false. Private mode makes
  no brain call: layer 1 decides alone, with no model to wait for, no banner, no privacy row and no
  meter entry. The lean device leg stays in the code and in `?evals`.
- **Hybrid deadline and switch** (W4). The cloud brain has 2.8 s per turn (was 3.5 s). A miss: layer 1
  answers that turn. Two misses in a row, a 429 or no network: later turns use layer 1 with the
  "built-in replies" banner, and the cloud is tried again after 60 s.
- **Private-mode copy** (W4 ui-copy, W5 d7). Until the code passes every hidden test, replies come from
  built-in rules and no AI model writes them. After that, the code is sent once for the complexity
  review, and its one sentence can open the follow-up, which Gemini Nano can help pick from the
  problem's list. Setup and the room keep every sentence true in every mode (CLAUDE.md rule 9).

### The one rule for model verdicts
- **A verdict without usable words gives nothing** (W8 d1; replaces the special cases of W6 d2 and
  W7 d1/1b). A silent verdict, bad output, or words a guard refuses: the turn is decided exactly as
  layer 1 decides it alone (its reading, its line or silence, its state changes). Accepted words are
  used with their classification. Hybrid is never quieter than Private on the same turn.
- **A cloud reply that repeats a recent line is refused** (W8b), with or without a lead word ("Got
  it.", "Yes,"), so layer 1 decides alone and nothing rewrites accepted words into "Okay, go on.".
- **In Hybrid the cloud may answer a possible question** (W8c). When layer 1 did not read a turn as
  addressed but it may be a question, the brief lets the cloud speak and says so in one line. A silent
  or refused verdict still leaves the turn to layer 1. Private mode decides as before.
- **Two guards on the model's words** (W4 ai): a `say` that swallowed JSON is bad output; when the
  safety-net move is an answer to a fact question, a question after the answer is cut off.
- **The cloud prompt knows the stale-crash rule** (W6 ai): after an edit since the last run, it does not
  ask about that run's crash and offers a new run.
- **Neutral leads before a fact** (W8b): "Got it.", "Okay.", "I see."; never "Sure.", "Of course." or
  "Hmm."; a cloud answer that starts "Sure." before a fact that says no is refused.

### When a reply is owed
- **Reply-always beats the half-sentence rule** (W5 d1). A turn read as cut off that is not followed
  by a new turn within 5 s of its close is decided again as finished, and the reply is said.
- **A line that ends in a question is owed its answer's reply** (W6 d3, widened by W8 d2). After any
  interviewer line that ends in a question and leaves nothing pending (the cloud's question, a hint's
  question, "Which part are you unsure about?"), the next non-filler turn within about 20 s gets a
  line: a short acknowledgement and the next useful step, never the same hint again.
- **Answers to a question-ended line are not held** (W8b). A turn counts as an attempt in progress only
  when the last question the candidate heard was the approach question.
- **A stated fix gets a go-ahead** (W7 item 4). "I'll change the size to amount plus one" while the
  failing-input question is pending gets "Okay, go ahead and change it." and leaves nothing pending.
- **Thinking aloud holds the floor** (W7, in both modes). "Hmm, let me think" gets no line.
- **A hold is not the rest of an explanation** (W8 d3). When the part after a dropped reply is only a
  hold, the turn is the earlier part alone, and its reply is said after the quiet. Never "Okay, go on."
  into the thinking.

### Turn ends and the one cut-off rule
- **One cut-off detector** (W6 d1): `src/shared/cutOff.ts`, used by the turn assembler, the outbox and
  the policy. "where" and "when" at the end are cut off; a stranded preposition is finished. A
  continuation that starts within 5 s is read with the cut-off part.
- **Narrow cut-offs** (W5 d1): only clear ones (a conjunction, an article, "which means", "you need",
  "to" plus nothing); "that" and "then" at the end are finished.
- **Set phrases** (W7 d2): "and so on", "etc", "or something", "nothing to worry about" and the like are
  finished; "… and then", "… should be", "basically" at the very end are cut off.
- **Typed text is its own turn** (W4 d4), **answered at once** (W5 d5), and **never read as cut off**
  (W7). An open spoken turn that typing closes keeps its draft, with no hearing and no brain.
- **A wordless turn is short-lived** (W5 d2). Voice with no word for 6 s is dropped. Only while a question
  is pending, and with 0.3 to 3 s of voice, is it heard by Nano first. A late first word starts the turn
  there.
- **Start never waits for the microphone question** (W4 d5). After about 6 s the interview starts in typed
  mode.

### When a line plays, and when it is stopped
- **Replies to explanations wait for real quiet** (W6 d4, W7 d3, W8 d6). 3.5 s of quiet after the
  candidate's last voice; 5 s after the offer to explain or once a pause of 2.5 s or more was seen;
  after a join, the longest pause plus 1 s, from 5 to 6.5 s. Direct questions and short answers keep the
  1.2 s close. The lead kept 3.5 s for the first reply to an unasked explanation (W8, 18:25).
- **"Go on." waits too** (W7 d3). It starts after the dangling wait plus 1.5 s of quiet and is dropped
  when voice resumes.
- **A reply the candidate talks into was not said** (W7 d3). A yielding line stopped or talked into
  within 1.5 s of its start counts as dropped: its question is not asked, and the next part joins the
  explanation.
- **Barge-in by voice** (W6 d4). With headphones, a voice onset of 300 ms or more within 1.5 s of a line's
  start stops the line.
- **A line stopped by a noise is said again** (W8 d5). With headphones, when no recognised word follows a
  stop within 2.5 s, the line is said again from its start, once; on that second playing only words can
  stop it. The policy hears one outcome. The stop note shows only when words followed.
- **No sound, no playback machinery** (W5 d3); **a short answer is an echo only when the loudspeaker could
  be heard** (W5 d4).
- **Outbox order** (W4 flow). A reply plays before an unprompted line decided during that turn; nothing
  starts after the closing line.

### What layer 1 says
- **The complexity question after coding** (W4 d7). Parked only before the code passes; after the pass it
  is asked at most twice; if the code never passes, the wrap-up asks it once.
- **A stale crash is not quizzed** (W5 d6). After an edit, a reply may name the last run's crash and offer
  a new run, but asks nothing about it.
- **"Can I explain how I would solve it?" is an offer** (W6 d5): "Sure, go ahead.", the approach question
  stays pending. The deflection is never prefixed with "Sure.".
- **Never the same line twice in a row** (W6 d6), compared without openers such as "Okay." (W8 d4).
- **No third re-ask into a halting explanation** (W8 d4). A turn of ten or more words that sets up data or
  steps while the approach question is pending is an attempt in progress.
- **Questions without a question mark** (W8 d7, W8c). An auxiliary plus a noun phrase at the start, or an
  auxiliary that opens a turn ending in a predicate word ("does coin order matter"), is a question; a
  statement that lost its subject ("do the outer loop first") is not. Typed and spoken text classify the
  same.
- **Reuse questions** (W7 d4). "Can I use the same coin twice" is answered from the statement; without such
  a sentence the deflection stays.
- **Clarifier facts** (W5 ai, W6 ai). "Largest", "can it be zero or negative" and "what if it is impossible"
  are answered from the notes and the statement.
- **"Once more." is for a request to repeat** (W8 d8).
- **Lines are at most 2 sentences** (W4 policy); "go ahead and run it" is not said when the tests already
  ran on this code.

### The voice and the speech engine
- **The instant browser voice may be an online voice, and Setup says when.** (The device-only voice of
  Private mode, W4 d2, went with that mode in wave 11.)
- **Code read aloud** (W4 d6, W5, W6). The voice gets a spoken form of code (`src/session/spokenCode.ts`); the
  transcript keeps the code as written.
- **Phrase boost 2** (W4 d3). Boost 5 turned Mandarin and background speech into "greedy".
- **Headset hint** (W6 d7). Setup shows a one-line hint with a button when a device label looks like a
  headset and "headphones" is not ticked. No auto-tick.

### Still open
Everything the waves found and did not fix is in `backlog.md`. Only the owner's spoken retest can tell
the recognition of their real voice, echo and barge-in with real audio, that the cloud voice no longer
says anything before a line (it read its direction "Say calmly:" aloud until `b97038f`), and the feel of
the waits.
