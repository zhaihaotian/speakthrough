# Measured on the user's Chrome 158 (Linux), 2026-11-24, by the lead

Method: `src/lab/speechLab.ts` (dev only). Speech clips were made with Gemini TTS (clean synthetic speech; the TTS ignored
the request for an accent and read the instruction aloud first), played into a `MediaStreamAudioDestinationNode` track and
given to each engine. So these numbers show what each engine CAN do and how fast, not how it copes with the user's real accent.
That last point can only be measured with the user's own voice.

## Speech recognition tiers
- `SpeechRecognition.available({langs:['en-US'], processLocally:true, quality:q})`: `command` = available, `dictation` = unavailable,
  `conversation` = unavailable. Same for en-GB, en-IN, cmn-Hans-CN. So the on-device recogniser on this machine is only the lowest tier (SODA).
- With `processLocally:false` all three qualities report available.
- `recognition.start(track)` works with `processLocally:true` and with `processLocally:false` (track from WebAudio).
- In continuous mode the LAST sentence of a clip was finalised only after `stop()` was called 2.5 s after the audio ended
  (final arrived 2.8-3.6 s after the end of speech). Interim results arrive all along. End of turn must be decided by us
  (audio energy + interim activity), never by waiting for a final.
- An `AudioContext` starts in state `running` on this origin without a click (microphone permission is granted).

## Gemini Nano hears audio (Prompt API, `expectedInputs: [{type:'audio'}, {type:'text', languages:['en']}]`)
- Accepts a WAV `Blob` (16-bit PCM mono 24 kHz) as `{type:'audio', value: blob}` in a user message next to a text part.
- A base session with the system prompt + `clone()` per call works.
- Latency for a whole clip: 0.84 s (19 s clip), 1.50 s (30 s clip), 1.04 s (20 s), 1.15 s (23 s). First call after create: 2.4 s.
- Accuracy on the clean clips: word error rate 0.00-0.04 against the script; it wrote "dp of i" and digits correctly and
  kept sentence punctuation. It skipped the part of the audio that was an instruction to the reader ("Say this in English ...").
- Giving it the weak recogniser's draft as a hint made it copy the draft's mistakes (it then included the spoken instruction). Do not pass the draft.
- MANDARIN: for a clip of spoken Mandarin ("这一行的语法是不是有问题？我想先跑一下看看结果。") with the instruction "write in English what the speaker
  means", Nano answered in 0.9 s: "Is this sentence ... okay? I'm going to run it first and see the result." (meaning right, "syntax" lost).
  So Nano understands Mandarin speech well enough for "say it in Chinese" with no Translator download. The zh on-device recogniser
  heard the same clip as "这 一 行 的 预 法 是 不 是 有 问 题 我 相 信 跑 一 下 看 看 结 果" (two wrong characters).

## Cloud Gemini hears audio (`gemini-3.5-flash-lite`, inlineData audio/wav through Firebase AI Logic)
- Works on the free tier. 1.7-3.3 s per clip. Word error rate 0.02-0.11; writes `dp[i]`, `-1`. Mandarin clip:
  "Wait, is there something wrong with this syntax? Let me run it and see the results." (correct).

## Text-only repair of the recogniser's draft
- Nano: unreliable (it invented whole sentences in one case). Cloud flash-lite: fine but drops sentences sometimes. Not worth building.

## The interviewer's reply from one context-rich call (10 moments rebuilt from the user's real session)
Prompt: system rules + problem + facts + known approaches + state + numbered code + last test run (with the exception and line) +
conversation + the new turn (as recognised, errors included). Output JSON {heard, act: silent|reply, say}.
Cases and outputs: ../records/brain-cases.json, ../records/lab-brain1.json (Nano), ../records/lab-brain1cloud.json (cloud).
- **Cloud `gemini-3.5-flash-lite`: 8 of 10 good, 0.8-2.0 s each** (one free-tier timeout of 30 s). Examples:
  "Like how many consent will it have" -> heard "how many coins will it have", says "There are at most twelve coin values."
  thinking aloud -> silent. "Is that okay" after the DP explanation -> "That makes sense. What would the time and space complexity be?"
  "let me run first" -> "Go ahead and run it." "check the line 11th grammar" -> "Line 11 is fine syntactically. What do you think caused the IndexError on line 10?"
  "Yeah we definitely return -1" -> "Check line 5 when amount is zero."
  Weak spots: it replied in the middle of an explanation; for a garbage fragment it invented what was heard.
