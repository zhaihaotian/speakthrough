# Iteration 2 (v0.3): the lead's decisions

Read with: device-measurements.md (this folder). The session record, diagnoses, research and the three candidate designs it refers to are working files of the lead and are not in the repository.
The critique was written BEFORE device-measurements.md existed. Where they disagree, the measurements and this file win.
Three layers are built together. Each lower layer is the fallback of the one above, so the app always answers.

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