- **Gemini Nano, same prompt, zero-shot: 4-5 of 10 acceptable, 0.8-4.2 s.** Good: "Is that okay" -> "Yes, that's perfectly fine. Please go
  ahead and code your dynamic programming solution."; "let me run first" -> "Sure, please run it and let me know the output.";
  "definitely return -1" -> "Could you trace what happens when amount is 0? Specifically, look at line 5."
  Bad: stayed silent on the "consent" question (did not repair it); chatted during thinking aloud ("thanks for letting me know the coin values");
  role confusion ("I will add a check to return -1"); misread which statement is on line 11; copied the whole conversation into `heard` (slow).
  Conclusion: Nano needs a narrower job (the policy tells it what to do and hands it the facts; few-shot examples; guards), cloud can take the open job.
- Cloud `responseSchema` rejects `additionalProperties` (the app's `toCloudSchema` already strips it).

## Free tier today
- `gemini-3.8-flash-tts`: several 429s; about 2-3 requests a minute go through.

## Addendum (11:15): short clips, prompt sensitivity, Mandarin detection — READ THIS BEFORE WRITING `hearTurn`
Probe page: ../tools/probe/index.html (static page, results in ../records/probe-short*.json). Clips: 16 kHz mono 16-bit WAV Blobs, 3.6-8.3 s, cut from the cached TTS clips.

1. **Format and speed.** Nano accepts a 16 kHz mono WAV Blob. A 4-8 s clip is transcribed in **350-660 ms**; 19 s in 0.8 s.
   A clip plus the prompt costs about 230-300 tokens of the 9216 window. `LanguageModel.create` with audio took 0.2-0.3 s warm,
   but 4 s and once 15 s cold: create the base session in the Start click and keep it; `clone()` per call.
2. **The wording of the prompt decides whether it transcribes or invents.**
   - GOOD (literal, never invented in 8 clips): system = "You transcribe what a candidate says in a coding interview. ... <problem one-liner>. Words
     likely to come up: <vocabulary>." + user text = "Transcribe this audio word for word. Output only the words that are spoken in the audio, nothing else."
   - GOOD but paraphrases a little and completes cut-off sentences ("...if there is no" became "...if there is no solution"):
     "Write down exactly what the speaker says, in English, as one line of plain text. Use digits for numbers and write code names as code (dp[i], O(n)). Do not answer the speaker, do not add anything."
   - BAD: a system prompt that says "You write down what a candidate says ... Expect an accent, hesitations and restarts" with the instruction
     "Write down exactly what the speaker says, as one line of plain text, and nothing else": Nano INVENTED a rambling candidate monologue
     ("Uh, right, so the Coin Change problem, yeah. So, we gotta figure out...") and ran 6-8 s until aborted.
   - BAD: any mention of Mandarin/Chinese in the instruction ("if the speaker uses Mandarin, start with [ZH]...", or a JSON field lang en|zh|mixed):
     it then wrote ENGLISH speech as Chinese text, labelled everything "zh", and once invented a Chinese paragraph.
   - BAD: `responseConstraint` (JSON) with audio. Without `omitResponseConstraintInput: true` the schema reminder was transcribed into the text;
     with it, the language label was still wrong and one call took 5 s. Use plain text output for hearing.
3. **Mandarin.** With the GOOD transcription prompts a Mandarin clip comes back as correct Chinese characters ("这行的语法是不是有问题？我想先跑一下看看结果。",
   better than the zh on-device recogniser). So: detect Mandarin deterministically from Han characters in the transcript, then make a SECOND call on the same
   clip with "The speaker is talking in Mandarin Chinese, maybe with English terms. Write in English what the speaker means, as one line of plain text,
   and nothing else. Do not answer the speaker." (0.4-0.8 s; gave "Is there a problem with this line of code? I think I'll run it to see the output.").
   That second prompt must NEVER be used on English speech: it paraphrases ("They're describing how to initialize the DP array...").
4. **Guards every hearing call needs:** an AbortSignal deadline (a runaway generation blocks the single on-device model for every other task: one
   45 s freeze was seen), reject outputs longer than about 4.5 words per second of audio + 6 words, reject empty output, and fall back to the draft.
   A runaway call that is only "timed out" in JS without `signal` keeps generating and blocks the next calls.

## Addendum (11:30): the draft recogniser's finals, punctuation, and a new-origin trap
Probe: on-device en-US recogniser fed a 12 s clip (two sentences) through `start(track)`; then 6 s of silence; then `stop()`.
1. **Interim results stop exactly when the speech stops** (last interim 0 ms after the end of the audio). Interim activity is a precise
   "still talking" signal. **The last sentence is NOT finalised by silence**: 6 s after the speech ended there was still no final for it; it came only
   after `stop()`. So a turn's draft text = finals so far + the latest interim, and the end of a turn must come from our own timer (energy VAD +
   interim activity), never from waiting for a final.
2. `unspokenPunctuation = true` works on-device with `start(track)` ("Wait, can you help me check the syntax on line 11?"), BUT in that mode no
   final arrived before `stop()`, and the final after `stop()` held only the FIRST sentence (the second was lost from the finals). Decision: leave
   `unspokenPunctuation` OFF. Punctuation comes from the Nano hearing pass (it writes "?" correctly), which returns about 0.5 s after it starts, in
   time for the 1.2 s closing rule when hearing starts at 600 ms of silence.
3. Phrases with boost 5.0 were accepted on-device with `start(track)`.
4. **New-origin trap (matters for the hosted site):** on an origin that has never used it, `SpeechRecognition.available({langs:['en-US'],
   processLocally:true})` says `downloadable` and `start()` fails with `language-not-supported`, although the pack is on disk. One call to
   `SpeechRecognition.install({langs:['en-US'], processLocally:true})` inside a user gesture returned true at once and made it `available`.
   The Start click must call install() whenever the status is not `available` (same for cmn-Hans-CN if it is used).
5. An `AudioContext` starts `suspended` on an origin without microphone permission until a click; call `resume()` in the Start gesture.

## Addendum (13:30): the on-device brain, measured with the built prompt
`?evals&task=interviewerTurn` on the evidence moments, plus direct Prompt API runs with timing (Chrome 158, RTX 3060 Ti, model on the GPU).
1. **Nano writes about 110 characters a second.** The first token comes after 0.25-0.45 s (a clone of a 2,900-token base and a 370-token turn prompt);
   everything after that is output length. The 14-key verdict (300-650 characters, because `heard` repeats the whole turn) took **3.1 s on average
   and up to 5.1 s**, over the 4 s deadline. A 6-key output (`answers, approach, time, space, say, intent`) took **1.2-1.5 s, 2.6 s at most**.
2. **Quality of the 14-key free brain:** about 10 of 14 moments right. It asked the candidate to repeat or clarify a question the notes answer
   ("Could you please clarify what you mean by 'coins is like how many coins will it have'?"), invented a detail ("Are they sorted?"), and stayed
   silent after the finished explanation. Without `heard` as the first key it got worse: it chatted during thinking aloud
   ("Could you please clarify what you mean by 'a um'?"). Writing the turn back first works as its reasoning step, and costs 1-1.5 s.
3. **Quality of the narrow job** (start from the supervisor's prepared line, fit it to the turn; 6 keys, 8 practice turns): 13 of 14 by the
   checks in 1.3 s, but it **copies the prepared line word for word** in every case, also when the practice turns show how to keep only the asked
   fact. A stronger instruction ("never read a list of facts out unchanged") changed nothing except one corrupted fact
   ("Line 11 ... does not parse. Python parses it."). Its labels were weak too (`answers` false on plain answers, no approach on the DP explanation).
   One output broke its own JSON on a quoted colon (`expected ':'`).
4. **Decision: Gemini Nano does not word the interviewer's replies.** As a free brain it is too slow and wrong too often; as a rewording step it
   adds 1.3 s and no change. In private mode, and in hybrid mode when the cloud misses, the reply is layer 1's own line (0 ms). Nano keeps the jobs it
   does well here: hearing each turn's audio, the meaning of Mandarin speech, and the English coaching. The lean device leg stays in the code,
   off by default (`routing.deviceBrain`), and `?evals` still runs it.
5. **Never use `promptStreaming` on the device.** Aborting a stream in the middle leaves the generation running: the next `create()` waited 76 s,
   and every call queued behind it timed out. Aborting or destroying a plain `prompt()` frees the model at once (the next prompt answered in 0.1 s).
   The app only streams the cloud voice. This also explains the 45 s freeze seen at 11:15.
6. Chrome 158 names: `session.contextUsage`, `session.contextWindow` (9,216), `measureContextUsage()`; `inputUsage` / `inputQuota` /
   `measureInputUsage()` do not exist.
7. **Cloud brain on the free tier:** 1.2-1.6 s when it answers, but a burst of calls (one every 2-3 s) gave 3 timeouts of 3.5 s in 7 calls and then
   429 for a minute. A real interview sends a call per turn (every 5-20 s); the quota account removes the limit.

## Addendum (14:00): the first runs of the built app with a real microphone and a USB headset
The owner reported a cue sound before every interviewer line in the morning session (iteration 1). Device: a USB headset (output and
microphone on one USB card). Measured with `pactl subscribe` while the built app ran an interview (`?fake=1`, headphones not ticked):
1. **The new build opens the microphone once.** One capture stream at Start, closed when the interview is left; the output stream of the
   app's AudioContext stays open for the whole interview; no stream opens or closes around the interviewer's lines. Iteration 1 stopped
   and restarted the recogniser (and with it the microphone) around every line when headphones were not ticked: a headset that plays its
   own tone when its microphone line opens or closes would do so before every line. Not heard by us: the owner checks it in the retest.
   **Correction (2026-11-25): this was not the cause.** In the retest the owner heard the words "say commonly" before each line. The
   request to the cloud voice was "Say calmly: <line>", and Gemini 3.8 TTS reads its input word for word (its documentation: the text is
   "strictly a verbatim transcript"; inline directions "may be spoken aloud"). Measured by synthesising a line and transcribing the
   audio with Gemini Nano: "Say calmly: Sure, go ahead and run it." is heard as "Say calmly, 'Sure, go ahead and run it.'"; a line sent
   alone is heard as the line (an opening line of 7.7 s, and a question, which is read and not answered). Since `b97038f` the request is
   the line alone (`src/ai/voice.ts`).
2. **Phrase boosting.** In that run the on-device recogniser, fed with the problem's phrases at boost 5, wrote background speech as
   "greedy bottom up bottom up bottom up infinity …" and the session took it for a candidate turn. Probe with clips through `start(track)`:
   a Mandarin sentence gave nothing at no boost and at boost 2, and "greedy" at boost 5; synthetic noise bursts gave nothing at any boost;
   a clean English clip came out the same at no boost, 2 and 5. Boost 5 was only measured as "accepted" in the morning, never as better.
   Decision: boost 2.
3. **A typed message joined the open spoken draft** (that garbage) and was answered as the garbage. Typed text must be a turn of its own.
4. **Start hangs on an unanswered permission question.** On an origin without microphone permission the overlay stayed on
   "Getting ready… Waiting for the microphone" for more than 35 s while Chrome's question was open.
5. **No English voice on the device.** `speechSynthesis.getVoices()` has 19 voices; the English ones are three online voices
   (`localService` false). The "browser voice" on this machine sends the text of each line to a speech service. Decision: private mode
   speaks only with a device voice, and is text only where the browser has none.
6. **The walkthrough in hybrid mode (typed, 5175 origin)** worked end to end: clarifying answers from the cloud in 1.0-1.5 s, the real
   hidden tests, "Line 11 is `return dp[amount]`. Python reads it fine. The tests crash on line 10 …" 2 s after the question, the Chinese
   help box answered in 1.6 s on the device. Two cloud misses in a row came in one bad minute and switched the engine, as designed.
